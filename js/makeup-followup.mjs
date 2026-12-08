// Attendance is the source of missed lessons; tracking never changes the journal.
import {collection,doc,getDocFromServer,getDocsFromServer,query,runTransaction,serverTimestamp,where} from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js';
import {compressHomeworkPhoto} from './homework-followup.mjs?v=20261208-makeup';
const missing=new Set([false,'absent','sick','leave']);
export const needsMakeup=value=>missing.has(value);
const dateFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'});
export const makeupToday=()=>dateFormat.format(new Date());
function validDay(day){
  if(typeof day!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(day))return false;
  const t=new Date(day+'T00:00:00Z');
  return !Number.isNaN(t.valueOf())&&t.toISOString().slice(0,10)===day;
}
const validTime=time=>typeof time==='string'&&/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(time);
const recordRef=(db,c,id)=>doc(db,'classes',c,'makeupFollowups',id);
const proofRef=(db,c,id)=>doc(db,'classes',c,'makeupFollowups',id,'evidence','work');
function issue(code,message){return Object.assign(new Error(message),{code});}
async function recordId(entryId,student){
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([entryId,student])));
  return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
}
function activeAbsence(entry,task){
  return !!entry&&entry.classId===task.classId&&entry.date===task.date
    &&Array.isArray(entry.students)&&entry.students.includes(task.student)
    &&Object.hasOwn(entry.attendance||{},task.student)&&needsMakeup(entry.attendance[task.student]);
}
const launchRef=db=>doc(db,'scheduleConfig','makeupTracking');
export async function getMakeupLaunchDate(db){
  const snap=await getDocFromServer(launchRef(db));
  if(!snap.exists())return null; // staged release: do not surface past attendance
  const day=snap.data().startOn;
  if(!validDay(day))throw issue('CONFIG','缺席補課起算日未設定正確。');
  return day;
}
export async function loadMakeupTasks(db,cls,alive,start){
  const today=makeupToday();
  if(!alive())return [];
  const [entries,tracking]=await Promise.all([
    start&&start<=today
      ? getDocsFromServer(query(collection(db,'entries'),where('classId','==',cls._id),where('date','>=',start),where('date','<=',today)))
      : {docs:[]},
    getDocsFromServer(collection(db,'classes',cls._id,'makeupFollowups'))
  ]);
  if(!alive())return [];
  const tracked=new Map(tracking.docs.map(x=>[x.id,x.data()]));
  const candidates=[];
  for(const snap of entries.docs){
    const entry=snap.data();
    if(entry.classId!==cls._id||!validDay(entry.date)||entry.date<start||entry.date>today||!Array.isArray(entry.students))continue;
    for(const student of new Set(entry.students)){
      if(typeof student!=='string'||!student||student.length>100)continue;
      const task={classId:cls._id,className:cls.name||'未命名班級',entryId:snap.id,date:entry.date,student,type:'makeup'};
      if(activeAbsence(entry,task))candidates.push(task);
    }
  }
  const rows=await Promise.all(candidates.map(async task=>{
    const id=await recordId(task.entryId,task.student);
    const row=tracked.get(id);
    const matches=row?.entryId===task.entryId&&row.date===task.date&&row.student===task.student;
    return {...task,key:'makeup:'+id,id,
      actionDate:matches?row.makeupDate:'',actionTime:matches?row.makeupTime:'',
      proofKind:matches?row.proofKind:'',closed:matches&&row.status==='closed'};
  }));
  const visible=new Set(rows.map(task=>task.id));
  // A later attendance correction can remove a pending item, but doesn't erase completed history.
  for(const [id,row] of tracked){
    if(visible.has(id)||row.status!=='closed')continue;
    rows.push({key:'makeup:'+id,id,type:'makeup',classId:cls._id,className:cls.name||'未命名班級',
      student:row.student,date:row.date,actionDate:row.makeupDate,actionTime:row.makeupTime,closed:true,proofKind:row.proofKind});
  }
  return rows;
}
async function writeMakeup({db,task,user,day,time,kind,image,alive}){
  const ref=recordRef(db,task.classId,task.id);
  const source=doc(db,'entries',task.entryId);
  return runTransaction(db,async tx=>{
    const entry=await tx.get(source), previous=await tx.get(ref), launch=await tx.get(launchRef(db));
    const start=launch.exists()?launch.data().startOn:null;
    if(!validDay(start)||task.date<start||!alive()||!entry.exists()||!activeAbsence(entry.data(),task)||task.date>makeupToday())throw issue('STALE');
    const old=previous.exists()?previous.data():null;
    if(old&&(old.entryId!==task.entryId||old.date!==task.date||old.student!==task.student))throw issue('STALE');
    if(old?.status==='closed'){
      if(image)return;
      throw issue('STALE');
    }
    if(image){
      if(old?.status!=='scheduled'||old.makeupDate!==day||old.makeupTime!==time)throw issue('STALE');
      if(!canCompleteMakeup(day,time))throw issue('INPUT','補課時間還沒到，請在實際補完後再上傳。');
      tx.set(proofRef(db,task.classId,task.id),{image});
      tx.update(ref,{status:'closed',proofKind:kind,closedBy:user.id,closedAt:serverTimestamp()});
    }else{
      if((old?.makeupDate||'')!==(task.actionDate||'')||(old?.makeupTime||'')!==(task.actionTime||''))throw issue('STALE');
      tx.set(ref,{entryId:task.entryId,date:task.date,student:task.student,status:'scheduled',makeupDate:day,makeupTime:time,updatedBy:user.id,updatedAt:serverTimestamp()});
    }
  });
}
export function canCompleteMakeup(day,time){
  return validDay(day)&&validTime(time)&&Date.parse(day+'T'+time+':00+08:00')<=Date.now();
}
export async function scheduleMakeup(options){
  const {task,day,time}=options;
  if(!validDay(day)||day<task.date||!validTime(time))throw issue('INPUT','請填寫完整的補課日期和時間，日期不得早於原缺課日。');
  await writeMakeup(options);
}
export async function finishMakeup(options){
  if(!['exam','handout'].includes(options.kind))throw issue('INPUT','請選擇補課考卷或講義。');
  if(!options.task.actionDate||!options.task.actionTime)throw issue('INPUT','請先儲存補課時間。');
  let image;
  try{image=await compressHomeworkPhoto(options.file);}
  catch(e){throw issue('PHOTO',e.message.replaceAll('作業','補課證明'));}
  await writeMakeup({...options,image,day:options.task.actionDate,time:options.task.actionTime});
}
export async function loadMakeupProof(db,task){
  const snap=await getDocFromServer(proofRef(db,task.classId,task.id));
  const image=snap.exists()?snap.data().image:'';
  if(typeof image!=='string'||image.length>250000||!/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(image))throw issue('PHOTO','讀不到補課照片。');
  return image;
}
