const fs=require('node:fs'),assert=require('node:assert/strict');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,collection,getDoc,getDocs,query,where,setDoc,updateDoc,serverTimestamp}=require('firebase/firestore');
(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Use only Firestore Emulator.');
  const env=await initializeTestEnvironment({projectId:'demo-bhcs-cleaning',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  try{
    const as=x=>env.authenticatedContext(x,{email:x+'@bhcs.local'}).firestore();
    const [admin,owner,other,co]=['admin','owner','other','co'].map(as), guest=env.unauthenticatedContext().firestore();
    await env.withSecurityRulesDisabled(async c=>{
      const db=c.firestore();
      for(const id of ['owner','other','co'])await setDoc(doc(db,'teachers',id),{userId:id});
      await setDoc(doc(db,'classes','c1'),{teacherId:'owner',students:['合成學生'],memberIds:['co'],members:[{teacherId:'co',type:'co'}]});
      await setDoc(doc(db,'classes','archived'),{teacherId:'owner',students:['合成學生'],archived:true});
    });
    const task=(db,id='one')=>doc(db,'learningAssignments',id);
    const assigned=(extra={})=>({title:'合成調查',instructions:'',classId:'c1',className:'合成班級',teacherId:'owner',teacherName:'合成老師',student:'合成學生',
      dueDate:'',status:'assigned',createdAt:serverTimestamp(),...extra});
    const submit=(extra={})=>({status:'submitted',report:{performance:'可口頭解釋',difficulty:'',followUp:''},submittedAt:serverTimestamp(),...extra});
    const review=(status,reviewNote)=>({status,reviewNote,reviewedAt:serverTimestamp()});
    await assertFails(setDoc(task(owner),assigned()));
    await assertFails(setDoc(task(admin),assigned({student:'不是該班學生'})));
    await assertFails(setDoc(task(admin),assigned({teacherId:'other'})));
    await assertFails(setDoc(task(admin),assigned({classId:'archived'})));
    await assertSucceeds(setDoc(task(admin),assigned()));
    await assertSucceeds(setDoc(task(admin,'co'),assigned({teacherId:'co',student:''})));
    await assertSucceeds(getDoc(task(owner)));
    await assertSucceeds(getDoc(task(admin)));
    for(const denied of [other,co,guest])await assertFails(getDoc(task(denied)));
    await assertFails(getDocs(collection(owner,'learningAssignments')));
    assert.equal((await assertSucceeds(getDocs(query(collection(owner,'learningAssignments'),where('teacherId','==','owner'))))).size,1);
    await assertFails(getDocs(query(collection(other,'learningAssignments'),where('teacherId','==','owner'))));
    await assertFails(updateDoc(task(other),submit()));
    await assertFails(updateDoc(task(owner),submit({student:'資料被改'})));
    await assertFails(updateDoc(task(owner),submit({report:{performance:'',difficulty:'',followUp:''}})));
    await assertFails(updateDoc(task(admin),review('reviewed','')));
    await assertSucceeds(updateDoc(task(owner),submit()));
    await assertFails(updateDoc(task(owner),review('reviewed','')));
    await assertFails(updateDoc(task(admin),review('returned','')));
    await assertSucceeds(updateDoc(task(admin),review('returned','請補例子')));
    await assertSucceeds(updateDoc(task(owner),submit()));
    await assertSucceeds(updateDoc(task(admin),review('reviewed','')));
    await assertFails(updateDoc(task(owner),submit()));
    const custom=(extra={})=>assigned({kind:'other',classId:'',className:'',student:'',instructions:'確認教室用品\n請回報缺項',...extra});
    await assertFails(setDoc(task(owner,'custom'),custom()));
    await assertFails(setDoc(task(admin,'custom'),custom({instructions:'  \n   '})));
    await assertFails(setDoc(task(admin,'custom'),custom({classId:'c1'})));
    await assertFails(setDoc(task(admin,'custom'),custom({student:'合成學生'})));
    await assertFails(setDoc(task(admin,'custom'),custom({kind:'unchecked'})));
    await assertSucceeds(setDoc(task(admin,'custom'),custom()));
    await assertSucceeds(getDoc(task(owner,'custom')));
    for(const denied of [other,co,guest])await assertFails(getDoc(task(denied,'custom')));
    await assertFails(updateDoc(task(owner,'custom'),submit({kind:'learning'})));
    await assertSucceeds(updateDoc(task(owner,'custom'),submit()));
    await assertSucceeds(updateDoc(task(admin,'custom'),review('reviewed','')));
    console.log('learning assignment rules OK: scope, roster, submit, return, review and immutability');
  }finally{await env.cleanup();}
})().catch(e=>{console.error(e);process.exitCode=1;});
