// VocabMaster（vm_ 集合）的 Firestore 規則測試。只接受 Firestore Emulator，資料全是合成的。
// 執行：firebase emulators:exec --config firebase.cleaning-emulator.json --only firestore "node test/vocab-rules.cjs"
const fs=require('node:fs');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,collection,getDoc,getDocs,setDoc,updateDoc,deleteDoc,query,where,orderBy,limit,writeBatch}=require('firebase/firestore');
(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Use only the Firestore emulator.');
  const env=await initializeTestEnvironment({projectId:'demo-bhcs-vocab',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  const as=(uid,email)=>env.authenticatedContext(uid,{email}).firestore();
  const admin=as('adminUid','admin@bhcs.local');
  const teacher=as('teacherUid','bhcst0002@bhcs.local');
  const stuA=as('uidA','bhcs00001@stu.bhcs.local');
  const stuB=as('uidB','bhcs00002@stu.bhcs.local');
  const orphan=as('uidGone','bhcs00009@stu.bhcs.local');     // Auth 使用者還在，但 vm_uids 已被主管刪除
  const guest=env.unauthenticatedContext().firestore();
  const rank=(score,over={})=>({name:'合○甲',score,classes:['國中-國一'],learned:3,done:0,updatedAt:1,...over});
  try{
    await env.withSecurityRulesDisabled(async c=>{
      const db=c.firestore();
      await setDoc(doc(db,'teachers','teacherUid'),{userId:'bhcst0002',name:'合成老師'});
      await setDoc(doc(db,'classes','journalClass'),{name:'教室日誌班',teacherId:'bhcst0002',students:['合成生甲']});
      await setDoc(doc(db,'vm_uids','uidA'),{accountId:'bhcs00001',role:'student'});
      await setDoc(doc(db,'vm_uids','uidB'),{accountId:'bhcs00002',role:'student'});
      await setDoc(doc(db,'vm_accounts','bhcs00001'),{role:'student',name:'合成生甲',classes:['國中-國一'],uid:'uidA'});
      await setDoc(doc(db,'vm_accounts','bhcs00002'),{role:'student',name:'合成生乙',classes:['國中-國一'],uid:'uidB'});
      await setDoc(doc(db,'vm_accounts','bhcst0002'),{role:'admin',assignedClasses:['國中-國一']});
      await setDoc(doc(db,'vm_users','bhcs00002'),{score:50,known:{}});
      await setDoc(doc(db,'vm_words','w1'),{en:'apple',zh:'蘋果',cid:'c1'});
      await setDoc(doc(db,'vm_bundles','courses'),{ver:1,items:{c1:{name:'合成課程',classIds:['國中-國一']}}});
      await setDoc(doc(db,'vm_settings','account_counter'),{studentNext:3});
    });

    // 未登入：什麼都碰不到
    await assertFails(getDocs(collection(guest,'vm_words')));
    await assertFails(getDoc(doc(guest,'vm_accounts','bhcs00001')));
    await assertFails(getDocs(collection(guest,'vm_rank')));

    // 學生：自己的對應、帳號、學習紀錄
    await assertSucceeds(getDoc(doc(stuA,'vm_uids','uidA')));
    await assertFails(getDoc(doc(stuA,'vm_uids','uidB')));
    // The supervisor may read exact UID mappings (including an absent new UID)
    // inside a reset transaction; teachers/guests/other students still cannot.
    await assertSucceeds(getDoc(doc(admin,'vm_uids','uidA')));
    await assertSucceeds(getDoc(doc(admin,'vm_uids','notYetMapped')));
    await assertFails(getDoc(doc(teacher,'vm_uids','uidA')));
    await assertFails(getDoc(doc(teacher,'vm_uids','notYetMapped')));
    await assertFails(getDoc(doc(guest,'vm_uids','uidA')));
    await assertFails(getDoc(doc(stuA,'vm_uids','notYetMapped')));

    await assertSucceeds(getDoc(doc(stuA,'vm_accounts','bhcs00001')));
    await assertFails(getDoc(doc(stuA,'vm_accounts','bhcs00002')));
    await assertFails(getDocs(collection(stuA,'vm_accounts')));
    await assertFails(updateDoc(doc(stuA,'vm_accounts','bhcs00001'),{classes:['高中-高三']}));
    await assertFails(updateDoc(doc(stuA,'vm_accounts','bhcs00001'),{role:'admin'}));
    await assertSucceeds(setDoc(doc(stuA,'vm_users','bhcs00001'),{score:0,known:{}}));
    await assertSucceeds(updateDoc(doc(stuA,'vm_users','bhcs00001'),{score:10}));
    await assertFails(getDoc(doc(stuA,'vm_users','bhcs00002')));
    await assertFails(updateDoc(doc(stuA,'vm_users','bhcs00002'),{score:9999}));
    await assertFails(getDocs(collection(stuA,'vm_users')));
    await assertFails(deleteDoc(doc(stuA,'vm_users','bhcs00001')));

    // 學生：教材唯讀
    await assertFails(getDocs(collection(stuA,'vm_words')));   // 2026-12 班級隔離：舊的一字一份集合只給職員讀（學生改讀自己班的 vm_bundles/w_*）
    await assertSucceeds(getDocs(collection(stuA,'vm_classes')));
    await assertFails(setDoc(doc(stuA,'vm_words','w2'),{en:'x',zh:'y',cid:'c1'}));
    await assertFails(setDoc(doc(stuA,'vm_classes','國中-國一'),{id:'國中-國一'}));
    await assertFails(setDoc(doc(stuA,'vm_class_settings','國中-國一'),{newWordsPerDay:1}));
    await assertFails(getDoc(doc(stuA,'vm_settings','account_counter')));

    // 打包後的教材：學生唯讀，老師可寫，未登入與失效登入讀不到
    await assertSucceeds(setDoc(doc(teacher,'vm_bundles','w_c1'),{cid:'c1',ver:1,words:{w1:{en:'apple',zh:'蘋果',cid:'c1'}}}));
    await assertSucceeds(setDoc(doc(teacher,'vm_bundles','_index'),{c:1,w:{c1:1}}));
    await assertSucceeds(getDoc(doc(stuA,'vm_bundles','_index')));
    await assertSucceeds(getDoc(doc(stuA,'vm_bundles','w_c1')));
    await assertFails(setDoc(doc(stuA,'vm_bundles','w_c1'),{cid:'c1',ver:2,words:{}}));
    await assertFails(setDoc(doc(stuA,'vm_bundles','_index'),{c:2,w:{}}));
    await assertFails(getDoc(doc(guest,'vm_bundles','_index')));
    await assertFails(getDoc(doc(orphan,'vm_bundles','w_c1')));

    // 學生：排名摘要只能寫自己的，姓名與班級要和帳號一致
    await assertSucceeds(setDoc(doc(stuA,'vm_rank','bhcs00001'),rank(10)));
    await assertFails(getDocs(collection(stuB,'vm_rank')));
    await assertSucceeds(getDocs(query(collection(stuB,'vm_rank'),where('classes','array-contains','國中-國一'))));
    await assertSucceeds(getDocs(query(collection(stuB,'vm_rank'),orderBy('score','desc'),limit(30))));
    await assertFails(setDoc(doc(stuA,'vm_rank','bhcs00001'),rank(10,{name:'合成生甲'})));
    await assertFails(setDoc(doc(stuA,'vm_rank','bhcs00002'),rank(10,{name:'合○乙'})));
    await assertFails(setDoc(doc(stuA,'vm_rank','bhcs00001'),rank(10,{name:'<img src=x onerror=alert(1)>'})));
    await assertFails(setDoc(doc(stuA,'vm_rank','bhcs00001'),rank(10,{classes:['高中-高三']})));
    await assertFails(setDoc(doc(stuA,'vm_rank','bhcs00001'),rank('很多')));
    await assertFails(setDoc(doc(stuA,'vm_rank','bhcs00001'),rank(10,{extra:true})));

    // 學生：通知只能替自己新增，不能讀
    // 內容會顯示在主管畫面：只收固定欄位，姓名與班級要和帳號一致
    const notice=(over={})=>({type:'course_completed',studentId:'bhcs00001',studentName:'合成生甲',classId:'國中-國一',
      className:'國中 國一',learnedCount:120,createdAt:1,read:false,...over});
    const N1='bhcs00001_國中-國一_coursedone';
    await assertFails(setDoc(doc(stuA,'vm_notifications',N1),{type:'course_completed',studentId:'bhcs00001'}));
    await assertFails(setDoc(doc(stuA,'vm_notifications','bhcs00002_國中-國一_coursedone'),notice({studentId:'bhcs00002',studentName:'合成生乙'})));
    await assertFails(setDoc(doc(stuA,'vm_notifications',N1),notice({studentName:'<img src=x onerror=alert(1)>'})));
    await assertFails(setDoc(doc(stuA,'vm_notifications',N1),notice({className:'<b>國中</b>'})));
    await assertFails(setDoc(doc(stuA,'vm_notifications',N1),notice({className:"國中' onclick='x"})));
    await assertFails(setDoc(doc(stuA,'vm_notifications',N1),notice({message:'<script>alert(1)</script>'})));
    await assertFails(setDoc(doc(stuA,'vm_notifications',N1),notice({type:'custom'})));
    await assertFails(setDoc(doc(stuA,'vm_notifications',N1),notice({learnedCount:'9'})));
    await assertFails(setDoc(doc(stuA,'vm_notifications',N1),notice({read:true})));
    await assertFails(setDoc(doc(stuA,'vm_notifications','bhcs00001_高中-高三_coursedone'),notice({classId:'高中-高三'})));
    await assertFails(setDoc(doc(stuA,'vm_notifications','bhcs00001_spam1'),notice()));
    await assertSucceeds(setDoc(doc(stuA,'vm_notifications',N1),notice()));
    await assertSucceeds(setDoc(doc(stuB,'vm_notifications','bhcs00002_國中-國一_coursedone'),notice({studentId:'bhcs00002',studentName:'bhcs00002'})));
    await assertFails(getDocs(collection(stuA,'vm_notifications')));

    // 學生：教室日誌、電訪、靈獸後台一律碰不到
    await assertFails(getDocs(collection(stuA,'classes')));
    await assertFails(getDoc(doc(stuA,'classes','journalClass')));
    await assertFails(getDocs(collection(stuA,'teachers')));
    await assertFails(getDoc(doc(stuA,'teachers','teacherUid')));
    await assertFails(getDocs(collection(stuA,'contacts')));
    await assertFails(getDocs(collection(stuA,'ctStudents')));
    await assertFails(getDocs(collection(stuA,'entries')));
    await assertFails(getDocs(collection(stuA,'beasts')));
    await assertFails(setDoc(doc(stuA,'beasts','tok'),{nameKey:'合成生甲',pts:999}));
    await assertFails(getDocs(collection(stuA,'beastTasks')));
    await assertFails(setDoc(doc(stuA,'logins','bhcs00001'),{authEmail:'x@stu.bhcs.local',uid:'uidA'}));
    await assertFails(setDoc(doc(stuA,'vm_uids','uidA'),{accountId:'bhcs00002',role:'student'}));

    // 對應被刪掉的登入：等同未授權
    await assertFails(getDocs(collection(orphan,'vm_words')));
    await assertFails(getDoc(doc(orphan,'vm_accounts','bhcs00001')));
    await assertFails(setDoc(doc(orphan,'vm_users','bhcs00009'),{score:0}));

    // 老師：可讀全部、可改教材、可替學生調班；不能建帳號、改姓名或動學號流水號
    await assertSucceeds(getDocs(collection(teacher,'vm_accounts')));
    await assertSucceeds(getDocs(collection(teacher,'vm_users')));
    await assertFails(setDoc(doc(teacher,'vm_words','w3'),{en:'cat',zh:'貓',cid:'c1'}));   // 舊集合只留主管；教材改用 vm_bundles
    await assertSucceeds(setDoc(doc(teacher,'vm_class_settings','國中-國一'),{newWordsPerDay:20}));
    // 老師：在自己負責的班（國中-國一）新增、移除學生
    await env.withSecurityRulesDisabled(async c=>{
      const db=c.firestore();
      await setDoc(doc(db,'vm_accounts','bhcs00007'),{role:'student',name:'合成跨班生',classes:['國中-國一','高中-高三'],uid:'uidM'});
      await setDoc(doc(db,'vm_accounts','bhcs00008'),{role:'student',name:'合成別班生',classes:['高中-高三'],uid:'uidH'});
      await setDoc(doc(db,'vm_uids','uidH'),{accountId:'bhcs00008',role:'student'});
      await setDoc(doc(db,'logins','bhcs00008'),{authEmail:'bhcs00008@stu.bhcs.local',uid:'uidH'});
      await setDoc(doc(db,'logins','bhcst0002'),{authEmail:'bhcst0002@bhcs.local',uid:'teacherUid'});
    });
    const acct=(over={})=>({role:'student',name:'合成新生',nameKey:'合成新生',classes:['國中-國一'],uid:'uidNew',authEmail:'bhcs00004@stu.bhcs.local',createdAt:1,createdBy:'bhcst0002',...over});
    // 學號流水號：只能往後推，一次最多 100
    await assertSucceeds(updateDoc(doc(teacher,'vm_settings','account_counter'),{studentNext:5}));
    await assertFails(updateDoc(doc(teacher,'vm_settings','account_counter'),{studentNext:5}));
    await assertFails(updateDoc(doc(teacher,'vm_settings','account_counter'),{studentNext:2}));
    await assertFails(updateDoc(doc(teacher,'vm_settings','account_counter'),{studentNext:500}));
    await assertFails(updateDoc(doc(teacher,'vm_settings','account_counter'),{studentNext:6,other:1}));
    await assertFails(setDoc(doc(teacher,'vm_settings','other'),{x:1}));
    // 帳號：只能是學號、學生、而且在自己負責的班
    await assertFails(setDoc(doc(teacher,'vm_uids','uidNew'),{accountId:'bhcs00004',role:'student'}));     // 帳號還沒建
    await assertFails(setDoc(doc(teacher,'vm_accounts','bhcs00004'),acct({classes:['高中-高三']})));
    await assertFails(setDoc(doc(teacher,'vm_accounts','bhcs00004'),acct({classes:['國中-國一','高中-高三']})));
    await assertFails(setDoc(doc(teacher,'vm_accounts','bhcs00004'),acct({classes:[]})));
    await assertFails(setDoc(doc(teacher,'vm_accounts','bhcs00004'),acct({role:'admin'})));
    await assertFails(setDoc(doc(teacher,'vm_accounts','bhcs00004'),acct({assignedClasses:['高中-高三']})));
    await assertFails(setDoc(doc(teacher,'vm_accounts','bhcs00004'),acct({name:''})));
    await assertFails(setDoc(doc(teacher,'vm_accounts','bhcst0009'),acct()));
    await assertFails(setDoc(doc(teacher,'vm_accounts','bhcs00002'),acct()));                              // 不能蓋掉既有的學生
    await assertFails(setDoc(doc(stuA,'vm_accounts','bhcs00004'),acct()));
    await assertSucceeds(setDoc(doc(teacher,'vm_accounts','bhcs00004'),acct()));
    // 登入對應：uid 要和帳號上登記的一致，不能指到老師或既有的對應
    await assertFails(setDoc(doc(teacher,'vm_uids','uidOther'),{accountId:'bhcs00004',role:'student'}));
    await assertFails(setDoc(doc(teacher,'vm_uids','uidNew'),{accountId:'bhcs00004',role:'admin'}));
    await assertFails(setDoc(doc(teacher,'vm_uids','uidH'),{accountId:'bhcs00004',role:'student'}));        // 既有的對應不能改寫
    await assertSucceeds(setDoc(doc(teacher,'vm_uids','uidNew'),{accountId:'bhcs00004',role:'student'}));
    await assertFails(setDoc(doc(teacher,'vm_uids','uidNew'),{accountId:'bhcs00002',role:'student'}));
    await assertFails(setDoc(doc(teacher,'logins','bhcs00004'),{authEmail:'bhcst0002@bhcs.local',uid:'uidNew'}));
    await assertFails(setDoc(doc(teacher,'logins','bhcs00004'),{authEmail:'bhcs00001@stu.bhcs.local',uid:'uidNew'}));
    await assertFails(setDoc(doc(teacher,'logins','bhcs00004'),{authEmail:'bhcs00004@stu.bhcs.local',uid:'uidA'}));
    await assertFails(setDoc(doc(teacher,'logins','bhcs00004'),{authEmail:'bhcs00004@stu.bhcs.local',uid:'uidNew',role:'admin'}));
    await assertFails(setDoc(doc(teacher,'logins','bhcst0009'),{authEmail:'bhcst0009@stu.bhcs.local',uid:'uidNew'}));
    await assertFails(setDoc(doc(teacher,'logins','bhcst0002'),{authEmail:'bhcs00004@stu.bhcs.local',uid:'uidNew'}));   // 老師自己的登入
    await assertFails(setDoc(doc(teacher,'logins','bhcs00008'),{authEmail:'bhcs00008@stu.bhcs.local',uid:'uidH'}));     // 別班學生
    await assertSucceeds(setDoc(doc(teacher,'logins','bhcs00004'),{authEmail:'bhcs00004@stu.bhcs.local',uid:'uidNew'}));
    await assertFails(setDoc(doc(teacher,'logins','bhcs00004'),{authEmail:'bhcs00004.rabc@stu.bhcs.local',uid:'uidNew'}));  // 重設密碼仍只有主管能做
    // New full three-document batch. Keep legacy sequential provision above.
    const atomic=(db,id,uid,{account={},link={},login={},omit=[]}={})=>{
      const email=id+'@stu.bhcs.local', b=writeBatch(db);
      if(!omit.includes('account'))b.set(doc(db,'vm_accounts',id),{role:'student',name:'合成批次',nameKey:'合成批次',classes:['國中-國一'],uid,authEmail:email,createdBy:'bhcst0002',createdAt:Date.now(),...account});
      if(!omit.includes('uid'))b.set(doc(db,'vm_uids',uid),{accountId:id,role:'student',...link});
      if(!omit.includes('login'))b.set(doc(db,'logins',id),{uid,authEmail:email,...login});
      return b.commit();
    };
    await assertSucceeds(setDoc(doc(admin,'vm_settings','class_progress_rollout'),{teacherSummariesOnly:true}));
    await assertFails(getDoc(doc(teacher,'vm_accounts','bhcs71001')));
    await assertSucceeds(atomic(teacher,'bhcs71001','uidBatch1'));
    await assertSucceeds(getDoc(doc(as('uidBatch1','bhcs71001@stu.bhcs.local'),'vm_accounts','bhcs71001')));
    await assertFails(atomic(teacher,'bhcs71001','uidBatch2')); // no overwrite
    await assertFails(atomic(teacher,'bhcs71002','uidBatch3',{account:{classes:['高中-高三']}}));
    await assertFails(atomic(teacher,'bhcs71003','uidBatch4',{login:{authEmail:'bhcs71002@stu.bhcs.local'}}));
    await assertFails(atomic(teacher,'bhcs71004','uidBatch5',{link:{accountId:'bhcs71003'}}));
    await assertFails(atomic(teacher,'bhcs71005','uidBatch6',{omit:['login']}));
    await assertFails(atomic(teacher,'bhcs71006','uidBatch7',{omit:['uid']}));
    await assertFails(atomic(teacher,'bhcs71007','uidBatch8',{omit:['account']}));
    await assertFails(atomic(teacher,'bhcs71008','teacherUid'));
    await assertFails(atomic(stuA,'bhcs71009','uidBatch9'));
    await assertFails(atomic(teacher,'bhcs71010','uidBatch10',{account:{createdBy:'other'}}));
    await assertFails(atomic(teacher,'bhcs71011','uidBatch11',{account:{authEmail:'bhcs71011.rabc@stu.bhcs.local'}}));
    await assertSucceeds(setDoc(doc(admin,'vm_settings','class_progress_rollout'),{teacherSummariesOnly:false}));
    console.log('Atomic student provisioning: complete batch allowed, legacy preserved, partial/collision/cross-class denied.');
    // 別班、跨班的學生：不能刪、不能拉進自己班
    await assertFails(deleteDoc(doc(teacher,'logins','bhcs00008')));
    await assertFails(deleteDoc(doc(teacher,'vm_uids','uidH')));
    await assertFails(deleteDoc(doc(teacher,'vm_accounts','bhcs00008')));
    await assertFails(updateDoc(doc(teacher,'vm_accounts','bhcs00008'),{classes:['國中-國一']}));
    await assertFails(deleteDoc(doc(teacher,'vm_accounts','bhcs00007')));
    await assertFails(deleteDoc(doc(teacher,'logins','bhcst0002')));
    await assertFails(deleteDoc(doc(teacher,'vm_accounts','bhcst0002')));
    await assertSucceeds(updateDoc(doc(teacher,'vm_accounts','bhcs00007'),{classes:['高中-高三']}));         // 移出自己的班可以
    // 自己班的學生：可以整個刪掉（順序：登入對應 → 帳號）
    await assertSucceeds(deleteDoc(doc(teacher,'vm_uids','uidNew')));
    await assertSucceeds(deleteDoc(doc(teacher,'logins','bhcs00004')));
    await assertSucceeds(deleteDoc(doc(teacher,'vm_accounts','bhcs00004')));

    await assertSucceeds(updateDoc(doc(teacher,'vm_accounts','bhcs00001'),{classes:['國中-國二'],upgradedAt:1,upgradedFrom:'國中-國一'}));
    await assertFails(updateDoc(doc(teacher,'vm_accounts','bhcs00001'),{name:'改名'}));
    await assertFails(updateDoc(doc(teacher,'vm_accounts','bhcst0002'),{assignedClasses:['高中-高三']}));
    await assertFails(setDoc(doc(teacher,'vm_accounts','bhcs00003'),{role:'student',name:'新生'}));
    await assertFails(setDoc(doc(teacher,'vm_uids','uidX'),{accountId:'bhcs00001',role:'student'}));
    await assertFails(setDoc(doc(teacher,'vm_settings','account_counter'),{studentNext:1}));
    await assertFails(setDoc(doc(teacher,'vm_custom_classes','x'),{id:'x'}));
    await assertFails(getDocs(collection(teacher,'vm_notifications')));
    await assertFails(updateDoc(doc(teacher,'vm_rank','bhcs00001'),{score:0,updatedAt:2}));

    // 沿用百宏雲端學院的四位數學號：主管建立後，學生用起來和自動編號的學號一樣
    const cloud=as('uidCloud','bhcs0033@stu.bhcs.local');
    await assertSucceeds(setDoc(doc(admin,'vm_accounts','bhcs0033'),{role:'student',name:'合成雲端生',nameKey:'合成雲端生',classes:['國中-國一'],uid:'uidCloud',authEmail:'bhcs0033@stu.bhcs.local'}));
    await assertSucceeds(setDoc(doc(admin,'vm_uids','uidCloud'),{accountId:'bhcs0033',role:'student'}));
    await assertSucceeds(setDoc(doc(admin,'logins','bhcs0033'),{authEmail:'bhcs0033@stu.bhcs.local',uid:'uidCloud'}));
    await assertSucceeds(getDoc(doc(cloud,'vm_accounts','bhcs0033')));
    await assertFails(getDoc(doc(cloud,'vm_accounts','bhcs00001')));
    await assertSucceeds(setDoc(doc(cloud,'vm_users','bhcs0033'),{score:0,known:{}}));
    await assertFails(updateDoc(doc(cloud,'vm_accounts','bhcs0033'),{classes:['高中-高三']}));
    // Four-document reset preserves the stable student number. Old Auth is
    // still present but its mapping is gone; only the new UID can use records.
    const resetCloud=as('uidCloudReset','bhcs0033.rtest@stu.bhcs.local');
    const reset=writeBatch(admin);
    reset.update(doc(admin,'vm_accounts','bhcs0033'),{uid:'uidCloudReset',authEmail:'bhcs0033.rtest@stu.bhcs.local',mustChangePassword:true});
    reset.set(doc(admin,'logins','bhcs0033'),{uid:'uidCloudReset',authEmail:'bhcs0033.rtest@stu.bhcs.local'});
    reset.set(doc(admin,'vm_uids','uidCloudReset'),{accountId:'bhcs0033',role:'student'});
    reset.delete(doc(admin,'vm_uids','uidCloud'));
    await assertSucceeds(reset.commit());
    await assertFails(getDoc(doc(cloud,'vm_users','bhcs0033')));
    await assertFails(updateDoc(doc(cloud,'vm_users','bhcs0033'),{score:99}));
    await assertSucceeds(getDoc(doc(resetCloud,'vm_users','bhcs0033')));
    await assertFails(getDoc(doc(resetCloud,'vm_users','bhcs00001')));
    // 其他長度不算學號：老師不能用三位數或六位數建立學生
    await assertFails(setDoc(doc(teacher,'vm_accounts','bhcs033'),acct()));
    await assertFails(setDoc(doc(teacher,'vm_accounts','bhcs000004'),acct()));

    // 主管：全權
    await assertSucceeds(setDoc(doc(admin,'vm_uids','uidC'),{accountId:'bhcs00003',role:'student'}));
    await assertSucceeds(setDoc(doc(admin,'vm_accounts','bhcs00003'),{role:'student',name:'合成生丙',classes:[]}));
    await assertSucceeds(setDoc(doc(admin,'vm_accounts','bhcst0002'),{role:'admin',assignedClasses:[]}));
    await assertSucceeds(setDoc(doc(admin,'vm_settings','account_counter'),{studentNext:4}));
    await assertSucceeds(getDocs(collection(admin,'vm_notifications')));
    await assertSucceeds(deleteDoc(doc(admin,'vm_uids','uidB')));
    await assertFails(getDoc(doc(stuB,'vm_accounts','bhcs00002')));   // 對應一刪，原本的登入立即失效

    console.log('VocabMaster rules PASS: student isolation, rank summary guards, staff scope, teacher add/remove limited to own classes, admin-only account control.');
  }finally{await env.cleanup();}
})().catch(e=>{console.error(e);process.exit(1)});
