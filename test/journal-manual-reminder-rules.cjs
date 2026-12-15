const fs=require('node:fs');
const assert=require('node:assert/strict');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,collection,setDoc,getDoc,getDocs,deleteDoc,serverTimestamp,Timestamp}=require('firebase/firestore');
(async()=>{
 if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Emulator only');
 const env=await initializeTestEnvironment({projectId:'demo-bhcs-rules',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
 const fixture=id=>env.authenticatedContext(id,{email:id+'@bhcs.local'}).firestore();
 const [admin,owner,other]=['admin','owner','other'].map(fixture), anon=env.unauthenticatedContext().firestore();
 const iso=n=>new Date(Date.now()+8*3600000+n*86400000).toISOString().slice(0,10);
 const ref=(db,teacher,day,id)=>doc(db,'journalFilingReminders',teacher,'items',day+'_'+id);
 const row=(day,classId='a')=>({day,classId,at:serverTimestamp()});
 try{
   await env.withSecurityRulesDisabled(async c=>{
     for(const id of ['owner','other'])await setDoc(doc(c.firestore(),'teachers',id),{userId:id});
     await setDoc(doc(c.firestore(),'classes','a'),{teacherId:'owner',name:'合成班'});
     await setDoc(doc(c.firestore(),'classes','closed'),{teacherId:'owner',name:'合成封存班',archived:true});
   });
   for(const day of [iso(0),iso(-2)]){
     await assertSucceeds(setDoc(ref(admin,'owner',day,'a'),row(day)));
     const record=(await assertSucceeds(getDoc(ref(owner,'owner',day,'a')))).data();
     assert.deepEqual(Object.keys(record).sort(),['at','classId','day']);
     await assertFails(getDoc(ref(other,'owner',day,'a')));
     await assertFails(getDoc(ref(anon,'owner',day,'a')));
     await assertFails(setDoc(ref(admin,'owner',day,'a'),row(day)));
     await assertFails(deleteDoc(ref(owner,'owner',day,'a')));
   }
   await assertSucceeds(getDocs(collection(owner,'journalFilingReminders','owner','items')));
   await assertFails(getDocs(collection(other,'journalFilingReminders','owner','items')));
   await assertFails(setDoc(ref(owner,'owner',iso(-3),'a'),row(iso(-3))));
   await assertFails(setDoc(ref(admin,'other',iso(-3),'a'),row(iso(-3))));
   await assertFails(setDoc(ref(admin,'owner',iso(1),'a'),row(iso(1))));
   await assertFails(setDoc(ref(admin,'owner',iso(0),'closed'),row(iso(0),'closed')));
   await assertFails(setDoc(ref(admin,'owner',iso(-3),'a'),{...row(iso(-3)),student:'不應寫入'}));
   await assertFails(setDoc(ref(admin,'owner',iso(-3),'a'),{...row(iso(-3)),at:Timestamp.fromMillis(12345)}));
   console.log('journal-manual-reminder-rules: historical and today, private owner/administrator, cooldown and metadata only');
 }finally{await env.cleanup();}
})().catch(e=>{console.error(e);process.exit(1);});
