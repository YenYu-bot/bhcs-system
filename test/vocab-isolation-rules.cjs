// VocabMaster 班級隔離（2026-12）：教材分班讀取、學生只讀自己班的設定、錯題紀錄／拼讀技能（vm_practice、vm_skills）、
// 嚴格模式下學生寫學習紀錄（分數要和這一次的欄位一致、op id 不能重用、排名同一次改）、帳號切換、讀取次數。
// 只接受 Firestore Emulator，資料全是合成的，不會碰到正式的 bhcs-system 專案。
// 執行：firebase emulators:exec --config firebase.cleaning-emulator.json --only firestore "node test/vocab-isolation-rules.cjs"
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,collection,getDoc,getDocs,setDoc,updateDoc,deleteDoc,query,where,writeBatch,runTransaction,serverTimestamp}=require('firebase/firestore');
const day=offset=>new Date(Date.now()+(8+24*offset)*3600000).toISOString().slice(0,10);   // 台灣日期

let allows=0, denies=0;
const ok=async (p,label)=>{ try{ await assertSucceeds(p); allows++; }catch(e){ throw Error('expected ALLOW: '+label+' — '+e.message); } };
const no=async (p,label)=>{ try{ await assertFails(p); denies++; }catch(e){ throw Error('expected DENY: '+label+' — '+e.message); } };

(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST) throw Error('Use only the Firestore emulator.');
  const env=await initializeTestEnvironment({projectId:'demo-bhcs-vocab-isolation',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  const as=(uid,email)=>env.authenticatedContext(uid,{email}).firestore();
  const A='合成-甲班', B='合成-乙班', C='合成-丙班';
  const admin=as('adminUid','admin@bhcs.local');
  const t1=as('t1Uid','bhcst0001@bhcs.local');       // 甲班老師
  const t2=as('t2Uid','bhcst0002@bhcs.local');       // 乙班老師
  const s1=as('uid1','bhcs00001@stu.bhcs.local');    // 甲班
  const s2=as('uid2','bhcs00002@stu.bhcs.local');    // 乙班
  const s3=as('uid3','bhcs00003@stu.bhcs.local');    // 甲班＋乙班（雙班）
  const s4=as('uid4','bhcs00004@stu.bhcs.local');    // 丙班
  const guest=env.unauthenticatedContext().firestore();
  const today=day(0), yesterday=day(-1), older=day(-3), future=day(2);
  const seed=fn=>env.withSecurityRulesDisabled(async c=>fn(c.firestore()));
  const rollout=flags=>seed(db=>setDoc(doc(db,'vm_settings','class_progress_rollout'),flags));
  const W=(db,cid)=>doc(db,'vm_bundles','w_'+cid);
  try{
    await seed(async db=>{
      await setDoc(doc(db,'teachers','t1Uid'),{userId:'bhcst0001',name:'合成老師一'});
      await setDoc(doc(db,'teachers','t2Uid'),{userId:'bhcst0002',name:'合成老師二'});
      await setDoc(doc(db,'vm_accounts','bhcst0001'),{role:'admin',assignedClasses:[A]});
      await setDoc(doc(db,'vm_accounts','bhcst0002'),{role:'admin',assignedClasses:[B]});
      const stu=[['1',[A],'合成生甲'],['2',[B],'合成生乙'],['3',[A,B],'合成生丙'],['4',[C],'合成生丁']];
      for(const [n,classes,name] of stu){
        await setDoc(doc(db,'vm_uids','uid'+n),{accountId:'bhcs0000'+n,role:'student'});
        await setDoc(doc(db,'vm_accounts','bhcs0000'+n),{role:'student',name,classes,uid:'uid'+n});
      }
      // 單元引用單字（多對多）：甲班的 cA 有單元引用 cRef 的字 → _index.s.cRef＝['cA']（只是登記），
      // 借來的字由匯入工具投影到 r_cA（2026-12-24 起，_index.s 不再讓甲班讀整份 w_cRef）
      await setDoc(doc(db,'vm_bundles','_index'),{c:1,w:{cA:1,cB:1,cAB:1,cX:1,cRef:1,cLegacy:1},r:{cA:1},s:{cRef:['cA']}});
      await setDoc(doc(db,'vm_bundles','courses'),{ver:1,items:{
        cA:{name:'甲班課本',classIds:[A]}, cB:{name:'乙班課本',classIds:[B]}, cAB:{name:'共用',classIds:[A,B]},
        cX:{name:'主管還沒分派',classIds:[]}, cRef:{name:'丙班課本（甲班的單元引用它的字）',classIds:[C]}, cLegacy:{name:'舊欄位',classId:B}}});
      for(const cid of ['cA','cB','cAB','cX','cRef','cLegacy']) await setDoc(doc(db,'vm_bundles','w_'+cid),{cid,ver:1,words:{['w_'+cid+'_1']:{en:'cat',zh:'貓',cid}}});
      await setDoc(doc(db,'vm_bundles','r_cA'),{cid:'cA',ver:1,words:{w_cRef_1:{en:'cat',zh:'貓',cid:'cRef'}}});
      await setDoc(doc(db,'vm_bundles','trash'),{items:{}});
      await setDoc(doc(db,'vm_words','w1'),{en:'apple',zh:'蘋果',cid:'cB'});
      await setDoc(doc(db,'vm_courses','cB'),{name:'舊集合',classIds:[B]});
      for(const c of [A,B,C]){ await setDoc(doc(db,'vm_class_settings',c),{newWordsPerDay:5}); await setDoc(doc(db,'vm_daily_plan',c+'_'+today),{wordIds:['w']}); await setDoc(doc(db,'vm_classes',c),{level:'國小',grade:c}); }
      await setDoc(doc(db,'vm_grammar_sets','gs1'),{name:'合成文法',count:4});
      await setDoc(doc(db,'vm_grammar_sets','gsNoCount'),{name:'沒有題數欄位的舊題組'});
    });

    // ── 1. 教材：學生只讀分派給自己班的單字包（含被引用的課程），課程清單人人可讀 ──
    for(const db of [s1,s2,s3,s4]){ await ok(getDoc(doc(db,'vm_bundles','_index')),'student reads _index'); await ok(getDoc(doc(db,'vm_bundles','courses')),'student reads course list'); }
    await ok(getDoc(W(s1,'cA')),'甲 reads own class bundle');
    await ok(getDoc(W(s1,'cAB')),'甲 reads shared-class bundle');
    await no(getDoc(W(s1,'cRef')),'甲 reads whole bundle referenced by own course unit (_index.s no longer grants it)');
    await ok(getDoc(doc(s1,'vm_bundles','r_cA')),'甲 reads the borrowed-word projection of own course');
    await no(getDoc(doc(s2,'vm_bundles','r_cA')),'乙 reads 甲 borrowed-word projection');
    await no(getDoc(W(s1,'cB')),'甲 reads 乙 bundle');
    await no(getDoc(W(s1,'cLegacy')),'甲 reads 乙 legacy-classId bundle');
    await no(getDoc(W(s1,'cX')),'甲 reads unassigned bundle');
    await no(getDoc(W(s1,'nope')),'甲 reads bundle of missing course');
    await ok(getDoc(W(s2,'cB')),'乙 reads own');
    await ok(getDoc(W(s2,'cLegacy')),'乙 reads legacy classId course');
    await no(getDoc(W(s2,'cA')),'乙 reads 甲');
    await no(getDoc(W(s2,'cRef')),'乙 reads 丙 bundle (shared to 甲 only)');
    await ok(getDoc(W(s3,'cA')),'雙班 reads 甲'); await ok(getDoc(W(s3,'cB')),'雙班 reads 乙'); await no(getDoc(W(s3,'cRef')),'雙班 reads whole w_cRef via 甲 reference'); await ok(getDoc(doc(s3,'vm_bundles','r_cA')),'雙班 reads 甲 projection');
    await no(getDoc(W(s3,'cX')),'雙班 reads unassigned');
    await ok(getDoc(W(s4,'cRef')),'丙 reads own (home of referenced words)');
    await no(getDoc(W(s4,'cA')),'丙 reads 甲 (reference is one-way)');
    await no(getDoc(W(guest,'cA')),'guest reads bundle');
    await no(getDoc(doc(guest,'vm_bundles','_index')),'guest reads index');
    await no(getDoc(doc(s1,'vm_bundles','trash')),'student reads trash');
    await no(getDocs(collection(s1,'vm_bundles')),'student lists bundles');
    await no(setDoc(W(s1,'cA'),{cid:'cA',ver:2,words:{}}),'student writes bundle');
    // 只有主管能登記引用（老師不能把別班的單字包「分享」給自己班）
    await no(setDoc(doc(t1,'vm_bundles','_index'),{s:{cB:['cA']}},{merge:true}),'teacher writes _index.s');
    await no(setDoc(doc(s1,'vm_bundles','_index'),{s:{cB:['cA']}},{merge:true}),'student writes _index.s');
    await ok(setDoc(doc(t1,'vm_bundles','_index'),{c:2,w:{cA:2}},{merge:true}),'teacher bumps versions (keeps s)');
    await ok(setDoc(doc(t1,'vm_bundles','_index'),{r:{cA:2}},{merge:true}),'teacher bumps projection version');
    await no(setDoc(doc(t1,'vm_bundles','_index'),{r:{}}),'teacher removes projection versions (whole-doc set)');
    await ok(setDoc(doc(t1,'vm_bundles','r_cA'),{cid:'cA',ver:2,words:{w_cRef_1:{en:'cat',zh:'貓',cid:'cRef'}}}),'teacher rebuilds own course projection');
    await no(setDoc(doc(t1,'vm_bundles','r_cB'),{cid:'cB',ver:2,words:{}}),'teacher writes another class course projection');
    await no(setDoc(doc(s1,'vm_bundles','r_cA'),{cid:'cA',ver:3,words:{}}),'student writes projection');
    await ok(getDoc(doc(s1,'vm_bundles','r_cA')),'甲 still reads own projection after teacher bumps _index');
    // 老師：預設照舊讀全部（舊版老師端一次載入全部課程）；打開 teacherContentByClass 後只讀自己班
    await ok(getDoc(W(t1,'cB')),'teacher reads other class bundle while flag off');
    await rollout({teacherContentByClass:true});
    await ok(getDoc(W(t1,'cA')),'teacher reads own class bundle (flag on)');
    await no(getDoc(W(t1,'cRef')),'teacher reads whole bundle referenced by own class (flag on)');
    await ok(getDoc(doc(t1,'vm_bundles','r_cA')),'teacher reads own class projection (flag on)');
    await no(getDoc(W(t1,'cB')),'teacher reads other class bundle (flag on)');
    await no(getDoc(W(t1,'cX')),'teacher reads unassigned bundle (flag on)');
    await ok(getDoc(W(t2,'cB')),'teacher 2 reads own (flag on)');
    await ok(getDoc(W(admin,'cX')),'admin reads unassigned');
    await ok(getDoc(W(admin,'cB')),'admin reads any');
    await rollout({});
    // 分派一改，讀取馬上跟著改（規則每次讀 courses 的最新分派）
    await seed(db=>setDoc(doc(db,'vm_bundles','courses'),{items:{cB:{name:'乙班課本',classIds:[B,A]}}},{merge:true}));
    await ok(getDoc(W(s1,'cB')),'甲 reads cB after admin assigns it to 甲');
    await seed(db=>setDoc(doc(db,'vm_bundles','courses'),{items:{cB:{name:'乙班課本',classIds:[B]}}},{merge:true}));
    await no(getDoc(W(s1,'cB')),'甲 reads cB after admin removes 甲 again');
    // 課程分派一改，投影也跟著（r_ 只看這門課程分派給哪一班）
    await seed(db=>setDoc(doc(db,'vm_bundles','courses'),{items:{cA:{name:'甲班課本',classIds:[B]}}},{merge:true}));
    await no(getDoc(doc(s1,'vm_bundles','r_cA')),'甲 reads cA projection after cA moves to 乙');
    await ok(getDoc(doc(s2,'vm_bundles','r_cA')),'乙 reads cA projection after cA moves to 乙');
    await seed(db=>setDoc(doc(db,'vm_bundles','courses'),{items:{cA:{name:'甲班課本',classIds:[A]}}},{merge:true}));
    // 舊的一字一份集合：只給職員
    await no(getDoc(doc(s2,'vm_words','w1')),'student gets legacy word');
    await no(getDocs(collection(s2,'vm_words')),'student lists legacy words');
    await no(getDoc(doc(s2,'vm_courses','cB')),'student gets legacy course');
    await no(getDocs(collection(t1,'vm_words')),'teacher lists legacy words (all classes; admin only since 2026-12-24)');
    await ok(getDocs(collection(admin,'vm_words')),'admin lists legacy words');
    await ok(getDoc(doc(admin,'vm_courses','cB')),'admin gets legacy course');

    // ── 2. 班級設定、每日計畫：學生只讀自己帳號上的班 ──
    await ok(getDoc(doc(s1,'vm_class_settings',A)),'甲 reads own class settings');
    await no(getDoc(doc(s1,'vm_class_settings',B)),'甲 reads 乙 settings');
    await ok(getDoc(doc(s3,'vm_class_settings',B)),'雙班 reads 乙 settings');
    await no(getDocs(collection(s1,'vm_class_settings')),'student lists class settings');
    await ok(getDoc(doc(s1,'vm_daily_plan',A+'_'+today)),'甲 reads own daily plan');
    await no(getDoc(doc(s1,'vm_daily_plan',B+'_'+today)),'甲 reads 乙 daily plan');
    await no(getDocs(collection(s1,'vm_daily_plan')),'student lists daily plans');
    await ok(getDoc(doc(t1,'vm_class_settings',B)),'teacher reads other class settings while class_progress flag off (unchanged)');

    // ── 3. 帳號、角色、班級不能自己改 ──
    await no(updateDoc(doc(s1,'vm_accounts','bhcs00001'),{classes:[A,B]}),'student adds a class to own account');
    await no(updateDoc(doc(s1,'vm_accounts','bhcs00001'),{role:'admin'}),'student makes self admin');
    await no(setDoc(doc(s1,'vm_uids','uid1'),{accountId:'bhcs00002',role:'student'}),'student remaps own login to another account');
    await no(getDoc(doc(s1,'vm_accounts','bhcs00002')),'student reads another account');
    const empty={score:0,known:{},sr:{},completed_courses:[],daily_progress:{},quiz_stats:{},achievements:[],joinDate:today,createdAt:Date.now()};
    await no(setDoc(doc(s1,'vm_users','bhcs00001'),{...empty,role:'admin'}),'student creates user doc with role');
    await no(setDoc(doc(s1,'vm_users','bhcs00001'),{...empty,score:500}),'student creates user doc with points');
    await ok(setDoc(doc(s1,'vm_users','bhcs00001'),empty),'student creates own empty user doc');
    await no(setDoc(doc(s1,'vm_users','bhcs00002'),empty),'student creates another student user doc');
    await no(updateDoc(doc(s1,'vm_users','bhcs00001'),{classes:[A,B]}),'student writes classes into user doc');

    // ── 4. 嚴格模式：分數一定要有理由，排名同一次改 ──
    // 雙班學生 200 分：甲班今日任務第一次答對 7 題（+70）、乙班 5 題（+50）＝320，兩班完成紀錄都留著（P0 案例在規則這一層）
    await seed(async db=>{
      await setDoc(doc(db,'vm_users','bhcs00003'),{...empty,score:200});
      await setDoc(doc(db,'vm_rank','bhcs00003'),{name:'合○丙',score:200,classes:[A,B],learned:0,done:0,updatedAt:1});
      await setDoc(doc(db,'vm_users','bhcs00002'),{...empty,score:0});
    });
    await rollout({strictStudentWrites:true});
    const U=(db,id='bhcs00003')=>doc(db,'vm_users',id);
    const R=(db,id='bhcs00003')=>doc(db,'vm_rank',id);
    const S=(db,cls,d,id='bhcs00003')=>doc(db,'vm_class_progress',cls,'days',d,'students',id);
    const read=async(id='bhcs00003')=>{ let v; await seed(async db=>{ v=(await getDoc(doc(db,'vm_users',id))).data(); }); return v; };
    const rankOf=async(id='bhcs00003')=>{ let v; await seed(async db=>{ v=(await getDoc(doc(db,'vm_rank',id))).data(); }); return v; };
    const studied=ids=>({total:ids.length,done:ids.length,doneIds:ids,studyDone:true,quizDone:false,forgotIds:[]});
    const finished=(ids,correct,total)=>({...studied(ids),quizStarted:true,quizDone:true,finalPct:Math.round(correct/total*100),retries:total-correct,totalWords:ids.length,quizTotal:total,quizCorrect:correct,wrongWords:[],forgotIds:[],mode:'normal'});
    const summary=(e)=>({status:e.quizDone?'completed':'studied',...(e.quizDone?{accuracy:e.finalPct}:{}),updatedAt:serverTimestamp()});
    // 學生端（新平台資料層）每次今日任務的寫法：transaction 裡讀最新的學習紀錄、排名，學習紀錄＋班級日摘要＋排名一起寫
    const commitDay=(db,cls,d,entry,{scoreDelta=null,rank=true,id='bhcs00003',name='合○丙',classes=[A,B],receipt=true,extra={}}={})=>runTransaction(db,async tx=>{
      const u=(await tx.get(U(db,id))).data(), r=await tx.get(R(db,id));
      const gain=scoreDelta??(entry.quizDone?10*entry.quizCorrect:0), score=(u.score||0)+gain;
      tx.update(U(db,id),{daily_progress:{...u.daily_progress,[cls+'_'+d]:entry},...(receipt?{classProgressReceipt:{classId:cls,day:d}}:{}),...(gain?{score}:{}),...extra});
      tx.set(S(db,cls,d,id),summary(entry));
      if(rank&&gain) tx.set(R(db,id),{...(r.exists()?r.data():{name,classes,learned:0,done:0}),score,updatedAt:Date.now()});
    });
    const wA=['w1','w2','w3','w4','w5','w6','w7'], wB=['v1','v2','v3','v4','v5'];
    await ok(commitDay(s3,A,today,studied(wA)),'甲班背完（daily_progress 一格＋摘要）');
    await ok(commitDay(s3,B,today,studied(wB)),'乙班背完');
    await no(commitDay(s3,A,today,finished(wA,7,7),{scoreDelta:80}),'甲班完成但多加 10 分');
    await no(commitDay(s3,A,today,finished(wA,7,7),{rank:false}),'甲班完成但排名沒有同一次改');
    await no(commitDay(s3,A,today,finished(wA,8,7)),'第一次答對比題數多');
    await no(commitDay(s3,A,today,finished(wA,61,61)),'測驗題數超過每日上限（60）');
    await no(commitDay(s3,A,today,finished(wA,7,7),{receipt:false}),'沒有班級日摘要的完成');
    await ok(commitDay(s3,A,today,finished(wA,7,7)),'甲班完成 +70');
    await ok(commitDay(s3,B,today,finished(wB,5,5)),'乙班完成 +50');
    let u3=await read();
    assert.equal(u3.score,320,'200 + 70 + 50 = 320');
    assert.equal(u3.daily_progress[A+'_'+today].quizDone,true); assert.equal(u3.daily_progress[B+'_'+today].quizDone,true);
    assert.equal((await rankOf()).score,320,'rank follows the score');
    await no(commitDay(s3,A,today,finished(wA,7,7)),'同一班同一天再完成一次（重送）');
    await no(commitDay(s3,A,today,finished(wA,7,7),{scoreDelta:0}),'同一班同一天再完成一次、不加分也不行（完成紀錄不能改）');
    await no(commitDay(s3,A,today,studied(wA)),'已完成又改回背完');
    await no(commitDay(s3,C,today,studied(['x'])),'寫自己帳號沒有的班');
    await no(commitDay(s3,A,older,studied(['x'])),'寫三天前');
    await no(commitDay(s3,A,future,studied(['x'])),'寫未來');
    await no(updateDoc(U(s3),{score:330}),'只改分數');
    await no(updateDoc(U(s3),{score:310}),'分數變少');
    await no(updateDoc(U(s3),{score:330,quiz_stats:{w1:{attempts:1,correct:1}}}),'分數＋作答統計但沒有積分紀錄');
    await no(updateDoc(R(s3),{score:999}),'排名分數和學習紀錄不一樣');
    await ok(updateDoc(U(s3),{notebook:['w1','v2']}),'複習本加入');
    await no(updateDoc(U(s3),{notebook:['w1'],score:330}),'複習本順便加分');
    assert.equal((await read()).score,320);

    // New stamped daily entries can finish, but even direct Firestore writes cannot replace their material.
    await seed(db=>setDoc(doc(db,'vm_users','bhcs00004'),{...empty,score:0}));
    const frozen={materialStamp:'d1-'+'a'.repeat(64),materialCourses:['cRef'],materialIntervals:[1,2,4,7,15,30],materialQuizCount:0};
    const ids4=['w_cRef_1','w2'],opts4={id:'bhcs00004',classes:[C],name:'合○丁'};
    await no(commitDay(s4,C,today,{...studied(ids4),...frozen,materialStamp:'invalid'},opts4),'bad material digest');
    await ok(commitDay(s4,C,today,{...studied(ids4),...frozen},opts4),'stamped study');
    for(const patch of [{materialStamp:'d1-'+'b'.repeat(64)},{doneIds:['w2','w_cRef_1']},{materialIntervals:[1,2,4,7,15,30,60]},{materialCourses:['cOther']},{materialQuizCount:10}]){
      await no(commitDay(s4,C,today,{...studied(ids4),...frozen,...patch},opts4),'immutable frozen material '+Object.keys(patch)[0]);
      await no(commitDay(s4,C,today,{...finished(ids4,0,2),...frozen,...patch},opts4),'immutable at finish '+Object.keys(patch)[0]);
    }
    await no(commitDay(s4,C,today,finished(ids4,0,2),opts4),'delete fingerprint at finish');
    await ok(commitDay(s4,C,today,{...finished(ids4,0,2),...frozen},opts4),'stamped zero-point complete');
    assert.equal((await read('bhcs00004')).daily_progress[C+'_'+today].materialStamp,frozen.materialStamp);

    // 積分紀錄（point_ops）：自由測驗、文法、逾期複習
    const commitOp=(db,op,patch={},{rank=true,id='bhcs00003'}={})=>runTransaction(db,async tx=>{
      const u=(await tx.get(U(db,id))).data(), r=await tx.get(R(db,id));
      const ops=[...(u.point_ops||[]),op].slice(-300), ids=ops.map(o=>o.id);
      const score=(u.score||0)+op.pts;
      const p=typeof patch==='function'?patch(u):patch;
      tx.update(U(db,id),{point_ops:ops,point_op_ids:ids,...(op.pts?{score}:{}),...p});
      if(rank&&op.pts) tx.set(R(db,id),{...r.data(),score,updatedAt:Date.now()});
    });
    const quiz=(id,pts,o={})=>({id,src:'quiz',pts,day:today,classId:A,at:1,...o});
    await ok(commitOp(s3,quiz('q1',10),{practice:{d:today,pts:10},quiz_stats:{w1:{attempts:1,correct:1}}}),'自由測驗答對 +10');
    await no(commitOp(s3,quiz('q1',10),{practice:{d:today,pts:20}}),'同一個 op id 再送一次（重送）');
    await no(commitOp(s3,quiz('q2',20),{practice:{d:today,pts:30}}),'自由測驗一題 +20');
    await no(commitOp(s3,quiz('q2',10),{practice:{d:today,pts:30}}),'今天自由測驗分數對不上（10 → 30）');
    await no(commitOp(s3,quiz('q2',10),{practice:{d:today,pts:20}},{rank:false}),'加分但排名沒跟著改');
    await no(commitOp(s3,quiz('q2',10,{classId:C}),{practice:{d:today,pts:20}}),'在自己沒有的班做的自由測驗');
    await no(commitOp(s3,quiz('q2',10,{day:future}),{practice:{d:future,pts:10}}),'未來日期的自由測驗');
    await no(commitOp(s3,quiz('bad id!',10),{practice:{d:today,pts:20}}),'op id 格式不對');
    await ok(commitOp(s3,quiz('q2',0),{notebook:['w1','v2','w9'],quiz_stats:{w9:{attempts:1,correct:0}}}),'自由測驗答錯：0 分、加入複習本');
    // 一天最多 100 分
    for(let i=3;i<=11;i++) await ok(commitOp(s3,quiz('q'+i,10),u=>({practice:{d:today,pts:u.practice.pts+10}})),'自由測驗第 '+i+' 題 +10');
    assert.equal((await read()).practice.pts,100);
    await no(commitOp(s3,quiz('q12',10),{practice:{d:today,pts:110}}),'自由測驗超過一天 100 分');
    await ok(commitOp(s3,quiz('q12',0),{}),'自由測驗到上限後答對 0 分');
    // 歷史紀錄不能改寫：前面的 op 要原樣保留
    await no(runTransaction(s3,async tx=>{ const u=(await tx.get(U(s3))).data(); const ops=[...u.point_ops.slice(1),quiz('q13',0)];
      tx.update(U(s3),{point_ops:ops.map((o,i)=>i===0?{...o,pts:999}:o),point_op_ids:ops.map(o=>o.id)}); }),'竄改舊的積分紀錄');
    const gram=(id,pts,set='gs1')=>({id,src:'grammar',pts,day:today,classId:B,at:1,set});
    await ok(commitOp(s3,gram('g1',20),u=>({practice:{...u.practice,g:['gs1']}})),'文法 4 題全對 +20');
    await no(commitOp(s3,gram('g2',20),u=>({practice:{...u.practice,g:['gs1','gs1']}})),'同一組文法同一天再拿分');
    await ok(commitOp(s3,gram('g2',0),{}),'同一組文法再做一次 0 分');
    await seed(db=>setDoc(doc(db,'vm_grammar_sets','gs2'),{name:'合成文法二',count:4}));
    await no(commitOp(s3,gram('g3',25,'gs2'),u=>({practice:{...u.practice,g:['gs1','gs2']}})),'文法分數超過 5×題數');
    await no(commitOp(s3,gram('g3',7,'gs2'),u=>({practice:{...u.practice,g:['gs1','gs2']}})),'文法分數不是 5 的倍數');
    await no(commitOp(s3,gram('g3',10,'nope'),u=>({practice:{...u.practice,g:['gs1','nope']}})),'不存在的文法題組');
    await ok(commitOp(s3,gram('g3',100,'gsNoCount'),u=>({practice:{...u.practice,g:['gs1','gsNoCount']}})),'沒有題數欄位的舊題組：最多 5×50（照舊題組相容）');
    const over=(id,pts,ok,n)=>({id,src:'overdue',pts,day:today,classId:A,at:1,ok,n});
    await ok(commitOp(s3,over('o1',30,3,5),{sr:{[A+'_w1']:{level:2,nextDate:future}}}),'逾期複習第一次答對 3 題 +30');
    await no(commitOp(s3,over('o2',40,3,5),{}),'逾期複習分數和答對數不一致');
    await no(commitOp(s3,over('o2',60,6,5),{}),'逾期複習答對比題數多');
    await no(commitOp(s3,over('o2',30,3,5),{daily_progress:{}}),'逾期複習順便改每日任務');
    u3=await read();
    assert.equal(u3.score,320+10+90+20+100+30,'每一筆積分紀錄都對得上分數');
    assert.equal(u3.score,(await rankOf()).score);
    assert.equal(u3.point_op_ids.length,u3.point_ops.length);
    // 積分紀錄滿 300 筆：最舊的剪掉、新的接在後面（規則一次最多 1000 個運算式，300 筆也要算得完）
    await seed(async db=>{ const ops=Array.from({length:299},(_,i)=>({id:'old'+i,src:'quiz',pts:0,day:yesterday,classId:B,at:i}));
      await setDoc(doc(db,'vm_users','bhcs00002'),{...empty,score:0,point_ops:ops,point_op_ids:ops.map(o=>o.id)}); });
    const quizB=(id)=>({id,src:'quiz',pts:0,day:today,classId:B,at:1});
    await ok(commitOp(s2,quizB('n300'),{},{id:'bhcs00002'}),'第 300 筆積分紀錄');
    await ok(commitOp(s2,quizB('n301'),{},{id:'bhcs00002'}),'第 301 筆：剪掉最舊的一筆');
    await no(commitOp(s2,quizB('old5'),{},{id:'bhcs00002'}),'重用還留著的舊 op id');
    const u2=await read('bhcs00002'); assert.equal(u2.point_ops.length,300); assert.equal(u2.point_op_ids[0],'old1');
    // 嚴格模式關掉：舊版 VocabMaster 的寫法照舊可以（現有測試 vocab-score-guardrails-rules.cjs 也在測）
    await rollout({});
    await ok(updateDoc(U(s3),{score:u3.score+10,practice:{d:today,pts:110}}),'嚴格模式關著：舊版自由測驗寫法照舊');
    await ok(commitOp(s3,quiz('q20',0),{}),'嚴格模式關著：新平台寫法也可以');
    await no(updateDoc(U(s3),{score:u3.score+6000}),'嚴格模式關著：舊的上限照舊（一次 5000）');

    // ── 5. 錯題紀錄（vm_practice）、拼讀技能（vm_skills）：學生自己、自己的班；老師自己的班；主管全部 ──
    const P=(db,id)=>doc(db,'vm_practice',id), K=(db,id)=>doc(db,'vm_skills',id);
    const log=(ops,o={})=>({studentId:'bhcs00001',classId:A,mistakes:[{id:'w1',from:'課程練習',at:today,courseId:'cA'}],pending:{w1:{n:1,from:'課程練習'}},ops,updatedAt:serverTimestamp(),...o});
    await ok(getDoc(P(s1,'bhcs00001_'+A)),'學生讀自己還沒有的錯題紀錄（不存在也能讀，交易要先讀）');
    await ok(setDoc(P(s1,'bhcs00001_'+A),log(['op1'])),'學生記錯字');
    await no(setDoc(P(s1,'bhcs00001_'+A),log(['op1'])),'同一個變更 ID 再送一次');
    await no(setDoc(P(s1,'bhcs00001_'+A),log(['op0','op2'])),'改寫前面的變更 ID');
    await ok(setDoc(P(s1,'bhcs00001_'+A),log(['op1','op2'],{pending:{}})),'訂正（新的變更 ID）');
    await no(setDoc(P(s1,'bhcs00001_'+B),log(['op1'],{classId:B})),'寫自己沒有的班');
    await no(setDoc(P(s1,'bhcs00002_'+B),log(['op1'],{studentId:'bhcs00002',classId:B})),'寫別人的錯題紀錄');
    await no(setDoc(P(s1,'bhcs00001_'+A),log(['op1','op2','op3'],{classId:B})),'文件班級和欄位班級不一樣');
    await no(setDoc(P(s1,'bhcs00001_'+A),log(['op1','op2','op3'],{score:10})),'多欄位');
    await no(setDoc(P(s1,'bhcs00001_'+A),log(['op1','op2','op3'],{updatedAt:1})),'自己填時間');
    await no(setDoc(P(s1,'bhcs00001_'+A),log(['op1','op2','op3'],{mistakes:Array.from({length:51},(_,i)=>({id:'w'+i}))})),'錯題紀錄超過 50 筆');
    await no(getDoc(P(s2,'bhcs00001_'+A)),'別的學生讀');
    await no(getDoc(P(s1,'bhcs00001_'+B)),'學生讀自己沒有的班');
    await ok(getDoc(P(t1,'bhcs00001_'+A)),'甲班老師讀甲班學生');
    await no(getDoc(P(t2,'bhcs00001_'+A)),'乙班老師讀甲班學生');
    await ok(getDocs(query(collection(t1,'vm_practice'),where('classId','==',A))),'甲班老師查甲班');
    await no(getDocs(query(collection(t1,'vm_practice'),where('classId','==',B))),'甲班老師查乙班');
    await no(getDocs(collection(t1,'vm_practice')),'老師不帶條件查全部');
    await no(setDoc(P(t1,'bhcs00001_'+A),log(['op1','op2','op9'])),'老師替學生寫');
    await ok(getDocs(collection(admin,'vm_practice')),'主管查全部');
    await no(deleteDoc(P(s1,'bhcs00001_'+A)),'學生刪');
    const sk=(runIds,o={})=>({studentId:'bhcs00003',classId:B,v:1,lessons:{'9':{swap:{first:{a:true},retries:{},runs:1,done:true,at:today,ids:runIds}}},runIds,updatedAt:serverTimestamp(),...o});
    await ok(setDoc(K(s3,'bhcs00003_'+B),sk(['r1'])),'雙班學生記乙班拼讀技能');
    await ok(setDoc(K(s3,'bhcs00003_'+A),sk(['r1'],{classId:A})),'雙班學生記甲班拼讀技能（另一份）');
    await no(setDoc(K(s3,'bhcs00003_'+B),sk(['r1'])),'同一輪再送一次');
    await ok(setDoc(K(s3,'bhcs00003_'+B),sk(['r1','r2'])),'下一輪');
    await no(setDoc(K(s3,'bhcs00003_'+C),sk(['r1'],{classId:C})),'拼讀技能寫自己沒有的班');
    await no(setDoc(K(s3,'bhcs00003_'+B),sk(['r1','r2','r3'],{v:2})),'版本欄位亂寫');
    await ok(getDoc(K(t2,'bhcs00003_'+B)),'乙班老師讀乙班');
    await no(getDoc(K(t2,'bhcs00003_'+A)),'乙班老師讀同一個學生的甲班紀錄');
    await ok(getDoc(K(t1,'bhcs00003_'+A)),'甲班老師讀甲班');
    await no(getDoc(K(s1,'bhcs00003_'+A)),'別的學生讀');

    // ── 6. 考試紀錄（vm_exams，規則在 PR #4）：寫一次、不能重寫；新平台的考試 ID（學號_16 碼）符合 ──
    const exam=(o={})=>({studentId:'bhcs00003',classId:B,courseId:'cB',range:'第 1 單元',total:5,correct:4,wrongIds:['v2'],completedAt:serverTimestamp(),...o});
    const EID='bhcs00003_AbCdEfGh12345678';
    await ok(setDoc(doc(s3,'vm_exams',EID),exam()),'考完寫一次');
    await no(setDoc(doc(s3,'vm_exams',EID),exam()),'同一場再寫一次');
    await no(setDoc(doc(s3,'vm_exams','bhcs00003_ZZZZZZZZZZZZZZZ1'),exam({courseId:'cRef',classId:A})),'考試課程只是被引用、沒分派給這班');
    await no(getDoc(doc(t1,'vm_exams',EID)),'甲班老師讀乙班考試');
    await ok(getDoc(doc(t2,'vm_exams',EID)),'乙班老師讀乙班考試');

    // ── 7. 換帳號、登入失效 ──
    await ok(getDoc(W(s1,'cA')),'甲 reads before account is removed');
    await seed(db=>deleteDoc(doc(db,'vm_uids','uid1')));      // 主管刪掉對應（重設密碼、刪帳號）
    await no(getDoc(W(s1,'cA')),'舊登入讀教材');
    await no(getDoc(doc(s1,'vm_users','bhcs00001')),'舊登入讀學習紀錄');
    await no(getDoc(P(s1,'bhcs00001_'+A)),'舊登入讀錯題紀錄');
    // 同一台裝置換成另一個學生登入：只看得到新帳號自己的
    await seed(db=>setDoc(doc(db,'vm_uids','uid1'),{accountId:'bhcs00002',role:'student'}));
    await no(getDoc(W(s1,'cA')),'同一個 Auth 使用者改對到乙班學生後讀甲班教材');
    await ok(getDoc(W(s1,'cB')),'改對到乙班學生後讀乙班教材');
    await no(getDoc(doc(s1,'vm_users','bhcs00001')),'改對到乙班學生後讀原本帳號的學習紀錄');
    await seed(db=>setDoc(doc(db,'vm_uids','uid1'),{accountId:'bhcs00001',role:'student'}));

    // ── 8. 讀取次數：學生打開今日任務 ──
    // 新平台正式資料層（vocabmaster platform/data/firestore/）登入＋載入今日任務讀的文件：
    //   vm_uids/{uid}、vm_accounts/{學號}（登入時對回學號）＋ vm_classes/{班} k 份 ＋ vm_bundles/_index、vm_bundles/courses
    //   ＋ vm_class_settings/{這班} ＋ vm_users/{學號} ＋ 這班看得到的單字包 m 份（分派的課程的 w_，加上有借字的課程的 r_）。
    //   N ＝ 6 ＋ k ＋ m。雙班學生（k＝2）在甲班（w_cA、w_cAB、r_cA，m＝3）：N＝11。規則裡的 get()/exists() 另計（見 PR 說明）。
    let reads=0;
    const g=async ref=>{ const snap=await getDoc(ref); reads++; return snap; };
    await g(doc(s3,'vm_uids','uid3')); const acct=(await g(doc(s3,'vm_accounts','bhcs00003'))).data();
    for(const c of acct.classes) await g(doc(s3,'vm_classes',c));
    await g(doc(s3,'vm_bundles','_index')); const items=(await g(doc(s3,'vm_bundles','courses'))).data().items;
    await g(doc(s3,'vm_class_settings',A)); await g(doc(s3,'vm_users','bhcs00003'));
    const mine=Object.keys(items).filter(cid=>(items[cid].classIds||[]).includes(A));
    for(const cid of mine) await g(W(s3,cid));
    await g(doc(s3,'vm_bundles','r_cA'));
    assert.equal(reads,6+acct.classes.length+mine.length+1);
    assert.ok(reads<=11,'student today-task load reads at most 11 documents, got '+reads);

    console.log(`PASS vocab class isolation: ${allows} allowed, ${denies} denied (bundles by class + unit references, own-class settings, practice/skills, strict points 200+70+50=320, op ids, account switch, today-task reads=${reads}).`);
  }finally{ await env.cleanup(); }
})().catch(e=>{console.error(e);process.exit(1);});
