// Synthetic Firestore emulator only. The feature never writes outside the current class/day summary.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {initializeTestEnvironment,assertSucceeds,assertFails} = require('@firebase/rules-unit-testing');
const {collection,doc,getDoc,getDocs,setDoc,updateDoc,serverTimestamp,writeBatch} = require('firebase/firestore');

(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw Error('Use only the Firestore emulator.');
  const env=await initializeTestEnvironment({projectId:'demo-vocab-wrong-words',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  const day=(offset=0)=>new Date(Date.now()+(8+offset*24)*3600000).toISOString().slice(0,10);
  const today=day(), past=day(-2), a='class-a', b='class-b', id='bhcs00001';
  const as=(uid,email)=>env.authenticatedContext(uid,{email}).firestore();
  const student=as('pupil','pupil@example.invalid'), peer=as('peer','peer@example.invalid');
  const teacherA=as('a','teacher-a@example.invalid'), teacherB=as('b','teacher-b@example.invalid');
  const boss=as('boss','admin@bhcs.local');
  const flag=db=>doc(db,'vm_settings','class_progress_rollout');
  const studentDoc=db=>doc(db,'vm_users',id);
  const summary=(db,c,d=today)=>doc(db,'vm_class_progress',c,'days',d,'students',id);
  const done=(over={})=>({status:'completed',accuracy:60,updatedAt:serverTimestamp(),...over});
  const progress=wrongWords=>({studyDone:true,quizDone:true,finalPct:60,wrongWords});
  try {
    await env.withSecurityRulesDisabled(async context=>{
      const db=context.firestore();
      await Promise.all([
        setDoc(doc(db,'teachers','a'),{userId:'bhcst0002'}),
        setDoc(doc(db,'teachers','b'),{userId:'bhcst0003'}),
        setDoc(doc(db,'vm_accounts','bhcst0002'),{assignedClasses:[a]}),
        setDoc(doc(db,'vm_accounts','bhcst0003'),{assignedClasses:[b]}),
        setDoc(doc(db,'vm_uids','pupil'),{role:'student',accountId:id}),
        setDoc(doc(db,'vm_uids','peer'),{role:'student',accountId:'bhcs00002'}),
        setDoc(doc(db,'vm_accounts',id),{role:'student',classes:[a,b]}),
        setDoc(doc(db,'vm_accounts','bhcs00002'),{role:'student',classes:[a]}),
        setDoc(studentDoc(db),{score:0,daily_progress:{[a+'_'+past]:progress(['w0'])}})
      ]);
    });
    let days={[a+'_'+past]:progress(['w0'])};
    function save(c,record,value,d=today){
      const batch=writeBatch(student);
      batch.update(studentDoc(student),{daily_progress:{...days,[c+'_'+d]:record},classProgressReceipt:{classId:c,day:d}});
      batch.set(summary(student,c,d),value);
      return batch.commit();
    }
    await assertSucceeds(setDoc(flag(boss),{teacherSummariesOnly:true}));
    await assertFails(save(a,progress(['w7']),done({wrongIds:['w7']})));
    // Older clients save unchanged when the switch is absent, and do not manufacture zero errors.
    await assertSucceeds(save(a,progress(['w7']),done()));
    days[a+'_'+today]=progress(['w7']);
    assert.equal((await getDoc(summary(teacherA,a))).data().wrongIds,undefined);
    await assertFails(updateDoc(flag(teacherA),{writeClassWrongIds:true}));
    await assertFails(updateDoc(flag(student),{writeClassWrongIds:true}));
    await assertSucceeds(updateDoc(flag(boss),{teacherSummariesOnly:false,writeClassWrongIds:true}));
    await assertFails(setDoc(summary(student,a),done({wrongIds:['w7']})));
    await assertSucceeds(updateDoc(flag(boss),{teacherSummariesOnly:true}));
    // Field must be a bounded valid list exactly equal to the source; no unscoped/student data.
    await assertFails(save(b,progress(['w8']),done({wrongIds:['w9']})));
    await assertFails(save(b,progress(['w8']),done({wrongIds:[]})));
    await assertFails(save(b,progress(['w8','w8']),done({wrongIds:['w8','w8']})));
    await assertFails(save(b,progress(['w8 w9']),done({wrongIds:['w8 w9']})));
    await assertFails(save(b,progress([8]),done({wrongIds:[8]})));
    const oversize=Array.from({length:51},(_,i)=>'w'+i);
    await assertFails(save(b,progress(oversize),done({wrongIds:oversize})));
    await assertFails(save(b,{studyDone:true,quizDone:false},done({status:'studied',wrongIds:[]})));
    await assertFails(setDoc(summary(student,a,past),done({wrongIds:['w0']})));
    await assertFails(setDoc(summary(boss,a),done({wrongIds:['unrelated']})));
    await assertSucceeds(save(b,progress([]),done({wrongIds:[]})));
    days[b+'_'+today]=progress([]);
    await assertSucceeds(setDoc(summary(student,a),done({wrongIds:['w7']}))); // Existing matching same-day completion.
    assert.deepEqual((await assertSucceeds(getDocs(collection(teacherA,'vm_class_progress',a,'days',today,'students')))).docs.map(d=>d.data().wrongIds),[['w7']]);
    assert.deepEqual((await assertSucceeds(getDoc(summary(teacherB,b)))).data().wrongIds,[]);
    await assertFails(getDoc(summary(teacherA,b)));
    await assertFails(getDocs(collection(teacherB,'vm_class_progress',a,'days',today,'students')));
    await assertFails(getDoc(summary(peer,a)));
    await assertFails(getDoc(studentDoc(teacherA)));
    await assertFails(setDoc(summary(teacherA,a),done({wrongIds:['w7']})));
    await assertSucceeds(updateDoc(flag(boss),{writeClassWrongIds:false}));
    await assertFails(setDoc(summary(student,a),done({wrongIds:['w7']})));
    console.log('PASS VocabMaster wrong-word evidence: exact source, explicit rollout, optional empty evidence, legacy writes, access scope.');
  } finally {
    await env.cleanup();
  }
})().catch(e=>{console.error(e);process.exit(1);});
