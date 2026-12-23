const fs=require('node:fs'),assert=require('node:assert/strict');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,collection,getDoc,getDocs,setDoc,updateDoc,deleteDoc,query,where,orderBy,limit,writeBatch}=require('firebase/firestore');
(async()=>{
  if(!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||''))throw Error('Synthetic localhost emulator only.');
  const env=await initializeTestEnvironment({projectId:'demo-vocab-rank-roster',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  const as=(uid,email=uid+'@example.invalid')=>env.authenticatedContext(uid,{email}).firestore();
  const boss=as('boss','admin@bhcs.local'),a=as('teacherA'),b=as('teacherB'),empty=as('unassigned'),pupil=as('pupil');
  const id='bhcs00001',other='bhcs00002',unranked='bhcs00003',A='class-a',B='class-b';
  const acct=(db,i=id)=>doc(db,'vm_accounts',i), rank=(db,i=id)=>doc(db,'vm_rank',i), cls=(db,c)=>doc(db,'vm_classes',c);
  const rankData={name:'Synthetic',score:7,learned:3,done:1,classes:[A,B],updatedAt:1};
  try{
    await env.withSecurityRulesDisabled(async context=>{
      const db=context.firestore();
      for(const [uid,assignedClasses] of [['teacherA',[A]],['teacherB',[B]],['unassigned',[]]]){
        await setDoc(doc(db,'teachers',uid),{userId:uid});
        await setDoc(acct(db,uid),{role:'admin',assignedClasses});
      }
      await setDoc(doc(db,'vm_uids','pupil'),{accountId:id,role:'student'});
      await setDoc(acct(db),{role:'student',name:'Synthetic',classes:[A,B]});
      await setDoc(acct(db,other),{role:'student',classes:[B]});
      await setDoc(acct(db,unranked),{role:'student',classes:[A]});
      await setDoc(rank(db),rankData);
      await setDoc(rank(db,other),{...rankData,classes:[B]});
      await setDoc(cls(db,A),{id:A});
      await setDoc(cls(db,B),{id:B});
      await setDoc(doc(db,'vm_settings','class_progress_rollout'),{teacherSummariesOnly:true});
    });
    await assertSucceeds(getDoc(rank(a)));
    assert.equal((await assertSucceeds(getDoc(rank(a,unranked)))).exists(),false);
    await assertFails(getDoc(rank(a,other)));
    await assertFails(getDoc(rank(empty)));
    await assertFails(getDocs(collection(a,'vm_rank')));
    await assertFails(getDocs(query(collection(empty,'vm_rank'),orderBy('score','desc'),limit(30))));
    await assertSucceeds(getDocs(query(collection(pupil,'vm_rank'),where('classes','array-contains',A))));
    await assertSucceeds(getDocs(query(collection(pupil,'vm_rank'),orderBy('score','desc'),limit(30))));
    await assertSucceeds(getDocs(collection(boss,'vm_rank')));
    await assertFails(updateDoc(rank(a),{score:8}));
    await assertFails(deleteDoc(rank(a)));
    await assertFails(deleteDoc(rank(a,other)));
    await assertFails(updateDoc(rank(a),{classes:[B]}));
    await assertFails(updateDoc(acct(a),{classes:[B]}));
    await assertFails(updateDoc(cls(a,A),{displayName:'Synthetic edit'}));
    await assertFails(updateDoc(cls(a,B),{displayName:'Synthetic edit'}));
    await assertFails(setDoc(cls(a,'not-assigned'),{id:'not-assigned'}));
    await assertFails(deleteDoc(cls(a,B)));
    await assertSucceeds(setDoc(doc(a,'vm_bundles','courses'),{ver:1,items:{}}));
    await assertSucceeds(updateDoc(cls(boss,A),{displayName:'Synthetic admin edit'}));
    const denied=writeBatch(a);
    denied.update(acct(a),{classes:[B]}); denied.update(rank(a),{classes:[B],score:8});
    await assertFails(denied.commit());
    assert.deepEqual((await getDoc(acct(boss))).data().classes,[A,B]);
    const allowed=writeBatch(a);
    allowed.update(acct(a),{classes:[B]}); allowed.update(rank(a),{classes:[B]});
    await assertSucceeds(allowed.commit());
    assert.deepEqual((await getDoc(rank(boss))).data(),{...rankData,classes:[B]});
    await assertFails(getDoc(rank(a)));
    await assertSucceeds(getDoc(rank(b)));
    await assertSucceeds(updateDoc(acct(a,unranked),{classes:[]}));
    assert.equal((await getDoc(rank(boss,unranked))).exists(),false);
    console.log('Vocab rank roster rules PASS: class-scoped get, no staff listing, atomic roster sync, class admin-only, student boards retained.');
  }finally{await env.cleanup();}
})().catch(e=>{console.error(e);process.exitCode=1});
