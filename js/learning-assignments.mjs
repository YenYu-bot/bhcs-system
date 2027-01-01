// Separate from the older photo tasks: a student's evaluation is private to the assignee and supervisors.
import {addDoc,collection,doc,getDocsFromServer,query,runTransaction,serverTimestamp,where,writeBatch} from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js';
import {addAssignmentEditor,assignmentEditPatch,assignmentStampLabel,canRemind,reminderLog,sameAssignmentDetails} from './assignment-controls.mjs?v=20270102-tracking';
import {ruleReady} from './rule-features.mjs?v=20270102-tracking';
import {taipeiDay} from './task-repeat.mjs?v=20270102-tracking';
const C='learningAssignments';
const activeMounts=new WeakMap();
const statuses={assigned:'待回報',submitted:'待主管確認',returned:'需補充',reviewed:'已確認'};
// 有人入班、退班、到職、離職時要做的事散在好幾個地方：一次帶出檢核表，主任可以改字再派
export const CHECKLISTS=[
  {name:'新生入班',title:'新生入班：（學生）',body:'建立學生資料，通知班導師與主任\n教室日誌加入學生\n電訪表加入學生\n核對接送、用餐與過敏紀錄\n第一週電訪家長'},
  {name:'學生退班',title:'學生退班：（學生）',body:'收退班申請，主任核准\n班導師最後一次電訪\n教室日誌停用學生\n電訪表停用學生\n辦理退費'},
  {name:'新進員工',title:'新進員工：（姓名）',body:'收齊第 31 條的報到文件，完成查詢與陳報\n簽勞動契約\n薪資系統新增員工\n教室日誌建立帳號，本人改掉初始密碼\n請假系統開通\n交付鑰匙、感應扣並登記'},
  {name:'員工離職',title:'員工離職：（姓名）',body:'班級、學生、交辦與電訪移交給接任老師\n歸還文件、鑰匙、感應扣與設備\n移交公務帳號，簽個人資料保密切結書\n薪資系統登記離職日，結算特休與補休\n離職日停用帳號（先移交班級再刪帳號）'}
];
// 沒有確認、已經過了截止日的交辦
export const assignmentOverdue=(row,today=taipeiDay())=>['assigned','returned'].includes(row.status)&&!!row.dueDate&&row.dueDate<today;
const extensionLabel={asked:'申請延期，等主任決定',approved:'主任已同意延期',declined:'主任未同意延期'};
function el(tag,label='',cls=''){
  const node=document.createElement(tag);if(label)node.textContent=label;if(cls)node.className=cls;return node;
}
function btn(label,primary=false){
  const node=el('button',label,'btn btn-sm '+(primary?'btn-teal':'btn-ghost'));node.type='button';return node;
}
function input(tag,label,max=0){
  const node=el(tag,'',tag==='select'?'select-input':'field-input');
  if(max)node.maxLength=max;if(tag==='textarea')node.rows=3;
  node.setAttribute('aria-label',label);
  return node;
}
function field(label,node){
  const w=el('label','','la-field');w.append(el('span',label,'field-label'),node);return w;
}
function options(select,items){select.replaceChildren(...items.map(([key,label])=>new Option(label,key)));}
function statusLine(){const node=el('p','','la-note');node.setAttribute('role','status');return node;}
function sameStamp(a,b){
  if(a===b)return true; // also covers the numeric timestamps in synthetic fixtures
  return !!a&&!!b&&Number.isInteger(a.seconds)&&Number.isInteger(a.nanoseconds)
    &&a.seconds===b.seconds&&a.nanoseconds===b.nanoseconds;
}
function sameReviewVersion(current,shown){
  return sameStamp(current.submittedAt,shown.submittedAt)&&sameStamp(current.reviewedAt,shown.reviewedAt)
    && current.reviewNote===shown.reviewNote
    && ['performance','difficulty','followUp'].every(k=>current.report?.[k]===shown.report?.[k]);
}
export async function readTeacherAssignments(db,teacherId){
  const snap=await getDocsFromServer(query(collection(db,C),where('teacherId','==',teacherId)));
  return snap.docs.map(d=>({...d.data(),id:d.id})).filter(row=>row.teacherId===teacherId);
}
export function clearLearningAssignments(root){
  if(root){activeMounts.delete(root);root.replaceChildren();}
}
export function renderLearningAssignments(root,{db,user,active,classes=[],teachers=[],hasAccess,kind='learning',onTeacherRows}){
  const ticket={};activeMounts.set(root,ticket);
  const alive=()=>activeMounts.get(root)===ticket&&active();
  const admin=user.isAdmin===true;
  const section=el('section','','card la-panel'), header=el('div','','la-header'), body=el('div'), feedback=statusLine();
  const other=kind==='other';
  const refresh=btn(other?'更新其他交辦':'更新學習表現交辦');
  header.append(el('h2',admin?(other?'其他交辦':'調查學生學習表現'):'文字交辦與回報','card-title'),refresh);
  section.append(header,el('p',admin?(other?'選擇負責老師，輸入交辦內容。可一次派給多位老師，每人各自回報。':'指定班級、老師和學生；老師填寫文字即可，不必上傳作業照片。'):'只顯示交辦給你的事項；完成後請填寫回報。不必上傳照片。','la-note'));
  if(admin)section.append(dispatchForm());
  section.append(feedback,body);
  root.replaceChildren(section);
  let reading=false, tracking=false;
  async function run(button,note,work,then){
    if(!alive()||button.disabled)return;
    button.disabled=true;note.textContent='處理中…';
    try{
      await work();
      if(alive()){note.textContent='已儲存。';await then?.();}
    }catch(e){
      if(alive())note.textContent=e?.code==='STALE'?'這筆交辦已變更，請先更新清單。':
        e?.code==='permission-denied'?'沒有這個班級的處理權限，或學生已離班。請聯絡主管。':
        '未能確認儲存，請先更新清單確認，再重試。';
    }finally{if(alive()&&button.isConnected)button.disabled=false;}
  }
  function dispatchForm(){
    const form=el('form','','la-form'), note=statusLine();
    const instructionsLabel=other?'交辦內容':'調查重點（選填）';
    const name=input('input','交辦標題',100), prompt=input('textarea',instructionsLabel,600), due=input('input','截止日期（選填）');
    const standard=input('textarea','完成標準（選填）',200), proof=input('input','需要的佐證（選填）',100);
    standard.rows=2;standard.placeholder='做到什麼程度才算完成';proof.placeholder='例：照片、簽收單、系統紀錄';
    due.type='date';name.value=other?'':'調查學生學習表現';name.required=true;prompt.required=other;
    if(other){name.placeholder='例：確認下週教室用品';prompt.placeholder='請說明要做什麼、完成後要回報什麼。';}
    const cls=input('select','調查班級'), teacher=input('select','負責回報老師'), student=input('select','調查學生');
    const enabled=classes.filter(c=>!c.archived&&teachers.some(t=>hasAccess(c,t.userId)));
    options(cls,[['','請選擇班級'],...enabled.map(c=>[c._id,c.name])]);cls.required=true;teacher.required=true;
    function sync(){
      const chosen=enabled.find(c=>c._id===cls.value);
      const staff=other?teachers:chosen?teachers.filter(t=>hasAccess(chosen,t.userId)):[];
      options(teacher,[['','請選擇老師'],...staff.map(t=>[t.userId,t.name])]);
      options(student,[['','全班概況（不指定學生）'],...new Set(chosen?.students||[])].map(v=>Array.isArray(v)?v:[v,v]));
      teacher.disabled=!other&&!chosen;student.disabled=!chosen;
      if(staff.length===1)teacher.value=staff[0].userId;
    }
    cls.onchange=sync;sync();
    const more=el('details','','la-edit'), moreBoxes=[];
    if(other){
      more.append(el('summary','同時派給其他老師'));
      for(const t of teachers){
        const l=el('label','','rt-pick'), c=el('input');c.type='checkbox';c.value=t.userId;
        l.append(c,document.createTextNode(' '+t.name));more.append(l);moreBoxes.push(c);
      }
    }
    const preset=input('select','帶入檢核表（選填）');
    options(preset,[['','不帶入'],...CHECKLISTS.map((x,i)=>[String(i),x.name])]);
    preset.onchange=()=>{const x=CHECKLISTS[Number(preset.value)];if(preset.value!==''&&x){name.value=x.title;prompt.value=x.body;standard.value='每一項都完成，回報裡寫明還沒完成的項目。';}};
    const go=btn(other?'送出交辦':'派遣學習表現調查',true);
    go.type='submit';
    if(other)form.append(field('帶入檢核表（選填）',preset));
    form.append(field('交辦標題',name));
    if(!other)form.append(field('班級',cls));
    form.append(field('回報老師',teacher));
    if(other)form.append(more);
    if(!other)form.append(field('學生（選填）',student));
    form.append(field(instructionsLabel,prompt),field('完成標準（選填）',standard),field('需要的佐證（選填）',proof),field('截止日期（選填）',due),
      el('p','沒有填截止日，就不會標示或通報逾期。','la-note'),go,note);
    form.onsubmit=async ev=>{
      ev.preventDefault();
      const c=enabled.find(c=>c._id===cls.value), t=teachers.find(t=>t.userId===teacher.value);
      const title=name.value.trim();
      const extra=[standard.value.trim()&&'完成標準：'+standard.value.trim(),proof.value.trim()&&'需要的佐證：'+proof.value.trim()].filter(Boolean);
      const instructions=[prompt.value.trim(),...extra].filter(Boolean).join('\n');
      if(!title||!t||(!other&&(!c||!hasAccess(c,t.userId)))){note.textContent=other?'請填寫交辦標題並選擇回報老師。':'請確認班級、回報老師與交辦標題。';return;}
      if(other&&!prompt.value.trim()){note.textContent='請填寫交辦內容。';return;}
      if(student.value&&(!c.students?.includes(student.value)||student.value.length>100)){
        note.textContent='請從這個班的學生名單選擇。';return;
      }
      if(instructions.length>600){note.textContent='內容、完成標準和佐證合計最多 600 字，請精簡後再送出。';return;}
      const everyone=[t,...teachers.filter(x=>x.userId!==t.userId&&moreBoxes.some(b=>b.checked&&b.value===x.userId))];
      const data=who=>({title,instructions,classId:c?._id||'',className:c?.name||'',teacherId:who.userId,teacherName:who.name,
        student:student.value,dueDate:due.value,status:'assigned',createdAt:serverTimestamp(),...(other?{kind:'other'}:{})});
      await run(go,note,()=>{
        if(everyone.length===1)return addDoc(collection(db,C),data(t));
        // 一次派多位老師：全部成功或全部不成立，不會只派到一半
        const batch=writeBatch(db);
        for(const who of everyone)batch.set(doc(collection(db,C)),data(who));
        return batch.commit();
      },async()=>{
        note.textContent='已派遣給 '+everyone.map(x=>x.name).join('、')+'。';form.reset();sync();await load();
      });
    };
    return form;
  }
  async function transition(row,patch){
    await runTransaction(db,async tx=>{
      const ref=doc(db,C,row.id),snap=await tx.get(ref),old=snap.exists()?snap.data():null;
      if(!alive()||!old||old.status!==row.status||!sameReviewVersion(old,row)||(!admin&&(old.teacherId!==user.id||!sameAssignmentDetails(old,row,'instructions'))))throw Object.assign(new Error(),{code:'STALE'});
      tx.update(ref,patch);
    });
  }
  const stale=()=>Object.assign(new Error(),{code:'STALE'});
  async function editAssignment(row, details){
    return runTransaction(db,async tx=>{
      const ref=doc(db,C,row.id),snap=await tx.get(ref),old=snap.exists()?snap.data():null;
      if(!alive()||!admin||!old||!sameAssignmentDetails(old,row,'instructions'))throw stale();
      const patch=assignmentEditPatch(old,details,'instructions',serverTimestamp());
      if(patch)tx.update(ref,patch);
      return !!patch;
    });
  }
  async function remind(row) {
    await runTransaction(db,async tx=>{
      const ref=doc(db,C,row.id),snap=await tx.get(ref),old=snap.exists()?snap.data():null;
      if(!alive()||!admin||old?.status!=='assigned'||!canRemind(old.remindedAt))throw stale();
      tx.update(ref,{remindedAt:serverTimestamp(),...(tracking&&old.remindedAt?{remindHistory:[...(old.remindHistory||[]),old.remindedAt]}:{})});
    });
  }
  // 老師在期限前回報進度；預計完成日晚於截止日就是申請延期
  async function sendProgress(row,note,expected){
    await runTransaction(db,async tx=>{
      const ref=doc(db,C,row.id),snap=await tx.get(ref),old=snap.exists()?snap.data():null;
      if(!alive()||!old||old.teacherId!==user.id||!['assigned','returned'].includes(old.status)||!sameAssignmentDetails(old,row,'instructions'))throw stale();
      tx.update(ref,{progress:{note,expected},progressAt:serverTimestamp(),
        extension:old.dueDate&&expected&&expected>old.dueDate?'asked':'',
        progressHistory:old.progress?[...(old.progressHistory||[]),{note:old.progress.note,expected:old.progress.expected,at:old.progressAt,extension:old.extension||''}]:[]});
    });
  }
  async function decideExtension(row,approve){
    await runTransaction(db,async tx=>{
      const ref=doc(db,C,row.id),snap=await tx.get(ref),old=snap.exists()?snap.data():null;
      if(!alive()||!admin||old?.extension!=='asked'||!sameStamp(old.progressAt,row.progressAt)||!sameAssignmentDetails(old,row,'instructions'))throw stale();
      tx.update(ref,{extension:approve?'approved':'declined',extensionAt:serverTimestamp(),
        ...(approve?assignmentEditPatch(old,{title:old.title,instructions:old.instructions,dueDate:old.progress.expected},'instructions',serverTimestamp()):{})});
    });
  }
  function card(row){
    const card=el('article','','la-task'), custom=row.kind==='other';
    const reportLabel=custom?'完成情況':'目前學習表現';
    const head=el('div','','la-header');
    const late=assignmentOverdue(row);
    const state=el('span',(late?'逾期｜':'')+(row.status==='assigned'&&row.progress?'進行中':statuses[row.status]||'狀態不明'),'la-status'+(late?' la-late':''));
    if(late)card.classList.add('la-task-late');
    head.append(el('h3',row.title),state);
    const scope=custom?'其他交辦':row.className+'｜'+(row.student||'全班概況');
    card.append(head,el('p',scope+(admin?'｜'+row.teacherName:''),'la-note'));
    if(row.dueDate)card.append(el('p','截止：'+row.dueDate,'la-note'));
    if(row.instructions)card.append(el('p',row.instructions,'la-copy'));
    if(row.progress){
      card.append(el('p','進度（'+assignmentStampLabel(row.progressAt)+'）：'+row.progress.note+(row.progress.expected?'\n預計完成：'+row.progress.expected:''),'la-copy'));
      if(row.progressHistory?.length){
        const h=el('details','','la-edit');h.append(el('summary','先前的進度（'+row.progressHistory.length+'）'));
        for(const x of [...row.progressHistory].reverse())h.append(el('p',assignmentStampLabel(x.at)+'｜'+x.note+(x.expected?'\n預計完成：'+x.expected:'')+(x.extension?'\n'+extensionLabel[x.extension]:''),'la-copy'));
        card.append(h);
      }
    }
    if(extensionLabel[row.extension])card.append(el('p',extensionLabel[row.extension]+(row.extension==='asked'?'：'+row.progress.expected:''),row.extension==='asked'?'la-reminder':'la-note'));
    if(!admin&&row.status==='assigned'&&row.remindedAt){
      card.append(el('p','主管催繳：請完成並回報。','la-reminder'));
    }
    if(admin){
      if(row.remindedAt)card.append(el('p','上次站內催繳：'+assignmentStampLabel(row.remindedAt),'la-note'));
      if(row.remindHistory?.length)card.append(reminderLog([...row.remindHistory,row.remindedAt]));
      if(tracking&&row.extension==='asked'&&['assigned','returned'].includes(row.status)){
        const ok=btn('同意延到 '+row.progress.expected,true), no=btn('不同意延期'), note=statusLine();
        ok.onclick=()=>run(ok,note,()=>decideExtension(row,true),()=>load('已同意延期，截止日改為 '+row.progress.expected+'。'));
        no.onclick=()=>run(no,note,()=>decideExtension(row,false),()=>load('已回覆不同意延期，原截止日不變。'));
        card.append(ok,no,note);
      }
      if(row.status==='assigned'){
        const remindBtn=btn('提醒未回報'),note=statusLine();
        if(!canRemind(row.remindedAt)){remindBtn.disabled=true;note.textContent='已提醒；15 分鐘後可再提醒。';}
        remindBtn.onclick=()=>run(remindBtn,note,()=>remind(row),()=>load('已設定站內催繳，老師登入或重開交辦時會看到。'));
        card.append(remindBtn,note);
      }
      addAssignmentEditor(card,row,{bodyKey:'instructions',bodyLabel:'修改交辦內容',bodyRequired:custom,save:async details=>{
        const changed=await editAssignment(row,details);
        if(changed)await load('已修改交辦，原有回報保留。');
        return changed;
      }});
    }
    if(row.reviewNote&&row.status==='returned')card.append(el('p','主管請補充：'+row.reviewNote,'la-copy'));
    if(row.report&&(admin||row.status==='submitted'||row.status==='reviewed')){
      for(const [key,label] of [['performance',reportLabel],['difficulty','遇到的困難'],['followUp','建議的下一步']]){
        if(row.report[key])card.append(el('p',label+'：'+row.report[key],'la-copy'));
      }
    }
    if(!admin&&['assigned','returned'].includes(row.status)){
      const edit=el('details','','la-edit'),form=el('form','','la-form'),note=statusLine();
      edit.append(el('summary',row.status==='returned'?'補充並重新回報':custom?'填寫完成情況':'填寫學習表現'));
      const performance=input('textarea',reportLabel,1000);performance.required=true;
      performance.placeholder=custom?'請簡述完成的事項與結果':'例：能說明解題想法，遇到應用題仍需要提示';
      const difficulty=input('textarea','遇到的困難（選填）',1000);
      const followUp=input('textarea','建議的下一步（選填）',1000);
      performance.value=row.report?.performance||'';difficulty.value=row.report?.difficulty||'';followUp.value=row.report?.followUp||'';
      const submit=btn(custom?'送出交辦回報':'送出學習表現回報',true);submit.type='submit';
      form.append(field(reportLabel,performance),field('遇到的困難（選填）',difficulty),field('建議的下一步（選填）',followUp),submit,note);
      form.onsubmit=async ev=>{
        ev.preventDefault();const value=performance.value.trim();
        if(!value){note.textContent='請填寫'+reportLabel+'。';return;}
        await run(submit,note,()=>transition(row,{status:'submitted',report:{performance:value,difficulty:difficulty.value.trim(),followUp:followUp.value.trim()},submittedAt:serverTimestamp()}),()=>load(custom?'交辦回報已送出。':'學習表現已送出。'));
      };
      edit.append(form);card.append(edit);
      if(tracking)card.append(progressForm(row));
    }
    if(admin&&row.status==='submitted'){
      const note=statusLine(), done=btn('確認回報',true), back=btn('退回補充'), edit=el('details','','la-edit');
      const reason=input('textarea','補充原因',400);reason.placeholder='請說明要補充哪一項';
      done.onclick=()=>run(done,note,()=>transition(row,{status:'reviewed',reviewNote:'',reviewedAt:serverTimestamp()}),()=>load('已確認回報。'));
      back.onclick=()=>{
        const why=reason.value.trim();
        if(!why){note.textContent='請填寫補充原因。';return;}
        return run(back,note,()=>transition(row,{status:'returned',reviewNote:why,reviewedAt:serverTimestamp()}),()=>load('已退回補充。'));
      };
      edit.append(el('summary','請老師補充'),field('補充原因',reason),back);
      card.append(done,edit,note);
    }
    return card;
  }
  function progressForm(row){
    const box=el('details','','la-edit'),form=el('form','','la-form'),note=statusLine();
    box.append(el('summary',row.dueDate?'回報進度或申請延期':'回報進度'));
    const text=input('textarea','目前進度',400),when=input('input','預計完成日（選填）');
    text.required=true;text.placeholder='做到哪裡、還差什麼；要延期請寫原因';when.type='date';when.min=taipeiDay();
    const go=btn('送出進度',true);go.type='submit';
    form.append(field('目前進度',text),field('預計完成日（選填）',when));
    if(row.dueDate)form.append(el('p','預計完成日晚於 '+row.dueDate+' 就會送出延期申請，主任同意後才改截止日。','la-note'));
    form.append(go,note);
    form.onsubmit=async ev=>{
      ev.preventDefault();const value=text.value.trim();
      if(!value){note.textContent='請填寫目前進度。';return;}
      const asked=row.dueDate&&when.value>row.dueDate;
      await run(go,note,()=>sendProgress(row,value,when.value),()=>load(asked?'已送出延期申請，等主任決定。':'進度已送出。'));
    };
    box.append(form);return box;
  }
  async function load(message=''){
    if(!alive()||reading)return;
    reading=true;refresh.disabled=true;
    feedback.textContent='正在讀取交辦…';
    try{
      tracking=await ruleReady(db,'assignment-tracking');
      const rows=admin?(await getDocsFromServer(collection(db,C))).docs.map(d=>({...d.data(),id:d.id}))
        .filter(x=>(x.kind==='other')===other):await readTeacherAssignments(db,user.id);
      if(!alive())return;
      if(!admin)onTeacherRows?.(rows);
      const rank=x=>x.status==='returned'||(admin?x.status==='submitted':x.status==='assigned')?0:x.status==='reviewed'?2:1;
      const late=new Set(rows.filter(x=>assignmentOverdue(x)).map(x=>x.id));
      rows.sort((a,b)=>late.has(b.id)-late.has(a.id)||rank(a)-rank(b)||(a.dueDate||'9999').localeCompare(b.dueDate||'9999')||
        (b.createdAt?.seconds??b.createdAt??0)-(a.createdAt?.seconds??a.createdAt??0));
      const open=rows.filter(x=>x.status!=='reviewed'), done=rows.filter(x=>x.status==='reviewed');
      body.replaceChildren(...open.map(card));
      if(done.length){const history=el('details','','la-edit');history.append(el('summary','已確認（'+done.length+'）'),...done.map(card));body.append(history);}
      feedback.textContent=message||(!rows.length?(other?'目前沒有其他交辦。':'目前沒有學習表現交辦。'):'');
    }catch{if(alive()){body.replaceChildren();feedback.textContent='讀不到文字交辦，請更新再試。';if(!admin)onTeacherRows?.(null);}}
    finally{reading=false;if(alive())refresh.disabled=false;}
  }
  refresh.onclick=()=>load();
  load();
}
