// 新平台資料契約（2026-12-24）：老師任務 vm_tasks、每日實例 vm_task_runs、任務進度 vm_task_progress、
// 每課獎勵設定 vm_reward_settings（現行版本＋凍結的版本副本）、獎勵帳本 vm_reward_ledger、已確認累計 vm_reward_totals。
// 只接受 Firestore Emulator，資料全是合成的，不會碰到正式的 bhcs-system 專案。
// 執行：firebase emulators:exec --config firebase.cleaning-emulator.json --only firestore "node test/vocab-tasks-rewards-rules.cjs"
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,collection,getDoc,getDocs,setDoc,updateDoc,deleteDoc,query,where,writeBatch,runTransaction,serverTimestamp,increment}=require('firebase/firestore');
const day=offset=>new Date(Date.now()+(8+24*offset)*3600000).toISOString().slice(0,10);   // 台灣日期

let allows=0, denies=0;
const ok=async (p,label)=>{ try{ await assertSucceeds(p); allows++; }catch(e){ throw Error('expected ALLOW: '+label+' — '+e.message); } };
const no=async (p,label)=>{ try{ await assertFails(p); denies++; }catch(e){ throw Error('expected DENY: '+label+' — '+e.message); } };

(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST) throw Error('Use only the Firestore emulator.');
  const env=await initializeTestEnvironment({projectId:'demo-bhcs-vocab-tasks',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  const as=(uid,email)=>env.authenticatedContext(uid,{email}).firestore();
  const A='合成-甲班', B='合成-乙班';
  const admin=as('adminUid','admin@bhcs.local');
  const t1=as('t1Uid','bhcst0001@bhcs.local');       // 甲班老師
  const t2=as('t2Uid','bhcst0002@bhcs.local');       // 乙班老師
  const tE=as('tEUid','bhcst0008@bhcs.local');       // 沒分派班
  const s1=as('uid1','bhcs00001@stu.bhcs.local');    // 甲班
  const s2=as('uid2','bhcs00002@stu.bhcs.local');    // 乙班
  const s3=as('uid3','bhcs00003@stu.bhcs.local');    // 甲班＋乙班
  const s5=as('uid5','bhcs00005@stu.bhcs.local');    // 甲班（指定學生任務）
  const seed=fn=>env.withSecurityRulesDisabled(async c=>fn(c.firestore()));
  const peek=async (col,id)=>{ let v; await seed(async db=>{ const s=await getDoc(doc(db,col,id)); v=s.exists()?s.data():null; }); return v; };
  const today=day(0), d1=day(-1), d2=day(-2), d3=day(-3), tomorrow=day(1);
  try{
    await seed(async db=>{
      await setDoc(doc(db,'teachers','t1Uid'),{userId:'bhcst0001',name:'合成老師一'});
      await setDoc(doc(db,'teachers','t2Uid'),{userId:'bhcst0002',name:'合成老師二'});
      await setDoc(doc(db,'teachers','tEUid'),{userId:'bhcst0008',name:'合成老師未分班'});
      await setDoc(doc(db,'vm_accounts','bhcst0001'),{role:'admin',assignedClasses:[A]});
      await setDoc(doc(db,'vm_accounts','bhcst0002'),{role:'admin',assignedClasses:[B]});
      await setDoc(doc(db,'vm_accounts','bhcst0008'),{role:'admin',assignedClasses:[]});
      for(const [n,classes] of [['1',[A]],['2',[B]],['3',[A,B]],['5',[A]]]){
        await setDoc(doc(db,'vm_uids','uid'+n),{accountId:'bhcs0000'+n,role:'student'});
        await setDoc(doc(db,'vm_accounts','bhcs0000'+n),{role:'student',name:'合成生'+n,classes,uid:'uid'+n});
      }
      await setDoc(doc(db,'vm_bundles','courses'),{ver:1,items:{cA:{name:'甲班課本',classIds:[A]},cB:{name:'乙班課本',classIds:[B]}}});
    });

    // ── 1. 老師任務 vm_tasks ──
    const task=(o={})=>({classId:A,audience:['*'],scope:{type:'unit',courseId:'cA',unitIds:['u1']},lessonId:'L1',dailyCount:10,
      activities:[{id:'listen',count:10},{id:'spell',count:5}],pass:{minAccuracy:80},startDate:d2,dueDate:tomorrow,
      requireCorrection:true,reward:true,rewardVersion:null,repeat:'daily',version:1,createdBy:'bhcst0001',createdAt:serverTimestamp(),updatedAt:serverTimestamp(),...o});
    const T=(db,id)=>doc(db,'vm_tasks',id), RUN=(db,id)=>doc(db,'vm_task_runs',id), P=(db,id)=>doc(db,'vm_task_progress',id);
    // platform-14：實例建立時凍結任務的那一版（spec，含這一天的字）；TK 記住每個任務現在的內容
    const TK={}, reg=(id,t)=>(TK[id]=t,t);
    const specOf=t=>({taskVersion:t.version,scope:t.scope,...(t.lessonId!==undefined?{lessonId:t.lessonId}:{}),dailyCount:t.dailyCount,wordIds:['w1','w2','w3'],
      activities:t.activities,pass:t.pass,requireCorrection:t.requireCorrection,reward:t.reward,rewardVersion:t.rewardVersion});
    const run=(taskId,date,o={})=>({taskId,classId:A,date,dueDate:date,audience:['*'],createdBy:'bhcst0001',createdAt:serverTimestamp(),spec:specOf(TK[taskId]||task()),...o});
    // 建任務：同一批建好整段日期的每日實例（d2、d1、today、tomorrow）
    const createDaily=(db,id,t,dates,ro={})=>{ reg(id,t); const b=writeBatch(db); b.set(T(db,id),t); for(const d of dates) b.set(RUN(db,id+'_'+d),run(id,d,{audience:t.audience,createdBy:t.createdBy,classId:t.classId,...ro})); return b.commit(); };
    await ok(createDaily(t1,'taskDaily1',task(),[d2,d1,today,tomorrow]),'甲班老師建每日任務＋4 天的實例');
    await no(setDoc(T(t2,'taskX0001'),task({createdBy:'bhcst0002'})),'乙班老師替甲班建任務');
    await no(setDoc(T(tE,'taskX0002'),task({createdBy:'bhcst0008'})),'沒分班的老師建任務');
    await no(setDoc(T(s1,'taskX0003'),task({createdBy:'bhcs00001'})),'學生建任務');
    await no(setDoc(T(t1,'taskX0004'),task({scope:{type:'course',courseId:'cB'}})),'任務範圍是別班的課程');
    await no(setDoc(T(t1,'taskX0005'),task({dailyCount:0})),'每日字數 0');
    await no(setDoc(T(t1,'taskX0006'),task({dailyCount:31})),'每日字數 31');
    await no(setDoc(T(t1,'taskX0007'),task({startDate:tomorrow,dueDate:today})),'開始日晚於截止日');
    await no(setDoc(T(t1,'taskX0008'),task({repeat:'weekly'})),'重複方式不是 daily／once');
    await no(setDoc(T(t1,'taskX0009'),(({lessonId,...r})=>r)(task())),'計獎勵但沒有 lessonId');
    await no(setDoc(T(t1,'taskX0010'),task({createdBy:'bhcst0002'})),'建立者寫成別的老師');
    await no(setDoc(T(t1,'taskX0011'),task({activities:[{id:'a',count:1},{id:'b',count:1},{id:'c',count:1},{id:'d',count:51}]})),'第 4 個活動題數 51');
    await no(setDoc(T(t1,'taskX0012'),task({activities:Array.from({length:11},(_,i)=>({id:'a'+i,count:1}))})),'活動 11 個');
    await no(setDoc(T(t1,'task_bad01'),task()),'任務 id 有底線');
    await no(setDoc(T(t1,'taskX0013'),task({audience:['*','bhcs00001']})),'audience 混了整班和指定學生');
    await no(setDoc(T(t1,'taskX0014'),task({scope:{type:'words',courseId:'cA',unitIds:['u1']}})),'指定單字但沒有 wordIds');
    await no(setDoc(T(t1,'taskX0016'),task({scope:{type:'unit',courseId:'cA'}})),'指定單元但沒有 unitIds');
    await no(setDoc(T(t1,'taskX0017'),task({scope:{type:'unit',courseId:'cA',unitIds:[]}})),'unitIds 是空的');
    await no(setDoc(T(t1,'taskX0018'),task({scope:{type:'unit',courseId:'cA',unitIds:['u1','u1']}})),'unitIds 重複');
    await no(setDoc(T(t1,'taskX0019'),task({scope:{type:'unit',courseId:'cA',unitIds:Array.from({length:51},(_,i)=>'u'+i)}})),'unitIds 51 個');
    await no(setDoc(T(t1,'taskX0020'),task({scope:{type:'course',courseId:'cA',unitIds:['u1']}})),'整門課程又帶 unitIds');
    await no(setDoc(T(t1,'taskX0021'),task({scope:{type:'unit',courseId:'cA',unitId:'u1'}})),'舊的 unitId（單數）');
    await ok(setDoc(T(t1,'taskTwoU1'),task({scope:{type:'unit',courseId:'cA',unitIds:['u1','u2']}})),'一個任務指定兩個單元');
    await ok(setDoc(T(t1,'taskWords1'),task({scope:{type:'words',courseId:'cA',wordIds:['w1','w2']}})),'指定部分單字（不限單元）');
    await no(setDoc(T(t1,'taskX0015'),task({extra:1})),'多出欄位');
    await ok(setDoc(T(t1,'taskNoRew1'),reg('taskNoRew1',task({reward:false,lessonId:'L1'}))),'不計獎勵的任務');
    await no(updateDoc(T(t1,'taskDaily1'),{dueDate:day(3),updatedAt:serverTimestamp()}),'老師改任務但 version 沒加');
    await ok(updateDoc(T(t1,'taskDaily1'),{dueDate:day(3),version:2,updatedAt:serverTimestamp()}),'老師延長截止日（第 2 版）');
    reg('taskDaily1',{...TK.taskDaily1,dueDate:day(3),version:2});
    await no(updateDoc(T(t1,'taskDaily1'),{classId:B,version:3,updatedAt:serverTimestamp()}),'老師把任務改到別班');
    await no(updateDoc(T(t1,'taskDaily1'),{createdBy:'admin',version:3,updatedAt:serverTimestamp()}),'改建立者');
    await no(updateDoc(T(t2,'taskDaily1'),{dailyCount:5,updatedAt:serverTimestamp()}),'乙班老師改甲班任務');
    await no(updateDoc(T(s1,'taskDaily1'),{dailyCount:5,updatedAt:serverTimestamp()}),'學生改任務');
    await no(deleteDoc(T(t1,'taskNoRew1')),'老師刪任務（逾期補做要歸原任務）');
    await ok(setDoc(T(admin,'taskAdmin1'),task({createdBy:'admin'})),'主管建任務');
    await ok(deleteDoc(T(admin,'taskAdmin1')),'主管刪任務');
    // 讀取
    await ok(getDoc(T(s1,'taskDaily1')),'甲班學生讀整班任務');
    await ok(getDoc(T(s3,'taskDaily1')),'雙班學生讀甲班任務');
    await no(getDoc(T(s2,'taskDaily1')),'乙班學生讀甲班任務');
    await ok(getDoc(T(t1,'taskDaily1')),'甲班老師讀');
    await no(getDoc(T(t2,'taskDaily1')),'乙班老師讀甲班任務');
    await no(getDoc(T(tE,'taskDaily1')),'沒分班的老師讀任務');
    const mine=(db,cls,id)=>query(collection(db,'vm_tasks'),where('classId','==',cls),where('audience','array-contains-any',['*',id]));
    await ok(getDocs(mine(s1,A,'bhcs00001')),'學生查自己班、給自己的任務');
    await no(getDocs(query(collection(s1,'vm_tasks'),where('classId','==',A))),'學生查自己班但沒帶 audience');
    await no(getDocs(mine(s1,B,'bhcs00001')),'學生查別班任務');
    await no(getDocs(mine(s1,A,'bhcs00005')),'學生用別人的學號查');
    await no(getDocs(collection(s1,'vm_tasks')),'學生列出全部任務');
    await ok(getDocs(query(collection(t1,'vm_tasks'),where('classId','==',A))),'老師查自己班的任務');
    await no(getDocs(query(collection(t2,'vm_tasks'),where('classId','==',A))),'老師查別班的任務');
    await no(getDocs(collection(t1,'vm_tasks')),'老師列出全部任務');
    await no(getDocs(query(collection(tE,'vm_tasks'),where('classId','==',A))),'沒分班的老師查任務');
    // 指定學生的任務
    await ok(createDaily(t1,'taskOnly5',task({audience:['bhcs00005']}),[today]),'只派給 bhcs00005 的任務');
    await no(getDoc(T(s1,'taskOnly5')),'沒被指定的同班學生讀');
    await ok(getDoc(T(s5,'taskOnly5')),'被指定的學生讀');
    const listed=(await getDocs(mine(s1,A,'bhcs00001'))).docs.map(d=>d.id);
    assert.ok(listed.includes('taskDaily1')&&!listed.includes('taskOnly5'),'student query returns only tasks for them');

    // ── 2. 每日實例 vm_task_runs ──
    await no(setDoc(RUN(s1,'taskDaily1_'+day(2)),run('taskDaily1',day(2))),'學生建實例');
    await no(setDoc(RUN(t1,'taskDaily1_'+day(9)),run('taskDaily1',day(9))),'實例日期超過截止日');
    await no(setDoc(RUN(t1,'taskDaily1_'+d3),run('taskDaily1',d3)),'實例日期早於開始日');
    await no(setDoc(RUN(t1,'taskDaily1_'+day(2)),run('taskDaily1',day(2),{dueDate:day(3)})),'每日實例的截止日不是當天');
    await no(setDoc(RUN(t1,'taskDaily1_'+day(2)),run('taskDaily1',day(2),{audience:['bhcs00001']})),'實例的 audience 和任務不一樣');
    await no(setDoc(RUN(t1,'taskDaily1_x'+day(2)),run('taskDaily1',day(2))),'實例 id 和任務＋日期對不上');
    await no(setDoc(RUN(t2,'taskDaily1_'+day(2)),run('taskDaily1',day(2),{createdBy:'bhcst0002'})),'乙班老師替甲班任務建實例');
    await ok(setDoc(RUN(t1,'taskDaily1_'+day(2)),run('taskDaily1',day(2))),'延長後補建一天的實例');
    await no(setDoc(RUN(t1,'taskDaily1_'+day(2)),run('taskDaily1',day(2))),'同一天的實例再建一次（改寫）');
    await no(updateDoc(RUN(t1,'taskDaily1_'+today),{dueDate:day(3)}),'改實例');
    await no(deleteDoc(RUN(t1,'taskDaily1_'+today)),'老師刪實例');
    // 單次任務：只有開始日一個實例，截止日照任務
    const once=task({repeat:'once',startDate:d3,dueDate:d1});
    await no(createDaily(t1,'taskOnce01',once,[d3,d2]),'單次任務建兩個實例');
    await ok((()=>{ reg('taskOnce01',once); const b=writeBatch(t1); b.set(T(t1,'taskOnce01'),once); b.set(RUN(t1,'taskOnce01_'+d3),run('taskOnce01',d3,{dueDate:d1})); return b.commit(); })(),'單次任務＋一個實例（截止日＝任務截止日）');
    await ok(getDoc(RUN(s1,'taskDaily1_'+today)),'學生讀給自己的實例');
    await no(getDoc(RUN(s2,'taskDaily1_'+today)),'別班學生讀實例');
    await no(getDoc(RUN(s1,'taskOnly5_'+today)),'沒被指定的學生讀實例');
    await ok(getDocs(query(collection(t1,'vm_task_runs'),where('classId','==',A))),'老師查自己班實例');
    await no(getDocs(collection(t1,'vm_task_runs')),'老師列出全部實例');

    // ── 3. 任務進度 vm_task_progress ──
    const runT='taskDaily1_'+today, runY='taskDaily1_'+d1, runTomorrow='taskDaily1_'+tomorrow;
    const prog=(runId,sid,o={})=>({runId,taskId:runId.split('_')[0],classId:A,studentId:sid,status:'notStarted',taskVersion:runId.startsWith('taskDaily1_')&&runId>='taskDaily1_'+day(2)?2:1,updatedAt:serverTimestamp(),...o});
    const done=(o={})=>({status:'done',startedAt:serverTimestamp(),completedAt:serverTimestamp(),firstTryRate:80,wrongIds:['w3'],late:false,passed:true,fullyDone:false,updatedAt:serverTimestamp(),...o});   // 要訂正、錯 w3 → 測驗完成、任務還沒全部完成
    await ok(setDoc(P(s1,runT+'_bhcs00001'),prog(runT,'bhcs00001')),'學生建今天的進度（未開始）');
    await ok(updateDoc(P(s1,runT+'_bhcs00001'),{status:'inProgress',startedAt:serverTimestamp(),updatedAt:serverTimestamp()}),'開始作答');
    const started=(await peek('vm_task_progress',runT+'_bhcs00001')).startedAt;
    await no(updateDoc(P(s1,runT+'_bhcs00001'),{startedAt:serverTimestamp(),updatedAt:serverTimestamp()}),'重設開始時間');
    await no(updateDoc(P(s1,runT+'_bhcs00001'),{status:'notStarted',startedAt:null,updatedAt:serverTimestamp()}),'進行中改回未開始');
    await no(updateDoc(P(s1,runT+'_bhcs00001'),{...done({startedAt:started}),completedAt:new Date()}),'完成時間用學生端時間');
    await no(updateDoc(P(s1,runT+'_bhcs00001'),done({startedAt:started,late:true})),'今天的實例標成逾期');
    await no(updateDoc(P(s1,runT+'_bhcs00001'),done({startedAt:started,firstTryRate:101})),'首次答對率 101');
    await ok(updateDoc(P(s1,runT+'_bhcs00001'),done({startedAt:started})),'完成（首次答對率 80、錯 w3）');
    await no(updateDoc(P(s1,runT+'_bhcs00001'),{firstTryRate:100,updatedAt:serverTimestamp()}),'完成後改首次答對率');
    await no(updateDoc(P(s1,runT+'_bhcs00001'),{wrongIds:[],updatedAt:serverTimestamp()}),'完成後改錯題');
    await no(updateDoc(P(s1,runT+'_bhcs00001'),{status:'inProgress',updatedAt:serverTimestamp()}),'完成後改回進行中');
    await no(updateDoc(P(s1,runT+'_bhcs00001'),{completedAt:serverTimestamp(),updatedAt:serverTimestamp()}),'完成後重設完成時間');
    await no(updateDoc(P(s1,runT+'_bhcs00001'),{corrected:['w3'],updatedAt:serverTimestamp()}),'訂正完錯題卻沒標任務全部完成');
    await ok(updateDoc(P(s1,runT+'_bhcs00001'),{corrected:['w3'],fullyDone:true,fullyDoneAt:serverTimestamp(),updatedAt:serverTimestamp()}),'完成後記錄訂正（任務全部完成）');
    const p1=await peek('vm_task_progress',runT+'_bhcs00001');
    assert.equal(p1.firstTryRate,80); assert.deepEqual(p1.wrongIds,['w3']); assert.equal(p1.late,false);
    // 逾期補做：昨天的實例今天才做 → 記在昨天的實例、late＝true
    await no(setDoc(P(s1,runY+'_bhcs00001'),prog(runY,'bhcs00001',done({late:false}))),'補做昨天的卻標成沒逾期');
    await ok(setDoc(P(s1,runY+'_bhcs00001'),prog(runY,'bhcs00001',done({late:true}))),'補做昨天的實例（直接完成，late＝true）');
    await no(setDoc(P(s1,runTomorrow+'_bhcs00001'),prog(runTomorrow,'bhcs00001')),'寫明天的實例');
    await ok(setDoc(P(s1,'taskOnce01_'+d3+'_bhcs00001'),prog('taskOnce01_'+d3,'bhcs00001',done({late:true}))),'單次任務過了截止日才完成（late）');
    await no(setDoc(P(s1,runT+'_bhcs00005'),prog(runT,'bhcs00005')),'替別的學生寫進度');
    await no(setDoc(P(s1,runT+'_bhcs00001x'),prog(runT,'bhcs00001')),'進度 id 和實例＋學號對不上');
    await no(setDoc(P(s2,runT+'_bhcs00002'),prog(runT,'bhcs00002',{classId:A})),'別班學生寫甲班實例的進度');
    await no(setDoc(P(s1,'taskOnly5_'+today+'_bhcs00001'),prog('taskOnly5_'+today,'bhcs00001')),'沒被指定的學生寫進度');
    await ok(setDoc(P(s5,'taskOnly5_'+today+'_bhcs00005'),prog('taskOnly5_'+today,'bhcs00005')),'被指定的學生寫進度');
    await no(setDoc(P(s5,runT+'_bhcs00005'),prog(runT,'bhcs00005',{classId:B})),'進度的班和實例不一樣');
    await no(setDoc(P(t1,runT+'_bhcs00005'),prog(runT,'bhcs00005')),'老師替學生寫進度');
    await no(deleteDoc(P(s1,runT+'_bhcs00001')),'學生刪進度');
    await no(deleteDoc(P(t1,runT+'_bhcs00001')),'老師刪進度');
    // 讀取
    await ok(getDocs(query(collection(t1,'vm_task_progress'),where('classId','==',A))),'老師查自己班的進度');
    await ok(getDocs(query(collection(t1,'vm_task_progress'),where('classId','==',A),where('runId','==',runT))),'老師查一個實例的進度');
    await no(getDocs(query(collection(t2,'vm_task_progress'),where('classId','==',A))),'別班老師查進度');
    await no(getDocs(collection(t1,'vm_task_progress')),'老師列出全部進度');
    await no(getDocs(query(collection(tE,'vm_task_progress'),where('classId','==',A))),'沒分班的老師查進度');
    await ok(getDocs(query(collection(s1,'vm_task_progress'),where('studentId','==','bhcs00001'))),'學生查自己的進度');
    await no(getDocs(query(collection(s1,'vm_task_progress'),where('classId','==',A))),'學生查全班進度');
    await no(getDoc(P(s1,'taskOnly5_'+today+'_bhcs00005')),'學生讀別人的進度');
    // 轉班後不能再寫舊班的進度（規則每次讀帳號上現在的班）
    await seed(db=>setDoc(doc(db,'vm_accounts','bhcs00005'),{role:'student',name:'合成生5',classes:[B],uid:'uid5'}));
    await no(updateDoc(P(s5,'taskOnly5_'+today+'_bhcs00005'),{status:'inProgress',startedAt:serverTimestamp(),updatedAt:serverTimestamp()}),'轉到乙班後寫甲班任務進度');
    await no(getDoc(T(s5,'taskOnly5')),'轉到乙班後讀甲班任務');
    await seed(db=>setDoc(doc(db,'vm_accounts','bhcs00005'),{role:'student',name:'合成生5',classes:[A],uid:'uid5'}));

    // ── 4. 每課獎勵設定 vm_reward_settings（現行＋版本副本）──
    const S=(db,id)=>doc(db,'vm_reward_settings',id);
    const setting=(o={})=>({classId:A,lessonId:'L1',version:1,enabled:true,cap:50,conditions:{pass:{points:30,rule:'首次通關',minAccuracy:80},perfect:{points:20,rule:'加碼（8 成）',minAccuracy:80}},updatedBy:'bhcst0001',updatedAt:serverTimestamp(),...o});
    const saveSetting=(db,v,{copy=true,copyOverride={}}={})=>{ const b=writeBatch(db); b.set(S(db,v.classId+'_'+v.lessonId),v); if(copy) b.set(S(db,v.classId+'_'+v.lessonId+'_v'+v.version),{...v,...copyOverride}); return b.commit(); };
    await no(saveSetting(t1,setting(),{copy:false}),'建設定但沒有版本副本');
    await no(saveSetting(t1,setting(),{copyOverride:{cap:500}}),'版本副本內容不一樣');
    await no(saveSetting(t1,setting({version:2})),'第一次就寫第 2 版');
    await no(saveSetting(t2,setting({updatedBy:'bhcst0002'})),'乙班老師設定甲班');
    await no(saveSetting(s1,setting({updatedBy:'bhcs00001'})),'學生設定');
    await no(saveSetting(t1,setting({cap:20})),'條件點數超過上限');
    await no(saveSetting(t1,setting({cap:1001,conditions:{pass:{points:30,rule:'x',minAccuracy:0}}})),'上限 1001');
    await no(saveSetting(t1,setting({conditions:{pass:{points:30,rule:'x'}}})),'條件沒有 minAccuracy');
    await no(saveSetting(t1,setting({conditions:{pass:{points:30,rule:'x',minAccuracy:101}}})),'minAccuracy 101');
    await no(saveSetting(t1,setting({conditions:{pass:{points:30,rule:'x',minAccuracy:0.8}}})),'minAccuracy 寫成小數');
    await no(saveSetting(t1,setting({conditions:Object.fromEntries([1,2,3,4,5,6].map(i=>['c'+i,{points:1,rule:'x',minAccuracy:0}]))})),'6 個條件');
    await no(saveSetting(t1,setting({lessonId:'v1'})),'課 id 長得像版本號');
    await ok(saveSetting(t1,setting()),'甲班老師建 L1 獎勵設定（第 1 版＋副本）');
    await no(setDoc(S(t1,A+'_L1_v1'),setting({cap:500})),'改版本副本');
    await no(saveSetting(t1,setting({cap:40,conditions:{pass:{points:30,rule:'x',minAccuracy:0}}}),{copy:true}),'改設定但版本號沒加');
    await no(saveSetting(t1,setting({version:4})),'改設定跳版本號');
    await ok(saveSetting(t1,setting({version:2,cap:50,conditions:{pass:{points:30,rule:'首次通關',minAccuracy:80},perfect:{points:20,rule:'加碼（8 成）',minAccuracy:80},speed:{points:5,rule:'限時',minAccuracy:0}}})),'改設定（第 2 版＋副本）');
    assert.equal((await peek('vm_reward_settings',A+'_L1_v1')).conditions.speed,undefined,'version 1 copy kept unchanged');
    await no(deleteDoc(S(t1,A+'_L1_v1')),'刪版本副本');
    await no(deleteDoc(S(admin,A+'_L1')),'主管刪設定（不刪，留歷史）');
    await ok(saveSetting(t1,setting({lessonId:'L2',enabled:false})),'L2 設定（沒啟用）');
    await ok(saveSetting(t1,setting({lessonId:'L3',cap:30,conditions:{a:{points:20,rule:'x',minAccuracy:0},b:{points:20,rule:'y',minAccuracy:0}}})),'L3 設定（上限 30、兩個條件各 20）');
    await ok(getDoc(S(s1,A+'_L1')),'甲班學生讀獎勵設定');
    await ok(getDoc(S(s1,A+'_L1_v1')),'甲班學生讀舊版本');
    await no(getDoc(S(s2,A+'_L1')),'乙班學生讀甲班設定');
    await no(getDoc(S(t2,A+'_L1')),'乙班老師讀甲班設定');
    await ok(getDocs(query(collection(s1,'vm_reward_settings'),where('classId','==',A))),'學生查自己班的設定');
    await no(getDocs(collection(s1,'vm_reward_settings')),'學生列出全部設定');

    // ── 5. 獎勵帳本 vm_reward_ledger＋已確認累計 vm_reward_totals ──
    const L=(db,id)=>doc(db,'vm_reward_ledger',id), TOT=(db,id)=>doc(db,'vm_reward_totals',id);
    const lid=(sid,lesson,cond)=>sid+'_'+A+'_'+lesson+'_'+cond;
    // platform-14：自主練習要有作答證據（vm_practice_attempts）；usedRefs＝[sourceRef]
    const AT=(db,id)=>doc(db,'vm_practice_attempts',id);
    const att=(sid,lesson,rate=90)=>({studentId:sid,classId:A,courseId:'cA',unitIds:['u1'],lessonId:lesson,activityId:'listen',questionCount:10,firstTryRate:rate,wrongIds:[],submittedAt:serverTimestamp()});
    const ev1='bhcs00001_a0000000000000001', ev3='bhcs00001_a0000000000000003', ev5='bhcs00005_a0000000000000005';
    await ok(setDoc(AT(s1,ev1),att('bhcs00001','L1')),'bhcs00001 L1 作答證據');
    await ok(setDoc(AT(s1,ev3),att('bhcs00001','L3')),'bhcs00001 L3 作答證據');
    await ok(setDoc(AT(s5,ev5),att('bhcs00005','L1')),'bhcs00005 L1 作答證據');
    const evOf=(sid,lesson)=>sid==='bhcs00005'?ev5:lesson==='L3'?ev3:ev1;
    const entry=(sid,lesson,cond,o={})=>{ const e={studentId:sid,classId:A,lessonId:lesson,conditionId:cond,source:'practice',sourceRef:evOf(sid,lesson),settingsVersion:2,amount:30,status:'pending',createdAt:serverTimestamp(),...o}; return {...e,usedRefs:o.usedRefs||[e.sourceRef]}; };
    await no(setDoc(L(s1,lid('bhcs00001','L1','pass')),entry('bhcs00001','L1','pass',{amount:40})),'金額比設定多');
    await no(setDoc(L(s1,lid('bhcs00001','L1','pass')),entry('bhcs00001','L1','pass',{settingsVersion:1})),'用舊版本領');
    await no(setDoc(L(s1,lid('bhcs00001','L1','pass')),entry('bhcs00001','L1','pass',{status:'confirmed'})),'學生自己建已確認');
    await no(setDoc(L(s1,lid('bhcs00001','L1','nope')),entry('bhcs00001','L1','nope')),'不存在的條件');
    await no(setDoc(L(s1,lid('bhcs00005','L1','pass')),entry('bhcs00005','L1','pass')),'替別的學生領');
    await no(setDoc(L(s2,'bhcs00002_'+A+'_L1_pass'),entry('bhcs00002','L1','pass')),'乙班學生領甲班的獎勵');
    await no(setDoc(L(s1,lid('bhcs00001','L2','pass')),entry('bhcs00001','L2','pass',{settingsVersion:1})),'沒啟用的課');
    await no(setDoc(L(s1,lid('bhcs00001','L1','pass')+'x'),entry('bhcs00001','L1','pass')),'id 和欄位對不上');
    await no(setDoc(L(s1,lid('bhcs00001','L1','pass')),entry('bhcs00001','L1','pass',{source:'practice',sourceRef:runT+'_bhcs00001'})),'自主練習的來源寫成任務進度');
    await no(setDoc(L(s1,lid('bhcs00001','L1','pass')),entry('bhcs00001','L1','pass',{sourceRef:'practice'})),'自主練習沒有作答證據（舊的 practice）');
    await ok(setDoc(L(s1,lid('bhcs00001','L1','pass')),entry('bhcs00001','L1','pass')),'自主練習首次通關 → 待確認 30');
    await no(setDoc(L(s1,lid('bhcs00001','L1','pass')),entry('bhcs00001','L1','pass',{source:'task',sourceRef:runT+'_bhcs00001'})),'同一個條件再用任務成果領（雙重領取）');
    await no(setDoc(L(s1,lid('bhcs00001','L1','pass')),entry('bhcs00001','L1','pass')),'同一筆再送一次');
    await no(updateDoc(L(s1,lid('bhcs00001','L1','pass')),{amount:50}),'學生改金額');
    await no(deleteDoc(L(s1,lid('bhcs00001','L1','pass'))),'學生刪帳本');
    // 任務來源：自己 done 的任務進度、任務 reward＝true、lessonId 相同
    await no(setDoc(L(s1,lid('bhcs00001','L1','perfect')),entry('bhcs00001','L1','perfect',{amount:20,source:'task',sourceRef:'taskNoRew1_'+today+'_bhcs00001'})),'任務來源的進度不存在');
    await ok(setDoc(RUN(t1,'taskNoRew1_'+today),run('taskNoRew1',today)),'不計獎勵任務的今天實例');
    await ok(setDoc(P(s1,'taskNoRew1_'+today+'_bhcs00001'),prog('taskNoRew1_'+today,'bhcs00001',done())),'完成不計獎勵的任務');
    await no(setDoc(L(s1,lid('bhcs00001','L1','perfect')),entry('bhcs00001','L1','perfect',{amount:20,source:'task',sourceRef:'taskNoRew1_'+today+'_bhcs00001'})),'用不計獎勵的任務成果領');
    await no(setDoc(L(s5,'bhcs00005_'+A+'_L1_perfect'),entry('bhcs00005','L1','perfect',{amount:20,source:'task',sourceRef:'taskOnly5_'+today+'_bhcs00005'})),'任務進度還沒完成就領');
    await no(setDoc(L(s5,'bhcs00005_'+A+'_L1_perfect'),entry('bhcs00005','L1','perfect',{amount:20,source:'task',sourceRef:runT+'_bhcs00001'})),'用別人的任務進度領');
    await no(setDoc(L(s1,lid('bhcs00001','L1','perfect')),entry('bhcs00001','L1','perfect',{amount:20,source:'task',sourceRef:runT+'_bhcs00001'})),'原任務派發時沒有獎勵設定，事後不得補領');
    const rewarded = task({rewardVersion:2,pass:{minAccuracy:80,needAllRequired:true}});
    const r1='taskReward1_'+today, r5='taskReward5_'+today;
    await no(createDaily(t1,'taskRewardX',task({rewardVersion:1}),[today]),'新任務不能凍結非現行版號');
    await ok(createDaily(t1,'taskReward1',rewarded,[today]),'新實例凍結獎勵 v2');
    await no(setDoc(P(s1,r1+'_bhcs00001'),prog(r1,'bhcs00001',done())),'缺少指定活動不能完成');
    await no(setDoc(P(s1,r1+'_bhcs00001'),prog(r1,'bhcs00001',done({completedActivities:[{id:'listen',count:9},{id:'spell',count:5}]}))),'少做一題不能完成');
    await ok(setDoc(P(s1,r1+'_bhcs00001'),prog(r1,'bhcs00001',done({completedActivities:rewarded.activities}))),'完成活動測驗但還沒訂正');
    const claimTask1=entry('bhcs00001','L1','perfect',{amount:20,source:'task',sourceRef:r1+'_bhcs00001'});
    await no(setDoc(L(s1,lid('bhcs00001','L1','perfect')),claimTask1),'未訂正不能領獎勵');
    await ok(updateDoc(P(s1,r1+'_bhcs00001'),{corrected:['w3'],fullyDone:true,fullyDoneAt:serverTimestamp(),updatedAt:serverTimestamp()}),'完成訂正');
    await no(setDoc(L(s1,lid('bhcs00001','L1','perfect')),{...claimTask1,settingsVersion:1}),'不能換獎勵版本');
    await ok(setDoc(L(s1,lid('bhcs00001','L1','perfect')),claimTask1),'任務成果領 perfect 20（待確認）');
    // 反過來：先用任務領，再用自主練習領同一個條件 → 擋；高於獎勵門檻卻低於任務門檻亦不能領
    await ok(createDaily(t1,'taskFail90',task({rewardVersion:2,audience:['bhcs00005'],pass:{minAccuracy:90}}),[today]),'任務門檻 90');
    const failRun='taskFail90_'+today;
    await ok(setDoc(P(s5,failRun+'_bhcs00005'),prog(failRun,'bhcs00005',done({passed:false,wrongIds:[],fullyDone:true,fullyDoneAt:serverTimestamp()}))),'完成但未達任務門檻');
    await no(setDoc(L(s5,'bhcs00005_'+A+'_L1_pass'),entry('bhcs00005','L1','pass',{source:'task',sourceRef:failRun+'_bhcs00005'})),'獎勵門檻 80 不可蓋過任務門檻 90');
    await ok(createDaily(t1,'taskReward5',task({rewardVersion:2,audience:['bhcs00005']}),[today]),'指定獎勵任務');
    await ok(setDoc(P(s5,r5+'_bhcs00005'),prog(r5,'bhcs00005',done({wrongIds:[],fullyDone:true,fullyDoneAt:serverTimestamp()}))),'bhcs00005 完成指定任務');
    await ok(setDoc(L(s5,'bhcs00005_'+A+'_L1_pass'),entry('bhcs00005','L1','pass',{source:'task',sourceRef:r5+'_bhcs00005'})),'bhcs00005 用任務成果領 pass');
    await no(setDoc(L(s5,'bhcs00005_'+A+'_L1_pass'),entry('bhcs00005','L1','pass')),'bhcs00005 再用自主練習領同一個條件');
    // 確認：老師把 pending 改成 confirmed，同一次加到累計
    // platform-14：確認＝同一批寫帳本、這一班的明細 {學號}_{班級}、總覽 {學號}（沒有排名摘要就不寫）；開關 rewardConfirm 要開
    const confirm=(db,id,{add=null,by='bhcst0001',touchTotals=true,status='confirmed'}={})=>runTransaction(db,async tx=>{
      const e=(await tx.get(L(db,id))).data(), ct=TOT(db,e.studentId+'_'+e.classId), t=await tx.get(ct);
      const old=t.exists()?t.data():{total:0,byLesson:{}}, amt=add??e.amount;
      tx.update(L(db,id),{status,confirmedBy:by,confirmedAt:serverTimestamp()});
      if(touchTotals){
        tx.set(ct,{studentId:e.studentId,classId:e.classId,total:(old.total||0)+amt,byLesson:{...(old.byLesson||{}),[e.lessonId]:((old.byLesson||{})[e.lessonId]||0)+amt},lastLedgerId:id,updatedAt:serverTimestamp()});
        tx.set(TOT(db,e.studentId),{studentId:e.studentId,total:increment(amt),lastLedgerId:id,updatedAt:serverTimestamp()},{merge:true});
      }
    });
    await seed(db=>setDoc(doc(db,'vm_settings','class_progress_rollout'),{rewardConfirm:true}));
    const pass1=lid('bhcs00001','L1','pass'), perf1=lid('bhcs00001','L1','perfect');
    await no(confirm(s1,pass1,{by:'bhcs00001'}),'學生自己確認');
    await no(confirm(t2,pass1,{by:'bhcst0002'}),'乙班老師確認甲班帳本');
    await no(confirm(tE,pass1,{by:'bhcst0008'}),'沒分班的老師確認');
    await no(confirm(t1,pass1,{touchTotals:false}),'確認但沒加到累計');
    await no(confirm(t1,pass1,{add:60}),'確認時累計多加');
    await no(confirm(t1,pass1,{by:'bhcst0002'}),'確認者寫成別人');
    await ok(confirm(t1,pass1),'甲班老師確認 30（累計 30）');
    await no(confirm(t1,pass1),'同一筆確認兩次');
    await no(updateDoc(L(t1,pass1),{status:'pending'}),'改回待確認');
    await no(updateDoc(L(t1,pass1),{amount:0}),'老師改金額（回扣）');
    await no(deleteDoc(L(admin,pass1)),'主管刪帳本');
    let tot=await peek('vm_reward_totals','bhcs00001_'+A);
    assert.equal(tot.total,30); assert.equal(tot.byLesson.L1,30); assert.equal((await peek('vm_reward_totals','bhcs00001')).total,30);
    await no(setDoc(TOT(t1,'bhcs00001_'+A),{...tot,total:999,updatedAt:serverTimestamp()}),'老師直接改累計');
    await no(setDoc(TOT(s1,'bhcs00001'),{studentId:'bhcs00001',total:0,lastLedgerId:'x',updatedAt:serverTimestamp()}),'學生把累計歸零');
    await no(deleteDoc(TOT(admin,'bhcs00001')),'刪累計');
    await ok(confirm(t1,perf1),'確認任務成果 20（累計 50＝上限）');
    tot=await peek('vm_reward_totals','bhcs00001_'+A);
    assert.equal(tot.total,50); assert.equal(tot.byLesson.L1,50);
    // 上限：L3 上限 30、兩個條件各 20 → 第二筆確認會超過上限
    await ok(setDoc(L(s1,lid('bhcs00001','L3','a')),entry('bhcs00001','L3','a',{settingsVersion:1,amount:20})),'L3 a 待確認');
    await ok(setDoc(L(s1,lid('bhcs00001','L3','b')),entry('bhcs00001','L3','b',{settingsVersion:1,amount:20})),'L3 b 待確認');
    await ok(confirm(t1,lid('bhcs00001','L3','a')),'確認 L3 a（20）');
    await no(confirm(t1,lid('bhcs00001','L3','b')),'確認 L3 b 會超過上限 30');
    // 老師調低設定（第 3 版）：已確認的不回扣
    await ok(saveSetting(t1,setting({version:3,cap:10,conditions:{pass:{points:10,rule:'首次通關',minAccuracy:80}}})),'老師把 L1 上限調低到 10（第 3 版）');
    tot=await peek('vm_reward_totals','bhcs00001_'+A);
    assert.equal(tot.total,70); assert.equal(tot.byLesson.L1,50,'confirmed points are not clawed back'); assert.equal((await peek('vm_reward_totals','bhcs00001')).total,70);
    assert.equal((await peek('vm_reward_ledger',pass1)).status,'confirmed');
    await ok(confirm(admin,'bhcs00005_'+A+'_L1_pass',{by:'admin'}),'主管確認 bhcs00005 的 30');
    // 讀取
    await ok(getDoc(L(s1,pass1)),'學生讀自己的帳本');
    await no(getDoc(L(s5,pass1)),'學生讀別人的帳本');
    await ok(getDocs(query(collection(s1,'vm_reward_ledger'),where('studentId','==','bhcs00001'))),'學生查自己的帳本');
    await ok(getDocs(query(collection(t1,'vm_reward_ledger'),where('classId','==',A),where('status','==','pending'))),'老師查自己班待確認');
    await no(getDocs(query(collection(t2,'vm_reward_ledger'),where('classId','==',A))),'別班老師查帳本');
    await no(getDocs(collection(t1,'vm_reward_ledger')),'老師列出全部帳本');
    await ok(getDoc(TOT(s1,'bhcs00001')),'學生讀自己的累計');
    await no(getDoc(TOT(s5,'bhcs00001')),'學生讀別人的累計');
    await no(getDoc(TOT(t1,'bhcs00001')),'老師讀學生的總覽（platform-14：只有本人、主管）');
    await ok(getDoc(TOT(t1,'bhcs00001_'+A)),'老師讀自己班學生這一班的累計');
    await no(getDoc(TOT(t2,'bhcs00001_'+A)),'別班老師讀累計');
    await no(getDocs(collection(t1,'vm_reward_totals')),'老師列出全部累計');

    // ── 6. 讀不存在的文件（transaction 先讀後寫）：只回答「沒有」，誰能問照文件 id ──
    await ok(getDoc(T(t1,'taskNope0001')),'有班的老師讀不存在的任務');
    await no(getDoc(T(tE,'taskNope0001')),'沒分班的老師讀不存在的任務');
    await no(getDoc(T(s1,'taskNope0001')),'學生讀不存在的任務');
    await ok(getDoc(RUN(t1,'taskDaily1_'+day(20))),'老師讀還沒建的實例');
    await ok(getDoc(RUN(s1,'taskDaily1_'+day(20))),'學生讀還沒建的實例（回「沒有」）');
    await ok(getDoc(P(s1,'taskDaily1_'+day(2)+'_bhcs00001')),'學生讀自己還沒有的進度');
    await no(getDoc(P(s1,'taskDaily1_'+day(2)+'_bhcs00005')),'學生讀別人還沒有的進度');
    await ok(getDoc(P(t1,'taskDaily1_'+day(2)+'_bhcs00005')),'老師讀還沒有的進度');
    await ok(getDoc(S(s2,B+'_L9')),'學生讀還沒設定的課');
    await ok(getDoc(L(s2,'bhcs00002_'+B+'_L1_pass')),'學生讀自己還沒有的帳本');
    await no(getDoc(L(s2,'bhcs00001_'+B+'_L1_pass')),'學生讀別人還沒有的帳本');
    await no(getDoc(L(tE,'bhcs00001_'+A+'_L9_pass')),'沒分班的老師讀不存在的帳本');
    await no(getDocs(collection(t1,'vm_reward_settings')),'老師列出全部設定（列出照舊要帶班級）');

    console.log(`PASS vocab tasks & rewards: ${allows} allowed, ${denies} denied (task settings, one run per Taiwan day, progress transitions + late flag, versioned reward settings, pending→confirmed once with totals, cap, no clawback, task/practice double-claim blocked).`);
  }finally{ await env.cleanup(); }
})().catch(e=>{console.error(e);process.exit(1);});
