const fs=require('node:fs');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,collection,getDoc,getDocs,setDoc,serverTimestamp,writeBatch,query,where,updateDoc,deleteDoc}=require('firebase/firestore');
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
      const {cls='normal',w=week,d=date,roster=names,patch={},first={},onlyFirst=false,proof=null,second={}}=opts;
      const ref=header(db,cls,w), batch=writeBatch(db);
      batch.set(ref,{week:w,date:d,roster,title:'合成小考',revision:rev,updatedAt:serverTimestamp(),updatedBy:actor,...patch});
      for(let i=0;i<(onlyFirst?1:names.length);i++){
        batch.set(row(ref,i),{position:i,student:names[i],target:75,score:60,absent:false,action:'worksheet',actionDate:'',actionTime:'',done:false,quizDate:d,revision:rev,updatedAt:serverTimestamp(),updatedBy:actor,...(i===0?first:i===1?second:{})});
      }
      if(proof)batch.set(doc(db,'classes',cls,'weeklyQuizzes',w,'results','r0','evidence','v'+rev),proof);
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
    const tutoring={score:0,action:'tutoring',actionDate:date,actionTime:'09:00'};
    const photo={image:'data:image/jpeg;base64,/9j/2Q=='};
    const proof=(db,r)=>doc(db,'classes','normal','weeklyQuizzes',week,'results','r0','evidence','v'+r);
    await assertFails(write(lead,'lead',4,{first:{...tutoring,done:true,proofRevision:4,parentConfirmed:true},proof:photo,onlyFirst:true}));
    await assertSucceeds(write(lead,'lead',4,{first:tutoring}));
    await assertFails(setDoc(proof(lead,5),photo)); // no action+proof write
    await assertFails(write(lead,'lead',5,{first:{...tutoring,done:true,proofRevision:5,parentConfirmed:true},proof:photo,onlyFirst:true}));
    await assertSucceeds(write(lead,'lead',5,{first:{...tutoring,parentConfirmed:true}}));
    await assertFails(write(lead,'lead',6,{first:{...tutoring,parentConfirmed:true,actionTime:'09:01'},onlyFirst:true}));
    await assertFails(write(lead,'lead',6,{first:{...tutoring,parentConfirmed:true,done:true,proofRevision:6},onlyFirst:true}));
    await assertFails(write(lead,'lead',6,{first:{...tutoring,parentConfirmed:true,done:true,proofRevision:6},proof:{image:'not a photo'},onlyFirst:true}));
    await assertSucceeds(write(lead,'lead',6,{first:{...tutoring,actionDate:'2099-01-01'}})); // schedule changes reset
    await assertSucceeds(write(lead,'lead',7,{first:{...tutoring,actionDate:'2099-01-01',parentConfirmed:true}}));
    await assertFails(write(lead,'lead',8,{first:{...tutoring,actionDate:'2099-01-01',parentConfirmed:true,done:true,proofRevision:8},proof:photo,onlyFirst:true}));
    await assertSucceeds(write(lead,'lead',8,{first:tutoring}));
    await assertSucceeds(write(lead,'lead',9,{first:{...tutoring,parentConfirmed:true}}));
    const clsDoc=(db,id='normal')=>doc(db,'classes',id);
    await assertFails(updateDoc(clsDoc(lead),{weeklyQuizExempt:true}));
    await assertFails(updateDoc(clsDoc(co),{dutyExempt:true}));
    await assertFails(updateDoc(clsDoc(lead,'wu'),{name:'改名後會失去豁免'}));
    await assertFails(updateDoc(clsDoc(admin),{weeklyQuizExempt:'true'}));
    await assertSucceeds(updateDoc(clsDoc(admin),{weeklyQuizExempt:true,dutyExempt:false}));
    await assertFails(write(lead,'lead',1,{w:'2026-12-07',d:'2026-12-10',onlyFirst:true}));
    await assertFails(write(other,'other',10,{first:{...tutoring,parentConfirmed:true,done:true,proofRevision:10},proof:photo,onlyFirst:true}));
    await assertSucceeds(write(co,'co',10,{first:{...tutoring,parentConfirmed:true,done:true,proofRevision:10},proof:photo}));
    await assertSucceeds(getDoc(proof(lead,10)));
    await assertSucceeds(getDoc(proof(admin,10)));
    await assertFails(getDoc(proof(other,10)));
    await assertFails(getDoc(proof(expired,10)));
    await assertFails(getDoc(proof(guest,10)));
    await assertFails(getDocs(collection(header(co),'results','r0','evidence')));
    await assertFails(updateDoc(proof(lead,10),photo));
    await assertFails(deleteDoc(proof(admin,10)));
    // Grandfather a pre-rollout completed tutoring row without a proof; don't reset its completed state.
    await env.withSecurityRulesDisabled(async c=>{
      const db=c.firestore();await updateDoc(row(header(db),1),{...tutoring,done:true});
    });
    await assertSucceeds(write(lead,'lead',11,{first:{...tutoring,parentConfirmed:true,done:true,proofRevision:10},second:{...tutoring,done:true}}));
    for(const cls of ['wu','liu','hs','cn','social'])await assertFails(write(lead,'lead',1,{cls,onlyFirst:true}));
    await assertSucceeds(updateDoc(clsDoc(admin),{weeklyQuizExempt:false}));
    await assertSucceeds(write(lead,'lead',1,{w:'2026-12-07',d:'2026-12-10',onlyFirst:true}));
    await assertSucceeds(updateDoc(clsDoc(admin,'cn'),{weeklyQuizExempt:false}));
    await assertFails(write(lead,'lead',1,{cls:'cn',onlyFirst:true}));
    console.log('Weekly quiz rules PASS: 32-student atomic updates, score branches, exact exemptions, scope and guardrails.');
  }finally{await env.cleanup();}
})().catch(e=>{console.error(e);process.exit(1)});
