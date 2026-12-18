// 欠交作業：班級範圍內的追蹤，照片不與清單或通報一起讀取。
import { collection, doc, getDocFromServer, getDocsFromServer, query, runTransaction, serverTimestamp, setDoc, where } from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js';
import { planOf, sameFollowupTime, followupStatus, validFollowupPlan } from './followup-plan.mjs?v=202612150815';
import { prepareFollowupPhoto, validProof } from './followup-photo.mjs?v=20261218-homework-photo-r2';
import { renderFollowupPlanEditor } from './followup-plan-ui.mjs?v=202612150815';

const ACTIONS = Object.freeze({copy:'留班罰寫',test:'留班寫考卷'});
const mounts = new Map();
const C = 'homeworkFollowups';

function taipeiDay() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));
  return p.year+'-'+p.month+'-'+p.day;
}
// Upload and closure share the Firestore commit timestamp, not the planned time.
function uploadTimeLabel(row) {
  const value=row.closedAt;
  const ms=typeof value?.toMillis==='function'?value.toMillis():value;
  if(typeof ms!=='number'||!Number.isFinite(ms)||!Number.isFinite(+new Date(ms)))
    return row.closedDate?'上傳日期：'+row.closedDate+'（時間未記錄）':'上傳時間未記錄';
  return '上傳時間（台灣）：'+new Intl.DateTimeFormat('sv-SE',{
    timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23'
  }).format(new Date(ms));
}
function homeworkPhotoBlock(row) {
  const plan=planOf(row);
  if(!validFollowupPlan(plan.actionDate,plan.actionTime,''))return '請先登記留班日期與時間。';
  return plan.parentConfirmed?'':'請先與家長確認，再上傳照片結案。';
}
const FIX_REASONS={wrongStudent:'學生選錯',wrongAction:'留班方式選錯',duplicate:'重複或誤登',other:'其他'};
function validDay(day) {
  if (typeof day !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(day)) return false;
  const n = Date.parse(day+'T00:00:00Z');
  return Number.isFinite(n) && new Date(n).toISOString().slice(0,10) === day;
}
function el(tag, value, classes) {
  const x = document.createElement(tag);
  if (value != null) x.textContent = value;
  if (classes) x.className = classes;
  return x;
}
function button(name, variant='ghost') {
  const x = el('button',name,'btn btn-'+variant);
  x.type='button'; return x;
}
function field(text,input) {
  const x = el('label',null,'hw-field');
  input.setAttribute('aria-label',text);
  x.append(el('span',text,'field-label'),input);
  return x;
}
function option(text,value) {
  const x=el('option',text); x.value=value; return x;
}
function status() {
  const x=el('p',null,'hw-status');
  x.setAttribute('role','status');
  return x;
}
function message(x,text,error=false) {
  x.textContent=text; x.dataset.error=String(error);
}
function imageRef(db,id) { return doc(db,C,id,'evidence','work'); }
function rowRef(db,id) { return doc(db,C,id); }
async function rowId(classId,day,student,generation=0) {
  const bytes = new TextEncoder().encode(JSON.stringify(generation?[classId,day,student,generation]:[classId,day,student]));
  const hash = await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash), x=>x.toString(16).padStart(2,'0')).join('');
}
function shortError(e,fallback) {
  return e?.code==='permission-denied' ? '目前沒有權限，請確認班級與帳號。' : fallback;
}

// Shared by the journal and teacher dashboard; both preserve the same photo+close transaction.
export async function closeHomeworkWithPhoto({db,id,classId,user,file,alive,expectedPlan}) {
  let image;
  try {image=await prepareFollowupPhoto(file);}
  catch(e){const issue=new Error(e.message);issue.code='PHOTO';throw issue;}
  const closedDate=taipeiDay();
  return runTransaction(db,async tx=>{
    const ref=rowRef(db,id), old=await tx.get(ref);
    if (!alive()||closedDate!==taipeiDay()||!old.exists()||old.data().classId!==classId) {
      const issue=new Error('STALE');issue.code='STALE';throw issue;
    }
    if(old.data().status==='closed')return 'already';
    if(old.data().status!=='pending'){const issue=new Error('STALE');issue.code='STALE';throw issue;}
    const plan=planOf(old.data());
    if(!expectedPlan||!sameFollowupTime(plan,expectedPlan)||plan.parentConfirmed!==expectedPlan.parentConfirmed)
      throw Object.assign(new Error('STALE'),{code:'STALE'});
    const block=homeworkPhotoBlock(plan);
    if(block)throw Object.assign(new Error(block),{code:'PLAN'});
    tx.set(imageRef(db,id),{image});
    tx.update(ref,{status:'closed',closedDate,closedBy:user.id,closedAt:serverTimestamp()});
    return 'closed';
  });
}

export async function saveHomeworkPlan({db,id,classId,user,plan:change,expectedPlan,alive}){
  const {actionDate,actionTime,parentConfirmed}=change;
  return runTransaction(db,async tx=>{
    const ref=rowRef(db,id), snap=await tx.get(ref);
    const row=snap.exists()?snap.data():null, before=planOf(row);
    if(!alive()||!row||row.classId!==classId||row.status!=='pending'||
       !sameFollowupTime(before,expectedPlan)||before.parentConfirmed!==expectedPlan.parentConfirmed)
      throw Object.assign(new Error('STALE'),{code:'STALE'});
    if(!validFollowupPlan(actionDate,actionTime,row.date)||typeof parentConfirmed!=='boolean')
      throw Object.assign(new Error('請輸入完整的留班日期與時間。'),{code:'PLAN'});
    if(before.parentConfirmed&&parentConfirmed&&!sameFollowupTime(before,change))
      throw Object.assign(new Error('時間已更改，請先儲存，再重新與家長確認。'),{code:'PLAN'});
    tx.update(ref,{actionDate,actionTime,parentConfirmed,planBy:user.id,planAt:serverTimestamp()});
  });
}

// Legacy follow-ups use class/day, not a journal ID. Refuse to guess when multiple
// journals share this scope. Re-check row states before committing any writes.
export async function deleteJournalAndVoidHomework({db,user,entry,canonicalId,alive}) {
  const {classId,date,_id:id}=entry;
  const fail=code=>Object.assign(new Error(code),{code});
  if(!validDay(date)||!classId||!id)throw fail('INVALID');
  const scope=name=>query(collection(db,name),where('classId','==',classId),where('date','==',date));
  const [journals,followups]=await Promise.all([getDocsFromServer(scope('entries')),getDocsFromServer(scope(C))]);
  const pending=followups.docs.filter(d=>d.data().status==='pending');
  if(!journals.docs.some(d=>d.id===id)||!alive())throw fail('STALE');
  if(journals.docs.length!==1&&pending.length)throw fail('AMBIGUOUS');
  if(pending.length>400)throw fail('INVALID');
  const ref=doc(db,'entries',id);
  return runTransaction(db,async tx=>{
    const snap=await tx.get(ref);
    const before=snap.exists()?snap.data():null;
    if(!alive()||!before||before.classId!==classId||before.date!==date||
      before.savedAt!==entry.savedAt||before.editedAt!==entry.editedAt||before.teacherId!==entry.teacherId)throw fail('STALE');
    // The supported editor always uses the deterministic ID for a new lesson.
    // While deleting a legacy random-ID journal, protect against a concurrent new lesson.
    if(pending.length&&canonicalId!==id&&(await tx.get(doc(db,'entries',canonicalId))).exists())throw fail('AMBIGUOUS');
    const records=await Promise.all(pending.map(d=>tx.get(rowRef(db,d.id))));
    const day=taipeiDay();
    if(!alive())throw fail('STALE');
    let count=0;
    for(const record of records){
      if(!record.exists())continue;
      const row=record.data();
      if(row.classId!==classId||row.date!==date||row.status!=='pending')continue;
      tx.update(rowRef(db,record.id),{status:'voided',voidedFrom:'pending',voidReason:'journalDeleted',
        voidedBy:user.id,voidedDate:day,voidedAt:serverTimestamp(),voidedJournalId:id});
      count++;
    }
    tx.delete(ref);
    return count;
  });
}

// One photo control for both teacher entry points. The existing transaction
// still checks the saved plan, time and photo before closing the record.
export function renderHomeworkPhotoClose({title,submitLabel,row,alive,isBusy,submit}) {
  const box=el('div',null,'hw-completion hw-photo-close');
  box.append(el('strong',title));
  const help=el('p',null,'hw-help');
  help.setAttribute('role','status');
  box.append(help);
  const picker=el('input'), camera=el('input');
  for(const x of [picker,camera]) {
    x.type='file';
    x.accept='image/*'; // A generic image picker hint lets mobile browsers offer the camera.
  }
  camera.setAttribute('capture','environment');
  const save=button(submitLabel,'teal'), clear=button('取消已選照片'), feedback=status();
  let file=null, sending=false;
  const update=()=>{
    const block=homeworkPhotoBlock(row);
    help.textContent=block||'只拍作業內容，不要拍到學生的臉或其他個資。若沒開啟相機，請先用手機相機拍照，再選擇照片。';
    picker.disabled=camera.disabled=Boolean(block)||sending;
    save.disabled=Boolean(block)||sending||!file;
    clear.hidden=!file;
    clear.disabled=sending;
    return block;
  };
  for(const input of [picker,camera]){
    input.onchange=()=>{
      if(sending||homeworkPhotoBlock(row)||!input.files?.length)return;
      file=input.files[0];
      (input===picker?camera:picker).value='';
      update();
      message(feedback,'已選擇照片，可以上傳。照片：'+file.name);
    };
    input.addEventListener('cancel',()=>{
      if(!sending)message(feedback,file?'未更換照片，仍保留上次選擇。':'尚未選擇照片。可改用「選擇作業照片」。');
    });
  }
  clear.onclick=()=>{
    if(sending)return;
    file=null;picker.value=camera.value='';
    update();message(feedback,'已取消選擇，請重新拍照或選擇照片。');
  };
  save.onclick=async()=>{
    if(!file||sending||!alive()||update())return;
    if(isBusy()){message(feedback,'正在讀取或儲存資料，請稍候再按一次。');return;}
    sending=true;update();
    message(feedback,'正在處理並上傳照片…');
    try {await submit(file,feedback);}
    finally {sending=false;if(alive()&&box.isConnected)update();}
  };
  const files=el('div',null,'hw-files');
  files.append(field('用相機拍攝作業',camera),field('選擇作業照片',picker),save,clear);
  box.append(files,feedback);
  update();
  return box;
}

export function resetHomeworkFollowup() {
  for (const root of mounts.keys()) root.replaceChildren();
  mounts.clear();
}

export function renderHomeworkFollowup(root,{db,user,classData,classes,day,getUser,journalRows}={}) {
  if (!root) return;
  const ticket={}; mounts.set(root,ticket); root.replaceChildren();
  if (!user) return;
  const alive=()=>root.isConnected && mounts.get(root)===ticket && (typeof getUser!=='function' || getUser()===user);
  const inline=typeof journalRows==='function'&&!user.isAdmin;
  const card=el('section',null,inline?'hw-card hw-journal-followup':'card hw-card');
  if(!inline)card.append(el('h3','未繳交作業','card-title'));
  root.append(card);
  const classId=classData?._id;
  const manager=Boolean(user.isAdmin);
  const allPending=manager&&!classId&&Array.isArray(classes);
  const classesById=new Map((classes??[]).map(cls=>[cls._id,cls]));
  const contextClass=id=>classId===id?classData:classesById.get(id);
  const classWritable=cls=>Boolean(cls&&!cls.archived&&user.id);
  const studentsOf=cls=>[...new Set((Array.isArray(cls?.students)?cls.students:[]).filter(s=>typeof s==='string'&&s.trim()))];
  if (!allPending&&(!classId || !validDay(day))) {
    card.append(el('p','請先選擇班級與完整日期。','hw-help')); return;
  }
  card.append(el('p',inline?'點學生切換繳交狀態；標記未完成後可直接登記留班。留班紀錄會立即儲存，補交仍須上傳照片才能結案。':allPending?'一次列出所有班級的待補交紀錄，不限日期。':'補交後，上傳作業照片才能結案。','hw-help'));
  if (classData?.archived) card.append(el('p','班級已封存，仍可作廢誤登；若要補交或改登，請先解封班級。','hw-help'));
  const roster=studentsOf(classData);
  const canRegister=classWritable(classData) && !manager && day<=taipeiDay();
  const form=el('div',null,'hw-actions');
  const student=el('select',null,'select-input');
  student.append(option(roster.length?'請選擇學生':'班級沒有學生名單',''));
  for (const name of roster) student.append(option(name,name));
  const action=el('select',null,'select-input');
  action.append(option('請選擇留班方式',''));
  for (const [key,label] of Object.entries(ACTIONS)) action.append(option(label,key));
  const add=button('登記未繳交','teal'), refresh=button('重新讀取');
  const note=status(), rows=el('div',null,'hw-list');
  let reading=false, writing=false, listReady=false, revision=0;
  let classRecords=[];
  let classRecordIds=new Set();
  const activeMatch=(date,name,except='',records=classRecords)=>records.some(x=>x.id!==except&&x.date===date&&x.student===name&&['pending','closed'].includes(x.status));
  const scopedQuery=id=>query(collection(db,C),where('classId','==',id));
  const decode=snapshot=>snapshot.docs.map(d=>({...d.data(),id:d.id}));
  async function vacantId(scopeId,date,name,ids=classRecordIds){
    for(let n=0;n<100;n++){
      const id=await rowId(scopeId,date,name,n);
      if(!ids.has(id))return id;
    }
    throw Error('CASE_LIMIT');
  }

  if (canRegister&&!inline) form.append(field('學生',student),field('留班處理方式',action),add);
  form.append(refresh); card.append(form,note,rows);

  const inlineControls=new Map();
  const inlineDrafts=new Map();
  function syncInline() {
    if(!inline||!alive())return;
    const visible=new Set();
    for(const {target,student:name,missing} of journalRows()){
      visible.add(target);
      const existing=classRecords.find(x=>x.date===day&&x.student===name&&['pending','closed'].includes(x.status));
      const type=existing?.status??(missing&&canRegister&&roster.includes(name)?'register':'empty');
      const key=JSON.stringify([name,type,existing?.id,existing?.action,existing?.actionDate,existing?.actionTime,existing?.parentConfirmed]);
      let row=inlineControls.get(target);
      if(row?.key!==key){
        target.replaceChildren();
        row={key};
        inlineControls.set(target,row);
        if(existing){
          target.append(el('p',ACTIONS[existing.action]+' · '+(type==='closed'?'已補交':'已登記，待補交'),'hw-help'));
          if(type==='pending')target.append(el('p',followupStatus(existing,'留班')+'。可在下方待補交清單安排。','hw-help'));
          inlineDrafts.delete(name);
        }else if(type==='register'){
          const pick=el('select',null,'select-input');
          pick.append(option('請選擇留班方式',''));
          for(const [value,label] of Object.entries(ACTIONS))pick.append(option(label,value));
          pick.value=inlineDrafts.get(name)||'';
          const save=button('登記未繳交','teal');
          pick.onchange=()=>{inlineDrafts.set(name,pick.value);syncInline();};
          save.onclick=()=>void register(name,pick.value);
          Object.assign(row,{pick,save});
          target.append(field(name+'：留班處理方式',pick),save);
        }else if(!missing)inlineDrafts.delete(name);
      }
      if(row.pick){
        row.pick.disabled=reading||writing||!listReady;
        row.save.disabled=row.pick.disabled||!Object.hasOwn(ACTIONS,row.pick.value);
      }
    }
    for(const [target] of inlineControls)if(!visible.has(target)){target.replaceChildren();inlineControls.delete(target);}
  }

  function formButtons() {
    syncInline();
    student.disabled=action.disabled=reading||writing||!listReady;
    add.disabled=reading||writing||!listReady||!student.value||!action.value;
    refresh.disabled=writing||reading;
  }
  student.onchange=action.onchange=formButtons;
  refresh.onclick=()=>void load();

  function correctionFor(row,id){
    const classId=row.classId;
    const recordClass=contextClass(classId);
    const roster=studentsOf(recordClass);
    const writable=classWritable(recordClass);
    const box=el('details',null,'hw-completion hw-correction');
    box.append(el('summary','更正／作廢誤登'));
    const mode=el('select',null,'select-input');
    mode.append(option('只作廢誤登','void'));
    if(writable&&roster.length)mode.append(option('更正學生或留班方式','replace'));
    const studentPick=el('select',null,'select-input');
    studentPick.append(option('請選擇正確學生',''));
    for(const name of roster)studentPick.append(option(name,name));
    studentPick.value=roster.includes(row.student)?row.student:'';
    const actionPick=el('select',null,'select-input');
    for(const [key,label] of Object.entries(ACTIONS))actionPick.append(option(label,key));
    actionPick.value=row.action;
    const reason=el('select',null,'select-input');
    reason.append(option('請選擇原因',''));
    for(const [key,label] of Object.entries(FIX_REASONS))reason.append(option(label,key));
    const edits=el('div',null,'hw-files'), controls=el('div',null,'hw-files');
    const warning=el('p',null,'hw-help'), help=status(), apply=button('確認更正／作廢','teal');
    edits.append(field('正確學生',studentPick),field('正確留班方式',actionPick));
    controls.append(field('處理選項',mode),field('更正原因',reason),apply);
    box.append(warning,controls,edits,help);
    const repaint=()=>{
      const replace=mode.value==='replace';
      edits.hidden=!replace;
      warning.textContent=replace
        ?'原紀錄保留但不再通報，正確資料會重新列為待補交。補交仍須上傳照片。'
        :'作廢的資料不再出現在待補交或每日通報，也不會算作已補交。';
      apply.disabled=!reason.value||(replace&&(!studentPick.value||(studentPick.value===row.student&&actionPick.value===row.action)));
    };
    mode.onchange=studentPick.onchange=actionPick.onchange=reason.onchange=repaint;
    repaint();
    apply.onclick=async()=>{
      if(!alive()||writing||reading||apply.disabled)return;
      const replace=mode.value==='replace', name=studentPick.value, choice=actionPick.value, why=reason.value;
      if(!Object.hasOwn(FIX_REASONS,why))return;
      writing=true;apply.disabled=mode.disabled=studentPick.disabled=actionPick.disabled=reason.disabled=true;
      formButtons();message(help,'正在儲存…');
      try{
        let replacementId='';
        if(replace){
          // The overview only queried pending rows. Recheck this class alone for duplicate or completed cases.
          const records=allPending?decode(await getDocsFromServer(scopedQuery(classId))):classRecords;
          if(!alive())return;
          if(activeMatch(row.date,name,id,records)){
            message(help,'正確學生這天已有紀錄，不會重複新增。可以改選「只作廢誤登」。',true);
            return;
          }
          replacementId=await vacantId(classId,row.date,name,allPending?new Set(records.map(x=>x.id)):classRecordIds);
        }
        if(!alive())return;
        const voidedDate=taipeiDay();
        await runTransaction(db,async tx=>{
          const ref=rowRef(db,id), snapshot=await tx.get(ref), old=snapshot.exists()?snapshot.data():null;
          if(!alive()||voidedDate!==taipeiDay()||!old||old.classId!==classId||old.date!==row.date||
             old.student!==row.student||old.action!==row.action||old.status!==row.status)throw Error('STALE');
          if(replacementId){
            tx.set(rowRef(db,replacementId),{classId,date:old.date,student:name,action:choice,createdBy:user.id,
              createdAt:serverTimestamp(),status:'pending',replaces:id});
          }
          tx.update(ref,{status:'voided',voidedFrom:old.status,voidReason:why,voidedBy:user.id,voidedDate,
            voidedAt:serverTimestamp(),...(replacementId?{replacementId}:{})});
        });
        if(alive())await load(replace?'已更正，舊紀錄已作廢。':'已作廢，不會再通報。');
      }catch(e){
        if(alive())message(help,shortError(e,e.message==='STALE'
          ?'紀錄已變更，請重新讀取再試。':'未能確認更正成功，請重新讀取再試。'),true);
      }finally{
        writing=false;
        if(alive()){mode.disabled=studentPick.disabled=actionPick.disabled=reason.disabled=false;repaint();formButtons();}
      }
    };
    return box;
  }

  function cardFor(row,id,isClosed) {
    const classId=row.classId;
    const writable=classWritable(contextClass(classId));
    const item=el('article',null,'hw-item');
    item.append(el('h4',row.student),el('p',row.date+' · '+ACTIONS[row.action],'hw-help'));
    if (isClosed) {
      item.append(el('p','已補交 · '+uploadTimeLabel(row),'hw-help'));
      const view=button('查看作業照片'), feedback=status();
      const img=el('img',null,'hw-proof'); img.alt='補交的作業照片'; img.hidden=true;
      view.onclick=async()=>{
        if (!alive()||view.disabled) return;
        if (!img.hidden) {img.hidden=true; img.removeAttribute('src'); view.textContent='查看作業照片'; return;}
        view.disabled=true; message(feedback,'正在讀取照片…');
        try {
          const snap=await getDocFromServer(imageRef(db,id));
          const image=snap.exists()?snap.data().image:null;
          if (!validProof(image)) throw Error('Bad proof');
          if (!alive()||!item.isConnected) return;
          img.src=image; img.hidden=false; view.textContent='收起作業照片'; message(feedback,'');
        } catch(e) {if(alive()&&item.isConnected)message(feedback,shortError(e,'無法讀取作業照片，請再試。'),true);}
        finally {view.disabled=false;}
      };
      item.append(view,feedback,img,correctionFor(row,id)); return item;
    }
    item.append(el('p',followupStatus(row,'留班'),'hw-help'));
    if(writable) item.append(renderFollowupPlanEditor({row,kind:'留班',alive,minDay:row.date,isBusy:()=>writing||reading,
      save:async plan=>{
        writing=true;formButtons();
        try{await saveHomeworkPlan({db,id,classId,user,plan,expectedPlan:planOf(row),alive});
          if(alive())await load(plan.parentConfirmed?'已記錄家長確認。':'已儲存留班安排，待家長確認。');
        }finally{writing=false;if(alive())formButtons();}
      }
    }));
    item.append(correctionFor(row,id));
    if (!writable) return item;
    item.append(renderHomeworkPhotoClose({
      title:'已補交？上傳照片結案',submitLabel:'上傳照片並結案',
      row,alive,isBusy:()=>writing||reading,
      submit:async(file,feedback)=>{
        writing=true;formButtons();
        try {
          const outcome=await closeHomeworkWithPhoto({db,id,classId,user,file,alive,expectedPlan:planOf(row)});
          if (alive()) await load(outcome==='already'?'這筆作業已經結案。':'照片已上傳，這筆作業已結案。');
        } catch(e) {if(alive())message(feedback,['PHOTO','PLAN'].includes(e?.code)?e.message:shortError(e,'還沒確認結案。請重新讀取後再試。'),true);}
        finally {writing=false;if(alive())formButtons();}
      }
    }));
    return item;
  }

  async function load(successText='') {
    if (!alive()) return;
    const nonce=++revision;
    reading=true; listReady=false; formButtons(); rows.replaceChildren(); message(note,'讀取欠交作業…');
    try {
      const response=await getDocsFromServer(allPending?query(collection(db,C),where('status','==','pending')):scopedQuery(classId));
      if (!alive()||nonce!==revision) return;
      classRecordIds=new Set(response.docs.map(d=>d.id));
      const records=decode(response).filter(x=>(allPending?(x.status==='pending'&&typeof x.classId==='string'&&x.classId):x.classId===classId)&&validDay(x.date)&&Object.hasOwn(ACTIONS,x.action)&&typeof x.student==='string');
      classRecords=records;
      records.sort((a,b)=>b.date.localeCompare(a.date)||a.student.localeCompare(b.student,'zh-Hant'));
      const pending=records.filter(x=>x.status==='pending');
      const closed=records.filter(x=>x.status==='closed'&&(x.date===day||x.closedDate===day));
      rows.append(el('h4','尚未補交（'+pending.length+' 筆）'));
      if (!pending.length) rows.append(el('p','目前沒有待補交作業。','hw-help'));
      if(allPending){
        const sections=new Map();
        for(const row of pending){
          if(!sections.has(row.classId))sections.set(row.classId,[]);
          sections.get(row.classId).push(row);
        }
        const label=id=>{
          const cls=classesById.get(id);
          return cls?(cls.name||id)+(cls.archived?'（已封存）':''):'未能辨識的班級（'+id+'）';
        };
        for(const [id,items] of [...sections].sort(([a],[b])=>label(a).localeCompare(label(b),'zh-TW'))){
          const group=el('section',null,'hw-class-group');
          group.append(el('h4',label(id)+'｜'+items.length+' 筆','hw-class-title'));
          if(classesById.get(id)?.archived)group.append(el('p','班級已封存。可作廢誤登；補交或改登前需先解封。','hw-help'));
          for(const item of items.sort((a,b)=>a.date.localeCompare(b.date)||a.student.localeCompare(b.student,'zh-TW')))group.append(cardFor(item,item.id,false));
          rows.append(group);
        }
      }else for(const row of pending)rows.append(cardFor(row,row.id,false));
      if (closed.length) {
        const archive=el('details',null,'hw-history');
        archive.append(el('summary','所選日期的已補交紀錄（'+closed.length+' 筆）'));
        for (const row of closed) archive.append(cardFor(row,row.id,true));
        rows.append(archive);
      }
      const voided=records.filter(x=>x.status==='voided'&&(x.date===day||x.voidedDate===day));
      if(voided.length){
        const audit=el('details',null,'hw-history');
        audit.append(el('summary','所選日期的更正紀錄（'+voided.length+' 筆）'));
        for(const row of voided){
          const item=el('article',null,'hw-item');
          item.append(el('h4',row.student),el('p',row.date+' · '+ACTIONS[row.action]+' · 已作廢','hw-help'),
            el('p',(row.voidReason==='journalDeleted'?'來源日誌已刪除':FIX_REASONS[row.voidReason]||'原因未記錄')+' · '+row.voidedDate+' · '+row.voidedBy,'hw-help'));
          audit.append(item);
        }
        rows.append(audit);
      }
      listReady=true; message(note,successText);
    } catch(e) {if(alive()&&nonce===revision) message(note,shortError(e,'無法讀取清單，請按「重新讀取」。'),true);}
    finally {if(alive()&&nonce===revision){reading=false;formButtons();}}
  }

  async function register(name,choice){
    const eligible=()=>canRegister&&day<=taipeiDay()&&roster.includes(name)
      &&(!inline||journalRows().some(row=>row.student===name&&row.missing));
    if(!alive()||reading||writing||!listReady||!eligible()||!Object.hasOwn(ACTIONS,choice))return;
    writing=true; formButtons(); message(note,'正在登記欠交作業…');
    let id;
    try {
      if(activeMatch(day,name)){
        student.value=action.value='';
        await load('這名學生在這天已有欠交紀錄，不會重複登記。');
        return;
      }
      id=await vacantId(classId,day,name);
      if(!alive()||!eligible())return;
      await setDoc(rowRef(db,id),{classId,student:name,date:day,action:choice,status:'pending',createdBy:user.id,createdAt:serverTimestamp()});
      if(alive()){
        student.value=action.value='';
        await load('已登記欠交作業。');
      }
    } catch(e){
      if(!alive())return;
      // After a contested insert or uncertain response, check our class only.
      await load();
      if(alive()&&listReady)message(note,activeMatch(day,name)
        ?'這名學生在這天已有欠交紀錄，不會重複登記。'
        :shortError(e,'還沒確認登記成功，請重新讀取後再試。'),!activeMatch(day,name));
    }
    finally {writing=false;if(alive())formButtons();}
  }
  add.onclick=()=>void register(student.value,action.value);
  void load();
  return syncInline;
}
