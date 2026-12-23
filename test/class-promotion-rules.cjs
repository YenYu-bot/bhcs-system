const assert = require('node:assert/strict');
const fs = require('node:fs');
const {initializeTestEnvironment,assertFails} = require('@firebase/rules-unit-testing');
const {doc,setDoc,getDoc,runTransaction,collection,getDocs,updateDoc} = require('firebase/firestore');

(async()=>{
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw Error('Firestore Emulator required.');
  const {stageClassPromotion} = await import('../js/class-promotion.mjs');
  const env = await initializeTestEnvironment({projectId:'demo-bhcs-rules',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  const admin=env.authenticatedContext('admin',{email:'admin@bhcs.local'}).firestore();
  const staff=env.authenticatedContext('owner',{email:'owner@bhcs.local'}).firestore();
  const source={teacherId:'owner',students:['甲','乙'],name:'合成原班',createdAt:123,dutyExempt:true,weeklyQuizExempt:true};
  const teacher={userId:'owner',name:'測試老師'};
  const attempt=(db,id)=>runTransaction(db,tx=>stageClassPromotion(tx,{
    sourceRef:doc(db,'classes','promotionSource'), destinationRef:doc(db,'classes',id),
    teacherRef:doc(db,'teachers','owner'),source,teacher,students:['甲','丙'],name:'新班',now:456,active:()=>true
  }));
  try {
    await setDoc(doc(admin,'classes','promotionSource'),source);
    await setDoc(doc(admin,'teachers','owner'),teacher);
    const src=doc(admin,'classes','promotionSource');
    await assertFails(attempt(staff,'teacherDenied'));
    assert.deepEqual((await getDoc(src)).data(),source);
    assert.equal((await getDoc(doc(admin,'classes','teacherDenied'))).exists(),false);
    await setDoc(doc(admin,'classes','taken'),{name:'另一班'});
    await assert.rejects(attempt(admin,'taken'),/PROMOTE_STALE/);
    assert.deepEqual((await getDoc(doc(admin,'classes','taken'))).data(),{name:'另一班'});
    await updateDoc(doc(admin,'teachers','owner'),{userId:'changed'});
    await assert.rejects(attempt(admin,'changed'),/PROMOTE_TEACHER/);
    await setDoc(doc(admin,'teachers','owner'),teacher);
    await updateDoc(src,{students:['加入']});
    await assert.rejects(attempt(admin,'stale'),/PROMOTE_STALE/);
    assert.deepEqual((await getDoc(src)).data(),{...source,students:['加入']});
    await setDoc(src,source);
    const concurrent=await Promise.allSettled([attempt(admin,'newA'),attempt(admin,'newB')]);
    assert.equal(concurrent.filter(r=>r.status==='fulfilled').length,1);
    assert.match(concurrent.find(r=>r.status==='rejected').reason.message,/PROMOTE_STALE/);
    const created=(await getDocs(collection(admin,'classes'))).docs.filter(d=>d.data().promotedFrom==='promotionSource');
    assert.equal(created.length,1);
    assert.deepEqual(created[0].data().students,['甲','丙']);
    // Exemptions belong to the archived class, not to an unrelated new class.
    assert.equal(Object.hasOwn(created[0].data(),'dutyExempt'),false);
    assert.equal(Object.hasOwn(created[0].data(),'weeklyQuizExempt'),false);
    assert.deepEqual((await getDoc(src)).data(),{...source,archived:true,archivedAt:456,archivedNote:'升班至 新班'});
    console.log('class-promotion-rules: no partial write on denial, stale roster/teacher and collision rejected, concurrent promotions created one successor');
  }finally{await env.cleanup();}
})().catch(e=>{console.error(e);process.exitCode=1;});
