// VocabMaster 考試紀錄（vm_exams）：每場一份、考完寫一次、不能改；學生只讀自己的、老師只讀自己班的、主管讀全部。
// 只接受 Firestore Emulator，資料全是合成的。
// 執行：firebase emulators:exec --config firebase.cleaning-emulator.json --only firestore "node test/vocab-exam-rules.cjs"
const fs=require('node:fs');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,getDoc,getDocs,setDoc,updateDoc,deleteDoc,collection,query,where,serverTimestamp,Timestamp}=require('firebase/firestore');
(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Use only the Firestore emulator.');
  const env=await initializeTestEnvironment({projectId:'demo-bhcs-vocab-exam',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  const as=(uid,email)=>env.authenticatedContext(uid,{email}).firestore();
  const admin=as('adminUid','admin@bhcs.local');
  const t1=as('t1Uid','bhcst0001@bhcs.local');       // 負責 合成-甲班
  const t2=as('t2Uid','bhcst0002@bhcs.local');       // 負責 合成-乙班
  const stuA=as('uidA','bhcs00001@stu.bhcs.local');  // 合成-甲班
  const stuB=as('uidB','bhcs00002@stu.bhcs.local');  // 合成-乙班
  const anon=env.unauthenticatedContext().firestore();
  const A='合成-甲班', B='合成-乙班';
  const E=(db,id)=>doc(db,'vm_exams',id);
  const exam=(o={})=>({studentId:'bhcs00001',classId:A,courseId:'cA',range:'Unit 1 全部',total:10,correct:8,wrongIds:['w3','w7'],completedAt:serverTimestamp(),...o});
  try{
    await env.withSecurityRulesDisabled(async c=>{
      const db=c.firestore();
      await setDoc(doc(db,'teachers','t1Uid'),{userId:'bhcst0001',name:'合成老師一'});
      await setDoc(doc(db,'teachers','t2Uid'),{userId:'bhcst0002',name:'合成老師二'});
      await setDoc(doc(db,'vm_accounts','bhcst0001'),{role:'admin',assignedClasses:[A]});
      await setDoc(doc(db,'vm_accounts','bhcst0002'),{role:'admin',assignedClasses:[B]});
      await setDoc(doc(db,'vm_uids','uidA'),{accountId:'bhcs00001',role:'student'});
      await setDoc(doc(db,'vm_uids','uidB'),{accountId:'bhcs00002',role:'student'});
      await setDoc(doc(db,'vm_accounts','bhcs00001'),{role:'student',name:'合成生甲',classes:[A],uid:'uidA'});
      await setDoc(doc(db,'vm_accounts','bhcs00002'),{role:'student',name:'合成生乙',classes:[B],uid:'uidB'});
      await setDoc(doc(db,'vm_bundles','courses'),{ver:1,items:{cA:{name:'甲班課程',classIds:[A]},cB:{name:'乙班課程',classIds:[B]},cLegacy:{name:'舊欄位',classId:A},...Object.fromEntries(Array.from({length:12},(_,i)=>['mix'+i,i%2?{classId:A}:{classIds:[A]}]))}});
      await setDoc(doc(db,'vm_users','bhcs00001'),{score:120,sr:{},daily_progress:{}});
    });

    // ── 學生考完寫一次 ──
    await assertSucceeds(setDoc(E(stuA,'bhcs00001_exam0001'),exam()));
    await assertSucceeds(setDoc(E(stuA,'bhcs00001_exam0002'),exam({courseId:'cLegacy',correct:10,wrongIds:[]})));   // 舊的 classId 欄位也算分派
    // 同一場再送一次（重複送出、改成績）都不行
    await assertFails(setDoc(E(stuA,'bhcs00001_exam0001'),exam()));
    await assertFails(setDoc(E(stuA,'bhcs00001_exam0001'),exam({correct:10,wrongIds:[]})));
    await assertFails(updateDoc(E(stuA,'bhcs00001_exam0001'),{correct:10}));
    await assertFails(deleteDoc(E(stuA,'bhcs00001_exam0001')));
    // 不能替別人寫、不能佔用別人的考試 ID
    await assertFails(setDoc(E(stuA,'bhcs00002_exam0003'),exam({studentId:'bhcs00002',classId:B,courseId:'cB'})));
    await assertFails(setDoc(E(stuA,'bhcs00002_exam0004'),exam()));
    await assertFails(setDoc(E(stuA,'bhcs00001_exam0005'),exam({studentId:'bhcs00002'})));
    // 班級要是自己的班，課程要分派給那個班
    await assertFails(setDoc(E(stuA,'bhcs00001_exam0006'),exam({classId:B,courseId:'cB'})));
    await assertFails(setDoc(E(stuA,'bhcs00001_exam0007'),exam({courseId:'cB'})));
    await assertFails(setDoc(E(stuA,'bhcs00001_exam0008'),exam({courseId:'nope'})));
    // 完成時間只能是伺服器時間
    await assertFails(setDoc(E(stuA,'bhcs00001_exam0009'),exam({completedAt:Timestamp.fromMillis(Date.now()-86400000)})));
    // 欄位形狀：不能多欄位（例如積分）、題數與答對數要合理、答錯的字不比答錯題數多
    await assertFails(setDoc(E(stuA,'bhcs00001_exam0010'),exam({score:50})));
    await assertFails(setDoc(E(stuA,'bhcs00001_exam0011'),exam({correct:11})));
    await assertFails(setDoc(E(stuA,'bhcs00001_exam0012'),exam({total:0,correct:0,wrongIds:[]})));
    await assertFails(setDoc(E(stuA,'bhcs00001_exam0013'),exam({total:51,correct:51,wrongIds:[]})));
    await assertFails(setDoc(E(stuA,'bhcs00001_exam0014'),exam({correct:9,wrongIds:['w3','w7']})));
    await assertFails(setDoc(E(stuA,'bhcs00001_exam0015'),exam({wrongIds:['w3','w3']})));
    await assertFails(setDoc(E(stuA,'bhcs00001_exam0016'),exam({range:'x'.repeat(121)})));
    const {completedAt,...noTime}=exam(); await assertFails(setDoc(E(stuA,'bhcs00001_exam0017'),noTime));
    // 考試 ID 格式
    await assertFails(setDoc(E(stuA,'bhcs00001_short'),exam()));
    await assertFails(setDoc(E(stuA,'exam0018'),exam()));
    // 老師、未登入都不能寫
    await assertFails(setDoc(E(t1,'bhcs00001_exam0019'),exam()));
    await assertFails(setDoc(E(anon,'bhcs00001_exam0020'),exam()));
    // 乙班學生寫自己班
    await assertSucceeds(setDoc(E(stuB,'bhcs00002_exam0021'),exam({studentId:'bhcs00002',classId:B,courseId:'cB'})));

    // ── 讀取 ──
    await assertSucceeds(getDoc(E(stuA,'bhcs00001_exam0001')));
    await assertFails(getDoc(E(stuA,'bhcs00002_exam0021')));                 // 學生不能讀別人的
    await assertSucceeds(getDoc(E(t1,'bhcs00001_exam0001')));                // 老師讀自己班
    await assertFails(getDoc(E(t1,'bhcs00002_exam0021')));                   // 老師不能讀別班
    await assertSucceeds(getDoc(E(t2,'bhcs00002_exam0021')));
    await assertFails(getDoc(E(t2,'bhcs00001_exam0001')));
    await assertSucceeds(getDoc(E(admin,'bhcs00002_exam0021')));             // 主管讀全部
    await assertFails(getDoc(E(anon,'bhcs00001_exam0001')));
    const ex=db=>collection(db,'vm_exams');
    await assertSucceeds(getDocs(query(ex(stuA),where('studentId','==','bhcs00001'))));
    await assertFails(getDocs(ex(stuA)));                                     // 不帶條件的查詢不行
    await assertFails(getDocs(query(ex(stuA),where('studentId','==','bhcs00002'))));
    await assertSucceeds(getDocs(query(ex(t1),where('classId','==',A))));
    await assertFails(getDocs(query(ex(t1),where('classId','==',B))));
    await assertFails(getDocs(ex(t1)));
    await assertSucceeds(getDocs(ex(admin)));
    const all=await getDocs(ex(admin)); if(all.size!==3) throw Error('expected 3 exams, got '+all.size);

    // Mixed-book exam: one immutable record, every actual course authorized.
    const mixed=exam({courseIds:['cA','cLegacy']});
    await assertSucceeds(setDoc(E(stuA,'bhcs00001_mix00001'),mixed));
    await assertFails(setDoc(E(stuA,'bhcs00001_mix00001'),mixed));
    await assertFails(updateDoc(E(stuA,'bhcs00001_mix00001'),{courseIds:['cA','cB']}));
    await assertSucceeds(getDoc(E(stuA,'bhcs00001_mix00001')));
    await assertSucceeds(getDoc(E(t1,'bhcs00001_mix00001')));
    await assertFails(getDoc(E(t2,'bhcs00001_mix00001')));
    await assertFails(setDoc(E(stuA,'bhcs00001_mix00002'),exam({courseIds:['cA','cB']})));
    await assertFails(setDoc(E(stuA,'bhcs00001_mix00003'),exam({courseIds:['cLegacy','cA']})));
    await assertFails(setDoc(E(stuA,'bhcs00001_mix00004'),exam({courseIds:['cA','cA']})));
    await assertFails(setDoc(E(stuA,'bhcs00001_mix00005'),exam({courseIds:['cA']})));
    await assertFails(setDoc(E(stuA,'bhcs00001_mix00006'),exam({courseIds:['cA',null]})));
    await assertFails(setDoc(E(stuA,'bhcs00001_mix00007'),exam({courseIds:['cA','missing']})));
    await assertFails(setDoc(E(stuA,'bhcs00001_mix00008'),exam({courseIds:['cA','cLegacy'],total:1,correct:1,wrongIds:[]})));
    const twelve=Array.from({length:12},(_,i)=>'mix'+i);
    await assertSucceeds(setDoc(E(stuA,'bhcs00001_mix00009'),exam({courseId:twelve[0],courseIds:twelve,total:12,correct:12,wrongIds:[]})));
    await assertSucceeds(setDoc(E(stuA,'bhcs00001_mix00012'),exam({courseId:twelve[0],courseIds:twelve,total:50,correct:0,wrongIds:Array.from({length:50},(_,i)=>'w'+String(i)+'x'.repeat(124))})));
    await assertFails(setDoc(E(stuA,'bhcs00001_mix00010'),exam({courseId:twelve[0],courseIds:[...twelve,'cA'],total:13,correct:13,wrongIds:[]})));
    await assertFails(setDoc(E(stuA,'bhcs00001_mix00011'),exam({courseId:twelve[0],courseIds:[...twelve.slice(0,11),'cB'],total:12,correct:12,wrongIds:[]})));
    // ── 主管可以刪；寫考試不動積分 ──
    await assertFails(updateDoc(E(admin,'bhcs00001_exam0002'),{correct:9}));
    await assertSucceeds(deleteDoc(E(admin,'bhcs00001_exam0002')));
    await env.withSecurityRulesDisabled(async c=>{
      const u=(await getDoc(doc(c.firestore(),'vm_users','bhcs00001'))).data();
      if(u.score!==120) throw Error('exam write changed score');
    });
    console.log('vocab exam rules: all passed');
  }finally{await env.cleanup();}
})().catch(e=>{console.error(e);process.exit(1);});
