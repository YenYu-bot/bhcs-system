const assert=require('node:assert/strict'),fs=require('node:fs');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,collection,getDoc,getDocs,query,where,setDoc,updateDoc,deleteDoc,serverTimestamp,writeBatch}=require('firebase/firestore');
const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date(Date.now()-86400000));
const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date());
const before=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date(Date.now()-172800000));
const tomorrow=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date(Date.now()+86400000));
(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Use only the Firestore Emulator.');
  const env=await initializeTestEnvironment({projectId:'demo-bhcs-cleaning',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  const as=id=>env.authenticatedContext(id,{email:id+'@bhcs.local'}).firestore();
  const [owner,co,other,admin,expired]=['owner','co','other','admin','expired'].map(as);
  const guest=env.unauthenticatedContext().firestore();
  const path=(db,k='a')=>doc(db,'classes','c1','makeupFollowups',k.repeat(64));
  const evidence=(db,k='a')=>doc(db,'classes','c1','makeupFollowups',k.repeat(64),'evidence','work');
  const source=db=>doc(db,'entries','lesson1');
  const schedule=(changes={})=>({entryId:'lesson1',date:day,student:'合成缺席',makeupDate:day,makeupTime:'12:00',
    status:'scheduled',updatedBy:'owner',updatedAt:serverTimestamp(),...changes});
  const proof={image:'data:image/jpeg;base64,/9j/2Q=='};
  const done=(actor='owner',kind='exam')=>({status:'closed',proofKind:kind,closedBy:actor,closedAt:serverTimestamp()});
  const finish=(db,key='a',data=done(),file=proof)=>{
    const b=writeBatch(db);b.update(path(db,key),data);b.set(evidence(db,key),file);return b.commit();
  };
  try{
    await env.withSecurityRulesDisabled(async c=>{
      const db=c.firestore();
      for(const id of ['owner','co','other','expired'])await setDoc(doc(db,'teachers',id),{userId:id});
      await setDoc(doc(db,'classes','c1'),{teacherId:'owner',students:['合成缺席','合成出席'],memberIds:['co','expired'],
        members:[{teacherId:'co',type:'co'},{teacherId:'expired',type:'sub',to:day}]});
      await setDoc(source(db),{teacherId:'owner',classId:'c1',date:day,students:['合成缺席','合成出席'],
        attendance:{合成缺席:'sick',合成出席:'present'}});
      await setDoc(doc(db,'entries','old'),{teacherId:'owner',classId:'c1',date:before,students:['合成缺席'],attendance:{合成缺席:'absent'}});
    });
    const conf=db=>doc(db,'scheduleConfig','makeupTracking');
    await assertFails(setDoc(path(owner),schedule())); // not launched
    await assertFails(setDoc(conf(owner),{startOn:today}));
    await assertFails(setDoc(conf(admin),{startOn:tomorrow}));
    await assertSucceeds(setDoc(conf(admin),{startOn:today}));
    await assertFails(setDoc(conf(admin),{startOn:day}));
    await assertFails(deleteDoc(conf(admin)));
    await assertFails(setDoc(path(owner),schedule())); // old absence, even when today's config exists
    // Pretend the one-time launch took place yesterday for the rest of this fixture.
    await env.withSecurityRulesDisabled(c=>setDoc(conf(c.firestore()),{startOn:day}));
    await assertSucceeds(getDocs(query(collection(owner,'entries'),where('classId','==','c1'),where('date','>=',day),where('date','<=',today))));
    await assertFails(setDoc(path(owner,'d'),schedule({entryId:'old',date:before})));
    await assertFails(setDoc(path(owner),schedule({student:'合成出席'})));
    await assertFails(setDoc(path(owner),schedule({makeupTime:'25:00'})));
    await assertFails(setDoc(path(other),schedule({updatedBy:'other'})));
    await assertFails(setDoc(path(expired),schedule({updatedBy:'expired'})));
    await assertSucceeds(setDoc(path(owner),schedule()));
    await assertSucceeds(getDoc(path(co)));
    await assertSucceeds(getDocs(collection(co,'classes','c1','makeupFollowups')));
    await assertSucceeds(getDoc(path(admin)));
    await assertFails(getDocs(collection(other,'classes','c1','makeupFollowups')));
    await assertFails(getDoc(path(guest)));
    await assertFails(updateDoc(path(owner),done()));
    await assertFails(setDoc(evidence(owner),proof));
    await assertFails(finish(owner,'a',done(),{image:'data:image/png;base64,aabb'}));
    await assertFails(finish(owner,'a',done('owner','unknown')));
    await assertSucceeds(setDoc(path(owner,'b'),schedule({makeupDate:tomorrow})));
    await assertFails(finish(owner,'b'));
    await assertSucceeds(updateDoc(path(owner),{makeupTime:'09:30',updatedAt:serverTimestamp()}));
    await assertSucceeds(finish(co,'a',done('co','handout')));
    await assertSucceeds(getDoc(evidence(owner)));
    await assertSucceeds(getDoc(evidence(admin)));
    await assertFails(getDoc(evidence(other)));
    await assertFails(deleteDoc(path(owner)));
    await assertFails(deleteDoc(evidence(owner)));
    await assertFails(setDoc(path(owner),schedule()));
    assert.equal((await getDoc(source(owner))).data().attendance.合成缺席,'sick');
    await assertSucceeds(setDoc(path(owner,'c'),schedule()));
    await env.withSecurityRulesDisabled(c=>updateDoc(source(c.firestore()),{'attendance.合成缺席':'present'}));
    await assertFails(finish(owner,'c'));
    console.log('makeup rules OK: scope, source attendance, time, atomic proof, no destructive edits');
  }finally{await env.cleanup();}
})().catch(e=>{console.error(e);process.exitCode=1;});
