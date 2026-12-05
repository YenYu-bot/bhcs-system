const fs=require('node:fs');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,collection,getDoc,getDocs,setDoc,serverTimestamp,writeBatch,query,where}=require('firebase/firestore');
(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Use only the Firestore emulator.');
  const env=await initializeTestEnvironment({projectId:'demo-bhcs-cleaning',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  const context=(uid,email=uid+'@bhcs.local')=>env.authenticatedContext(uid,{email}).firestore();
  const lead=context('lead'),co=context('co'),other=context('other'),admin=context('admin'),expired=context('expired');
  const guest=env.unauthenticatedContext().firestore(), names=Array.from({length:32},(_,i)=>'合成生'+(i+1));
  const week='2026-11-30',date='2026-12-04';
  const header=(d,id='normal',w=week)=>doc(d,'classes',id,'weeklyQuizzes',w);
  const row=(d,p=0)=>doc(d,'results','r'+p);
  try {
    await env.withSecurityRulesDisabled(async c=>{
      const db=c.firestore();
      for(const uid of ['lead','co','other','expired']) await setDoc(doc(db,'teachers',uid),{userId:uid});
      for(const [id,name,subject] of [['normal','巫老師數學'],['wu','　巫老師 '],['liu','劉老師'],['hs','薛老師'],['cn','國文班'],['social','合成甲班','社　會']]){
        await setDoc(doc(db,'classes',id),{name,...(subject?{subject}:{}),teacherId:'lead',students:names,memberIds:['co','expired'],members:[{teacherId:'co',type:'co'},{teacherId:'expired',type:'sub',to:'2026-11-30'}]});
      }
    });
    function write(db,actor,rev=1,opts={}) {
      const {cls='normal',w=week,d=date,roster=names,patch={},first={},onlyFirst=false}=opts;
      const ref=header(db,cls,w), batch=writeBatch(db);
      batch.set(ref,{week:w,date:d,roster,title:'合成小考',revision:rev,updatedAt:serverTimestamp(),updatedBy:actor,...patch});
      for(let i=0;i<(onlyFirst?1:names.length);i++){
        batch.set(row(ref,i),{position:i,student:names[i],target:75,score:60,absent:false,action:'worksheet',actionDate:'',actionTime:'',done:false,quizDate:d,revision:rev,updatedAt:serverTimestamp(),updatedBy:actor,...(i===0?first:{})});
      }
      return batch.commit();
    }
    await assertSucceeds(write(lead,'lead'));
    await assertSucceeds(getDoc(header(admin)));
    await assertSucceeds(getDocs(collection(header(co),'results')));
    const followups=db=>query(collection(header(db),'results'),where('action','in',['worksheet','tutoring']));
    await assertSucceeds(getDocs(collection(lead,'classes','normal','weeklyQuizzes')));
    await assertSucceeds(getDocs(followups(co)));
    await assertFails(getDocs(followups(other)));
    await assertFails(getDocs(collection(expired,'classes','normal','weeklyQuizzes')));
    await assertFails(getDocs(collection(header(other),'results')));
    await assertFails(getDoc(row(header(guest))));
    await assertFails(getDoc(header(expired)));
    await assertFails(write(other,'other',2,{onlyFirst:true}));
    await assertFails(write(lead,'lead',2,{onlyFirst:true,first:{score:59.99}}));
    await assertFails(write(lead,'lead',2,{onlyFirst:true,first:{target:76}}));
    await assertFails(write(lead,'lead',2,{onlyFirst:true,first:{target:59,action:''}}));
    await assertFails(write(lead,'lead',2,{onlyFirst:true,first:{score:65,action:''}}));
    await assertFails(write(lead,'lead',2,{onlyFirst:true,first:{score:76,action:'tutoring'}}));
    await assertFails(write(lead,'lead',2,{onlyFirst:true,first:{student:'別班生'}}));
    await assertFails(write(lead,'lead',2,{onlyFirst:true,first:{score:60,absent:true}}));
    await assertFails(write(lead,'lead',2,{onlyFirst:true,roster:names.slice(0,2)}));
    await assertFails(write(lead,'lead',1,{w:'2026-12-01',onlyFirst:true}));
    await assertFails(write(lead,'lead',1,{w:'2026-12-07',d:'2026-12-15',onlyFirst:true}));
    await assertFails(write(lead,'lead',1,{w:'2099-01-05',d:'2099-01-05',onlyFirst:true}));
    await assertFails(write(co,'co',2,{onlyFirst:true,first:{score:59,action:'tutoring',actionTime:'18:30'}}));
    await assertFails(write(co,'co',2,{onlyFirst:true,first:{score:59,action:'tutoring',actionDate:date}}));
    await assertFails(write(co,'co',2,{onlyFirst:true,first:{score:59,action:'tutoring',actionDate:date,actionTime:'24:00'}}));
    await assertFails(write(lead,'lead',2,{onlyFirst:true,first:{actionTime:'18:30'}}));
    await assertSucceeds(write(co,'co',2,{first:{score:59,action:'tutoring',actionDate:date,actionTime:'18:30'}}));
    await assertSucceeds(write(lead,'lead',3,{first:{score:null,absent:true,action:''}}));
    await assertSucceeds(write(lead,'lead',4,{first:{score:0,action:'tutoring',actionDate:'2026-12-04',actionTime:'09:00',done:true}}));
    for(const cls of ['wu','liu','hs','cn','social'])await assertFails(write(lead,'lead',1,{cls,onlyFirst:true}));
    console.log('Weekly quiz rules PASS: 32-student atomic updates, score branches, exact exemptions, scope and guardrails.');
  }finally{await env.cleanup();}
})().catch(e=>{console.error(e);process.exit(1)});
