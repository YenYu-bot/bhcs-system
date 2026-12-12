const fs=require('node:fs');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,collection,getDoc,getDocs,query,where,setDoc,updateDoc,deleteDoc,serverTimestamp,writeBatch}=require('firebase/firestore');
const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date());
const prev=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date(Date.now()-86400000));
const next=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date(Date.now()+86400000));
(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Use only the Firestore emulator.');
  const env=await initializeTestEnvironment({projectId:'demo-bhcs-cleaning',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  try {
    await env.withSecurityRulesDisabled(async c=>{
      const db=c.firestore();
      for(const id of ['owner','co','other','expired'])await setDoc(doc(db,'teachers',id),{userId:id});
      await setDoc(doc(db,'classes','c1'),{teacherId:'owner',students:['合成學生','另一位'],memberIds:['co','expired'],members:[{teacherId:'co',type:'co'},{teacherId:'expired',type:'sub',to:prev}]});
      await setDoc(doc(db,'classes','c2'),{teacherId:'other',students:['合成學生'],memberIds:[]});
      await setDoc(doc(db,'classes','c3'),{teacherId:'owner',students:['合成學生'],archived:true});
    });
    const as=id=>env.authenticatedContext(id,{email:id+'@bhcs.local'}).firestore();
    const [owner,co,other,expired,admin]=['owner','co','other','expired','admin'].map(as),guest=env.unauthenticatedContext().firestore();
    const key=s=>createHash('sha256').update(s).digest('hex');
    const record=(db,n='one')=>doc(db,'homeworkFollowups',key(n));
    const proof=(db,n='one')=>doc(db,'homeworkFollowups',key(n),'evidence','work');
    const row=(changes={})=>({classId:'c1',date:today,student:'合成學生',action:'copy',status:'pending',createdBy:'owner',createdAt:serverTimestamp(),...changes});
    const close=(actor='owner',date=today)=>({status:'closed',closedBy:actor,closedDate:date,closedAt:serverTimestamp()});
    const photo={image:'data:image/jpeg;base64,/9j/2Q=='};
    const finish=(db,n='one',data=close(),evidence=photo)=>{
      const b=writeBatch(db);b.update(record(db,n),data);b.set(proof(db,n),evidence);return b.commit();
    };
    await env.withSecurityRulesDisabled(async c=>{
      const db=c.firestore();
      await setDoc(doc(db,'entries','legacy'),{classId:'c1',date:today,teacherId:'owner'});
      await setDoc(doc(db,'entries','anotherDay'),{classId:'c1',date:prev,teacherId:'owner'});
    });
    await assertSucceeds(setDoc(record(owner,'journal-discard'),row()));
    await assertSucceeds(setDoc(record(owner,'journal-discard-2'),row({student:'另一位'})));
    const discard={status:'voided',voidedFrom:'pending',voidReason:'journalDeleted',voidedJournalId:'legacy',
      voidedBy:'owner',voidedDate:today,voidedAt:serverTimestamp()};
    const removeJournal=(db,id,patch,names)=>{
      const b=writeBatch(db);
      b.delete(doc(db,'entries',id));
      for(const n of names)b.update(record(db,n),patch);
      return b.commit();
    };
    await assertSucceeds(getDocs(query(collection(owner,'homeworkFollowups'),where('classId','==','c1'),where('date','==',today))));
    await assertFails(updateDoc(record(owner,'journal-discard'),discard));
    await assertFails(removeJournal(owner,'anotherDay',{...discard,voidedJournalId:'anotherDay'},['journal-discard']));
    await assertFails(removeJournal(other,'legacy',{...discard,voidedBy:'other'},['journal-discard']));
    assert.equal((await getDoc(doc(owner,'entries','legacy'))).exists(),true);
    assert.equal((await getDoc(record(owner,'journal-discard'))).data().status,'pending');
    await assertSucceeds(removeJournal(owner,'legacy',discard,['journal-discard','journal-discard-2']));
    assert.equal((await getDoc(doc(owner,'entries','legacy'))).exists(),false);
    assert.equal((await getDoc(record(owner,'journal-discard'))).data().voidedJournalId,'legacy');
    await assertFails(setDoc(record(owner,'future'),row({date:next})));
    await assertFails(setDoc(record(owner,'archived'),row({classId:'c3'})));
    await assertFails(setDoc(record(owner,'name'),row({student:'不在名單'})));
    await assertFails(setDoc(record(owner,'action'),row({action:'unknown'})));
    await assertFails(setDoc(record(other,'forged'),row({createdBy:'other'})));
    await assertFails(setDoc(record(expired,'expired'),row({createdBy:'expired'})));
    await assertSucceeds(setDoc(record(owner),row({date:prev})));
    await assertFails(setDoc(record(owner),row()));
    await assertSucceeds(getDoc(record(owner)));
    await assertSucceeds(getDoc(record(co)));
    await assertSucceeds(getDoc(record(admin)));
    await assertFails(getDoc(record(other)));
    await assertFails(getDoc(record(expired)));
    await assertFails(getDoc(record(guest)));
    await assertSucceeds(getDocs(query(collection(owner,'homeworkFollowups'),where('classId','==','c1'))));
    await assertSucceeds(getDocs(query(collection(co,'homeworkFollowups'),where('classId','==','c1'))));
    // Dashboard uses the class equality plus pending filter; it must not widen teacher access.
    const pending=(db,classId)=>query(collection(db,'homeworkFollowups'),where('classId','==',classId),where('status','==','pending'));
    await assertSucceeds(getDocs(pending(owner,'c1')));
    await assertSucceeds(getDocs(pending(co,'c1')));
    await assertFails(getDocs(pending(other,'c1')));
    await assertFails(getDocs(collection(owner,'homeworkFollowups')));
    await assertFails(getDocs(query(collection(owner,'homeworkFollowups'),where('status','==','pending'))));
    await assertSucceeds(getDocs(query(collection(admin,'homeworkFollowups'),where('status','==','pending'))));
    const plan=(actor,day,time,parentConfirmed=false)=>({actionDate:day,actionTime:time,parentConfirmed,planBy:actor,planAt:serverTimestamp()});
    await assertFails(finish(owner)); // valid photo alone no longer closes an unscheduled record
    await assertFails(updateDoc(record(other),plan('other',prev,'13:00')));
    await assertFails(updateDoc(record(owner),plan('co',prev,'13:00')));
    await assertFails(updateDoc(record(owner),plan('owner',prev,'24:00')));
    await assertFails(updateDoc(record(owner),plan('owner',prev,'13:00','已確認')));
    await assertSucceeds(updateDoc(record(owner),plan('owner',next,'13:00',true)));
    await assertFails(finish(owner)); // not yet due
    await assertFails(updateDoc(record(owner),plan('owner',prev,'13:00',true))); // cannot retain stale confirmation
    await assertSucceeds(updateDoc(record(owner),plan('owner',prev,'13:00')));
    await assertFails(finish(owner)); // still pending parent confirmation
    await assertSucceeds(updateDoc(record(owner),plan('owner',prev,'13:00',true)));
    await assertFails(updateDoc(record(owner),close()));
    await assertFails(setDoc(proof(owner),photo));
    await assertFails(finish(owner,'one',close(),{image:'data:image/png;base64,abcd'}));
    await assertFails(finish(owner,'one',close(),{image:'data:image/jpeg;base64,'+'a'.repeat(250000)}));
    await assertFails(finish(owner,'one',close('owner',prev)));
    await assertFails(finish(owner,'one',{...close(),action:'test'}));
    await assertFails(finish(other,'one',close('other')));
    await assertSucceeds(finish(co,'one',close('co')));
    assert.equal((await assertSucceeds(getDoc(record(owner)))).data().status,'closed');
    assert.deepEqual((await assertSucceeds(getDoc(proof(admin)))).data(),photo);
    await assertFails(getDoc(proof(other)));
    await assertFails(getDoc(proof(guest)));
    await assertFails(deleteDoc(record(owner)));
    await assertFails(deleteDoc(proof(admin)));
    await assertFails(setDoc(proof(owner),photo));
    await assertSucceeds(setDoc(record(owner,'two'),row({student:'另一位',action:'test',date:prev})));
    await assertSucceeds(updateDoc(record(admin,'two'),plan('admin',prev,'12:00',true)));
    await assertSucceeds(finish(admin,'two',close('admin'),{image:'data:image/jpeg;base64,/9j/'+'A'.repeat(200000)}));
    const voidPatch=(actor='owner',from='pending',fields={})=>({status:'voided',voidedFrom:from,voidReason:'wrongAction',
      voidedDate:today,voidedAt:serverTimestamp(),voidedBy:actor,...fields});
    const correct=(db,actor,source,replacement,from='pending')=>{
      const batch=writeBatch(db);
      batch.update(record(db,source),voidPatch(actor,from,{replacementId:key(replacement)}));
      batch.set(record(db,replacement),row({date:prev,student:'另一位',action:'copy',createdBy:actor,replaces:key(source)}));
      return batch.commit();
    };
    await assertSucceeds(setDoc(record(owner,'three'),row({date:prev,student:'另一位',action:'test'})));
    await assertFails(updateDoc(record(other,'three'),voidPatch('other')));
    await assertFails(updateDoc(record(expired,'three'),voidPatch('expired')));
    await assertFails(updateDoc(record(co,'three'),voidPatch('owner')));
    await assertFails(updateDoc(record(owner,'three'),voidPatch('owner','pending',{voidReason:'missing'})));
    await assertFails(updateDoc(record(owner,'three'),voidPatch('owner','pending',{student:'學生選錯'})));
    await assertFails(updateDoc(record(owner,'three'),voidPatch('owner','pending',{replacementId:key('missing')})));
    await assertFails(setDoc(record(admin,'adminUnlinked'),row({createdBy:'admin'})));
    await assertFails(correct(other,'other','three','four'));
    await assertSucceeds(correct(co,'co','three','four'));
    await assertFails(correct(co,'co','three','five'));
    let old=(await assertSucceeds(getDoc(record(admin,'three')))).data();
    let replacement=(await assertSucceeds(getDoc(record(admin,'four')))).data();
    assert.equal(old.status,'voided');
    assert.equal(old.voidedBy,'co');
    assert.equal(old.action,'test');
    assert.equal(replacement.status,'pending');
    assert.equal(replacement.replaces,key('three'));
    assert.equal(replacement.action,'copy');
    await assertFails(updateDoc(record(owner,'three'),close()));
    await assertSucceeds(correct(admin,'admin','two','six','closed'));
    old=(await assertSucceeds(getDoc(record(admin,'two')))).data();
    assert.equal(old.voidedFrom,'closed');
    assert.equal((await assertSucceeds(getDoc(proof(admin,'two')))).exists(),true);
    await assertFails(updateDoc(record(owner,'four'),close()));
    await assertSucceeds(updateDoc(record(owner,'four'),voidPatch()));
    console.log('Homework rules: scoped roster, private photos, atomic closure and historical retention PASS.');
  } finally { await env.cleanup(); }
})().catch(e=>{console.error(e);process.exit(1)});
