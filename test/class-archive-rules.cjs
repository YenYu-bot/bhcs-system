const assert=require('node:assert/strict');
const fs=require('node:fs');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,setDoc,updateDoc,deleteDoc,getDoc,deleteField,serverTimestamp}=require('firebase/firestore');

(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Use only the Firestore Emulator.');
  const env=await initializeTestEnvironment({projectId:'demo-bhcs-rules',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  const as=id=>env.authenticatedContext(id,{email:id+'@bhcs.local'}).firestore();
  const [owner,co,other,admin]=['owner','co','other','admin'].map(as);
  const guest=env.unauthenticatedContext().firestore();
  const cls=(db,id='a')=>doc(db,'classes',id);
  const journal=(db,date)=>doc(db,'entries','daily_'+date+'_a');
  const lesson=(actor,date)=>({teacherId:actor,classId:'a',date,students:['合成學生'],notes:'合成原文'});
  const sources=[
    ['classes','a','weeklyQuizzes','2026-12-07'],
    ['classes','a','makeupFollowups','synthetic-record'],
    ['classes','a','classroomDuty','2026-12-14_13:00']
  ];
  try {
    await env.withSecurityRulesDisabled(async c=>{
      const db=c.firestore();
      await Promise.all(['owner','co','other'].map(id=>setDoc(doc(db,'teachers',id),{userId:id})));
      await setDoc(cls(db),{teacherId:'owner',name:'巫老師',students:['合成學生'],memberIds:['co'],members:[{teacherId:'co',type:'co'}]});
      for(const path of sources)await setDoc(doc(db,...path),{synthetic:true});
    });
    await assertSucceeds(setDoc(cls(owner,'ordinary'),{teacherId:'owner',name:'一般班',students:[]}));
    await assertFails(setDoc(cls(owner,'alreadyArchived'),{teacherId:'owner',archived:true}));
    await assertFails(setDoc(cls(owner,'hiddenMetadata'),{teacherId:'owner',archivedAt:1}));
    await assertFails(updateDoc(cls(owner),{archived:true}));
    const remind=(teacherId='owner',at=serverTimestamp())=>({homeworkReminder:{teacherId,at}});
    await assertFails(setDoc(cls(owner,'forged'),{teacherId:'owner',...remind()}));
    await assertFails(updateDoc(cls(owner),remind()));
    await assertFails(updateDoc(cls(co),remind()));
    await assertFails(updateDoc(cls(admin),remind('co')));
    await assertFails(updateDoc(cls(admin),remind('owner',123)));
    await assertSucceeds(updateDoc(cls(admin),remind()));
    await assertFails(updateDoc(cls(admin),remind()));
    await assertFails(updateDoc(cls(owner),{homeworkReminder:deleteField()}));
    const notice=(await assertSucceeds(getDoc(cls(owner)))).data().homeworkReminder;
    assert.equal(notice.teacherId,'owner');
    assert.deepEqual(Object.keys(notice).sort(),['at','teacherId']);

    await assertFails(updateDoc(cls(co),{archivedNote:'不允許代課老師發起封存'}));
    await assertFails(deleteDoc(cls(owner))); // 主帶老師也不能硬刪
    await assertFails(deleteDoc(cls(co)));
    await assertFails(deleteDoc(cls(other)));
    await assertSucceeds(setDoc(journal(owner,'2026-12-14'),lesson('owner','2026-12-14')));
    await assertSucceeds(updateDoc(cls(co),{students:['合成學生','新同學']}));
    await assertSucceeds(updateDoc(cls(admin),{archived:true,archivedAt:42,archivedNote:'結業封存'}));
    await assertFails(updateDoc(cls(owner),{archived:deleteField()}));
    await assertFails(updateDoc(cls(admin),remind()));
    await assertFails(updateDoc(cls(owner),{students:['改不動']}));
    await assertFails(setDoc(journal(owner,'2026-12-15'),lesson('owner','2026-12-15')));
    await assertFails(setDoc(journal(co,'2026-12-15'),lesson('co','2026-12-15')));
    await assertFails(getDoc(journal(guest,'2026-12-14')));
    for(const db of [owner,co,admin]){
      const old=await assertSucceeds(getDoc(journal(db,'2026-12-14')));
      assert.equal(old.data().notes,'合成原文');
      for(const path of sources){
        const item=await assertSucceeds(getDoc(doc(db,...path)));
        assert.equal(item.data().synthetic,true);
      }
    }
    await assertSucceeds(updateDoc(cls(admin),{archived:false,archivedAt:null,archivedNote:null}));
    await assertSucceeds(setDoc(journal(co,'2026-12-15'),lesson('co','2026-12-15')));
    await assertSucceeds(updateDoc(cls(owner),{students:['合成學生']}));
    await assertSucceeds(deleteDoc(cls(admin,'ordinary'))); // 主管保留維護權限；正式介面無日常硬刪入口
    console.log('class-archive-rules: synthetic owner/co-teacher/admin access, historical reads and reversible archive passed');
  } finally {await env.cleanup();}
})().catch(e=>{console.error(e);process.exitCode=1;});
