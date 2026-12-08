// Separate from the older photo tasks: a student's evaluation is private to the assignee and supervisors.
import {addDoc,collection,doc,getDocsFromServer,query,runTransaction,serverTimestamp,where} from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js';
const C='learningAssignments';
const activeMounts=new WeakMap();
const statuses={assigned:'待回報',submitted:'待主管確認',returned:'需補充',reviewed:'已確認'};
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
export function clearLearningAssignments(root){
  if(root){activeMounts.delete(root);root.replaceChildren();}
}
export function renderLearningAssignments(root,{db,user,active,classes=[],teachers=[],hasAccess}){
  const ticket={};activeMounts.set(root,ticket);
  const alive=()=>activeMounts.get(root)===ticket&&active();
  const admin=user.isAdmin===true;
  const section=el('section','','card la-panel'), header=el('div','','la-header'), body=el('div'), feedback=statusLine();
  const refresh=btn('更新學習表現交辦');
  header.append(el('h2',admin?'調查學生學習表現':'學生學習表現回報','card-title'),refresh);
  section.append(header,el('p',admin?'指定班級、老師和學生；老師填寫文字即可，不必上傳作業照片。':'只顯示交辦給你的回報。請寫具體的課堂觀察；不要填與學習無關的個人資料。','la-note'));
  if(admin)section.append(dispatchForm());
  section.append(feedback,body);
  root.replaceChildren(section);
  let reading=false;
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
    const name=input('input','交辦標題',100), prompt=input('textarea','調查重點（選填）',600), due=input('input','截止日期（選填）');
    due.type='date';name.value='調查學生學習表現';name.required=true;
    const cls=input('select','調查班級'), teacher=input('select','負責回報老師'), student=input('select','調查學生');
    const enabled=classes.filter(c=>!c.archived&&teachers.some(t=>hasAccess(c,t.userId)));
    options(cls,[['','請選擇班級'],...enabled.map(c=>[c._id,c.name])]);cls.required=true;teacher.required=true;
    function sync(){
      const chosen=enabled.find(c=>c._id===cls.value);
      const staff=chosen?teachers.filter(t=>hasAccess(chosen,t.userId)):[];
      options(teacher,[['','請選擇老師'],...staff.map(t=>[t.userId,t.name])]);
      options(student,[['','全班概況（不指定學生）'],...new Set(chosen?.students||[])].map(v=>Array.isArray(v)?v:[v,v]));
      teacher.disabled=student.disabled=!chosen;
      if(staff.length===1)teacher.value=staff[0].userId;
    }
    cls.onchange=sync;sync();
    const go=btn('派遣學習表現調查',true);
    go.type='submit';
    form.append(field('交辦標題',name),field('班級',cls),field('回報老師',teacher),field('學生（選填）',student),
      field('調查重點（選填）',prompt),field('截止日期（選填）',due),go,note);
    form.onsubmit=async ev=>{
      ev.preventDefault();
      const c=enabled.find(c=>c._id===cls.value), t=teachers.find(t=>t.userId===teacher.value);
      const title=name.value.trim();
      if(!c||!t||!hasAccess(c,t.userId)||!title){note.textContent='請確認班級、回報老師與交辦標題。';return;}
      if(student.value&&(!c.students?.includes(student.value)||student.value.length>100)){
        note.textContent='請從這個班的學生名單選擇。';return;
      }
      const data={title,instructions:prompt.value.trim(),classId:c._id,className:c.name,teacherId:t.userId,teacherName:t.name,
        student:student.value,dueDate:due.value,status:'assigned',createdAt:serverTimestamp()};
      await run(go,note,()=>addDoc(collection(db,C),data),async()=>{
        note.textContent='已派遣給 '+t.name+'。';form.reset();sync();await load();
      });
    };
    return form;
  }
  async function transition(row,patch){
    await runTransaction(db,async tx=>{
      const ref=doc(db,C,row.id),snap=await tx.get(ref),old=snap.exists()?snap.data():null;
      if(!alive()||!old||old.status!==row.status||!sameReviewVersion(old,row)||(!admin&&old.teacherId!==user.id))throw Object.assign(new Error(),{code:'STALE'});
      tx.update(ref,patch);
    });
  }
  function card(row){
    const card=el('article','','la-task');
    const head=el('div','','la-header');
    head.append(el('h3',row.title),el('span',statuses[row.status]||'狀態不明','la-status'));
    card.append(head,el('p',row.className+'｜'+(row.student||'全班概況')+(admin?'｜'+row.teacherName:''),'la-note'));
    if(row.dueDate)card.append(el('p','截止：'+row.dueDate,'la-note'));
    if(row.instructions)card.append(el('p',row.instructions,'la-copy'));
    if(row.reviewNote&&row.status==='returned')card.append(el('p','主管請補充：'+row.reviewNote,'la-copy'));
    if(row.report&&(admin||row.status==='submitted'||row.status==='reviewed')){
      for(const [key,label] of [['performance','目前學習表現'],['difficulty','遇到的困難'],['followUp','建議的下一步']]){
        if(row.report[key])card.append(el('p',label+'：'+row.report[key],'la-copy'));
      }
    }
    if(!admin&&['assigned','returned'].includes(row.status)){
      const edit=el('details','','la-edit'),form=el('form','','la-form'),note=statusLine();
      edit.append(el('summary',row.status==='returned'?'補充並重新回報':'填寫學習表現'));
      const performance=input('textarea','目前學習表現',1000);performance.required=true;
      performance.placeholder='例：能說明解題想法，遇到應用題仍需要提示';
      const difficulty=input('textarea','遇到的困難（選填）',1000);
      const followUp=input('textarea','建議的下一步（選填）',1000);
      performance.value=row.report?.performance||'';difficulty.value=row.report?.difficulty||'';followUp.value=row.report?.followUp||'';
      const submit=btn('送出學習表現回報',true);submit.type='submit';
      form.append(field('目前學習表現',performance),field('遇到的困難（選填）',difficulty),field('建議的下一步（選填）',followUp),submit,note);
      form.onsubmit=async ev=>{
        ev.preventDefault();const value=performance.value.trim();
        if(!value){note.textContent='請填寫目前學習表現。';return;}
        await run(submit,note,()=>transition(row,{status:'submitted',report:{performance:value,difficulty:difficulty.value.trim(),followUp:followUp.value.trim()},submittedAt:serverTimestamp()}),()=>load('學習表現已送出。'));
      };
      edit.append(form);card.append(edit);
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
  async function load(message=''){
    if(!alive()||reading)return;
    reading=true;refresh.disabled=true;
    feedback.textContent='正在讀取交辦…';
    try{
      const col=collection(db,C);
      const snap=await getDocsFromServer(admin?col:query(col,where('teacherId','==',user.id)));
      if(!alive())return;
      const rows=snap.docs.map(d=>({...d.data(),id:d.id})).filter(x=>admin||x.teacherId===user.id);
      const rank=x=>x.status==='returned'||(admin?x.status==='submitted':x.status==='assigned')?0:x.status==='reviewed'?2:1;
      rows.sort((a,b)=>rank(a)-rank(b)||(a.dueDate||'9999').localeCompare(b.dueDate||'9999')||
        (b.createdAt?.seconds??b.createdAt??0)-(a.createdAt?.seconds??a.createdAt??0));
      const open=rows.filter(x=>x.status!=='reviewed'), done=rows.filter(x=>x.status==='reviewed');
      body.replaceChildren(...open.map(card));
      if(done.length){const history=el('details','','la-edit');history.append(el('summary','已確認（'+done.length+'）'),...done.map(card));body.append(history);}
      feedback.textContent=message||(!rows.length?'目前沒有學習表現交辦。':'');
    }catch{if(alive()){body.replaceChildren();feedback.textContent='讀不到學習表現交辦，請更新再試。';}}
    finally{reading=false;if(alive())refresh.disabled=false;}
  }
  refresh.onclick=()=>load();
  load();
}
