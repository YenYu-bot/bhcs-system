// 主管待辦清單：把分散在各分頁、要主管處理或追蹤的項目集中到總覽最上方。
// 資料由 app.js 注入的來源即時讀取；各區各自載入，讀不到的區標示「讀取失敗」，不當成 0 筆。
const SECTIONS=[
  {key:'closures',icon:'🚫',title:'停課申請待審核',unit:'件',empty:'沒有待審核的停課申請。',go:'到停課管理'},
  {key:'flags',icon:'🚩',title:'電訪「需主管關注」',unit:'筆',empty:'沒有待處理的電訪標記。',go:'到電訪紀錄'},
  {key:'assign',icon:'📋',title:'交辦',unit:'件',empty:'沒有逾期、待驗收或今天到期的交辦。',go:'看全部交辦'},
  {key:'homework',icon:'📒',title:'學生缺繳作業',unit:'筆',empty:'沒有待補交的作業。',go:'到未繳交作業'},
  {key:'tasks',icon:'📸',title:'抽查照片待審核',unit:'件',empty:'沒有待審核的抽查照片。',go:'到任務派遣審核'},
  {key:'contacts',icon:'📞',title:'本期電訪未完成',unit:'組',empty:'本期電訪都完成了。',go:'到未填回報'}
];
const OVERDUE_DAYS=7;
const mounts=new WeakMap();
const zh=(a,b)=>String(a).localeCompare(String(b),'zh-Hant');
function el(tag,text='',className='') {
  const n=document.createElement(tag);
  if(text)n.textContent=text;
  if(className)n.className=className;
  return n;
}
function button(text,variant='ghost') {
  const n=el('button',text,'btn btn-'+variant+' btn-sm');
  n.type='button';return n;
}
function note(text='') {
  const n=el('p',text,'at-note');
  n.setAttribute('role','status');return n;
}
export function daysBetween(from,to) {
  const a=Date.parse(from+'T00:00:00Z'), b=Date.parse(to+'T00:00:00Z');
  return Number.isFinite(a)&&Number.isFinite(b)?Math.round((b-a)/86400000):0;
}
// 缺繳作業：依班級分組，欠最久的班級與學生排前面。
export function groupHomework(items,today) {
  const groups=new Map();
  for(const item of items) {
    if(!groups.has(item.classId))groups.set(item.classId,{classId:item.classId,className:item.className,teacher:item.teacher,items:[]});
    groups.get(item.classId).items.push({...item,days:Math.max(0,daysBetween(item.date,today))});
  }
  const list=[...groups.values()];
  for(const group of list) {
    group.items.sort((a,b)=>zh(a.date,b.date)||zh(a.student,b.student));
    group.oldest=group.items[0].date;
  }
  return list.sort((a,b)=>zh(a.oldest,b.oldest)||zh(a.className,b.className));
}
// 每區的筆數：電訪未完成算「老師 × 學生」配對數，其餘算清單長度。
export function countOf(key,data) {
  if(key==='contacts')return (data?.rows||[]).reduce((n,row)=>n+row.missing,0);
  return Array.isArray(data)?data.length:0;
}

export function clearAdminTodo(root) {
  if(root){mounts.delete(root);root.replaceChildren();}
}
export function renderAdminTodo(root,{today,active,sources,actions}) {
  const ticket={};mounts.set(root,ticket);
  const alive=()=>mounts.get(root)===ticket&&active();
  const state=Object.fromEntries(SECTIONS.map(s=>[s.key,{status:'loading',data:null}]));
  const panel=el('section','','card at-panel');
  const head=el('div','','at-head'), refresh=button('重新整理');
  head.append(el('h2','📌 待辦清單','card-title'),refresh);
  const summary=el('div','','at-summary'), feedback=note(), body=el('div','','at-body');
  panel.append(head,summary,feedback,body);
  root.replaceChildren(panel);
  const opened={};
  let busy=false;
  let selectedRemind='', reminderFeedback='';
  const reminded=new Set();

  function closureCard(item) {
    const li=el('li','','at-item');
    li.append(el('strong',item.range+'　'+item.scope),el('p',[item.reason,item.by&&item.by+' 申請'].filter(Boolean).join('　·　'),'at-note'));
    const row=el('div','','at-actions'), approve=button('✅ 確認','teal'), reject=button('❌ 駁回');
    reject.classList.add('at-danger');
    for(const [node,status] of [[approve,'approved'],[reject,'rejected']])node.onclick=async()=>{
      if(busy||!alive())return;
      busy=true;approve.disabled=reject.disabled=true;
      try{await actions.reviewClosure(item.id,status);}
      finally{busy=false;}
      if(alive())await loadOne('closures');
    };
    row.append(approve,reject);li.append(row);return li;
  }
  function flagCard(item) {
    const li=el('li','','at-item');
    const top=el('div','','at-line');
    top.append(el('strong',item.student||'（未知學生）'),el('span',[item.date,item.method,item.teacher].filter(Boolean).join(' · '),'at-meta'));
    li.append(top);
    if(item.content)li.append(el('p',item.content,'at-text'));
    if(item.followUp)li.append(el('p','後續：'+item.followUp,'at-note'));
    const done=button('✓ 標記已處理','teal'), status=note();
    done.onclick=async()=>{
      if(busy||!alive())return;
      busy=true;done.disabled=true;status.textContent='正在儲存…';
      try{
        await actions.resolveFlag(item.id);
        if(!alive())return;
        state.flags.data=state.flags.data.filter(x=>x.id!==item.id);
        feedback.textContent=(item.student||'這筆')+'的電訪標記已處理。';
        draw();
      }catch{
        if(alive()&&li.isConnected){status.textContent='還沒確認存檔，請重新整理後再試。';done.disabled=false;}
      }finally{busy=false;}
    };
    li.append(done,status);return li;
  }
  function homeworkBody(items) {
    const box=el('div','','at-groups');
    if(actions.remindHomework) {
      const teachers=new Map();
      let unknown=0;
      for(const row of items){
        if(!row.reminderTeacherId){unknown++;continue;}
        if(!teachers.has(row.reminderTeacherId))teachers.set(row.reminderTeacherId,{name:row.teacher,rows:[],classes:new Set()});
        const group=teachers.get(row.reminderTeacherId);
        if(Date.now()-row.remindedAt>=15*60*1000&&!reminded.has(row.classId)){
          group.rows.push(row);
          group.classes.add(row.classId);
        }
      }
      const controls=el('section','','at-group');
      controls.append(el('h4','提醒負責老師'),el('p','老師會在教室日誌看到一則站內提醒，不會發 LINE。','at-note'),note(reminderFeedback));
      for(const [id,g] of teachers){
        const row=el('div','','at-actions');
        const send=button(g.name+'｜'+(g.rows.length?'提醒 '+g.rows.length+' 筆':'剛提醒過'),'teal');
        send.disabled=busy||!g.rows.length;
        send.onclick=()=>{if(!busy&&alive()){selectedRemind=id;reminderFeedback='';draw();}};
        row.append(send);
        if(selectedRemind===id&&g.rows.length){
          const confirm=button('確認提醒 '+g.name,'teal'), cancel=button('取消');
          confirm.disabled=cancel.disabled=busy;
          cancel.onclick=()=>{selectedRemind='';draw();};
          confirm.onclick=async()=>{
            if(busy||!alive())return;
            busy=true; reminderFeedback='正在核對未結案項目…';draw();
            try{
              const result=await actions.remindHomework(id,[...g.classes],alive);
              if(!alive())return;
              for(const classId of result.sentIds)reminded.add(classId);
              reminderFeedback=(result.sent?'已提醒 '+g.name+'（'+result.sent+' 班）。':'沒有新增提醒。')
                +(result.skipped?' '+result.skipped+' 班已處理、剛提醒過或負責人已變更。':'')
                +(result.failed?' '+result.failed+' 班無法確認，請重新整理後再試。':'');
            }catch{if(alive())reminderFeedback='無法確認提醒結果，請重新整理後再試。';}
            finally{busy=false;selectedRemind='';if(alive())draw();}
          };
          row.append(confirm,cancel);
        }
        controls.append(row);
      }
      if(unknown)controls.append(note(unknown+' 筆屬於已封存或負責老師待核對的班級，不會發出提醒。'));
      box.append(controls);
    }
    for(const group of groupHomework(items,today)) {
      const section=el('section','','at-group');
      section.append(el('h4',group.className+'｜'+group.items.length+' 筆'+(group.teacher?'　'+group.teacher:'')));
      const list=el('ul','','at-list');
      for(const item of group.items) {
        const li=el('li','','at-row');
        li.append(el('span',item.student,'at-name'),el('span',item.date+' · '+item.detail,'at-meta'));
        li.append(el('span',item.days?'已 '+item.days+' 天':'今天登記','tag '+(item.days>=OVERDUE_DAYS?'tag-red':'tag-yellow')));
        list.append(li);
      }
      section.append(list);box.append(section);
    }
    box.append(el('p','結案要由任課老師上傳補交的作業照片；誤登可到「未繳交作業」更正或作廢。','at-note'));
    return box;
  }
  function taskBody(items) {
    const list=el('ul','','at-list');
    for(const item of items) {
      const li=el('li','','at-row');
      li.append(el('span',item.title,'at-name'),el('span',[item.className,item.student,item.teacher].filter(Boolean).join(' · '),'at-meta'));
      if(item.photos)li.append(el('span',item.photos+' 張','tag tag-yellow'));
      list.append(li);
    }
    return list;
  }
  function assignBody(items) {
    const names={overdue:'逾期',extension:'申請延期',review:'待驗收',today:'今天到期'};
    const list=el('ul','','at-list');
    for(const item of items) {
      const li=el('li','','at-row'), open=button('處理');
      li.append(el('span',names[item.state],'tag '+(item.state==='overdue'?'tag-red':'tag-yellow')),el('span',item.title,'at-name'),
        el('span',[item.who,item.detail,item.due&&'截止 '+item.due].filter(Boolean).join(' · '),'at-meta'));
      open.setAttribute('aria-label','處理 '+item.title);
      open.onclick=()=>actions.openAssignment(item.kind);
      li.append(open);list.append(li);
    }
    return list;
  }
  function contactsBody(data) {
    const box=el('div');
    const left=daysBetween(today,data.deadline);
    box.append(el('p',data.label+'，'+(left>0?'還有 '+left+' 天截止。':left===0?'今天截止。':'已過截止日。'),'at-note'+(left<=2?' at-attention':'')));
    const list=el('ul','','at-list');
    for(const row of [...data.rows].filter(r=>r.missing).sort((a,b)=>b.missing-a.missing||zh(a.teacher,b.teacher))) {
      const li=el('li','','at-row');
      li.append(el('span',row.teacher,'at-name'),el('span','已完成 '+(row.total-row.missing)+' / '+row.total,'at-meta'),el('span','未填 '+row.missing,'tag tag-red'));
      list.append(li);
    }
    box.append(list);return box;
  }
  function sectionBody(key,data) {
    if(key==='homework')return homeworkBody(data);
    if(key==='tasks')return taskBody(data);
    if(key==='assign')return assignBody(data);
    if(key==='contacts')return contactsBody(data);
    const list=el('ul','','at-list');
    for(const item of data)list.append(key==='closures'?closureCard(item):flagCard(item));
    return list;
  }

  function draw() {
    summary.replaceChildren();body.replaceChildren();
    let total=0, loading=0, failed=0;
    for(const def of SECTIONS) {
      const {status,data}=state[def.key];
      const count=status==='ready'?countOf(def.key,data):0;
      if(status==='loading')loading++;
      if(status==='error')failed++;
      total+=count;
      const chip=el('button','','at-chip'+(status==='error'?' at-chip-error':count?' at-chip-on':''));
      chip.type='button';
      chip.append(el('span',status==='loading'?'…':status==='error'?'！':String(count),'at-chip-num'),el('span',def.icon+' '+def.title,'at-chip-label'));
      const box=el('details','','at-section');
      box.dataset.key=def.key;
      // 第一次讀到資料時，有待辦的區自動展開（電訪未完成是進度追蹤，預設收合）；之後照主管自己的開合。
      if(status==='ready'&&(!(def.key in opened)||!count))opened[def.key]=count>0&&def.key!=='contacts';
      box.open=status==='error'||Boolean(opened[def.key]);
      box.ontoggle=()=>{if(state[def.key].status==='ready')opened[def.key]=box.open;};
      const line=el('summary');
      line.append(el('span',def.icon+' '+def.title,'at-title'),el('span',status==='loading'?'讀取中…':status==='error'?'讀取失敗':count+' '+def.unit,'at-count'+(status==='error'?' at-attention':count?' at-on':'')));
      box.append(line);
      if(status==='error') {
        const retry=button('重新讀取這一區');
        retry.onclick=()=>void loadOne(def.key);
        box.append(el('p','這一區讀不到資料，不代表沒有待辦。','at-note at-attention'),retry);
      } else if(status==='ready') {
        box.append(count?sectionBody(def.key,data):el('p',def.empty,'at-note'));
        const go=button(def.go+' →');
        go.onclick=()=>def.key==='assign'?actions.openAssignment(data[0]?.kind||'other'):actions.go(def.key);
        box.append(go);
      }
      chip.onclick=()=>{box.open=true;box.scrollIntoView({behavior:'smooth',block:'nearest'});};
      summary.append(chip);body.append(box);
    }
    if(loading)return;
    if(failed)feedback.textContent='有 '+failed+' 區讀取失敗，以下清單不完整。';
    else if(!total)feedback.textContent='✅ 目前沒有待辦事項。';
  }
  async function loadOne(key) {
    if(!alive())return;
    state[key]={status:'loading',data:null};feedback.textContent='';draw();
    try {
      const data=await sources[key]();
      if(!alive())return;
      state[key]={status:'ready',data};
    } catch(e) {
      console.error('admin todo '+key+':',e);
      if(!alive())return;
      state[key]={status:'error',data:null};
    }
    draw();
  }
  async function reload() {
    if(!alive()||busy)return;
    refresh.disabled=true;feedback.textContent='';
    await Promise.all(SECTIONS.map(s=>loadOne(s.key)));
    if(alive())refresh.disabled=false;
  }
  refresh.onclick=reload;
  reload();
}
