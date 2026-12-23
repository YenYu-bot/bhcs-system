'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ui = fs.readFileSync(path.join(__dirname,'../js/contacts.js'),'utf8');
const gas = fs.readFileSync(path.join(__dirname,'../gas/Code.gs'),'utf8');
const take = (source,a,b) => {
  const i=source.indexOf(a), j=source.indexOf(b,i+1);
  assert(i>=0 && j>i, a);
  return source.slice(i,j);
};
const ct = new Function(`function todayISO(){return '2027-01-12';}
${take(ui,'const CT_COUNT_NOANSWER','// 學生姓名')}
${take(ui,'const CT_CYCLE_START_DAY','let ctTeacherMonth')}
${take(ui,'function ctMergePairStarts','// 合併一組')}
return {ctAllocatePeriod,ctDoneIn,ctPairStartPatch,ctPeriodBounds,ctMergePairStarts};`)();
const gasDone = new Function(`var CT_COUNT_NOANSWER = false, CT_CYCLE_START_DAY=11; function pad2_(n){return String(n).padStart(2,'0');}
${take(gas,'function ctPeriodOf_', 'function daysBetween_')}
${take(gas,'function contactDoneForPeriod_', 'function contactSummary_')}
return contactDoneForPeriod_;`)();
const row = (date, added={}) => ({date,teacherId:'t1',studentId:'s1',method:'phone',...added});
const assign = (date, list=[], s={}, more={}) => ct.ctAllocatePeriod(row(date,more),list,s);
const done = (month,rows) => ct.ctDoneIn(rows,...ct.ctPeriodBounds(month));
assert.equal(assign('2026-12-10'),'2026-11');
assert.equal(assign('2026-12-11'),'2026-11');
const novemberLate = row('2026-12-11',{creditPeriod:'2026-11'});
assert.equal(done('2026-11',[novemberLate]),true);
assert.equal(done('2026-12',[novemberLate]),false);
assert.equal(assign('2026-12-11',[novemberLate]),'2026-11');
assert.equal(done('2026-12',[novemberLate,row('2026-12-11')]),false);
assert.equal(assign('2026-12-12',[novemberLate]),'2026-12');
assert.equal(done('2026-12',[novemberLate,row('2026-12-12')]),true);
assert.equal(assign('2027-01-11',[novemberLate]),'2026-12');
assert.equal(assign('2027-01-11',[]),'2026-11');
assert.equal(assign('2026-12-11',[row('2026-12-10',{method:'noanswer'})]),'2026-11');
assert.equal(assign('2026-12-11',[],{}, {method:'noanswer'}),'2026-12');
assert.equal(done('2026-11',[row('2026-12-11',{method:'noanswer',creditPeriod:'2026-11'})]),false);
assert.equal(assign('2026-12-11',[row('2026-12-10',{teacherId:'t2'})]),'2026-11');
assert.equal(assign('2026-12-11',[],{contactPairStarts:{t1:'2026-12'}}),'2026-12');
assert.deepEqual(ct.ctPairStartPatch({teacherIds:['t2']},['t1','t2'],'2026-12-12'),{t1:'2026-12'});
const december={from:'2026-12-11',to:'2027-01-10'};
const reported={}; gasDone([novemberLate,row('2026-12-11')],december,'2026-12-12',reported);
assert.deepEqual(reported,{});
gasDone([novemberLate,row('2026-12-12')],december,'2026-12-12',reported);
assert.deepEqual(reported,{'t1|s1':true});
async function saveScenario({date='2026-12-11',method='phone',found=true,online=true,original=null,remote=[]}={}) {
  const window={}, saved=[], toasts=[], reads=[];
  const inputs={ctfStudentId:'s1',ctfDate:date,ctfContent:'合成內容',ctfMethod:method,ctfContactId:original?._id};
  const document={getElementById:k=>({value:inputs[k]||'',checked:false})};
  const currentUser={id:'t1',name:'合成老師'};
  const pair={_id:'s1',teacherIds:['t1']};
  const globals={
    window,document,currentUser,ctStudents:[pair],ctContacts:original?[original]:[],db:{},todayISO:()=> '2026-12-12',
    ctPeriodYm:d=>d.slice(0,7),ctMonthLabel:p=>p,CT_FIRST_REQUIRED_PERIOD:'2026-11',
    ctCounts:c=>c.method!=='noanswer',ctAllocatePeriod:ct.ctAllocatePeriod,
    addDoc:async(_,r)=>saved.push(r),updateDoc:async(_,r)=>saved.push(r),collection:()=>({}),doc:()=>({}),query:()=>({}),where:()=>({}),
    showLoading:()=>{},hideLoading:()=>{},showToast:t=>toasts.push(t),
    ctCloseForm:()=>{},ctReload:async()=>{},authErrMsg:String,console:{error(){}},
    getDocsFromServer:async()=>{reads.push('contacts');if(!online) throw new Error('offline');return {docs:remote.map(r=>({id:r._id,data:()=>r}))};},
    getDocFromServer:async()=>{reads.push('pair');return {exists:()=>found,data:()=>pair};}
  };
  new Function(...Object.keys(globals),take(ui,'let ctSavingContact','window.ctDeleteContact'))(...Object.values(globals));
  await window.ctSaveContact();
  return {saved,toasts,reads};
}
async function checkRosterMerge() {
  const kept={_id:'s1',teacherIds:['t2'],sourceClasses:['A','B'],createdAt:Date.parse('2026-10-01T08:00:00+08:00')};
  const duplicate={_id:'duplicate',teacherIds:['t1'],contactPairStarts:{t1:'2026-12'}};
  const ops=[];
  const merge=new Function('ctMergePairStarts','db','doc','updateDoc','getDocs','query','collection','where','deleteDoc',
    take(ui,'async function ctMergeGroup','window.ctMergeDuplicates')+'return ctMergeGroup;')(
    ct.ctMergePairStarts,{},(_,coll,id)=>[coll,id],async(ref,patch)=>ops.push([ref,patch]),async()=>({docs:[{id:'log1'}]}),
    ()=>({}),()=>({}),()=>({}),async(ref)=>ops.push([ref,'delete']));
  await merge([duplicate,kept]);
  const [ref,patch]=ops[0];
  assert.deepEqual(ref,['ctStudents','s1']);
  assert.equal(patch.contactPairStarts.t1,'2026-12');
  assert.equal(assign('2026-12-12',[],{...kept,...patch}),'2026-12');
  assert.deepEqual(ops[1],[['contacts','log1'],{studentId:'s1'}]);
  ops.length=0;
  await assert.rejects(()=>merge([kept,duplicate,{...duplicate,_id:'other',contactPairStarts:{t1:'2026-11'}}]),/不同的配對起始期/);
  assert.equal(ops.length,0,'ambiguous group must not write or delete');
}
(async()=>{
  await checkRosterMerge();
  const {saved}=await saveScenario();
  assert.equal(saved[0].date,'2026-12-11');
  assert.equal(saved[0].creditPeriod,'2026-11');
  assert.equal((await saveScenario({method:'noanswer'})).saved[0].creditPeriod,undefined);
  for (const options of [{date:'2026-12-13'},{found:false},{online:false}]) assert.equal((await saveScenario(options)).saved.length,0);
  const attempt=row('2026-12-11',{_id:'attempt',method:'noanswer'});
  const corrected=await saveScenario({original:attempt,remote:[{...attempt,method:'phone'}]});
  assert.deepEqual(corrected.reads,['contacts','pair']);
  assert.equal(corrected.saved[0].date,'2026-12-11');
  assert.equal(corrected.saved[0].creditPeriod,'2026-11');
  assert.equal(done('2026-11',corrected.saved),true);
  assert.equal(done('2026-12',corrected.saved),false);
  assert.match(corrected.toasts[0],/已存為補做 2026-11/);
  assert.equal((await saveScenario({original:attempt,online:false})).saved.length,0);
  const note=await saveScenario({original:attempt,method:'noanswer'});
  assert.equal(note.saved.length,1);
  assert.deepEqual(note.reads,[]);
  const locked=await saveScenario({original:{...attempt,method:'phone',creditPolicy:1},date:'2026-12-12'});
  assert.equal(locked.saved.length,0);
  console.log('Contact overdue credit test OK');
})().catch(e=>{console.error(e);process.exitCode=1;});
