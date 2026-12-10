// Only run against a synthetic Firestore project; no production credentials or data.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {initializeTestEnvironment,assertSucceeds,assertFails} = require('@firebase/rules-unit-testing');
const {doc,getDoc,setDoc,updateDoc,serverTimestamp,writeBatch} = require('firebase/firestore');
const day = offset => new Date(Date.now()+(8+24*offset)*3600000).toISOString().slice(0,10);

(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST) throw Error('Use only the Firestore emulator.');
  const env=await initializeTestEnvironment({projectId:'demo-vocab-score-guardrails',
    firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  const id='bhcs00001', cls='class-a', other='class-b';
  const p=env.authenticatedContext('p',{email:'student@example.invalid'}).firestore();
  const admin=env.authenticatedContext('boss',{email:'admin@bhcs.local'}).firestore();
  const user=db=>doc(db,'vm_users',id);
  const score=db=>doc(db,'vm_rank',id);
  const progress=(db,c,d)=>doc(db,'vm_class_progress',c,'days',d,'students',id);
  const today=day(0), yesterday=day(-1), older=day(-2), future=day(1);
  const studied={studyDone:true,quizDone:false,doneIds:['w1']};
  const completed={...studied,quizDone:true,finalPct:0,quizTotal:1,quizCorrect:0};
  const summary=(status,accuracy)=>({status,...(accuracy===undefined?{}:{accuracy}),updatedAt:serverTimestamp()});
  try {
    await env.withSecurityRulesDisabled(async c=>{
      const db=c.firestore();
      await setDoc(doc(db,'vm_settings','class_progress_rollout'),{teacherSummariesOnly:true});
      await setDoc(doc(db,'vm_uids','p'),{role:'student',accountId:id});
      await setDoc(doc(db,'vm_accounts',id),{role:'student',name:'Synthetic',classes:[cls,other]});
    });
    const empty={score:0,daily_progress:{},known:{},sr:{},completed_courses:[],quiz_stats:{},
      achievements:[],joinDate:today,createdAt:Date.now()};
    await assertFails(setDoc(user(p),{...empty,score:40}));
    await assertFails(setDoc(user(p),{...empty,role:'admin'}));
    await assertFails(setDoc(user(p),{...empty,daily_progress:{[cls+'_'+today]:completed}}));
    await assertSucceeds(setDoc(user(p),empty));
    await assertFails(updateDoc(user(p),{role:'admin'}));
    await assertFails(updateDoc(user(p),{joinDate:yesterday}));
    await assertFails(updateDoc(user(p),{score:5001}));
    await assertFails(updateDoc(user(p),{score:10.5}));
    await assertSucceeds(updateDoc(user(p),{score:10,practice:{d:today,pts:10},quiz_stats:{w1:{attempts:1,correct:1}}}));
    await assertSucceeds(updateDoc(user(p),{score:15})); // Grammar.
    await assertSucceeds(updateDoc(user(p),{notebook:['w1'],achievements:['first_word']}));
    await assertFails(updateDoc(user(p),{score:14}));
    const rank={name:'Synthetic',score:15,classes:[cls,other],learned:0,done:0,updatedAt:1};
    await assertSucceeds(setDoc(score(p),rank));
    await assertFails(setDoc(score(p),{...rank,score:16}));

    let days={};
    const save=(c,d,record,status,accuracy,extra={})=>{
      const b=writeBatch(p);
      b.update(user(p),{daily_progress:{...days,[c+'_'+d]:record},classProgressReceipt:{classId:c,day:d},...extra});
      b.set(progress(p,c,d),summary(status,accuracy));
      return b.commit();
    };
    await assertFails(save(cls,older,completed,'completed',0));
    await assertFails(save(cls,future,completed,'completed',0));
    await assertSucceeds(save(cls,yesterday,studied,'studied')); // Midnight rollover or queued save.
    days[cls+'_'+yesterday]=studied;
    await assertSucceeds(save(cls,yesterday,completed,'completed',0,{score:65,known:{w1:true},completed_courses:['c1']}));
    await assertSucceeds(save(cls,yesterday,completed,'completed',0,{score:65,known:{w1:true},completed_courses:['c1']})); // Lost response.
    days[cls+'_'+yesterday]=completed;
    await assertFails(save(cls,yesterday,{...completed,finalPct:100},'completed',100));
    await assertFails(save(cls,yesterday,studied,'studied'));
    await assertSucceeds(save(other,today,studied,'studied'));
    days[other+'_'+today]=studied;
    await assertSucceeds(save(other,today,{...completed,finalPct:100,quizCorrect:1},'completed',100,{score:75}));
    await assert.equal((await getDoc(progress(p,cls,yesterday))).data().accuracy,0);
    await assert.equal((await getDoc(progress(p,other,today))).data().accuracy,100);

    await assertSucceeds(setDoc(user(admin),{score:0})); // Supervisor reset / old schema.
    await assertSucceeds(updateDoc(user(p),{daily_progress:{},known:{},sr:{},completed_courses:[],
      quiz_stats:{},achievements:[],joinDate:today})); // Next login fills missing fields.
    await assertSucceeds(updateDoc(user(p),{score:10,sr:{w1:{level:1,nextDate:future}}})); // Review.
    assert.equal((await getDoc(user(p))).data().score,10);
    console.log('PASS vocab score guardrails: initial shape, score/rank, rollover, confirmed retries, completion immutability, supervisor reset.');
  } finally {
    await env.cleanup();
  }
})().catch(e=>{console.error(e);process.exit(1);});
