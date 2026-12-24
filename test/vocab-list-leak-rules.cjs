// VocabMaster 權限攻擊情境（2026-12-24，YenYu P0：「teacherContentByClass 只限制單筆讀取，整個 vm_bundles 集合仍允許職員列出」）。
// 每一個情境都是「不應該讀得到」的讀取；第二個參數是這一版規則的實際結果（第一版是修正前，見 git 歷史；這一版是修正後）：
//   'hole'＝讀得到（漏洞重現）、'blocked'＝被擋。測試照這張表比對，結果和表不一樣就失敗。
// 另外 legacy(...) 是「開關關著時刻意照舊放行」的舊版相容讀取，列出來是為了在報告裡看得見，不是攻擊。
// 只接受 Firestore Emulator，資料全是合成的，不會碰到正式的 bhcs-system 專案。
// 執行：firebase emulators:exec --config firebase.cleaning-emulator.json --only firestore "node test/vocab-list-leak-rules.cjs"
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {initializeTestEnvironment}=require('@firebase/rules-unit-testing');
const {doc,collection,collectionGroup,getDoc,getDocs,setDoc,query,where,orderBy,limit}=require('firebase/firestore');
const day=offset=>new Date(Date.now()+(8+24*offset)*3600000).toISOString().slice(0,10);   // 台灣日期

const rows=[]; let mismatches=0;
const run=async p=>{ try{ const r=await p; return {ok:true,r}; }catch(e){ if(e.code!=='permission-denied'&&!/PERMISSION_DENIED|permission/i.test(e.message)) throw e; return {ok:false}; } };
// 攻擊：expected＝這一版規則下的結果（'hole' 或 'blocked'）
async function attack(label,expected,p,check){
  const res=await run(p), got=res.ok?'hole':'blocked';
  let note='';
  if(res.ok&&check) note=' — '+check(res.r);
  const line=`${got==='hole'?'HOLE   ':'blocked'} ${label}${note}`;
  rows.push(line); console.log(line);
  if(got!==expected){ mismatches++; console.log(`   ↑ MISMATCH: table says ${expected}`); }
}
async function legacy(label,p){
  const res=await run(p), line=`${res.ok?'legacy ':'blocked'} ${label}`;
  rows.push(line); console.log(line);
  return res.ok;
}
const n=s=>s.size!==undefined?`${s.size} docs: ${s.docs.map(d=>d.id).join(',')}`:'';
const words=s=>s.exists()?`words ${Object.keys(s.data().words||{}).join(',')}`:'(missing)';

(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST) throw Error('Use only the Firestore emulator.');
  const env=await initializeTestEnvironment({projectId:'demo-bhcs-vocab-list-leak',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  const as=(uid,email)=>env.authenticatedContext(uid,{email}).firestore();
  const A='合成-甲班', B='合成-乙班', C='合成-丙班';
  const admin=as('adminUid','admin@bhcs.local');
  const t1=as('t1Uid','bhcst0001@bhcs.local');       // 甲班老師
  const t2=as('t2Uid','bhcst0002@bhcs.local');       // 乙班老師
  const t0=as('t0Uid','bhcst0009@bhcs.local');       // 教室日誌老師，VocabMaster 沒有帳號（沒有任何班）
  const tE=as('tEUid','bhcst0008@bhcs.local');       // VocabMaster 有帳號但沒有分派班
  const s1=as('uid1','bhcs00001@stu.bhcs.local');    // 甲班
  const s2=as('uid2','bhcs00002@stu.bhcs.local');    // 乙班
  const s4=as('uid4','bhcs00004@stu.bhcs.local');    // 丙班
  const guest=env.unauthenticatedContext().firestore();
  const today=day(0);
  const seed=fn=>env.withSecurityRulesDisabled(async c=>fn(c.firestore()));
  const rollout=flags=>seed(db=>setDoc(doc(db,'vm_settings','class_progress_rollout'),flags));
  const W=(db,cid)=>doc(db,'vm_bundles','w_'+cid);
  try{
    await seed(async db=>{
      await setDoc(doc(db,'teachers','t1Uid'),{userId:'bhcst0001',name:'合成老師一'});
      await setDoc(doc(db,'teachers','t2Uid'),{userId:'bhcst0002',name:'合成老師二'});
      await setDoc(doc(db,'teachers','t0Uid'),{userId:'bhcst0009',name:'合成日誌老師'});
      await setDoc(doc(db,'teachers','tEUid'),{userId:'bhcst0008',name:'合成未分班老師'});
      await setDoc(doc(db,'vm_accounts','bhcst0001'),{role:'admin',assignedClasses:[A]});
      await setDoc(doc(db,'vm_accounts','bhcst0002'),{role:'admin',assignedClasses:[B]});
      await setDoc(doc(db,'vm_accounts','bhcst0008'),{role:'admin',assignedClasses:[]});
      for(const [k,classes,name] of [['1',[A],'合成生甲'],['2',[B],'合成生乙'],['4',[C],'合成生丁']]){
        await setDoc(doc(db,'vm_uids','uid'+k),{accountId:'bhcs0000'+k,role:'student'});
        await setDoc(doc(db,'vm_accounts','bhcs0000'+k),{role:'student',name,classes,uid:'uid'+k});
        await setDoc(doc(db,'vm_users','bhcs0000'+k),{score:100,known:{}});
        await setDoc(doc(db,'vm_rank','bhcs0000'+k),{name:name[0]+'○'+name[name.length-1],score:100,classes,learned:0,done:0,updatedAt:1});
        await setDoc(doc(db,'logins','bhcs0000'+k),{authEmail:'bhcs0000'+k+'@stu.bhcs.local'});
        for(const c of classes){
          await setDoc(doc(db,'vm_practice','bhcs0000'+k+'_'+c),{studentId:'bhcs0000'+k,classId:c,mistakes:[],pending:{},ops:['o1'],updatedAt:new Date()});
          await setDoc(doc(db,'vm_skills','bhcs0000'+k+'_'+c),{studentId:'bhcs0000'+k,classId:c,v:1,lessons:{},runIds:['r1'],updatedAt:new Date()});
          await setDoc(doc(db,'vm_exams','bhcs0000'+k+'_exam'+c.length+'xxxxxxxx'),{studentId:'bhcs0000'+k,classId:c,courseId:'c',range:'',total:1,correct:1,wrongIds:[],completedAt:new Date()});
          await setDoc(doc(db,'vm_class_progress',c,'days',today,'students','bhcs0000'+k),{status:'study',updatedAt:new Date()});
        }
      }
      // 乙班課程 cB 的單元引用丙班課程 cC 的一個字（cC_1）；cC 有 5 個字，乙班只該看到 cC_1
      await setDoc(doc(db,'vm_bundles','_index'),{c:1,w:{cA:1,cB:1,cC:1,cX:1},s:{cC:['cB']}});
      await setDoc(doc(db,'vm_bundles','courses'),{ver:1,items:{
        cA:{name:'甲班課本',classIds:[A]},
        cB:{name:'乙班課本',classIds:[B],units:[{id:'u1',name:'借字單元',groups:[{rule:'複習',wordIds:['cC_1']}]}]},
        cC:{name:'丙班課本',classIds:[C]}, cX:{name:'還沒分派',classIds:[]}}});
      await setDoc(W(db,'cA'),{cid:'cA',ver:1,words:{cA_1:{en:'cat',zh:'貓',cid:'cA'}}});
      await setDoc(W(db,'cB'),{cid:'cB',ver:1,words:{cB_1:{en:'bed',zh:'床',cid:'cB'}}});
      await setDoc(W(db,'cC'),{cid:'cC',ver:1,words:Object.fromEntries([1,2,3,4,5].map(i=>['cC_'+i,{en:'w'+i,zh:'字'+i,cid:'cC'}]))});
      // 借字投影（修正後的共用單字做法）：乙班課程 cB 借的字只有 cC_1
      await setDoc(doc(db,'vm_bundles','r_cB'),{cid:'cB',ver:1,words:{cC_1:{en:'w1',zh:'字1',cid:'cC'}}});
      await setDoc(W(db,'cX'),{cid:'cX',ver:1,words:{cX_1:{en:'draft',zh:'草稿',cid:'cX'}}});
      // 乙班刪掉的課程（最近刪除）：完整備份含單字
      await setDoc(doc(db,'vm_bundles','trash'),{items:{cOld:{name:'乙班舊課',classIds:[B]}}});
      await setDoc(doc(db,'vm_bundles','trash_cOld'),{classIds:[B],course:{name:'乙班舊課',classIds:[B]},words:{o1:{en:'old',zh:'舊'}}});
      await setDoc(doc(db,'vm_words','w1'),{en:'apple',zh:'蘋果',cid:'cB'});
      await setDoc(doc(db,'vm_courses','cB'),{name:'舊集合',classIds:[B]});
      for(const c of [A,B,C]){ await setDoc(doc(db,'vm_class_settings',c),{newWordsPerDay:5}); await setDoc(doc(db,'vm_daily_plan',c+'_'+today),{wordIds:['w']}); await setDoc(doc(db,'vm_classes',c),{level:'國小',grade:c}); }
      await setDoc(doc(db,'vm_settings','account_counter'),{studentNext:5});
      await setDoc(doc(db,'vm_notifications','bhcs00001_x_coursedone'),{type:'course_completed'});
    });

    for(const [flagName,flags] of [['flags off',{}],['both switches on',{teacherContentByClass:true,strictStudentWrites:true}]]){
      await rollout(flags);
      console.log(`\n── vm_bundles (${flagName}) ──`);
      await attack(`[${flagName}] teacher 甲 lists whole vm_bundles`,'blocked',getDocs(collection(t1,'vm_bundles')),n);
      await attack(`[${flagName}] teacher 甲 queries vm_bundles where cid=='cB'`,'blocked',getDocs(query(collection(t1,'vm_bundles'),where('cid','==','cB'))),n);
      await attack(`[${flagName}] teacher in no class (no VocabMaster account) lists vm_bundles`,'blocked',getDocs(collection(t0,'vm_bundles')),n);
      await attack(`[${flagName}] teacher in no class (assignedClasses []) lists vm_bundles`,'blocked',getDocs(collection(tE,'vm_bundles')),n);
      await attack(`[${flagName}] student lists vm_bundles`,'blocked',getDocs(collection(s1,'vm_bundles')),n);
      await attack(`[${flagName}] student queries vm_bundles where cid=='cC'`,'blocked',getDocs(query(collection(s2,'vm_bundles'),where('cid','==','cC'))),n);
      await attack(`[${flagName}] 乙 student gets whole shared bundle w_cC via _index.s (B's unit uses only cC_1)`,'blocked',getDoc(W(s2,'cC')),words);
      await attack(`[${flagName}] 甲 student gets 乙 borrowed-word projection r_cB`,'blocked',getDoc(doc(s1,'vm_bundles','r_cB')),words);
      await attack(`[${flagName}] 丙 student gets 乙 borrowed-word projection r_cB`,'blocked',getDoc(doc(s4,'vm_bundles','r_cB')),words);
      await attack(`[${flagName}] teacher in no class gets r_cB`,'blocked',getDoc(doc(tE,'vm_bundles','r_cB')),words);
      await attack(`[${flagName}] 甲 student gets 乙 bundle w_cB`,'blocked',getDoc(W(s1,'cB')),words);
      await attack(`[${flagName}] 甲 student gets unassigned bundle w_cX`,'blocked',getDoc(W(s1,'cX')),words);
      await attack(`[${flagName}] teacher 甲 gets 乙's deleted-course backup trash_cOld (full words)`,'blocked',getDoc(doc(t1,'vm_bundles','trash_cOld')),s=>'keys '+Object.keys(s.data()).join(','));
      await attack(`[${flagName}] teacher in no class gets trash_cOld`,'blocked',getDoc(doc(t0,'vm_bundles','trash_cOld')),s=>'keys '+Object.keys(s.data()).join(','));
      await attack(`[${flagName}] student gets trash_cOld`,'blocked',getDoc(doc(s2,'vm_bundles','trash_cOld')));
      if(flagName==='flags off'){
        await attack(`[${flagName}] teacher in no class (no VocabMaster account) gets w_cB`,'blocked',getDoc(W(t0,'cB')),words);
        await attack(`[${flagName}] teacher in no class (assignedClasses []) gets w_cB`,'blocked',getDoc(W(tE,'cB')),words);
        await legacy(`[${flagName}] teacher 甲 gets 乙 bundle w_cB (old teacher screens load every course while teacherContentByClass is off)`,getDoc(W(t1,'cB')));
      }else{
        await attack(`[${flagName}] teacher 甲 gets 乙 bundle w_cB`,'blocked',getDoc(W(t1,'cB')),words);
        await attack(`[${flagName}] teacher in no class gets w_cB`,'blocked',getDoc(W(tE,'cB')),words);
        await attack(`[${flagName}] teacher 乙 gets whole shared w_cC via _index.s`,'blocked',getDoc(W(t2,'cC')),words);
      }
    }
    await rollout({});

    console.log('\n── class changes (rules read current membership on every request) ──');
    await rollout({teacherContentByClass:true});
    await seed(db=>setDoc(doc(db,'vm_accounts','bhcst0001'),{role:'admin',assignedClasses:[C]}));   // 老師甲 調離甲班，改帶丙班
    await attack('teacher removed from 甲 gets w_cA (switch on)','blocked',getDoc(W(t1,'cA')),words);
    await attack('teacher removed from 甲 lists vm_practice where classId==甲','blocked',getDocs(query(collection(t1,'vm_practice'),where('classId','==',A))),n);
    await attack('teacher removed from 甲 lists vm_skills where classId==甲','blocked',getDocs(query(collection(t1,'vm_skills'),where('classId','==',A))),n);
    await attack('teacher removed from 甲 lists vm_exams where classId==甲','blocked',getDocs(query(collection(t1,'vm_exams'),where('classId','==',A))),n);
    await attack('teacher removed from 甲 lists 甲 class-day summaries','blocked',getDocs(collection(t1,'vm_class_progress',A,'days',today,'students')),n);
    await rollout({});
    await legacy('teacher removed from 甲 gets w_cA (switch off: legacy wide read)',getDoc(W(t1,'cA')));
    await seed(db=>setDoc(doc(db,'vm_accounts','bhcst0001'),{role:'admin',assignedClasses:[A]}));
    await seed(db=>setDoc(doc(db,'vm_accounts','bhcs00001'),{role:'student',name:'合成生甲',classes:[B],uid:'uid1'}));   // 學生甲 從甲班轉到乙班
    await attack('student moved 甲→乙 gets w_cA','blocked',getDoc(W(s1,'cA')),words);
    await attack('student moved 甲→乙 gets 甲 class settings','blocked',getDoc(doc(s1,'vm_class_settings',A)));
    await attack('student moved 甲→乙 gets 甲 daily plan','blocked',getDoc(doc(s1,'vm_daily_plan',A+'_'+today)));
    await attack('student moved 甲→乙 gets own old-class vm_practice','blocked',getDoc(doc(s1,'vm_practice','bhcs00001_'+A)));
    await attack('student moved 甲→乙 gets own old-class day summary','blocked',getDoc(doc(s1,'vm_class_progress',A,'days',today,'students','bhcs00001')));
    // 還沒修（規則看不到分頁游標）：全校前 30 那條路（limit ≤ 30）配任何 where／startAfter 都過。要改成伺服器寫的排行榜文件，見 PR 說明。
    await attack('student moved 甲→乙 lists 甲 rank (where classes contains 甲, limit 30) [NOT FIXED: school top-30 path]','hole',getDocs(query(collection(s1,'vm_rank'),where('classes','array-contains',A),limit(30))),n);
    await legacy('student moved 甲→乙 still lists own old exam records (own data, by design)',getDocs(query(collection(s1,'vm_exams'),where('studentId','==','bhcs00001'))));
    await seed(db=>setDoc(doc(db,'vm_accounts','bhcs00001'),{role:'student',name:'合成生甲',classes:[A],uid:'uid1'}));

    console.log('\n── other vm_ collections: get vs list/query ──');
    // vm_users
    await attack('teacher in no class (no account) lists vm_users','blocked',getDocs(collection(t0,'vm_users')),n);
    await attack('teacher in no class (assignedClasses []) lists vm_users','blocked',getDocs(collection(tE,'vm_users')),n);
    await attack('teacher in no class gets 乙 vm_users','blocked',getDoc(doc(t0,'vm_users','bhcs00002')));
    await legacy('teacher 甲 lists every vm_users (old teacher dashboard; teacherSummariesOnly off)',getDocs(collection(t1,'vm_users')));
    await attack('student lists vm_users','blocked',getDocs(collection(s1,'vm_users')),n);
    await attack('student gets another vm_users','blocked',getDoc(doc(s1,'vm_users','bhcs00002')));
    await rollout({teacherSummariesOnly:true});
    await attack('[teacherSummariesOnly on] teacher lists vm_users','blocked',getDocs(collection(t1,'vm_users')),n);
    await attack('[teacherSummariesOnly on] teacher lists 乙 accounts (where classes contains 乙)','blocked',getDocs(query(collection(t1,'vm_accounts'),where('classes','array-contains',B))),n);
    await attack('[teacherSummariesOnly on] teacher gets another teacher account','blocked',getDoc(doc(t1,'vm_accounts','bhcst0002')));
    await rollout({});
    // vm_accounts
    await attack('teacher in no class (no account) lists vm_accounts','blocked',getDocs(collection(t0,'vm_accounts')),n);
    await attack('teacher in no class (assignedClasses []) lists vm_accounts','blocked',getDocs(collection(tE,'vm_accounts')),n);
    await attack('teacher in no class gets 乙 student account','blocked',getDoc(doc(t0,'vm_accounts','bhcs00002')));
    await legacy('teacher 甲 lists every vm_accounts (old teacher screens; teacherSummariesOnly off)',getDocs(collection(t1,'vm_accounts')));
    await attack('student lists vm_accounts','blocked',getDocs(collection(s1,'vm_accounts')),n);
    await attack('student queries vm_accounts where classes contains own class','blocked',getDocs(query(collection(s1,'vm_accounts'),where('classes','array-contains',A))),n);
    await attack('student gets another account','blocked',getDoc(doc(s1,'vm_accounts','bhcs00002')));
    // vm_rank
    await attack('甲 student gets 乙 student rank doc by id (list only allows own class / top 30)','blocked',getDoc(doc(s1,'vm_rank','bhcs00002')),s=>JSON.stringify(s.data()));
    await attack('甲 student lists 乙 class rank (where classes contains 乙, limit 30) [NOT FIXED: school top-30 path]','hole',getDocs(query(collection(s1,'vm_rank'),where('classes','array-contains',B),limit(30))),n);
    await attack('甲 student lists vm_rank without a limit','blocked',getDocs(collection(s1,'vm_rank')),n);
    await legacy('甲 student lists school top 30 (orderBy score, limit 30; masked names, by design)',getDocs(query(collection(s1,'vm_rank'),orderBy('score','desc'),limit(30))));
    await attack('teacher lists vm_rank','blocked',getDocs(collection(t1,'vm_rank')),n);
    await attack('teacher in no class gets a rank doc','blocked',getDoc(doc(t0,'vm_rank','bhcs00002')));
    await attack('teacher 甲 gets 乙 student rank doc','blocked',getDoc(doc(t1,'vm_rank','bhcs00002')));
    // vm_uids, logins
    await attack('teacher lists vm_uids','blocked',getDocs(collection(t1,'vm_uids')),n);
    await attack('student gets another student vm_uids','blocked',getDoc(doc(s1,'vm_uids','uid2')));
    await attack('student lists logins','blocked',getDocs(collection(s1,'logins')),n);
    await attack('teacher lists logins','blocked',getDocs(collection(t1,'logins')),n);
    await legacy('guest gets logins/{student id} (login lookup by id, by design)',getDoc(doc(guest,'logins','bhcs00002')));
    // vm_class_settings, vm_daily_plan
    for(const col of ['vm_class_settings','vm_daily_plan']){
      const id=col==='vm_class_settings'?B:B+'_'+today;
      await attack(`student lists ${col}`,'blocked',getDocs(collection(s1,col)),n);
      await attack(`student gets 乙 ${col}`,'blocked',getDoc(doc(s1,col,id)));
      await attack(`teacher in no class (no account) lists ${col}`,'blocked',getDocs(collection(t0,col)),n);
      await attack(`teacher in no class (assignedClasses []) gets 乙 ${col}`,'blocked',getDoc(doc(tE,col,id)));
      await legacy(`teacher 甲 lists every ${col} (teacherSummariesOnly off)`,getDocs(collection(t1,col)));
      await rollout({teacherSummariesOnly:true});
      await attack(`[teacherSummariesOnly on] teacher 甲 lists ${col}`,'blocked',getDocs(collection(t1,col)),n);
      await attack(`[teacherSummariesOnly on] teacher 甲 gets 乙 ${col}`,'blocked',getDoc(doc(t1,col,id)));
      await rollout({});
    }
    // vm_practice, vm_skills
    for(const col of ['vm_practice','vm_skills']){
      await attack(`teacher lists whole ${col}`,'blocked',getDocs(collection(t1,col)),n);
      await attack(`teacher 甲 queries ${col} where classId==乙`,'blocked',getDocs(query(collection(t1,col),where('classId','==',B))),n);
      await attack(`teacher 甲 gets 乙 student's ${col}`,'blocked',getDoc(doc(t1,col,'bhcs00002_'+B)));
      await attack(`teacher in no class queries ${col} where classId==甲`,'blocked',getDocs(query(collection(t0,col),where('classId','==',A))),n);
      await attack(`teacher in no class (assignedClasses []) queries ${col} where classId==甲`,'blocked',getDocs(query(collection(tE,col),where('classId','==',A))),n);
      await attack(`student lists own ${col} by query`,'blocked',getDocs(query(collection(s1,col),where('studentId','==','bhcs00001'))),n);
      await attack(`student gets another student's ${col}`,'blocked',getDoc(doc(s1,col,'bhcs00002_'+B)));
    }
    // vm_exams
    await attack('student lists vm_exams without a filter','blocked',getDocs(collection(s1,'vm_exams')),n);
    await attack('student queries another student exams','blocked',getDocs(query(collection(s1,'vm_exams'),where('studentId','==','bhcs00002'))),n);
    await attack('student queries vm_exams where classId==own class','blocked',getDocs(query(collection(s1,'vm_exams'),where('classId','==',A))),n);
    await attack('teacher 甲 queries vm_exams where classId==乙','blocked',getDocs(query(collection(t1,'vm_exams'),where('classId','==',B))),n);
    await attack('teacher lists vm_exams without a filter','blocked',getDocs(collection(t1,'vm_exams')),n);
    await attack('teacher in no class queries vm_exams where classId==甲','blocked',getDocs(query(collection(t0,'vm_exams'),where('classId','==',A))),n);
    // vm_class_progress
    await attack('teacher 甲 lists 乙 class-day summaries','blocked',getDocs(collection(t1,'vm_class_progress',B,'days',today,'students')),n);
    await attack('teacher in no class lists 甲 class-day summaries','blocked',getDocs(collection(t0,'vm_class_progress',A,'days',today,'students')),n);
    await attack('student lists own class-day summaries','blocked',getDocs(collection(s1,'vm_class_progress',A,'days',today,'students')),n);
    await attack('teacher collection-group query on students','blocked',getDocs(collectionGroup(t1,'students')),n);
    await attack('student collection-group query on students','blocked',getDocs(collectionGroup(s1,'students')),n);
    // 舊的一字一份集合（vm_words、vm_courses）：老師讀得到全部教材
    await attack('teacher 甲 lists legacy vm_words (every class)','blocked',getDocs(collection(t1,'vm_words')),n);
    await attack('teacher 甲 gets 乙 legacy vm_words doc','blocked',getDoc(doc(t1,'vm_words','w1')));
    await attack('teacher in no class lists legacy vm_words','blocked',getDocs(collection(t0,'vm_words')),n);
    await attack('teacher in no class lists legacy vm_courses','blocked',getDocs(collection(t0,'vm_courses')),n);
    await attack('student lists legacy vm_words','blocked',getDocs(collection(s1,'vm_words')),n);
    // vm_settings, vm_notifications
    await attack('student lists vm_settings','blocked',getDocs(collection(s1,'vm_settings')),n);
    await attack('student gets vm_settings/account_counter','blocked',getDoc(doc(s1,'vm_settings','account_counter')));
    await attack('teacher lists vm_notifications','blocked',getDocs(collection(t1,'vm_notifications')),n);
    await attack('student lists vm_notifications','blocked',getDocs(collection(s1,'vm_notifications')),n);
    await legacy('student lists vm_classes (class names only, used to pick classes)',getDocs(collection(s1,'vm_classes')));
    await legacy('student lists vm_grammar_sets (school-wide grammar bank, by design)',getDocs(collection(s1,'vm_grammar_sets')));
    // 未登入
    await attack('guest lists vm_bundles','blocked',getDocs(collection(guest,'vm_bundles')),n);
    await attack('guest gets vm_bundles/courses','blocked',getDoc(doc(guest,'vm_bundles','courses')));
    // 管理者照常
    assert.ok((await getDocs(collection(admin,'vm_bundles'))).size>=6,'admin lists bundles');

    const holes=rows.filter(r=>r.startsWith('HOLE')).length, blocked=rows.filter(r=>r.startsWith('blocked')).length, leg=rows.filter(r=>r.startsWith('legacy')).length;
    assert.equal(mismatches,0,mismatches+' case(s) differ from the expected table');
    console.log(`\nPASS vocab list/get leak table: ${holes} holes still open, ${blocked} blocked, ${leg} legacy reads (switch-off compatibility, listed on purpose).`);
  }finally{ await env.cleanup(); }
})().catch(e=>{console.error(e);process.exit(1);});
