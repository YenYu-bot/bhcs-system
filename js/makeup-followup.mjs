// Attendance is the source of missed lessons. Registering a date never changes the journal.
import { collection, doc, getDocFromServer, getDocsFromServer, query, runTransaction, serverTimestamp, where } from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js';

const missing = new Set([false, 'absent', 'sick', 'leave']);
export const needsMakeup = value => missing.has(value);
const dateFormat = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Taipei', year:'numeric', month:'2-digit', day:'2-digit'});
const makeupToday = () => dateFormat.format(new Date());
function validDay(day) {
  if(typeof day!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(day))return false;
  const parsed = new Date(day+'T00:00:00Z');
  return !Number.isNaN(parsed.valueOf())&&parsed.toISOString().slice(0,10)===day;
}
const launchRef = db => doc(db,'scheduleConfig','makeupTracking');
const recordRef = (db,c,id) => doc(db,'classes',c,'makeupFollowups',id);
function issue(code,message) { return Object.assign(new Error(message||code),{code}); }
async function recordId(entryId,student) {
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([entryId,student])));
  return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
}
function activeAbsence(entry,task) {
  return !!entry&&entry.classId===task.classId&&entry.date===task.date
    &&Array.isArray(entry.students)&&entry.students.includes(task.student)
    &&Object.hasOwn(entry.attendance||{},task.student)&&needsMakeup(entry.attendance[task.student]);
}
function sameRecord(row,task) {
  return row?.entryId===task.entryId&&row.date===task.date&&row.student===task.student;
}
export async function getMakeupLaunchDate(db) {
  const snap=await getDocFromServer(launchRef(db));
  if(!snap.exists())return null;
  const day=snap.data().startOn;
  if(!validDay(day))throw issue('CONFIG','缺席補課起算日未設定正確。');
  return day<=makeupToday()?day:null;
}
export async function loadMakeupTasks(db,cls,alive,start) {
  const today=makeupToday();
  if(!alive()||!validDay(start)||start>today)return [];
  const [entries,tracking]=await Promise.all([
    getDocsFromServer(query(collection(db,'entries'),where('classId','==',cls._id),where('date','>=',start),where('date','<=',today))),
    getDocsFromServer(collection(db,'classes',cls._id,'makeupFollowups'))
  ]);
  if(!alive())return [];
  const tracked=new Map(tracking.docs.map(x=>[x.id,x.data()]));
  const candidates=[];
  for(const snap of entries.docs) {
    const entry=snap.data();
    if(entry.classId!==cls._id||!validDay(entry.date)||entry.date<start||entry.date>today||!Array.isArray(entry.students))continue;
    for(const student of new Set(entry.students)) {
      if(typeof student!=='string'||!student||student.length>100)continue;
      const task={classId:cls._id,className:cls.name||'未命名班級',entryId:snap.id,date:entry.date,student,type:'makeup'};
      if(activeAbsence(entry,task))candidates.push(task);
    }
  }
  // An attendance correction removes the prompt but doesn't delete any stored registration.
  return (await Promise.all(candidates.map(async task=>{
    const id=await recordId(task.entryId,task.student);
    const row=tracked.get(id);
    if(sameRecord(row,task)&&row.status==='done')return null;
    const day=sameRecord(row,task)&&row.status==='registered'&&validDay(row.makeupDate)?row.makeupDate:'';
    return {...task,key:'makeup:'+id,id,actionDate:day};
  }))).filter(Boolean);
}
export async function saveMakeupDate({db,task,user,day,alive}) {
  if(!validDay(day)||day<task.date)throw issue('INPUT','補課日期不得早於原缺課日，請選有效日期。');
  if(!alive())throw issue('STALE');
  const ref=recordRef(db,task.classId,task.id);
  const source=doc(db,'entries',task.entryId);
  await runTransaction(db,async tx=>{
    const entry=await tx.get(source), previous=await tx.get(ref), launch=await tx.get(launchRef(db));
    const start=launch.exists()?launch.data().startOn:null;
    if(!alive()||!validDay(start)||task.date<start||task.date>makeupToday()
      ||!entry.exists()||!activeAbsence(entry.data(),task))throw issue('STALE');
    const old=previous.exists()?previous.data():null;
    if(old&&(!sameRecord(old,task)||old.status!=='registered'))throw issue('STALE');
    if((old?.makeupDate||'')!==(task.actionDate||''))throw issue('STALE');
    if(old?.makeupDate===day)return;
    tx.set(ref,{entryId:task.entryId,date:task.date,student:task.student,status:'registered',makeupDate:day,updatedBy:user.id,updatedAt:serverTimestamp()});
  });
}
// 老師確認補課上完了；日期和原缺課紀錄都不改，只多記「已完成」
export async function finishMakeup({db,task,user,alive}) {
  if(!task.actionDate||task.actionDate>makeupToday())throw issue('INPUT','還沒到補課日期，不能確認完成。');
  const ref=recordRef(db,task.classId,task.id);
  await runTransaction(db,async tx=>{
    const snap=await tx.get(ref), old=snap.exists()?snap.data():null;
    if(!alive()||!sameRecord(old,task)||old.status!=='registered'||old.makeupDate!==task.actionDate)throw issue('STALE');
    tx.update(ref,{status:'done',doneAt:serverTimestamp(),updatedBy:user.id,updatedAt:serverTimestamp()});
  });
}
