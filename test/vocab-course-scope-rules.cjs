// VocabMaster：老師只能動自己班的課程（vm_bundles 的 courses、w_{課程id}、_index、trash）。只接受 Firestore Emulator，資料全是合成的。
// 執行：firebase emulators:exec --config firebase.cleaning-emulator.json --only firestore "node test/vocab-course-scope-rules.cjs"
const fs=require('node:fs');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,getDoc,setDoc,deleteDoc,deleteField}=require('firebase/firestore');
(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Use only the Firestore emulator.');
  const env=await initializeTestEnvironment({projectId:'demo-bhcs-course-scope',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  const as=(uid,email)=>env.authenticatedContext(uid,{email}).firestore();
  const admin=as('adminUid','admin@bhcs.local');
  const t1=as('t1Uid','bhcst0001@bhcs.local');       // 負責 兒美-A、國中-國三
  const t2=as('t2Uid','bhcst0002@bhcs.local');       // 負責 國中-國一
  const noAcct=as('t3Uid','bhcst0003@bhcs.local');   // 老師，但沒有 VocabMaster 負責班級
  const stu=as('uidA','bhcs00001@stu.bhcs.local');
  const A='兒美-A', G9='國中-國三', G7='國中-國一';
  const R=db=>doc(db,'vm_bundles','courses');
  const W=(db,cid)=>doc(db,'vm_bundles','w_'+cid);
  const seed=async()=>env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    await setDoc(doc(db,'teachers','t1Uid'),{userId:'bhcst0001',name:'合成老師一'});
    await setDoc(doc(db,'teachers','t2Uid'),{userId:'bhcst0002',name:'合成老師二'});
    await setDoc(doc(db,'teachers','t3Uid'),{userId:'bhcst0003',name:'合成老師三'});
    await setDoc(doc(db,'vm_accounts','bhcst0001'),{role:'admin',assignedClasses:[A,G9]});
    await setDoc(doc(db,'vm_accounts','bhcst0002'),{role:'admin',assignedClasses:[G7]});
    await setDoc(doc(db,'vm_uids','uidA'),{accountId:'bhcs00001',role:'student'});
    await setDoc(doc(db,'vm_accounts','bhcs00001'),{role:'student',name:'合成生',classes:[A],uid:'uidA'});
    await setDoc(R(db),{ver:1,items:{
      mine:{name:'自己班',classIds:[A]},
      mine2:{name:'自己兩個班',classIds:[A,G9]},
      shared:{name:'和別班共用',classIds:[A,G7]},
      other:{name:'別班',classIds:[G7]},
      loose:{name:'未分類',classIds:[]},
      legacyMine:{name:'舊欄位自己班',classId:A},
      legacyLoose:{name:'舊欄位未分類',classId:null},
    }});
    for(const cid of ['mine','shared','other','loose'])await setDoc(W(db,cid),{cid,ver:1,words:{['x'+cid]:{en:'cat',zh:'貓',cid}}});
    await setDoc(doc(db,'vm_bundles','_index'),{c:1,w:{mine:1,shared:1,other:1,loose:1}});
    await setDoc(doc(db,'vm_bundles','trash'),{items:{gone:{name:'別班刪掉的',n:1,classIds:[G7]},prep:{name:'主管刪掉的未分類',n:1,classIds:[]}}});
    await setDoc(doc(db,'vm_bundles','trash_gone'),{course:{name:'別班刪掉的',classIds:[G7]},words:{},name:'別班刪掉的',n:1,classIds:[G7]});
    await setDoc(doc(db,'vm_bundles','trash_prep'),{course:{name:'主管刪掉的未分類',classIds:[]},words:{},name:'主管刪掉的未分類',n:1,classIds:[]});
  });
  // 老師寫 courses：merge，帶 touched
  const put=(db,items,touched=Object.keys(items),extra={})=>setDoc(R(db),{ver:Date.now(),items,touched,...extra},{merge:true});
  try{
    await seed();

    // ── 新增課程 ──
    await assertSucceeds(put(t1,{n1:{name:'新課',classId:A,classIds:[A]}}));
    await assertSucceeds(put(t1,{n2:{name:'新課兩班',classIds:[A,G9]}}));
    await assertFails(put(t1,{n3:{name:'新課到別班',classIds:[G7]}}));
    await assertFails(put(t1,{n4:{name:'新課跨別班',classIds:[A,G7]}}));
    await assertFails(put(t1,{n5:{name:'新課不指派',classIds:[]}}));     // 老師不能新增未分類課程
    await assertFails(put(t1,{n6:{name:'沒附 touched',classIds:[A]}},[]));
    await assertFails(setDoc(R(t1),{ver:2,items:{n7:{name:'沒附 touched',classIds:[A]}}},{merge:true}));
    await assertFails(put(noAcct,{n8:{name:'沒有負責班',classIds:[A]}}));
    await assertFails(put(stu,{n9:{name:'學生',classIds:[A]}}));

    // ── 修改：改名、排序、單字 ──
    await assertSucceeds(put(t1,{mine:{name:'自己班改名'}}));
    await assertSucceeds(put(t1,{mine2:{classOrder:{[A]:0}}}));
    await assertSucceeds(put(t1,{shared:{classOrder:{[A]:1}}}));          // 共用課程：排自己班的順序
    await assertSucceeds(put(t1,{legacyMine:{classOrder:{[A]:2}}}));      // 只有舊 classId 欄位也算
    await assertFails(put(t1,{other:{name:'改別班的課'}}));
    await assertFails(put(t1,{loose:{name:'改未分類'}}));
    await assertFails(put(t1,{legacyLoose:{name:'改舊欄位未分類'}}));
    await assertFails(put(t1,{loose:{classIds:[A],classId:A}}));          // 不能把未分類課程拉進自己班
    await assertFails(put(t1,{other:{classIds:[G7,A]}}));                // 不能把別班課程加進自己班
    await assertFails(put(t2,{mine:{classOrder:{[G7]:0}}}));
    // 一次改多個：混了一個別班的就整批不行
    await assertSucceeds(put(t1,{mine:{classOrder:{[A]:3}},mine2:{classOrder:{[A]:4}},shared:{classOrder:{[A]:5}}}));
    await assertFails(put(t1,{mine:{classOrder:{[A]:6}},other:{classOrder:{[G7]:0}}}));
    // touched 沒列到的鍵不能偷改；touched 最多 10 個
    await assertFails(put(t1,{mine:{name:'a'},other:{name:'b'}},['mine']));
    await assertFails(put(t1,{mine:{name:'c'}},['mine','x1','x2','x3','x4','x5','x6','x7','x8','x9','x10']));
    await assertSucceeds(put(t1,Object.fromEntries(Array.from({length:10},(_,i)=>['b'+i,{name:'批次'+i,classIds:[A]}]))));
    await assertFails(put(t1,{mine:{name:'d'}},['mine'],{other:'x'}));   // 不能加其他欄位

    // ── 指派班級 ──
    await assertSucceeds(put(t1,{mine:{classIds:[A,G9],classId:A}}));    // 自己的兩個班之間
    await assertFails(put(t1,{mine:{classIds:[A,G7],classId:A}}));       // 加別班
    await assertSucceeds(put(t1,{shared:{classIds:[G7],classId:G7}}));   // 把自己的班移出共用課程
    await env.withSecurityRulesDisabled(c=>setDoc(R(c.firestore()),{items:{shared:{classIds:[A,G7],classId:A}}},{merge:true}));
    await assertFails(put(t1,{shared:{classIds:[A],classId:A}}));        // 不能把別班拿掉

    // ── 刪除 ──
    await assertFails(put(t1,{loose:deleteField()}));                     // 未分類：只有主管能刪
    await assertFails(put(t1,{legacyLoose:deleteField()}));
    await assertFails(put(t1,{other:deleteField()}));
    await assertFails(put(t1,{shared:deleteField()}));                    // 別班也在用：只能移出自己的班
    await assertSucceeds(put(t1,{mine2:deleteField()}));                  // 只在自己的班
    await assertSucceeds(put(admin,{loose:deleteField()}));               // 主管照舊
    await env.withSecurityRulesDisabled(c=>setDoc(R(c.firestore()),{items:{loose:{name:'未分類',classIds:[]},mine2:{name:'自己兩個班',classIds:[A,G9]}}},{merge:true}));

    // ── 單字包 w_{課程id} ──
    const words=cid=>({cid,ver:Date.now(),words:{['n'+cid]:{en:'dog',zh:'狗',cid}}});
    await assertSucceeds(setDoc(W(t1,'mine'),words('mine'),{merge:true}));
    await assertSucceeds(setDoc(W(t1,'shared'),words('shared'),{merge:true}));
    await assertFails(setDoc(W(t1,'other'),words('other'),{merge:true}));
    await assertFails(setDoc(W(t1,'loose'),words('loose'),{merge:true}));
    await assertFails(setDoc(W(t1,'mine'),words('other'),{merge:true}));  // cid 要和文件 id 一致
    await assertFails(setDoc(W(t1,'nosuch'),words('nosuch')));           // 不存在的課程
    await assertFails(deleteDoc(W(t1,'other')));
    await assertFails(deleteDoc(W(t1,'loose')));
    await assertSucceeds(deleteDoc(W(t1,'mine2')));                       // 本來就沒有單字包
    // 課程刪掉之後，清掉剩下的單字包
    await env.withSecurityRulesDisabled(async c=>{await setDoc(W(c.firestore(),'orphan'),{cid:'orphan',ver:1,words:{}});});
    await assertSucceeds(deleteDoc(W(t1,'orphan')));
    await assertFails(setDoc(W(stu,'mine'),words('mine')));

    // ── _index：只能更新版本，不能拿掉 ──
    await assertSucceeds(setDoc(doc(t1,'vm_bundles','_index'),{c:Date.now(),w:{mine:Date.now()}},{merge:true}));
    await assertFails(setDoc(doc(t1,'vm_bundles','_index'),{w:{other:deleteField()}},{merge:true}));
    await assertFails(setDoc(doc(t1,'vm_bundles','_index'),{c:1,w:{}}));     // 整份蓋掉＝拿掉全部
    await assertFails(setDoc(doc(t1,'vm_bundles','_index'),{x:1},{merge:true}));
    await assertSucceeds(setDoc(doc(admin,'vm_bundles','_index'),{w:{loose:deleteField()}},{merge:true}));

    // ── 刪除前備份與還原（trash、trash_{課程id}）──
    const meta=cids=>({name:'自己班',n:1,classIds:cids,deletedAt:1,by:'合成老師一'});
    await assertSucceeds(setDoc(doc(t1,'vm_bundles','trash_mine'),{course:{name:'自己班',classIds:[A]},words:{},...meta([A])}));
    await assertFails(setDoc(doc(t1,'vm_bundles','trash_other'),{course:{name:'別班',classIds:[G7]},words:{},...meta([G7])}));
    await assertFails(setDoc(doc(t1,'vm_bundles','trash_loose'),{course:{name:'未分類'},words:{},...meta([])}));
    await assertFails(setDoc(doc(t1,'vm_bundles','trash_shared'),{course:{name:'共用'},words:{},...meta([A,G7])}));
    await assertSucceeds(setDoc(doc(t1,'vm_bundles','trash'),{items:{mine:meta([A])},touched:['mine']},{merge:true}));
    await assertFails(setDoc(doc(t1,'vm_bundles','trash'),{items:{other:meta([G7])},touched:['other']},{merge:true}));
    await assertFails(setDoc(doc(t1,'vm_bundles','trash'),{items:{gone:deleteField()},touched:['gone']},{merge:true}));
    await assertFails(setDoc(doc(t1,'vm_bundles','trash'),{items:{prep:deleteField()},touched:['prep']},{merge:true}));
    await assertFails(setDoc(doc(t1,'vm_bundles','trash'),{items:{mine:meta([A]),x:meta([A])},touched:['mine','x']},{merge:true}));
    await assertSucceeds(setDoc(doc(t1,'vm_bundles','trash'),{items:{mine:deleteField()},touched:['mine']},{merge:true}));
    await assertSucceeds(deleteDoc(doc(t1,'vm_bundles','trash_mine')));
    await assertFails(deleteDoc(doc(t1,'vm_bundles','trash_gone')));
    await assertFails(deleteDoc(doc(t1,'vm_bundles','trash_prep')));
    // 其他 vm_bundles 文件：老師不能動
    await assertFails(setDoc(doc(t1,'vm_bundles','misc'),{x:1}));
    await assertFails(deleteDoc(doc(t1,'vm_bundles','courses')));
    await assertFails(deleteDoc(doc(t1,'vm_bundles','_index')));
    // 主管什麼都可以
    await assertSucceeds(setDoc(R(admin),{items:{loose:{name:'主管改未分類'}}},{merge:true}));
    await assertSucceeds(deleteDoc(doc(admin,'vm_bundles','trash_prep')));
    // 讀取不變
    await assertSucceeds(getDoc(R(stu)));
    await assertSucceeds(getDoc(R(t2)));
    console.log('vocab course scope rules: all passed');
  }finally{await env.cleanup();}
})().catch(e=>{console.error(e);process.exit(1);});
