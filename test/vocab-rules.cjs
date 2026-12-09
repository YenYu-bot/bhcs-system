// VocabMaster（vm_ 集合）的 Firestore 規則測試。只接受 Firestore Emulator，資料全是合成的。
// 執行：firebase emulators:exec --config firebase.cleaning-emulator.json --only firestore "node test/vocab-rules.cjs"
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,collection,getDoc,getDocs,query,where,setDoc,updateDoc,deleteDoc}=require('firebase/firestore');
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
  const rank=(score,over={})=>({name:'合成生甲',score,classes:['國中-國一'],learned:3,done:0,updatedAt:1,...over});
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
      await setDoc(doc(db,'vm_settings','account_counter'),{studentNext:3});
    });

    // 未登入：什麼都碰不到
    await assertFails(getDocs(collection(guest,'vm_words')));
    await assertFails(getDoc(doc(guest,'vm_accounts','bhcs00001')));
    await assertFails(getDocs(collection(guest,'vm_rank')));

    // 學生：自己的對應、帳號、學習紀錄
    await assertSucceeds(getDoc(doc(stuA,'vm_uids','uidA')));
    await assertFails(getDoc(doc(stuA,'vm_uids','uidB')));
    await assertSucceeds(getDoc(doc(stuA,'vm_accounts','bhcs00001')));
    await assertFails(getDoc(doc(stuA,'vm_accounts','bhcs00002')));
    await assertFails(getDocs(collection(stuA,'vm_accounts')));
    await assertFails(updateDoc(doc(stuA,'vm_accounts','bhcs00001'),{classes:['高中-高三']}));
    await assertFails(updateDoc(doc(stuA,'vm_accounts','bhcs00001'),{role:'admin'}));
    await assertSucceeds(setDoc(doc(stuA,'vm_users','bhcs00001'),{score:0,known:{}}));
    await assertSucceeds(updateDoc(doc(stuA,'vm_users','bhcs00001'),{score:10,practice:{d:'2026-12-09',pts:10},quiz_stats:{w1:{attempts:1,correct:1}}}));
    await assertFails(updateDoc(doc(stuA,'vm_users','bhcs00001'),{score:10011}));
    await assertFails(updateDoc(doc(stuA,'vm_users','bhcs00001'),{score:9}));
    await assertFails(updateDoc(doc(stuA,'vm_users','bhcs00001'),{role:'admin'}));
    await assertFails(updateDoc(doc(stuA,'vm_users','bhcs00001'),{createdAt:1}));
    await assertFails(updateDoc(doc(stuA,'vm_users','bhcs00001'),{upgradeHistory:[]}));
    await assertFails(getDoc(doc(stuA,'vm_users','bhcs00002')));
    await assertFails(updateDoc(doc(stuA,'vm_users','bhcs00002'),{score:9999}));
    await assertFails(getDocs(collection(stuA,'vm_users')));
    await assertFails(deleteDoc(doc(stuA,'vm_users','bhcs00001')));

    // 學生：教材唯讀
    await assertSucceeds(getDocs(collection(stuA,'vm_words')));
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
    await assertFails(setDoc(doc(stuA,'vm_rank','bhcs00001'),rank(11)));
    await assertSucceeds(getDocs(collection(stuB,'vm_rank')));
    await assertFails(setDoc(doc(stuA,'vm_rank','bhcs00002'),rank(10,{name:'合成生乙'})));
    await assertFails(setDoc(doc(stuA,'vm_rank','bhcs00001'),rank(10,{name:'<img src=x onerror=alert(1)>'})));
    await assertFails(setDoc(doc(stuA,'vm_rank','bhcs00001'),rank(10,{classes:['高中-高三']})));
    await assertFails(setDoc(doc(stuA,'vm_rank','bhcs00001'),rank('很多')));
    await assertFails(setDoc(doc(stuA,'vm_rank','bhcs00001'),rank(10,{extra:true})));

    // 學生：通知只能替自己新增，不能讀
    await assertSucceeds(setDoc(doc(stuA,'vm_notifications','bhcs00001_x_coursedone'),{type:'course_completed',studentId:'bhcs00001'}));
    await assertFails(setDoc(doc(stuA,'vm_notifications','bhcs00002_x_coursedone'),{type:'course_completed',studentId:'bhcs00002'}));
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

    // 和正式 app #19 一樣的名冊查詢；禁止全校與未分派班級的查詢。
    const teacherRoster=c=>query(collection(teacher,'vm_accounts'),where('classes','array-contains',c));
    await assertFails(getDocs(collection(teacher,'vm_accounts')));
    await assertFails(getDocs(collection(teacher,'vm_users')));
    await assertFails(getDocs(teacherRoster('高中-高三')));
    assert.equal((await assertSucceeds(getDocs(teacherRoster('國中-國一')))).size,2);
    await assertSucceeds(getDoc(doc(teacher,'vm_accounts','bhcst0002')));
    await assertSucceeds(getDoc(doc(teacher,'vm_users','bhcs00002')));
    await assertSucceeds(updateDoc(doc(teacher,'vm_users','bhcs00002'),{daily_progress:{}}));
    await assertFails(updateDoc(doc(teacher,'vm_users','bhcs00002'),{score:1}));
    await assertSucceeds(setDoc(doc(teacher,'vm_words','w3'),{en:'cat',zh:'貓',cid:'c1'}));
    await assertSucceeds(setDoc(doc(teacher,'vm_class_settings','國中-國一'),{newWordsPerDay:20}));
    await assertSucceeds(getDoc(doc(stuA,'vm_class_settings','國中-國一')));
    await assertFails(getDoc(doc(stuA,'vm_class_settings','高中-高三')));
    await assertFails(getDoc(doc(teacher,'vm_class_settings','高中-高三')));
    await assertFails(setDoc(doc(teacher,'vm_class_settings','高中-高三'),{newWordsPerDay:20}));
    const plan=doc(teacher,'vm_daily_plan','國中-國一_2026-12-09');
    await assertSucceeds(setDoc(plan,{wordIds:['w1'],date:'2026-12-09'}));
    await assertSucceeds(getDoc(plan));
    await assertSucceeds(getDoc(doc(stuA,'vm_daily_plan',plan.id)));
    await assertFails(setDoc(doc(teacher,'vm_daily_plan','高中-高三_2026-12-09'),{wordIds:['w1']}));
    await assertFails(getDoc(doc(teacher,'vm_daily_plan','高中-高三_2026-12-09')));
    await assertFails(setDoc(doc(teacher,'vm_daily_plan','國中-國一_任意'),{wordIds:['w1']}));
    await assertSucceeds(deleteDoc(plan));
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
    // 跨班可以查看共同學生，但不能重置、刪除或變更其他班的班籍。
    await assertSucceeds(getDoc(doc(teacher,'vm_users','bhcs00007')));
    await assertFails(deleteDoc(doc(teacher,'vm_users','bhcs00007')));
    await assertFails(getDoc(doc(teacher,'vm_accounts','bhcs00008')));
    await assertFails(getDoc(doc(teacher,'vm_users','bhcs00008')));
    await assertFails(updateDoc(doc(teacher,'vm_accounts','bhcs00007'),{classes:['國中-國一']}));
    await assertFails(updateDoc(doc(teacher,'vm_accounts','bhcs00001'),{classes:['高中-高三']}));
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

    await assertFails(getDoc(doc(teacher,'vm_users','bhcs00007'))); // 移出後即撤銷進度讀取
    await assertFails(updateDoc(doc(teacher,'vm_accounts','bhcs00001'),{classes:['國中-國二'],upgradedAt:1,upgradedFrom:'國中-國一'}));
    await assertSucceeds(updateDoc(doc(admin,'vm_accounts','bhcst0002'),{assignedClasses:['國中-國一','國中-國二']}));
    await assertSucceeds(updateDoc(doc(teacher,'vm_accounts','bhcs00001'),{classes:['國中-國二'],upgradedAt:1,upgradedFrom:'國中-國一'}));
    await assertSucceeds(updateDoc(doc(teacher,'vm_users','bhcs00001'),{upgradeHistory:[]}));
    await assertFails(updateDoc(doc(teacher,'vm_rank','bhcs00001'),{score:0,updatedAt:2}));
    await assertSucceeds(updateDoc(doc(teacher,'vm_rank','bhcs00001'),{classes:['國中-國二']}));
    await assertFails(updateDoc(doc(teacher,'vm_accounts','bhcs00001'),{name:'改名'}));
    await assertFails(updateDoc(doc(teacher,'vm_accounts','bhcst0002'),{assignedClasses:['高中-高三']}));
    await assertFails(setDoc(doc(teacher,'vm_accounts','bhcs00003'),{role:'student',name:'新生'}));
    await assertFails(setDoc(doc(teacher,'vm_uids','uidX'),{accountId:'bhcs00001',role:'student'}));
    await assertFails(setDoc(doc(teacher,'vm_settings','account_counter'),{studentNext:1}));
    await assertFails(setDoc(doc(teacher,'vm_custom_classes','x'),{id:'x'}));
    await assertFails(getDocs(collection(teacher,'vm_notifications')));


    // 主管：全權
    await assertSucceeds(getDocs(collection(admin,'vm_accounts')));
    await assertSucceeds(getDocs(collection(admin,'vm_users')));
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
