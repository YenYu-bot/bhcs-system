// 新平台資料契約 platform-14 的四個 P0（YenYu 2026-12-24 18:16 審查）：
//   P0-1 任務實例凍結當時的任務內容（spec）、改任務只改明天以後的實例（修訂紀錄）、明寫的取消；
//   P0-2 訂正只能是原錯題、只增不減，完成後欄位不變，「測驗完成」≠「任務全部完成」（fullyDone）；
//   P0-3 自主練習的作答證據 vm_practice_attempts、帳本駁回／重送（新證據、留歷史）、確認要開關、四份文件同一次、200 → 230 只一次；
//   P0-4 已確認累計分班（老師只讀自己班的明細、總覽只有本人和主管），每個集合的 get／list／query／寫入權限總表。
// 只接受 Firestore Emulator，資料全是合成的，不會碰到正式的 bhcs-system 專案。
// 執行：firebase emulators:exec --config firebase.cleaning-emulator.json --only firestore "node test/vocab-p0-contract-rules.cjs"
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,collection,getDoc,getDocs,setDoc,updateDoc,deleteDoc,query,where,writeBatch,runTransaction,serverTimestamp,deleteField,increment}=require('firebase/firestore');
const day=offset=>new Date(Date.now()+(8+24*offset)*3600000).toISOString().slice(0,10);   // 台灣日期

const counts={};
let section='';
const bump=k=>{ counts[section]=counts[section]||{allow:0,deny:0}; counts[section][k]++; };
// REPORT_ALL=1：不在第一個失敗就停，列出每一個和預期不一樣的（給舊規則看缺陷用）
const REPORT=!!process.env.REPORT_ALL, misses=[];
const fail=msg=>{ if(REPORT){ misses.push(msg); return; } throw Error(msg); };
const ok=async (p,label)=>{ if(process.env.DEBUG_LABELS) console.log('>> '+label); try{ await assertSucceeds(p); bump('allow'); }catch(e){ fail(`[${section}] expected ALLOW: ${label} — ${e.message.split('\n')[0]}`); } };
const no=async (p,label)=>{ if(process.env.DEBUG_LABELS) console.log('>> '+label); try{ await assertFails(p); bump('deny'); }catch(e){ fail(`[${section}] expected DENY: ${label} — ${e.message.split('\n')[0]}`); } };
const eq=(a,b,label)=>{ try{ assert.deepEqual(a,b); }catch(e){ fail(`[${section}] ${label}: got ${JSON.stringify(a)}`); } };

(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST) throw Error('Use only the Firestore emulator.');
  const env=await initializeTestEnvironment({projectId:'demo-bhcs-vocab-p0',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  const as=(uid,email)=>env.authenticatedContext(uid,{email}).firestore();
  const A='合成-甲班', B='合成-乙班';
  const admin=as('adminUid','admin@bhcs.local');
  const t1=as('t1Uid','bhcst0001@bhcs.local');       // 甲班老師
  const t2=as('t2Uid','bhcst0002@bhcs.local');       // 乙班老師
  const tE=as('tEUid','bhcst0008@bhcs.local');       // 沒分派班
  const s1=as('uid1','bhcs00001@stu.bhcs.local');    // 甲班
  const s2=as('uid2','bhcs00002@stu.bhcs.local');    // 乙班
  const s3=as('uid3','bhcs00003@stu.bhcs.local');    // 甲班＋乙班（跨班）
  const s5=as('uid5','bhcs00005@stu.bhcs.local');    // 甲班（之後移班）
  const seed=fn=>env.withSecurityRulesDisabled(async c=>fn(c.firestore()));
  const peek=async (col,id)=>{ let v; await seed(async db=>{ const s=await getDoc(doc(db,col,id)); v=s.exists()?s.data():null; }); return v; };
  const rollout=flags=>seed(db=>setDoc(doc(db,'vm_settings','class_progress_rollout'),flags));
  const today=day(0), d1=day(-1), d2=day(-2), tomorrow=day(1), d2f=day(2), d3f=day(3);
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
      // 固定案例：原本 200 分（舊積分，不重算），排名摘要也是 200
      await setDoc(doc(db,'vm_users','bhcs00001'),{score:200});
      await setDoc(doc(db,'vm_rank','bhcs00001'),{name:'合○1',score:200,classes:[A],learned:0,done:0,updatedAt:1});
    });
    await rollout({rewardConfirm:true});

    const T=(db,id)=>doc(db,'vm_tasks',id), RUN=(db,id)=>doc(db,'vm_task_runs',id), P=(db,id)=>doc(db,'vm_task_progress',id);
    const task=(o={})=>({classId:A,audience:['*'],scope:{type:'unit',courseId:'cA',unitIds:['uA']},lessonId:'L1',dailyCount:3,
      activities:[{id:'listen',count:6}],pass:{minAccuracy:80},startDate:d2,dueDate:d3f,requireCorrection:true,reward:true,rewardVersion:null,repeat:'daily',
      version:1,createdBy:'bhcst0001',createdAt:serverTimestamp(),updatedAt:serverTimestamp(),...o});
    const specOf=(t,wordIds,o={})=>({taskVersion:t.version,scope:t.scope,...(t.lessonId!==undefined?{lessonId:t.lessonId}:{}),dailyCount:t.dailyCount,wordIds,
      activities:t.activities,pass:t.pass,requireCorrection:t.requireCorrection,reward:t.reward,rewardVersion:t.rewardVersion,...o});
    const run=(t,taskId,date,wordIds,o={})=>({taskId,classId:t.classId,date,dueDate:t.repeat==='daily'?date:t.dueDate,audience:t.audience,createdBy:t.createdBy,
      createdAt:serverTimestamp(),spec:specOf(t,wordIds),...o});
    const wa=['w_cA_cat','w_cA_hat','w_cA_bat'], wb=['w_cA_rat','w_cA_sat'];

    // ══ P0-1 任務實例凍結 ══
    section='P0-1 任務實例';
    const tA=task();
    // 舊的形狀（沒有 version、實例沒有 spec）：platform-13 的規則放行 → 這就是缺陷
    await no((()=>{ const b=writeBatch(t1); const {version,...old}=tA; b.set(T(t1,'taskOld001'),old); b.set(RUN(t1,'taskOld001_'+today),(({spec,...r})=>r)(run(tA,'taskOld001',today,wa))); return b.commit(); })(),'舊形狀：任務沒有 version、實例沒有 spec');
    await no((()=>{ const b=writeBatch(t1); b.set(T(t1,'taskNoSpec1'),tA); b.set(RUN(t1,'taskNoSpec1_'+today),(({spec,...r})=>r)(run(tA,'taskNoSpec1',today,wa))); return b.commit(); })(),'實例沒有 spec（不凍結任務內容）');
    await no(setDoc(T(t1,'taskV2first'),task({version:2})),'新任務 version 不是 1');
    const mk=(id,t,days,specO={})=>{ const b=writeBatch(t1); b.set(T(t1,id),t); for(const [d,w] of days) b.set(RUN(t1,id+'_'+d),{...run(t,id,d,w),spec:specOf(t,w,specO)}); return b.commit(); };
    await no(mk('taskBad001',tA,[[today,wa]],{scope:{type:'unit',courseId:'cA',unitIds:['uB']}}),'spec 的範圍和任務不一樣');
    await no(mk('taskBad002',tA,[[today,wa]],{taskVersion:2}),'spec 的版本和任務不一樣');
    await no(mk('taskBad003',tA,[[today,[...wa,'w_cA_mat']]]),'這一天的字比每日字數多');
    await no(mk('taskBad004',tA,[[today,[]]]),'這一天沒有字');
    await no(mk('taskBad005',tA,[[today,['w_cA_cat','w_cA_cat']]]),'這一天的字重複');
    await no(mk('taskBad006',tA,[[today,wa]],{pass:{minAccuracy:50}}),'spec 的門檻和任務不一樣');
    await no(mk('taskBad007',tA,[[today,wa]],{requireCorrection:false}),'spec 的訂正要求和任務不一樣');
    await no(mk('taskBad008',tA,[[today,wa]],{reward:false}),'spec 的獎勵資格和任務不一樣');
    const tW=task({scope:{type:'words',courseId:'cA',wordIds:['w_cA_cat','w_cA_hat']},dailyCount:2});
    await no(mk('taskBad009',tW,[[today,['w_cA_cat','w_cA_zzz']]]),'部分單字的任務：這一天的字不在範圍裡');
    await ok(mk('taskWords01',tW,[[today,['w_cA_cat','w_cA_hat']]]),'部分單字的任務＋實例（字在範圍裡）');
    // 驗收案例：A 單元（每日 3 字、門檻 80）
    const days=[[d2,wa],[d1,wa],[today,wa],[tomorrow,wa],[d2f,wa],[d3f,wa]];
    await ok(mk('taskAB0001',tA,days),'甲班老師派 A 單元＋6 天實例（每個實例凍結 spec v1）');
    await no(setDoc(RUN(t2,'taskAB0001_'+day(4)),run(tA,'taskAB0001',day(4),wa,{createdBy:'bhcst0002'})),'乙班老師替甲班任務建實例');
    // 學生今天做到一半
    const prog=(rid,sid,o={})=>({runId:rid,taskId:rid.split('_')[0],classId:A,studentId:sid,status:'notStarted',taskVersion:1,updatedAt:serverTimestamp(),...o});
    const rT='taskAB0001_'+today, rY='taskAB0001_'+d1, rTm='taskAB0001_'+tomorrow;
    await no(setDoc(P(s1,rT+'_bhcs00001'),prog(rT,'bhcs00001',{taskVersion:2})),'進度的 taskVersion 和實例不一樣');
    await ok(setDoc(P(s1,rT+'_bhcs00001'),prog(rT,'bhcs00001',{status:'inProgress',startedAt:serverTimestamp()})),'學生今天開始（照 v1）');
    // 老師改成 B 單元、每日 2 字、門檻 50（version 2），同一批修訂明天以後的實例
    const tB=task({scope:{type:'unit',courseId:'cA',unitIds:['uB']},dailyCount:2,pass:{minAccuracy:50},version:2});
    const edit={scope:tB.scope,dailyCount:2,pass:tB.pass,version:2,updatedAt:serverTimestamp()};
    await no(updateDoc(T(t1,'taskAB0001'),{...edit,version:1}),'改任務但 version 沒加');
    await no(updateDoc(T(t1,'taskAB0001'),{...edit,version:3}),'改任務 version 跳號');
    await no(updateDoc(T(t1,'taskAB0001'),{...edit,repeat:'once'}),'改任務的重複方式');
    await no(updateDoc(T(t1,'taskAB0001'),{...edit,startDate:d1}),'已經開始的任務改開始日');
    // 修訂＝update：spec 換成新的一版、revisions 加一筆（其他欄位不動）
    const rev=(t,date,w,prev,o={})=>({spec:specOf(t,w),revisions:{['v'+prev]:{by:'bhcst0001',at:serverTimestamp(),wasCancelled:false}},...o});
    const editBatch=(db,runs)=>{ const b=writeBatch(db); b.update(T(db,'taskAB0001'),edit); for(const [id,d] of runs) b.update(RUN(db,id),d); return b.commit(); };
    await no(editBatch(t1,[[rT,rev(tB,today,wb,1)]]),'改任務時修訂「今天」的實例（已經有人開始）');
    await no(editBatch(t1,[[rY,rev(tB,d1,wb,1)]]),'改任務時修訂「昨天」的實例（逾期待補）');
    await no(editBatch(t1,[[rTm,rev(tB,tomorrow,wb,1,{revisions:{}})]]),'修訂明天的實例但沒有修訂紀錄');
    await no(editBatch(t1,[[rTm,{...rev(tB,tomorrow,wb,1),spec:specOf(tA,wa)}]]),'修訂明天的實例但 spec 還是舊版');
    await no(editBatch(t1,[[rTm,rev(tB,tomorrow,[...wb,'w_cA_cat'],1)]]),'修訂後的字比新的每日字數多');
    await no(editBatch(t2,[[rTm,rev(tB,tomorrow,wb,1,{revisions:{v1:{by:'bhcst0002',at:serverTimestamp(),wasCancelled:false}}})]]),'乙班老師修訂');
    await no(editBatch(t1,[[rTm,rev(tB,tomorrow,wb,1,{dueDate:day(9)})]]),'修訂時改了日期');
    await no(editBatch(t1,[[rTm,rev(tB,tomorrow,wb,1,{revisions:{v1:{by:'bhcst0001',at:new Date(),wasCancelled:false}}})]]),'修訂紀錄的時間用裝置的');
    await ok(editBatch(t1,[[rTm,rev(tB,tomorrow,wb,1)],['taskAB0001_'+d2f,rev(tB,d2f,wb,1)]]),'改成 B 單元：任務 v2＋明天、後天的實例修訂成 v2（留 v1 的修訂紀錄）');
    let rToday=await peek('vm_task_runs',rT), rTom=await peek('vm_task_runs',rTm);
    eq([rToday?.spec?.taskVersion,rToday?.spec?.scope?.unitIds,rToday?.spec?.dailyCount,rToday?.spec?.pass?.minAccuracy],[1,['uA'],3,80],'today keeps A');
    eq([rTom?.spec?.taskVersion,rTom?.spec?.scope?.unitIds,rTom?.spec?.pass?.minAccuracy,Object.keys(rTom?.revisions||{})],[2,['uB'],50,['v1']],'tomorrow is B');
    await no(updateDoc(RUN(t1,rT),{spec:specOf(tB,wb)}),'直接改今天實例的 spec');
    await no(updateDoc(RUN(admin,rT),{'spec.pass':{minAccuracy:50}}),'主管直接改今天實例的門檻');
    await no(setDoc(RUN(t1,rT),run(tB,'taskAB0001',today,wb)),'整份覆寫今天的實例');
    // 取消：只有明天以後、只加 cancelled
    const cancel=(by,reason='teacher')=>({cancelled:{by,at:serverTimestamp(),reason}});
    await no(updateDoc(RUN(t1,rT),cancel('bhcst0001')),'取消今天的實例');
    await no(updateDoc(RUN(t1,rY),cancel('bhcst0001')),'取消昨天的實例');
    await no(updateDoc(RUN(t2,'taskAB0001_'+d3f),cancel('bhcst0002')),'乙班老師取消');
    await no(updateDoc(RUN(s1,'taskAB0001_'+d3f),cancel('bhcs00001')),'學生取消');
    await no(updateDoc(RUN(t1,'taskAB0001_'+d3f),{...cancel('bhcst0001'),dueDate:day(9)}),'取消時順便改別的欄位');
    await no(updateDoc(RUN(t1,'taskAB0001_'+d3f),cancel('bhcst0001','whatever')),'取消的原因不在清單');
    await no(updateDoc(RUN(t1,'taskAB0001_'+d3f),cancel('bhcst0002')),'取消者寫成別人');
    await ok(updateDoc(RUN(t1,'taskAB0001_'+d3f),cancel('bhcst0001')),'取消大後天的實例（明寫）');
    await no(updateDoc(RUN(t1,'taskAB0001_'+d3f),cancel('bhcst0001','outOfRange')),'取消兩次');
    await no(deleteDoc(RUN(t1,'taskAB0001_'+d3f)),'老師刪實例');
    // 取消過的又用到（改任務 v3）：用修訂恢復，修訂紀錄記 wasCancelled
    const tC={...tB,version:3};
    await ok((()=>{ const b=writeBatch(t1); b.update(T(t1,'taskAB0001'),{version:3,updatedAt:serverTimestamp()});
      b.update(RUN(t1,'taskAB0001_'+d3f),{spec:specOf(tC,wb),revisions:{v1:{by:'bhcst0001',at:serverTimestamp(),wasCancelled:true}},cancelled:deleteField()}); return b.commit(); })(),'改任務 v3：恢復取消過的實例（修訂紀錄 wasCancelled）');
    // 今天的實例續做：照 v1 批改（錯題要在 v1 的字裡；門檻 80：首次答對率 60 → 沒達標）
    const started=(await peek('vm_task_progress',rT+'_bhcs00001'))?.startedAt??null;
    const done=(o={})=>({status:'done',startedAt:started,completedAt:serverTimestamp(),firstTryRate:60,wrongIds:['w_cA_cat','w_cA_bat'],late:false,passed:false,fullyDone:false,updatedAt:serverTimestamp(),...o});
    await no(updateDoc(P(s1,rT+'_bhcs00001'),done({wrongIds:['w_cA_rat']})),'錯題不在今天實例（v1）的字裡');
    await no(updateDoc(P(s1,rT+'_bhcs00001'),done({passed:true})),'照新門檻 50 算成達標（今天的實例門檻是 v1 的 80）');
    await ok(updateDoc(P(s1,rT+'_bhcs00001'),done()),'今天續做完成：照 v1 的字、門檻 80 → 沒達標');
    // 隔天補做（昨天的實例）：照 v1，late
    await ok(setDoc(P(s1,rY+'_bhcs00001'),prog(rY,'bhcs00001',{status:'done',startedAt:serverTimestamp(),completedAt:serverTimestamp(),firstTryRate:90,wrongIds:[],late:true,passed:true,fullyDone:true,fullyDoneAt:serverTimestamp()})),'補做昨天的實例：照 v1、late、全對所以全部完成');
    await no(setDoc(P(s1,rY+'_bhcs00005'),prog(rY,'bhcs00005',{status:'done',startedAt:serverTimestamp(),completedAt:serverTimestamp(),firstTryRate:90,wrongIds:[],late:true,passed:true,fullyDone:true,fullyDoneAt:serverTimestamp()})),'替別人補做');
    // 取消的實例不能寫進度（種子直接放一個今天已取消的實例）
    await seed(db=>setDoc(doc(db,'vm_task_runs','taskCancel1_'+today),{...run(tA,'taskCancel1',today,wa),createdAt:new Date(),cancelled:{by:'bhcst0001',at:new Date(),reason:'teacher'}}));
    await seed(db=>setDoc(doc(db,'vm_tasks','taskCancel1'),{...tA,createdAt:new Date(),updatedAt:new Date()}));
    await no(setDoc(P(s1,'taskCancel1_'+today+'_bhcs00001'),prog('taskCancel1_'+today,'bhcs00001')),'取消的實例寫進度');
    // 新的任務用 B
    const tNew=task({scope:{type:'unit',courseId:'cA',unitIds:['uB']},dailyCount:2,pass:{minAccuracy:50}});
    await ok((()=>{ const b=writeBatch(t1); b.set(T(t1,'taskNewB01'),tNew); b.set(RUN(t1,'taskNewB01_'+today),run(tNew,'taskNewB01',today,wb)); return b.commit(); })(),'新的任務用 B 單元');
    // 讀取
    await ok(getDoc(RUN(s1,rT)),'甲班學生讀今天的實例'); await no(getDoc(RUN(s2,rT)),'乙班學生讀甲班實例'); await no(getDoc(RUN(tE,rT)),'未分班老師讀實例');
    await ok(getDocs(query(collection(s1,'vm_task_runs'),where('classId','==',A),where('audience','array-contains-any',['*','bhcs00001']))),'學生查派給自己的實例');
    await no(getDocs(query(collection(s2,'vm_task_runs'),where('classId','==',A),where('audience','array-contains-any',['*','bhcs00002']))),'乙班學生查甲班實例');
    await no(getDocs(query(collection(s1,'vm_task_runs'),where('classId','==',A))),'學生查實例沒帶 audience');
    await ok(getDocs(query(collection(t1,'vm_task_runs'),where('classId','==',A))),'甲班老師查實例');
    await no(getDocs(query(collection(t2,'vm_task_runs'),where('classId','==',A))),'乙班老師查甲班實例');
    await no(getDocs(query(collection(tE,'vm_task_runs'),where('classId','==',A))),'未分班老師查實例');
    await no(getDocs(collection(t1,'vm_task_runs')),'老師列出全部實例');
    await ok(getDocs(collection(admin,'vm_task_runs')),'主管列出全部實例');

    // ══ P0-2 訂正紀錄 ══
    section='P0-2 訂正';
    const pid=rT+'_bhcs00001';
    // 原錯題 cat、bat；要求訂正（v1）
    await no(updateDoc(P(s1,pid),{corrected:['w_cA_cat','w_cA_hat'],updatedAt:serverTimestamp()}),'訂正裡有不是錯題的字（hat）');
    await no(updateDoc(P(s1,pid),{corrected:['w_cA_zzz'],updatedAt:serverTimestamp()}),'訂正成別的字');
    await no(updateDoc(P(s1,pid),{corrected:[],updatedAt:serverTimestamp()}),'空的訂正');
    await no(updateDoc(P(s1,pid),{corrected:['w_cA_cat','w_cA_cat'],updatedAt:serverTimestamp()}),'訂正重複');
    await no(updateDoc(P(s1,pid),{corrected:['w_cA_cat'],fullyDone:true,fullyDoneAt:serverTimestamp(),updatedAt:serverTimestamp()}),'只訂正 cat 就標成全部完成');
    await ok(updateDoc(P(s1,pid),{corrected:['w_cA_cat'],updatedAt:serverTimestamp()}),'訂正 cat');
    await no(updateDoc(P(s1,pid),{corrected:['w_cA_bat'],updatedAt:serverTimestamp()}),'把 cat 換成 bat（覆寫）');
    await no(updateDoc(P(s1,pid),{corrected:deleteField(),updatedAt:serverTimestamp()}),'拿掉訂正紀錄');
    await no(updateDoc(P(s1,pid),{corrected:['w_cA_bat','w_cA_cat'],fullyDone:true,fullyDoneAt:serverTimestamp(),updatedAt:serverTimestamp()}),'重排（cat 不在最前面）');
    await no(updateDoc(P(s1,pid),{wrongIds:['w_cA_cat'],updatedAt:serverTimestamp()}),'改原錯題');
    await no(updateDoc(P(s1,pid),{wrongIds:['w_cA_cat'],corrected:['w_cA_cat'],fullyDone:true,fullyDoneAt:serverTimestamp(),updatedAt:serverTimestamp()}),'改原錯題讓訂正變完整');
    await no(updateDoc(P(s1,pid),{firstTryRate:100,updatedAt:serverTimestamp()}),'完成後改首次答對率');
    await no(updateDoc(P(s1,pid),{completedAt:serverTimestamp(),updatedAt:serverTimestamp()}),'完成後改完成時間');
    await no(updateDoc(P(s1,pid),{classId:B,updatedAt:serverTimestamp()}),'完成後改班級');
    await no(updateDoc(P(s1,pid),{taskId:'taskNewB01',updatedAt:serverTimestamp()}),'完成後改任務來源');
    await no(updateDoc(P(s1,pid),{taskVersion:2,updatedAt:serverTimestamp()}),'完成後改批改版本');
    await no(updateDoc(P(s1,pid),{passed:true,updatedAt:serverTimestamp()}),'完成後改達標');
    await no(updateDoc(P(s1,pid),{corrected:['w_cA_cat','w_cA_bat'],updatedAt:serverTimestamp()}),'錯題都訂正了卻沒標全部完成');
    await no(updateDoc(P(s1,pid),{corrected:['w_cA_cat','w_cA_bat'],fullyDone:true,updatedAt:serverTimestamp()}),'全部完成沒有時間');
    await no(updateDoc(P(s1,pid),{corrected:['w_cA_cat','w_cA_bat'],fullyDone:true,fullyDoneAt:new Date(),updatedAt:serverTimestamp()}),'全部完成時間用學生端的');
    await ok(updateDoc(P(s1,pid),{corrected:['w_cA_cat','w_cA_bat'],fullyDone:true,fullyDoneAt:serverTimestamp(),updatedAt:serverTimestamp()}),'再加 bat → 任務全部完成');
    await no(updateDoc(P(s1,pid),{fullyDone:false,updatedAt:serverTimestamp()}),'全部完成改回沒完成');
    await no(updateDoc(P(s1,pid),{fullyDoneAt:serverTimestamp(),updatedAt:serverTimestamp()}),'重設全部完成時間');
    await no(updateDoc(P(t1,pid),{corrected:['w_cA_cat','w_cA_bat','w_cA_hat'],updatedAt:serverTimestamp()}),'老師替學生改訂正');
    const p2=await peek('vm_task_progress',pid);
    eq([p2?.corrected,p2?.wrongIds,p2?.firstTryRate,p2?.fullyDone,p2?.passed],[['w_cA_cat','w_cA_bat'],['w_cA_cat','w_cA_bat'],60,true,false],'progress after corrections');
    // 完成那一次：要求訂正又有錯題 → fullyDone 一定是 false；不能在完成那一次就帶訂正
    const r5='taskAB0001_'+today;
    await ok(setDoc(P(s5,r5+'_bhcs00005'),prog(r5,'bhcs00005',{status:'inProgress',startedAt:serverTimestamp()})),'bhcs00005 開始');
    const st5=(await peek('vm_task_progress',r5+'_bhcs00005'))?.startedAt??null;
    const d5=o=>({status:'done',startedAt:st5,completedAt:serverTimestamp(),firstTryRate:90,wrongIds:['w_cA_hat'],late:false,passed:true,updatedAt:serverTimestamp(),...o});
    await no(updateDoc(P(s5,r5+'_bhcs00005'),d5({fullyDone:true,fullyDoneAt:serverTimestamp()})),'要求訂正、有錯題，完成時就標全部完成');
    await no(updateDoc(P(s5,r5+'_bhcs00005'),d5({fullyDone:false,corrected:['w_cA_hat']})),'完成那一次就帶訂正');
    await no(updateDoc(P(s5,r5+'_bhcs00005'),d5({})),'完成時沒寫 fullyDone');
    await ok(updateDoc(P(s5,r5+'_bhcs00005'),d5({fullyDone:false})),'完成（測驗完成、任務還要訂正）');
    // 不要求訂正的任務：完成就是全部完成
    const tN=task({requireCorrection:false,reward:false});
    await ok((()=>{ const b=writeBatch(t1); b.set(T(t1,'taskNoCorr1'),tN); b.set(RUN(t1,'taskNoCorr1_'+today),run(tN,'taskNoCorr1',today,wa)); return b.commit(); })(),'不要求訂正的任務');
    const rn='taskNoCorr1_'+today;
    const dn=o=>prog(rn,'bhcs00001',{status:'done',startedAt:serverTimestamp(),completedAt:serverTimestamp(),firstTryRate:70,wrongIds:['w_cA_cat'],late:false,passed:false,...o});
    await no(setDoc(P(s1,rn+'_bhcs00001'),dn({fullyDone:false})),'不要求訂正卻標沒全部完成');
    await ok(setDoc(P(s1,rn+'_bhcs00001'),dn({fullyDone:true,fullyDoneAt:serverTimestamp()})),'不要求訂正：完成＝全部完成');
    await ok(updateDoc(P(s1,rn+'_bhcs00001'),{corrected:['w_cA_cat'],updatedAt:serverTimestamp()}),'不要求訂正也可以自己訂正（只增）');

    // ══ P0-3 作答證據、帳本、確認 ══
    section='P0-3 獎勵';
    const S=(db,id)=>doc(db,'vm_reward_settings',id), L=(db,id)=>doc(db,'vm_reward_ledger',id), AT=(db,id)=>doc(db,'vm_practice_attempts',id), TOT=(db,id)=>doc(db,'vm_reward_totals',id), RK=(db,id)=>doc(db,'vm_rank',id);
    const setting=(lesson,o={})=>({classId:A,lessonId:lesson,version:1,enabled:true,cap:30,conditions:{c30:{points:30,rule:'首次答對 8 成',minAccuracy:80}},updatedBy:'bhcst0001',updatedAt:serverTimestamp(),...o});
    const saveSetting=(db,v)=>{ const b=writeBatch(db); b.set(S(db,v.classId+'_'+v.lessonId),v); b.set(S(db,v.classId+'_'+v.lessonId+'_v'+v.version),v); return b.commit(); };
    await ok(saveSetting(t1,setting('L1')),'L1 設定（上限 30、條件 c30 要 80%）');
    await ok(saveSetting(t1,setting('L6')),'L6 設定（駁回、重送用）');
    await ok(saveSetting(t1,setting('L7',{conditions:{a:{points:20,rule:'a',minAccuracy:0},b:{points:20,rule:'b',minAccuracy:0}}})),'L7 設定（上限 30、兩個條件各 20）');
    await ok(saveSetting(t2,{...setting('L1'),classId:B,updatedBy:'bhcst0002'}),'乙班的 L1 設定');
    const att=(sid,o={})=>({studentId:sid,classId:A,courseId:'cA',unitIds:['uA'],lessonId:'L1',activityId:'listen',questionCount:10,firstTryRate:90,wrongIds:['w_cA_cat'],durationSec:120,submittedAt:serverTimestamp(),...o});
    const a1='bhcs00001_a0000000000000001', a2='bhcs00001_a0000000000000002', aLow='bhcs00001_a0000000000000003', a6='bhcs00001_a0000000000000006', a6b='bhcs00001_a0000000000000007';
    // 作答證據：建一次、不能改、不能刪
    await no(setDoc(AT(s1,'bhcs00005_a0000000000000009'),att('bhcs00005')),'替別人建證據');
    await no(setDoc(AT(s2,'bhcs00002_a0000000000000009'),att('bhcs00002')),'乙班學生建甲班的證據');
    await no(setDoc(AT(s1,'bhcs00001_a0000000000000009'),att('bhcs00001',{courseId:'cB'})),'證據的課程不在這一班');
    await no(setDoc(AT(s1,'bhcs00001_a0000000000000009'),att('bhcs00001',{firstTryRate:101})),'證據答對率 101');
    await no(setDoc(AT(s1,'bhcs00001_a0000000000000009'),att('bhcs00001',{questionCount:1,wrongIds:['w_cA_cat','w_cA_bat']})),'錯題比題數多');
    await no(setDoc(AT(s1,'bhcs00001_a0000000000000009'),att('bhcs00001',{submittedAt:new Date()})),'證據時間用學生端的');
    await no(setDoc(AT(s1,'bhcs00001_x9'),att('bhcs00001')),'證據 ID 格式不對');
    await no(setDoc(AT(s1,'bhcs00001_a0000000000000009'),att('bhcs00001',{score:30})),'證據多出欄位');
    await ok(setDoc(AT(s1,a1),att('bhcs00001')),'自主練習的作答證據 a1（90%）');
    await ok(setDoc(AT(s1,a2),att('bhcs00001',{firstTryRate:95})),'作答證據 a2（95%）');
    await ok(setDoc(AT(s1,aLow),att('bhcs00001',{firstTryRate:70})),'作答證據（70%，未達門檻）');
    await ok(setDoc(AT(s1,a6),att('bhcs00001',{lessonId:'L6'})),'L6 證據 a6');
    await ok(setDoc(AT(s1,a6b),att('bhcs00001',{lessonId:'L6',firstTryRate:85})),'L6 新證據 a6b');
    await no(setDoc(AT(s1,a1),att('bhcs00001',{firstTryRate:100})),'覆寫證據');
    await no(updateDoc(AT(s1,a1),{firstTryRate:100}),'改證據');
    await no(deleteDoc(AT(s1,a1)),'學生刪證據'); await no(deleteDoc(AT(t1,a1)),'老師刪證據'); await no(deleteDoc(AT(admin,a1)),'主管刪證據');
    await ok(getDoc(AT(s1,a1)),'學生讀自己的證據'); await no(getDoc(AT(s5,a1)),'同班別人讀證據'); await no(getDoc(AT(s2,a1)),'乙班學生讀');
    await ok(getDoc(AT(t1,a1)),'甲班老師讀證據'); await no(getDoc(AT(t2,a1)),'乙班老師讀甲班證據'); await no(getDoc(AT(tE,a1)),'未分班老師讀證據');
    await ok(getDocs(query(collection(s1,'vm_practice_attempts'),where('studentId','==','bhcs00001'))),'學生查自己的證據');
    await no(getDocs(query(collection(s1,'vm_practice_attempts'),where('classId','==',A))),'學生查全班證據');
    await ok(getDocs(query(collection(t1,'vm_practice_attempts'),where('classId','==',A))),'甲班老師查證據');
    await no(getDocs(query(collection(t2,'vm_practice_attempts'),where('classId','==',A))),'乙班老師查甲班證據');
    await no(getDocs(collection(t1,'vm_practice_attempts')),'老師列出全部證據');
    await ok(getDocs(collection(admin,'vm_practice_attempts')),'主管列出全部證據');
    // 帳本：自主練習一定要有證據
    const lid=(sid,lesson,cond,cls=A)=>sid+'_'+cls+'_'+lesson+'_'+cond;
    const entry=(sid,lesson,cond,ref,o={})=>({studentId:sid,classId:A,lessonId:lesson,conditionId:cond,source:'practice',sourceRef:ref,settingsVersion:1,amount:30,status:'pending',createdAt:serverTimestamp(),usedRefs:[ref],...o});
    const L1=lid('bhcs00001','L1','c30');
    await no(setDoc(L(s1,L1),{...entry('bhcs00001','L1','c30','practice'),usedRefs:['practice']}),'自主練習的來源只寫 practice（沒有作答證據）');
    await no(setDoc(L(s1,L1),(({usedRefs,...e})=>e)(entry('bhcs00001','L1','c30',a1))),'沒有 usedRefs');
    await no(setDoc(L(s1,L1),entry('bhcs00001','L1','c30',aLow)),'證據的答對率沒達到條件（70 < 80）');
    await no(setDoc(L(s1,L1),entry('bhcs00001','L1','c30',a6)),'證據是別一課的');
    await no(setDoc(L(s1,L1),entry('bhcs00001','L1','c30','bhcs00001_a0000000000000099')),'證據不存在');
    await no(setDoc(L(s5,lid('bhcs00005','L1','c30')),entry('bhcs00005','L1','c30',a1)),'用別人的證據');
    await no(setDoc(L(s1,L1),entry('bhcs00001','L1','c30',a1,{usedRefs:[a2]})),'usedRefs 和 sourceRef 不一樣');
    await ok(setDoc(L(s1,L1),entry('bhcs00001','L1','c30',a1)),'自主練習＋證據 a1 → 待確認 30');
    await no(setDoc(L(s1,L1),entry('bhcs00001','L1','c30',a2)),'同一個鍵用新證據再領（重送）');
    await no(setDoc(L(s1,L1),entry('bhcs00001','L1','c30',rT+'_bhcs00001',{source:'task'})),'同一個鍵改用任務成果領');
    // 任務來源：答對率要夠、看實例的 spec
    await no(setDoc(L(s5,lid('bhcs00005','L1','c30')),entry('bhcs00005','L1','c30',r5+'_bhcs00001',{source:'task'})),'用別人的任務進度領');
    await no(setDoc(L(s1,lid('bhcs00001','L7','a')),entry('bhcs00001','L7','a',rn+'_bhcs00001',{source:'task',amount:20})),'用不計獎勵的任務（實例 spec.reward＝false）領');
    // 駁回、重送（L6）
    const L6=lid('bhcs00001','L6','c30');
    await ok(setDoc(L(s1,L6),entry('bhcs00001','L6','c30',a6)),'L6 待確認（證據 a6）');
    const reject=(db,id,by,reason='錯題太多，請重新練習')=>updateDoc(L(db,id),{status:'rejected',rejectedBy:by,rejectedAt:serverTimestamp(),rejectReason:reason});
    await no(reject(s1,L6,'bhcs00001'),'學生自己駁回');
    await no(reject(t2,L6,'bhcst0002'),'乙班老師駁回');
    await no(reject(tE,L6,'bhcst0008'),'未分班老師駁回');
    await no(reject(t1,L6,'bhcst0001',''),'駁回沒有理由');
    await no(reject(t1,L6,'bhcst0001','x'.repeat(201)),'駁回理由超過 200 字');
    await no(reject(t1,L6,'bhcst0002'),'駁回者寫成別人');
    await no(updateDoc(L(t1,L6),{status:'rejected',rejectedBy:'bhcst0001',rejectedAt:new Date(),rejectReason:'x'}),'駁回時間用裝置的');
    await ok(reject(t1,L6,'bhcst0001'),'甲班老師駁回（理由、操作者、時間）');
    const e6=(await peek('vm_reward_ledger',L6))||{};
    const hist=[{source:'practice',sourceRef:a6,settingsVersion:1,amount:30,rejectedBy:'bhcst0001',rejectedAt:e6.rejectedAt?e6.rejectedAt.toMillis():null,rejectReason:'錯題太多，請重新練習'}];   // 歷史裡的駁回時間存毫秒（陣列裡不能放伺服器時間）
    const resub=(ref,o={})=>({...entry('bhcs00001','L6','c30',ref),createdAt:e6.createdAt??null,usedRefs:[a6,ref],history:hist,resubmittedAt:serverTimestamp(),...o});
    await no(setDoc(L(s1,L6),resub(a6,{usedRefs:[a6,a6]})),'重送同一份證據');
    await no(setDoc(L(s1,L6),resub(a6b,{history:[]})),'重送沒有留駁回歷史');
    await no(setDoc(L(s1,L6),resub(a6b,{history:[{...hist[0],rejectReason:'改掉理由'}]})),'重送改了駁回歷史');
    await no(setDoc(L(s1,L6),resub(a6b,{usedRefs:[a6b]})),'重送拿掉用過的證據');
    await no(setDoc(L(s1,L6),resub(a6b,{createdAt:serverTimestamp()})),'重送改了建立時間');
    await no(setDoc(L(s1,L6),{...resub(a6b),rejectedBy:'bhcst0001',rejectedAt:e6.rejectedAt??null,rejectReason:'x'}),'重送還留著駁回欄位');
    await no(setDoc(L(s1,L6),resub(a6b,{status:'confirmed'})),'重送直接變已確認');
    await no(setDoc(L(s5,L6),resub(a6b)),'別人替他重送');
    await ok(setDoc(L(s1,L6),resub(a6b)),'用新證據 a6b 重送 → 待確認（歷史 1 筆）');
    // 確認：開關、同一個 transaction 四份文件
    const confirm=(db,id,{by,touch=['class','overview','rank'],add=null,cls=A}={})=>runTransaction(db,async tx=>{
      const e=(await tx.get(L(db,id))).data(), ct=TOT(db,e.studentId+'_'+e.classId), rk=RK(db,e.studentId);
      const c=await tx.get(ct), r=await tx.get(rk), amt=add??e.amount, old=c.exists()?c.data():{total:0,byLesson:{}};
      tx.update(L(db,id),{status:'confirmed',confirmedBy:by,confirmedAt:serverTimestamp()});
      if(touch.includes('class')) tx.set(ct,{studentId:e.studentId,classId:e.classId,total:old.total+amt,byLesson:{...old.byLesson,[e.lessonId]:(old.byLesson[e.lessonId]||0)+amt},lastLedgerId:id,updatedAt:serverTimestamp()});
      if(touch.includes('overview')) tx.set(TOT(db,e.studentId),{studentId:e.studentId,total:increment(amt),lastLedgerId:id,updatedAt:serverTimestamp()},{merge:true});
      if(touch.includes('rank')&&r.exists()) tx.update(rk,{rewardTotal:increment(amt)});
    });
    await rollout({rewardConfirm:false});
    await no(confirm(t1,L1,{by:'bhcst0001'}),'確認開關關著（試跑不寫正式新積分）');
    await rollout({rewardConfirm:true});
    eq((await peek('vm_users','bhcs00001'))?.score,200,'pending: still 200');
    await no(confirm(s1,L1,{by:'bhcs00001'}),'學生自己確認');
    await no(confirm(t2,L1,{by:'bhcst0002'}),'乙班老師確認甲班帳本');
    await no(confirm(tE,L1,{by:'bhcst0008'}),'未分班老師確認');
    await no(confirm(t1,L1,{by:'bhcst0001',touch:['class','rank']}),'確認但沒寫總覽');
    await no(confirm(t1,L1,{by:'bhcst0001',touch:['overview','rank']}),'確認但沒寫這一班的累計');
    await no(confirm(t1,L1,{by:'bhcst0001',touch:['class','overview']}),'確認但排名摘要沒跟著改');
    await no(confirm(t1,L1,{by:'bhcst0001',add:60}),'確認時多加');
    await ok(confirm(t1,L1,{by:'bhcst0001'}),'甲班老師確認一次 → 已確認 30');
    const ov=(await peek('vm_reward_totals','bhcs00001'))||{}, rk1=(await peek('vm_rank','bhcs00001'))||{};
    eq(rk1.score+ov.total,230,'200 → 230'); eq(rk1.rewardTotal,30,'rank rewardTotal');
    eq((await peek('vm_users','bhcs00001'))?.score,200,'legacy score not recalculated');
    await no(confirm(t1,L1,{by:'bhcst0001'}),'同一筆確認兩次');
    await no(reject(t1,L1,'bhcst0001'),'駁回已確認的');
    await no(updateDoc(L(t1,L1),{status:'pending'}),'改回待確認');
    await no(setDoc(L(s1,L1),{...entry('bhcs00001','L1','c30',a2),createdAt:(await peek('vm_reward_ledger',L1))?.createdAt??null,usedRefs:[a1,a2],history:[],resubmittedAt:serverTimestamp()}),'已確認的用新證據重送（重領）');
    await no(updateDoc(L(t1,L1),{amount:0}),'老師改金額（回扣）');
    await no(deleteDoc(L(admin,L1)),'主管刪帳本');
    // 版本改了：同一個鍵還是同一筆
    await ok(saveSetting(t1,setting('L1',{version:2,conditions:{c30:{points:30,rule:'改說明',minAccuracy:80}}})),'L1 設定第 2 版');
    await no(setDoc(L(s1,L1),entry('bhcs00001','L1','c30',a2,{settingsVersion:2})),'用第 2 版再領同一個條件');
    // 確認重送後的 L6
    await ok(confirm(t1,L6,{by:'bhcst0001'}),'確認重送後的 L6');
    eq((await peek('vm_reward_totals','bhcs00001'))?.total,60,'two confirmations = 60');
    // 上限：L7 兩個條件各 20，上限 30
    const a7='bhcs00001_a0000000000000017';
    await ok(setDoc(AT(s1,a7),att('bhcs00001',{lessonId:'L7'})),'L7 證據');
    await ok(setDoc(L(s1,lid('bhcs00001','L7','a')),entry('bhcs00001','L7','a',a7,{amount:20})),'L7 a 待確認 20');
    await ok(setDoc(L(s1,lid('bhcs00001','L7','b')),entry('bhcs00001','L7','b',a7,{amount:20})),'L7 b 待確認 20（規則建立時不算上限）');
    await ok(confirm(t1,lid('bhcs00001','L7','a'),{by:'bhcst0001'}),'確認 L7 a');
    await no(confirm(t1,lid('bhcs00001','L7','b'),{by:'bhcst0001'}),'確認 L7 b 會超過上限 30');
    // 排名摘要：學生寫排名時 rewardTotal 要等於總覽
    const rankDoc=o=>({name:'合○1',score:200,classes:[A],learned:0,done:0,updatedAt:2,...o});
    const tot1=(await peek('vm_reward_totals','bhcs00001'))?.total??0;
    await no(setDoc(RK(s1,'bhcs00001'),rankDoc({})),'舊版 app.js 整份覆寫排名、沒有 rewardTotal（已知相容性依賴）');
    await no(setDoc(RK(s1,'bhcs00001'),rankDoc({rewardTotal:999})),'學生把 rewardTotal 改大');
    await ok(setDoc(RK(s1,'bhcs00001'),rankDoc({rewardTotal:tot1})),'學生寫排名（rewardTotal＝總覽）');
    await no(updateDoc(RK(t1,'bhcs00001'),{rewardTotal:999}),'老師直接改排名的 rewardTotal');

    // ══ P0-4 累計分班與權限 ══
    section='P0-4 權限';
    // 跨班學生 bhcs00003：甲班、乙班各有一筆已確認
    const a3A='bhcs00003_a0000000000000031', a3B='bhcs00003_a0000000000000032';
    await ok(setDoc(AT(s3,a3A),att('bhcs00003')),'跨班生甲班證據');
    await ok(setDoc(AT(s3,a3B),att('bhcs00003',{classId:B,courseId:'cB'})),'跨班生乙班證據');
    await ok(setDoc(L(s3,lid('bhcs00003','L1','c30')),entry('bhcs00003','L1','c30',a3A,{settingsVersion:2})),'跨班生甲班待確認（甲班 L1 現在是第 2 版）');
    await ok(setDoc(L(s3,lid('bhcs00003','L1','c30',B)),{...entry('bhcs00003','L1','c30',a3B),classId:B}),'跨班生乙班待確認');
    await ok(confirm(t1,lid('bhcs00003','L1','c30'),{by:'bhcst0001'}),'甲班老師確認甲班的');
    await no(confirm(t1,lid('bhcs00003','L1','c30',B),{by:'bhcst0001'}),'甲班老師確認跨班生乙班的');
    await ok(confirm(t2,lid('bhcs00003','L1','c30',B),{by:'bhcst0002'}),'乙班老師確認乙班的');
    // 舊的單一文件 vm_reward_totals/{學號} 有所有班的 byLesson：platform-13 的規則讓乙班老師讀 → 這就是缺陷
    await no(getDoc(TOT(t2,'bhcs00003')),'乙班老師讀跨班生的總覽（含甲班）');
    await no(getDoc(TOT(t1,'bhcs00003')),'甲班老師讀跨班生的總覽');
    await no(getDoc(TOT(t2,'bhcs00003_'+A)),'乙班老師讀跨班生甲班的明細');
    await ok(getDoc(TOT(t2,'bhcs00003_'+B)),'乙班老師讀跨班生乙班的明細');
    await ok(getDoc(TOT(t1,'bhcs00003_'+A)),'甲班老師讀跨班生甲班的明細');
    await no(getDoc(TOT(tE,'bhcs00003_'+A)),'未分班老師讀明細');
    await ok(getDoc(TOT(s3,'bhcs00003')),'跨班生讀自己的總覽'); await ok(getDoc(TOT(s3,'bhcs00003_'+B)),'跨班生讀自己乙班的明細');
    await no(getDoc(TOT(s1,'bhcs00003')),'同班別人讀總覽'); await no(getDoc(TOT(s1,'bhcs00003_'+A)),'同班別人讀明細');
    await ok(getDoc(TOT(admin,'bhcs00003')),'主管讀總覽'); await ok(getDoc(TOT(admin,'bhcs00003_'+A)),'主管讀明細');
    const ovs=(await peek('vm_reward_totals','bhcs00003'))||{};
    eq(Object.keys(ovs).sort(),['lastLedgerId','studentId','total','updatedAt'],'overview has no per-class breakdown'); eq(ovs.total,60,'overview total');
    await ok(getDocs(query(collection(t1,'vm_reward_totals'),where('classId','==',A))),'甲班老師查自己班的明細');
    await no(getDocs(query(collection(t2,'vm_reward_totals'),where('classId','==',A))),'乙班老師查甲班的明細');
    await no(getDocs(query(collection(tE,'vm_reward_totals'),where('classId','==',A))),'未分班老師查明細');
    await ok(getDocs(query(collection(s3,'vm_reward_totals'),where('studentId','==','bhcs00003'))),'學生查自己的累計');
    await no(getDocs(query(collection(s3,'vm_reward_totals'),where('classId','==',A))),'學生查全班累計');
    await no(getDocs(collection(t1,'vm_reward_totals')),'老師列出全部累計');
    await ok(getDocs(collection(admin,'vm_reward_totals')),'主管列出全部累計');
    await ok(getDoc(TOT(s2,'bhcs00002')),'學生讀自己還沒有的總覽（回「沒有」）');
    await no(getDoc(TOT(s2,'bhcs00009')),'學生讀別人還沒有的總覽');
    await no(getDoc(TOT(t1,'bhcs00009')),'老師讀還沒有的總覽');
    await ok(getDoc(TOT(t1,'bhcs00009_'+A)),'老師讀自己班還沒有的明細');
    await no(getDoc(TOT(t1,'bhcs00009_'+B)),'老師讀別班還沒有的明細');
    // 累計只能跟著確認寫
    await no(setDoc(TOT(t1,'bhcs00003_'+A),{studentId:'bhcs00003',classId:A,total:999,byLesson:{},lastLedgerId:'x',updatedAt:serverTimestamp()}),'老師直接改明細');
    await no(setDoc(TOT(admin,'bhcs00003'),{studentId:'bhcs00003',total:999,lastLedgerId:'x',updatedAt:serverTimestamp()},{merge:true}),'主管直接改總覽');
    await no(setDoc(TOT(s3,'bhcs00003'),{total:0},{merge:true}),'學生把總覽歸零');
    await no(deleteDoc(TOT(admin,'bhcs00003')),'刪總覽');
    // 帳本、設定、任務、進度：別班、未分班
    await ok(getDoc(L(t1,L1)),'甲班老師讀帳本'); await no(getDoc(L(t2,L1)),'乙班老師讀甲班帳本'); await no(getDoc(L(tE,L1)),'未分班老師讀帳本');
    await ok(getDocs(query(collection(t1,'vm_reward_ledger'),where('classId','==',A),where('status','==','pending'))),'老師查自己班待確認');
    await no(getDocs(query(collection(t2,'vm_reward_ledger'),where('classId','==',A))),'乙班老師查甲班帳本');
    await no(getDocs(query(collection(tE,'vm_reward_ledger'),where('classId','==',A))),'未分班老師查帳本');
    await ok(getDocs(query(collection(s3,'vm_reward_ledger'),where('studentId','==','bhcs00003'))),'跨班生查自己的帳本（兩班）');
    await no(getDocs(query(collection(s3,'vm_reward_ledger'),where('classId','==',B))),'跨班生查乙班全班帳本');
    await ok(getDocs(collection(admin,'vm_reward_ledger')),'主管列出帳本');
    await no(getDoc(S(tE,A+'_L1')),'未分班老師讀設定'); await no(getDocs(query(collection(tE,'vm_reward_settings'),where('classId','==',A))),'未分班老師查設定');
    await no(saveSetting(tE,{...setting('L9'),updatedBy:'bhcst0008'}),'未分班老師改設定');
    await ok(getDoc(S(s3,B+'_L1')),'跨班生讀乙班設定'); await no(getDoc(S(s1,B+'_L1')),'甲班學生讀乙班設定');
    await no(getDoc(T(tE,'taskAB0001')),'未分班老師讀任務'); await no(getDoc(P(tE,pid)),'未分班老師讀進度');
    await no(getDocs(query(collection(tE,'vm_task_progress'),where('classId','==',A))),'未分班老師查進度');
    await ok(getDocs(query(collection(t1,'vm_task_progress'),where('classId','==',A))),'甲班老師查進度');
    await no(getDocs(query(collection(t2,'vm_task_progress'),where('classId','==',A))),'乙班老師查甲班進度');
    await ok(getDocs(query(collection(s3,'vm_task_progress'),where('studentId','==','bhcs00003'))),'跨班生查自己的進度');
    await no(getDoc(P(s3,pid)),'跨班生讀同班別人的進度');
    await ok(getDocs(collection(admin,'vm_task_progress')),'主管列出進度');
    await no(setDoc(P(admin,rT+'_bhcs00003'),prog(rT,'bhcs00003')),'主管替學生寫進度');
    // 班級異動：移班、改班後規則每次重讀帳號
    await seed(db=>setDoc(doc(db,'vm_accounts','bhcs00005'),{role:'student',name:'合成生5',classes:[B],uid:'uid5'}));
    await no(setDoc(AT(s5,'bhcs00005_a0000000000000051'),att('bhcs00005')),'移到乙班後建甲班證據');
    await no(getDocs(query(collection(s5,'vm_task_runs'),where('classId','==',A),where('audience','array-contains-any',['*','bhcs00005']))),'移到乙班後查甲班實例');
    await no(updateDoc(P(s5,r5+'_bhcs00005'),{corrected:['w_cA_hat'],updatedAt:serverTimestamp()}),'移到乙班後訂正甲班任務');
    await seed(db=>setDoc(doc(db,'vm_accounts','bhcs00005'),{role:'student',name:'合成生5',classes:[A],uid:'uid5'}));
    await ok(updateDoc(P(s5,r5+'_bhcs00005'),{corrected:['w_cA_hat'],fullyDone:true,fullyDoneAt:serverTimestamp(),updatedAt:serverTimestamp()}),'移回甲班後訂正（全部完成）');
    const a5='bhcs00005_a0000000000000052';
    await ok(setDoc(AT(s5,a5),att('bhcs00005')),'bhcs00005 證據');
    await ok(setDoc(L(s5,lid('bhcs00005','L1','c30')),entry('bhcs00005','L1','c30',a5,{settingsVersion:2})),'bhcs00005 待確認（第 2 版）');
    await seed(db=>setDoc(doc(db,'vm_accounts','bhcst0001'),{role:'admin',assignedClasses:[B]}));
    await no(confirm(t1,lid('bhcs00005','L1','c30'),{by:'bhcst0001'}),'老師改到乙班後確認甲班');
    await no(reject(t1,lid('bhcs00005','L1','c30'),'bhcst0001'),'老師改到乙班後駁回甲班');
    await no(getDoc(TOT(t1,'bhcs00003_'+A)),'老師改到乙班後讀甲班明細');
    await ok(getDoc(TOT(t1,'bhcs00003_'+B)),'老師改到乙班後讀乙班明細');
    await seed(db=>setDoc(doc(db,'vm_accounts','bhcst0001'),{role:'admin',assignedClasses:[A]}));
    await ok(confirm(admin,lid('bhcs00005','L1','c30'),{by:'admin'}),'主管確認');

    section='教材指紋與範圍';
    await seed(async db=>{await setDoc(doc(db,'vm_bundles','w_cA'),{cid:'cA',ver:1,words:{w_cA_cat:{cid:'cA',en:'cat',zh:'貓'},w_cA_hat:{cid:'cA',en:'hat',zh:'帽子'}}});await setDoc(doc(db,'vm_bundles','r_cA'),{cid:'cA',ver:1,src:{cB:1},words:{w_cB_pen:{cid:'cB',en:'pen',zh:'筆'}}});await setDoc(doc(db,'vm_bundles','w_cB'),{cid:'cB',ver:1,words:{w_cB_pen:{cid:'cB',en:'pen',zh:'筆'},w_cB_dog:{cid:'cB',en:'dog',zh:'狗'}}});});
    const stamped=task({reward:false,rewardVersion:null,scope:{type:'course',courseId:'cA'}}),stamp='m1-'+'ab'.repeat(32);
    await rollout({});
    await ok(mk('taskMatOld1',stamped,[[today,['w_cA_cat']]]),'準備期間舊規則形狀仍可建立');
    await no(mk('taskMatBad1',stamped,[[today,['w_cA_cat']]],{materialStamp:'wrong'}),'指紋格式錯即使旗標關著仍拒絕');
    await no(mk('taskMatBad2',stamped,[[today,['w_cB_dog']]],{materialStamp:stamp}),'不能指派未借入的外班字');
    const selected=task({reward:false,rewardVersion:null,scope:{type:'words',courseId:'cA',wordIds:['w_cA_cat','w_cB_dog']}});
    await no(mk('taskMatBad3',selected,[[today,['w_cA_cat']]],{materialStamp:stamp}),'部分單字範圍也不能混入外班未借字');
    await ok(saveSetting(t1,setting('Lmaterial')),'教材驗證獎勵設定');
    const rewarded=task({lessonId:'Lmaterial',reward:true,rewardVersion:1,scope:{type:'course',courseId:'cA'}}),oldReward='taskMatRold_'+today;
    const completeRun=r=>prog(r,'bhcs00001',{status:'done',startedAt:serverTimestamp(),completedAt:serverTimestamp(),firstTryRate:100,wrongIds:[],late:false,passed:true,fullyDone:true,fullyDoneAt:serverTimestamp()});
    await ok(mk('taskMatRold',rewarded,[[today,['w_cA_cat']]]),'準備期間舊任務仍可建立');
    await ok(setDoc(P(s1,oldReward+'_bhcs00001'),completeRun(oldReward)),'舊任務原已完成紀錄');
    await rollout({taskMaterialsRequired:true});
    await no(mk('taskMatBad4',stamped,[[today,['w_cA_cat']]]),'啟用後拒絕無指紋新實例');
    await ok(mk('taskMatGood',stamped,[[today,['w_cA_cat','w_cB_pen']]],{materialStamp:stamp}),'新實例接受本課及已借入的字');
    const mr='taskMatGood_'+today,oldr='taskMatOld1_'+today;
    await ok(getDoc(RUN(s1,oldr)),'舊歷史仍可讀');
    await no(setDoc(P(s1,oldr+'_bhcs00001'),prog(oldr,'bhcs00001',{status:'inProgress',startedAt:serverTimestamp()})),'開旗標後未有指紋的舊任務不得開始');
    await ok(setDoc(P(s1,mr+'_bhcs00001'),prog(mr,'bhcs00001',{status:'inProgress',startedAt:serverTimestamp()})),'有指紋的實例可正常開始');
    await no(updateDoc(RUN(admin,mr),{'spec.materialStamp':'m1-'+'cd'.repeat(32)}),'今天原指紋連主管也不能覆寫');
    const rewardKey=lid('bhcs00001','Lmaterial','c30');
    await no(setDoc(L(s1,rewardKey),entry('bhcs00001','Lmaterial','c30',oldReward+'_bhcs00001',{source:'task'})),'啟用後舊無指紋任務不能新申領獎勵');
    const newReward='taskMatRnew_'+today;
    await ok(mk('taskMatRnew',rewarded,[[today,['w_cA_cat']]],{materialStamp:stamp}),'有指紋的獎勵任務');
    await ok(setDoc(P(s1,newReward+'_bhcs00001'),completeRun(newReward)),'有指紋的任務可完成');
    await ok(setDoc(L(s1,rewardKey),entry('bhcs00001','Lmaterial','c30',newReward+'_bhcs00001',{source:'task'})),'有指紋的已完成任務可申請待確認獎勵');


    const summary=Object.entries(counts).map(([k,v])=>`${k} ${v.allow} allowed / ${v.deny} denied`).join('; ');
    const all=Object.values(counts).reduce((a,v)=>[a[0]+v.allow,a[1]+v.deny],[0,0]);
    if(misses.length){ console.log(misses.length+' differences from the platform-14 contract:\n'+misses.join('\n')); process.exit(1); }
    console.log(`PASS vocab platform-14 P0: ${all[0]} allowed, ${all[1]} denied — ${summary}.`);
  }finally{ await env.cleanup(); }
})().catch(e=>{console.error(e);process.exit(1);});
