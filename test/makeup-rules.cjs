const assert=require('node:assert/strict'),fs=require('node:fs');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,collection,getDoc,getDocs,query,where,setDoc,updateDoc,deleteDoc,serverTimestamp}=require('firebase/firestore');
const format=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'});
const day=format.format(new Date(Date.now()-86400000));
const today=format.format(new Date());
const before=format.format(new Date(Date.now()-172800000));
const tomorrow=format.format(new Date(Date.now()+86400000));

(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Use only the Firestore Emulator.');
  const env=await initializeTestEnvironment({projectId:'demo-bhcs-cleaning',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  const as=id=>env.authenticatedContext(id,{email:id+'@bhcs.local'}).firestore();
  const [owner,co,other,admin,expired]=['owner','co','other','admin','expired'].map(as);
  const guest=env.unauthenticatedContext().firestore();
  const path=(db,k='a')=>doc(db,'classes','c1','makeupFollowups',k.repeat(64));
  const source=db=>doc(db,'entries','lesson1');
  const config=db=>doc(db,'scheduleConfig','makeupTracking');
  const registration=(changes={})=>({entryId:'lesson1',date:day,student:'合成缺席',makeupDate:day,
    status:'registered',updatedBy:'owner',updatedAt:serverTimestamp(),...changes});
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
    await assertFails(setDoc(path(owner),registration())); // not launched
    await assertFails(setDoc(config(owner),{startOn:today}));
    await assertFails(setDoc(config(admin),{startOn:tomorrow}));
    await assertSucceeds(setDoc(config(admin),{startOn:today}));
    await assertFails(setDoc(config(admin),{startOn:day}));
    await assertFails(deleteDoc(config(admin)));
    await assertFails(setDoc(path(owner),registration())); // original absence precedes launch
    await env.withSecurityRulesDisabled(c=>setDoc(config(c.firestore()),{startOn:day}));
    await assertSucceeds(getDocs(query(collection(owner,'entries'),where('classId','==','c1'),where('date','>=',day),where('date','<=',today))));
    await assertFails(setDoc(path(owner,'d'),registration({entryId:'old',date:before})));
    await assertFails(setDoc(path(owner),registration({student:'合成出席'})));
    await assertFails(setDoc(path(owner),registration({makeupTime:'12:00'})));
    await assertFails(setDoc(path(owner),registration({makeupDate:before})));
    await assertFails(setDoc(path(owner),registration({makeupDate:'2099-02-30'})));
    await assertFails(setDoc(path(owner),registration({status:'closed'})));
    await assertFails(setDoc(path(other),registration({updatedBy:'other'})));
    await assertFails(setDoc(path(expired),registration({updatedBy:'expired'})));
    await assertFails(setDoc(path(owner),registration({updatedBy:'co'})));
    await assertSucceeds(setDoc(path(owner),registration()));
    await assertSucceeds(getDoc(path(co)));
    await assertSucceeds(getDocs(collection(co,'classes','c1','makeupFollowups')));
    await assertSucceeds(getDoc(path(admin)));
    await assertFails(getDocs(collection(other,'classes','c1','makeupFollowups')));
    await assertFails(getDoc(path(guest)));
    await assertFails(updateDoc(path(owner),{status:'closed',updatedAt:serverTimestamp()}));
    await assertFails(updateDoc(path(owner),{entryId:'old',updatedAt:serverTimestamp()}));
    await assertFails(setDoc(doc(owner,'classes','c1','makeupFollowups','a'.repeat(64),'evidence','work'),{image:'data:image/jpeg;base64,/9j/2Q=='}));
    await assertSucceeds(updateDoc(path(co),{makeupDate:tomorrow,updatedBy:'co',updatedAt:serverTimestamp()}));
    assert.equal((await getDoc(path(owner))).data().makeupDate,tomorrow);
    // 補課日到了，任課老師才能確認完成；確認後不能再改
    const done=(by='owner',more={})=>({status:'done',doneAt:serverTimestamp(),updatedBy:by,updatedAt:serverTimestamp(),...more});
    await assertSucceeds(getDoc(doc(owner,'ruleFeatures','makeup-done')));
    await assertFails(getDoc(doc(guest,'ruleFeatures','makeup-done')));
    await assertFails(updateDoc(path(owner),done())); // 補課日還沒到
    await env.withSecurityRulesDisabled(c=>setDoc(path(c.firestore(),'b'),{entryId:'lesson1',date:day,student:'合成缺席',makeupDate:today,status:'registered',updatedBy:'owner',updatedAt:serverTimestamp()}));
    await assertFails(updateDoc(path(other,'b'),done('other')));
    await assertFails(updateDoc(path(expired,'b'),done('expired')));
    await assertFails(updateDoc(path(owner,'b'),done('co')));
    await assertFails(updateDoc(path(owner,'b'),done('owner',{makeupDate:day})));
    await assertFails(updateDoc(path(owner,'b'),done('owner',{note:'x'})));
    await assertFails(updateDoc(path(owner,'b'),done('owner',{doneAt:new Date(0)})));
    await assertSucceeds(updateDoc(path(owner,'b'),done()));
    await assertFails(updateDoc(path(owner,'b'),{makeupDate:tomorrow,updatedBy:'owner',updatedAt:serverTimestamp()}));
    await assertFails(updateDoc(path(owner,'b'),{status:'registered',updatedBy:'owner',updatedAt:serverTimestamp()}));
    await assertFails(deleteDoc(path(owner,'b')));
    await assertFails(deleteDoc(path(owner)));
    assert.equal((await getDoc(source(owner))).data().attendance.合成缺席,'sick');
    await env.withSecurityRulesDisabled(c=>updateDoc(source(c.firestore()),{'attendance.合成缺席':'present'}));
    await assertFails(updateDoc(path(owner),{makeupDate:today,updatedBy:'owner',updatedAt:serverTimestamp()}));
    console.log('makeup rules OK: class scope, fixed launch, original absence, date only, immutable source');
  }finally{await env.cleanup();}
})().catch(e=>{console.error(e);process.exitCode=1;});
