// 只在合成 Firestore Emulator 模擬次日班級計畫，正式資料不動。
const fs=require('node:fs'),assert=require('node:assert/strict');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,setDoc,getDoc,updateDoc,deleteDoc,deleteField}=require('firebase/firestore');
const day=n=>new Date(Date.now()+(8+24*n)*3600000).toISOString().slice(0,10);
(async()=>{
 if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('emulator required');
 const env=await initializeTestEnvironment({projectId:'demo-bhcs-class-plan',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
 const A='合成甲',B='合成乙',as=(uid,email)=>env.authenticatedContext(uid,{email}).firestore(),t1=as('t1','bhcst0001@bhcs.local'),t2=as('t2','bhcst0002@bhcs.local'),s=as('s1','bhcs00001@stu.bhcs.local'),admin=as('admin','admin@bhcs.local');
 const ref=(d,id=A)=>doc(d,'vm_class_settings',id),seed=fn=>env.withSecurityRulesDisabled(c=>fn(c.firestore()));let allow=0,deny=0;
 const ok=async p=>{await assertSucceeds(p);allow++;},no=async p=>{await assertFails(p);deny++;};
 const base={startDate:day(-3),newWordsPerDay:5,dailyLimit:5,reviewCap:20},current={newWordsPerDay:5,dailyLimit:5};
 const settings=n=>({newWordsPerDay:n,planNewMax:n,dailyLimit:n,planTotal:20,planGrad:'standard',planSpots:null,quizCount:10,upgradeCompletion:80,upgradeAccuracy:90});
 const plan=(n,revision=1,cur=current,when=day(1))=>({revision,current:cur,pending:{effectiveDate:when,settings:settings(n)}});
 try{
  await seed(async d=>{for(const [uid,id,classes] of [['t1','bhcst0001',[A]],['t2','bhcst0002',[B]]]){await setDoc(doc(d,'teachers',uid),{userId:id});await setDoc(doc(d,'vm_accounts',id),{role:'admin',assignedClasses:classes});}await setDoc(doc(d,'vm_uids','s1'),{accountId:'bhcs00001',role:'student'});await setDoc(doc(d,'vm_accounts','bhcs00001'),{role:'student',classes:[A]});await setDoc(doc(d,'vm_settings','class_progress_rollout'),{});await setDoc(ref(d),base);});
  await ok(updateDoc(ref(t1),{reviewCap:21})); // no platform plan: legacy behavior
  await no(updateDoc(ref(t2),{platformPlan:plan(10)})); // even flag off, cannot edit another class's new plan
  await no(updateDoc(ref(s),{platformPlan:plan(10)}));
  await no(updateDoc(ref(t1),{platformPlan:plan(31)}));
  await no(updateDoc(ref(t1),{platformPlan:plan(10,1,{...current,newWordsPerDay:1})}));
  await no(updateDoc(ref(t1),{platformPlan:plan(10,1,current,day(0))}));
  await ok(updateDoc(ref(t1),{platformPlan:plan(10)}));
  await no(updateDoc(ref(t1),{newWordsPerDay:30})); // old open tab can't override top level
  await no(setDoc(ref(t1),base));await no(deleteDoc(ref(admin)));
  await no(updateDoc(ref(admin),{platformPlan:deleteField()}));
  await no(updateDoc(ref(t1),{platformPlan:plan(30,1)}));
  await ok(updateDoc(ref(t1),{platformPlan:plan(30,2)}));
  const read=(await getDoc(ref(s))).data();assert.equal(read.newWordsPerDay,5);assert.equal(read.reviewCap,21);assert.equal(read.platformPlan.pending.settings.newWordsPerDay,30);
  // Simulate the next Taiwan day with a previous pending plan set yesterday.
  await seed(d=>updateDoc(ref(d),{'platformPlan.pending.effectiveDate':day(0),'platformPlan.pending.settings.planTotal':null}));
  const matured={...settings(30),planTotal:null};const {planTotal,...omitted}=matured;
  await no(updateDoc(ref(t1),{platformPlan:plan(1,3,omitted)})); // null must not turn into a missing override
  await no(updateDoc(ref(t1),{platformPlan:plan(1,3,current)}));
  await ok(updateDoc(ref(t1),{platformPlan:plan(1,3,matured)}));
  await ok(setDoc(ref(admin,B),{startDate:day(0),platformPlan:plan(1,1,{})}));
  await no(getDoc(ref(s,B)));
  // Course order has its own revision and does not touch today's plan.
  await seed(async d=>{await setDoc(doc(d,'vm_classes',A),{name:A});await setDoc(doc(d,'vm_classes',B),{name:B});await setDoc(doc(d,'vm_bundles','courses'),{ver:1,items:{a:{classIds:[A]},b:{classIds:[A,B]},c:{classIds:[B]}}});});
  const order=(revision=1,ids=['b','a'],currentIds=null,when=day(1))=>({revision,currentIds,pending:{ids,effectiveDate:when}});
  await no(updateDoc(ref(t2),{platformOrder:order()}));
  await no(updateDoc(ref(s),{platformOrder:order()}));
  await no(updateDoc(ref(t1),{platformOrder:order(1,['a','a'])}));
  await no(updateDoc(ref(t1),{platformOrder:order(1,['missing'])}));
  await no(updateDoc(ref(t1),{platformOrder:order(1,['b','a'],['b','a'])}));
  await no(updateDoc(ref(t1),{platformOrder:order(1,['b','a'],null,day(0))}));
  await no(updateDoc(ref(t1),{platformOrder:order(),reviewCap:99}));
  await no(updateDoc(ref(t1),{platformOrder:null}));
  await ok(updateDoc(ref(t1),{platformOrder:order()}));
  await no(updateDoc(ref(t1),{platformOrder:order()}));
  await no(updateDoc(ref(admin),{platformOrder:deleteField()}));
  await ok(updateDoc(ref(t1),{platformOrder:order(2,['a','b'])}));
  await seed(d=>updateDoc(ref(d),{'platformOrder.pending.effectiveDate':day(0)}));
  await no(updateDoc(ref(t1),{platformOrder:order(3,['b','a'])}));
  await ok(updateDoc(ref(t1),{platformOrder:order(3,['b','a'],['a','b'])}));
  const oldOrder=(await getDoc(ref(t1))).data().platformOrder;
  await ok(updateDoc(ref(t1),{platformPlan:plan(20,4,matured)}));
  assert.deepEqual((await getDoc(ref(t1))).data().platformOrder,oldOrder);
  await no(setDoc(ref(admin),base));await no(deleteDoc(ref(admin)));
  await no(updateDoc(ref(t2),{platformOrder:order(4,['b','a'],['a','b'])}));
  console.log(`PASS class plan and course order ${allow} allowed / ${deny} denied`);
 }finally{await env.cleanup();}
})().catch(e=>{console.error(e);process.exit(1)});
