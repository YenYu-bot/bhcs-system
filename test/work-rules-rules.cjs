// 工作規則的讀寫權限。只在 Firestore 模擬器執行，全部是合成資料。
const fs=require('node:fs'),assert=require('node:assert/strict');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,collection,getDoc,getDocs,setDoc,updateDoc,deleteDoc,runTransaction,query,where,serverTimestamp,Timestamp}=require('firebase/firestore');
(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Use only Firestore Emulator.');
  const env=await initializeTestEnvironment({projectId:'demo-bhcs-cleaning',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  try{
    await env.clearFirestore();
    const as=x=>env.authenticatedContext(x,{email:x+'@bhcs.local'}).firestore();
    const admin=as('admin'),teacher=as('t1'),student=as('stu'),removed=as('gone'),guest=env.unauthenticatedContext().firestore();
    await env.withSecurityRulesDisabled(async c=>{
      await setDoc(doc(c.firestore(),'teachers','t1'),{userId:'t1',name:'合成甲'});await setDoc(doc(c.firestore(),'teachers','t2'),{userId:'t2',name:'合成乙'});
      await setDoc(doc(c.firestore(),'vm_uids','stu'),{accountId:'bhcs00001'});
    });
    const draft=(extra={})=>({label:'合成版',date:'2027-01-01',content:'{"sections":[]}',createdAt:1,updatedAt:1,publishedAt:0,...extra});
    const v=(db,id)=>doc(db,'workRules',id),meta=db=>doc(db,'workRulesMeta','current');
    for(const db of [teacher,student,guest])await assertFails(setDoc(v(db,'a'),draft()));
    for(const bad of [draft({content:''}),draft({date:'一月'}),draft({label:''}),draft({publishedAt:5}),draft({extra:1}),draft({content:'x'.repeat(800001)})])await assertFails(setDoc(v(admin,'a'),bad));
    await assertSucceeds(setDoc(v(admin,'a'),draft()));
    await assertSucceeds(setDoc(v(admin,'b'),draft({label:'合成二版'})));
    // 還沒開放：老師什麼都讀不到
    for(const db of [teacher,student,removed,guest]){await assertFails(getDoc(v(db,'a')));await assertFails(getDocs(collection(db,'workRules')));}
    await assertSucceeds(getDoc(meta(teacher)));
    await assertSucceeds(updateDoc(v(admin,'a'),{content:'{"sections":[1]}',updatedAt:2}));
    const publish=id=>runTransaction(admin,async tx=>{
      await tx.get(meta(admin));await tx.get(v(admin,id));
      tx.set(meta(admin),{versionId:id,label:'合成版',date:'2027-01-01',publishedAt:3,history:[]});tx.update(v(admin,id),{publishedAt:3});
    });
    await assertSucceeds(publish('a'));
    assert.equal((await assertSucceeds(getDoc(v(teacher,'a')))).data().content,'{"sections":[1]}');
    await assertFails(getDoc(v(teacher,'b')));
    await assertFails(getDocs(collection(teacher,'workRules')));
    for(const db of [student,removed,guest]){await assertFails(getDoc(v(db,'a')));await assertFails(getDoc(meta(db)));}
    for(const db of [teacher,student,guest]){await assertFails(setDoc(meta(db),{versionId:'b'}));await assertFails(updateDoc(v(db,'a'),{publishedAt:9}));await assertFails(deleteDoc(v(db,'b')));}
    // 開放過的版本不能改內容、不能刪
    await assertFails(updateDoc(v(admin,'a'),{content:'{"sections":[2]}'}));
    await assertFails(updateDoc(v(admin,'a'),{date:'2027-02-01'}));
    await assertFails(deleteDoc(v(admin,'a')));
    // 看過確認：只能替自己、替目前開放的版本、用伺服器時間；不能改、不能刪
    const t2=as('t2'),read=(db,ver,u)=>doc(db,'workRules',ver,'reads',u),mine=(extra={})=>({versionId:'a',label:'合成版',uid:'t1',userId:'t1',name:'合成甲',at:serverTimestamp(),...extra});
    for(const db of [admin,t2,student,removed,guest])await assertFails(setDoc(read(db,'a','t1'),mine()));
    for(const bad of [{versionId:'b'},{label:'別的版本'},{uid:'t2'},{userId:'t2'},{name:'合成乙'},{at:1},{at:Timestamp.fromMillis(1)},{agree:true}])await assertFails(setDoc(read(teacher,'a','t1'),mine(bad)));
    const {label,...short}=mine();await assertFails(setDoc(read(teacher,'a','t1'),short));
    await assertFails(setDoc(read(teacher,'a','other'),mine()));await assertFails(setDoc(read(teacher,'b','t1'),mine({versionId:'b'})));
    await assertSucceeds(setDoc(read(teacher,'a','t1'),mine()));
    await assertFails(setDoc(read(teacher,'a','t1'),mine()));
    for(const db of [teacher,t2,admin]){await assertFails(updateDoc(read(db,'a','t1'),{at:serverTimestamp()}));await assertFails(deleteDoc(read(db,'a','t1')));}
    const own=(db,u)=>getDocs(query(collection(db,'workRules','a','reads'),where('userId','==',u)));
    assert.equal((await assertSucceeds(own(teacher,'t1'))).size,1);assert.equal((await assertSucceeds(own(t2,'t2'))).size,0);
    await assertFails(own(t2,'t1'));await assertFails(getDoc(read(t2,'a','t1')));
    for(const db of [teacher,t2,student,removed,guest])await assertFails(getDocs(collection(db,'workRules','a','reads')));
    assert.equal((await assertSucceeds(getDocs(collection(admin,'workRules','a','reads')))).size,1);
    await assertSucceeds(publish('b'));
    await assertSucceeds(own(teacher,'t1'));await assertFails(setDoc(read(t2,'a','t2'),mine({uid:'t2',userId:'t2',name:'合成乙'})));   // 舊版紀錄還在，但不能再補
    await assertSucceeds(setDoc(read(t2,'b','t2'),mine({versionId:'b',uid:'t2',userId:'t2',name:'合成乙'})));
    await assertSucceeds(getDoc(v(teacher,'b')));
    await assertFails(getDoc(v(teacher,'a')));
    await assertSucceeds(getDocs(collection(admin,'workRules')));
    await assertSucceeds(updateDoc(meta(admin),{versionId:''}));
    await assertFails(getDoc(v(teacher,'b')));
    await assertSucceeds(publish('a'));   // 可以換回舊版
    await assertSucceeds(setDoc(v(admin,'c'),draft()));
    await assertSucceeds(deleteDoc(v(admin,'c')));
    console.log('work-rules-rules test OK');
  }finally{await env.cleanup();}
})().catch(e=>{console.error(e);process.exit(1);});
