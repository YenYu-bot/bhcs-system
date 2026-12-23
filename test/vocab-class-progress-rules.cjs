// Additive migration rules and authorization cutover; run only against a synthetic emulator.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const dayOffset=days=>new Date(Date.now()+(8+24*days)*3600000).toISOString().slice(0,10);
const {doc,collection,getDoc,getDocs,query,where,setDoc,updateDoc,deleteDoc,serverTimestamp,writeBatch}=require('firebase/firestore');
(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST) throw Error('Use only the Firestore emulator.');
  const env=await initializeTestEnvironment({projectId:'demo-vocab-class-progress',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  const as=(uid,email)=>env.authenticatedContext(uid,{email}).firestore();
  const boss=as('boss','admin@bhcs.local'), a=as('a','teacher-a@example.invalid'),b=as('b','teacher-b@example.invalid');
  const p=as('p','pupil@example.invalid'),q=as('q','other@example.invalid'),guest=env.unauthenticatedContext().firestore();
  const X='國中-甲班',Y='國中-乙班',D=dayOffset(0),previous=dayOffset(-1),pId='bhcs00001',qId='bhcs00002';
  const progress=(d,c,id=pId,day=D)=>doc(d,'vm_class_progress',c,'days',day,'students',id);
  const dayList=(d,c)=>collection(d,'vm_class_progress',c,'days',D,'students');
  const full=(d,id=pId)=>doc(d,'vm_users',id);
  const flag=d=>doc(d,'vm_settings','class_progress_rollout');
  const summary=(over={})=>({status:'completed',accuracy:0,updatedAt:serverTimestamp(),...over});
  try{
    await env.withSecurityRulesDisabled(async c=>{
      const d=c.firestore();
      for(const [col,id,value] of [
        ['teachers','a',{userId:'bhcst0002'}],['teachers','b',{userId:'bhcst0003'}],
        ['vm_accounts','bhcst0002',{assignedClasses:[X]}],['vm_accounts','bhcst0003',{assignedClasses:[Y]}],
        ['vm_uids','p',{role:'student',accountId:pId}],['vm_uids','q',{role:'student',accountId:qId}],
        ['vm_accounts',pId,{role:'student',classes:[X,Y]}],['vm_accounts',qId,{role:'student',classes:[Y]}],
        ['vm_users',pId,{score:20,daily_progress:{[X+'_'+D]:{quizDone:true,finalPct:0},[Y+'_'+D]:{quizDone:true,finalPct:80}}}],
      ]) await setDoc(doc(d,col,id),value);
    });
    // Missing flag: deployed legacy front-end remains compatible. No migrations are executed by these rules.
    assert.equal((await assertSucceeds(getDoc(flag(p)))).exists(),false);
    await assertSucceeds(getDoc(full(a)));
    await assertFails(setDoc(flag(a),{teacherSummariesOnly:true}));
    await assertFails(setDoc(flag(p),{teacherSummariesOnly:true}));
    await assertFails(getDoc(flag(guest)));
    // Multi-class student can publish only a scalar summary for self in each enrolled class.
    await assertSucceeds(setDoc(progress(p,X),summary()));
    await assertSucceeds(setDoc(progress(p,Y),summary({accuracy:80})));
    await assertFails(setDoc(progress(p,X),summary({accuracy:80}))); // Do not accept the other class's percentage.
    await assertFails(setDoc(progress(p,X,pId,previous),{status:'completed',updatedAt:serverTimestamp()}));
    const days=(await getDoc(full(p))).data().daily_progress;
    const batch=writeBatch(p);
    batch.update(full(p),{daily_progress:{...days,[X+'_'+previous]:{quizDone:true}}});
    batch.set(progress(p,X,pId,previous),{status:'completed',updatedAt:serverTimestamp()});
    await assertSucceeds(batch.commit());
    await assertFails(setDoc(progress(p,X,qId),summary()));
    await assertFails(setDoc(progress(q,X,qId),summary()));
    await assertFails(setDoc(progress(p,X,pId,'not-a-day'),summary()));
    await assertFails(setDoc(progress(p,X),summary({score:20})));
    await assertFails(setDoc(progress(p,X),summary({daily_progress:{[Y+'_'+D]:{quizDone:true}}})));
    await assertFails(setDoc(progress(p,X),summary({accuracy:101})));
    await assertFails(setDoc(progress(p,X),summary({status:'study',accuracy:20})));
    await assertFails(setDoc(progress(p,X),summary({updatedAt:0})));
    await assertFails(setDoc(progress(a,X),summary()));
    await assertFails(deleteDoc(progress(p,X)));
    await assertFails(getDoc(progress(guest,X)));
    await assertFails(getDoc(progress(p,Y,qId)));
    // Cutover in this synthetic project only.
    await assertSucceeds(setDoc(flag(boss),{teacherSummariesOnly:true}));
    await assertFails(getDoc(full(a)));
    const roster=collection(a,'vm_accounts');
    assert.equal((await assertSucceeds(getDocs(query(roster,where('classes','array-contains',X))))).size,1);
    await assertFails(getDocs(roster));
    await assertFails(getDocs(query(roster,where('classes','array-contains',Y))));
    await assertFails(getDoc(doc(a,'vm_accounts',qId)));
    await assertFails(updateDoc(doc(a,'vm_accounts',pId),{classes:[X]}));
    await assertSucceeds(setDoc(doc(a,'vm_class_settings',X),{quizCount:20}));
    await assertFails(getDoc(doc(a,'vm_class_settings',Y)));
    await assertFails(setDoc(doc(a,'vm_class_settings',Y),{quizCount:20}));
    await assertSucceeds(setDoc(doc(a,'vm_daily_plan',X+'_'+D),{wordIds:['w1']}));
    await assertFails(setDoc(doc(a,'vm_daily_plan',Y+'_'+D),{wordIds:['w1']}));

    await assertFails(getDocs(collection(b,'vm_users')));
    await assertFails(updateDoc(full(a),{daily_progress:{}}));
    await assertFails(deleteDoc(full(a)));
    await assertSucceeds(getDoc(full(boss)));
    await assertSucceeds(getDoc(full(p)));
    const afterCut=doc(p,'vm_users',pId), now=(await getDoc(afterCut)).data().daily_progress;
    const oldPage={...now,[X+'_'+D]:{quizDone:true,finalPct:25}};
    const receipt={classId:X,day:D};
    await assertFails(updateDoc(afterCut,{daily_progress:oldPage}));
    await assertFails(updateDoc(afterCut,{daily_progress:oldPage,classProgressReceipt:receipt}));
    assert.equal((await getDoc(afterCut)).data().daily_progress[X+'_'+D].finalPct,0);
    await assertSucceeds(updateDoc(afterCut,{score:25})); // Unrelated progress and settings continue to work.
    function changeWithSummary(data,accuracy){
      const atomic=writeBatch(p);
      atomic.update(afterCut,{daily_progress:data,classProgressReceipt:receipt});
      atomic.set(progress(p,X),summary({accuracy}));
      return atomic.commit();
    }
    await assertFails(changeWithSummary({...oldPage,[Y+'_'+D]:{quizDone:true,finalPct:99}},25));
    await assertFails(changeWithSummary(oldPage,26));
    const [x0,y0]=await Promise.all([getDoc(progress(p,X)),getDoc(progress(p,Y))]);
    assert.equal(x0.data().accuracy,0);assert.equal(y0.data().accuracy,80);
    await assertFails(changeWithSummary(oldPage,25)); // Completed records cannot be revised by the student.
    assert.equal((await getDoc(afterCut)).data().daily_progress[X+'_'+D].finalPct,0);
    assert.equal((await getDoc(progress(p,X))).data().accuracy,0);

    const [x,y]=await Promise.all([assertSucceeds(getDocs(dayList(a,X))),assertSucceeds(getDocs(dayList(b,Y)))]);
    assert.deepEqual(x.docs.map(s=>[s.id,s.data().accuracy]),[[pId,0]]);
    assert.deepEqual(y.docs.map(s=>[s.id,s.data().accuracy]),[[pId,80]]);
    assert.equal((await assertSucceeds(getDoc(progress(a,X,pId,previous)))).data().accuracy,undefined);
    await assertFails(getDoc(progress(a,Y)));
    await assertFails(getDocs(dayList(a,Y)));
    await assertSucceeds(getDocs(dayList(boss,Y)));
    await assertSucceeds(updateDoc(doc(boss,'vm_accounts','bhcst0002'),{assignedClasses:[]}));
    await assertFails(getDocs(dayList(a,X)));
    await assertSucceeds(updateDoc(doc(boss,'vm_accounts',pId),{classes:[Y]}));
    await assertFails(setDoc(progress(p,X),summary()));
    await assertSucceeds(deleteDoc(progress(boss,X)));
    console.log('PASS class progress: distinct class summaries, zero vs unknown, tight schema, staged legacy cutover, independent roles, live reassignment.');
  }finally{await env.cleanup();}
})().catch(e=>{console.error(e);process.exit(1);});
