// 排名隱私與本週排名：學生只能查自己班的榜、全校榜一次最多 30 筆；名字要遮過；本週起點分數不能自己亂改。
const fs=require('node:fs'),assert=require('node:assert/strict');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,collection,getDoc,getDocs,setDoc,updateDoc,query,where,orderBy,limit,startAfter,serverTimestamp}=require('firebase/firestore');
const week=()=>Math.floor((Date.now()-316800000)/604800000);   // 跟 app.js rankWeek() 一樣
(async()=>{
  if(!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||''))throw Error('Synthetic localhost emulator only.');
  const env=await initializeTestEnvironment({projectId:'demo-vocab-rank-privacy',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  const as=uid=>env.authenticatedContext(uid,{email:uid+'@example.invalid'}).firestore();
  const pupil=as('pupil'),two=as('two'),one=as('one'),boss=env.authenticatedContext('boss',{email:'admin@bhcs.local'}).firestore();
  const A='國中-國一',B='高中-高三';
  const rank=(db,i)=>doc(db,'vm_rank',i), user=(db,i)=>doc(db,'vm_users',i);
  const row=(over={})=>({name:'王○明',score:20,classes:[A],learned:3,done:0,updatedAt:1,...over});
  try{
    await env.withSecurityRulesDisabled(async c=>{
      const db=c.firestore();
      const people=[['pupil','bhcs00001','王小明',[A],20],['two','bhcs00002','李美',[B],5],['one','bhcs00003','Q',[A],1],[null,'bhcs00004','歐陽小華',[B],9]];
      for(const [uid,id,name,classes,score] of people){
        if(uid) await setDoc(doc(db,'vm_uids',uid),{accountId:id,role:'student'});
        await setDoc(doc(db,'vm_accounts',id),{role:'student',name,classes});
        await setDoc(user(db,id),{score});
      }
      await setDoc(rank(db,'bhcs00004'),{name:'歐○華',score:9,classes:[B],learned:0,done:0,updatedAt:1});
    });
    // 名字一定要遮過
    await assertFails(setDoc(rank(pupil,'bhcs00001'),row({name:'王小明'})));
    await assertFails(setDoc(rank(pupil,'bhcs00001'),row({name:'王○○'})));
    await assertSucceeds(setDoc(rank(pupil,'bhcs00001'),row()));
    await assertSucceeds(setDoc(rank(two,'bhcs00002'),row({name:'李○',score:5,classes:[B]})));
    await assertSucceeds(setDoc(rank(one,'bhcs00003'),row({name:'Q',score:1})));
    await assertSucceeds(setDoc(rank(pupil,'bhcs00001'),row({name:'bhcs00001'})));
    // 列表：自己的班可以，別班不行；全校只給前 30 筆
    await assertSucceeds(getDocs(query(collection(pupil,'vm_rank'),where('classes','array-contains',A))));
    await assertFails(getDocs(query(collection(pupil,'vm_rank'),where('classes','array-contains',B))));
    await assertFails(getDocs(collection(pupil,'vm_rank')));
    await assertFails(getDocs(query(collection(pupil,'vm_rank'),orderBy('score','desc'),limit(31))));
    const top=await assertSucceeds(getDocs(query(collection(pupil,'vm_rank'),orderBy('score','desc'),limit(30))));
    assert.ok(top.docs.every(d=>/○|^bhcs|^Q$/.test(d.data().name)));
    await assertSucceeds(getDocs(query(collection(boss,'vm_rank'))));
    // 本週：新的一週起點分數只能是上次存的分數
    const w=week();
    await assertFails(setDoc(rank(pupil,'bhcs00001'),row({week:w,weekBase:0})));
    await assertSucceeds(setDoc(rank(pupil,'bhcs00001'),row({week:w,weekBase:20})));
    await env.withSecurityRulesDisabled(c=>updateDoc(user(c.firestore(),'bhcs00001'),{score:35}));
    await assertFails(setDoc(rank(pupil,'bhcs00001'),row({score:35,week:w,weekBase:0})));
    await assertSucceeds(setDoc(rank(pupil,'bhcs00001'),row({score:35,week:w,weekBase:20})));
    await assertFails(setDoc(rank(pupil,'bhcs00001'),row({score:35,week:w+1,weekBase:35})));
    await assertFails(setDoc(rank(pupil,'bhcs00001'),row({score:35,week:'x',weekBase:20})));
    // 換週（用上一週模擬）：起點必須是先前存的分數
    await env.withSecurityRulesDisabled(c=>setDoc(rank(c.firestore(),'bhcs00001'),row({score:30,week:w-1,weekBase:10})));
    await assertFails(setDoc(rank(pupil,'bhcs00001'),row({score:35,week:w,weekBase:0})));
    await assertSucceeds(setDoc(rank(pupil,'bhcs00001'),row({score:35,week:w,weekBase:30})));
    // 舊資料沒有 week：起點也是先前存的分數
    await env.withSecurityRulesDisabled(c=>setDoc(rank(c.firestore(),'bhcs00003'),row({name:'Q',score:1})));
    await assertFails(setDoc(rank(one,'bhcs00003'),row({name:'Q',score:1,week:w,weekBase:0})));
    await assertSucceeds(setDoc(rank(one,'bhcs00003'),row({name:'Q',score:1,week:w,weekBase:1})));
    // 新平台正式相容後：讀固定摘要，不可用 limit 分批繞過；舊開關關閉時仍維持上述舊版相容測試。
    const snapshot=(db,id='current')=>doc(db,'vm_school_rank',id);
    await assertFails(getDoc(snapshot(pupil)));
    await assertSucceeds(setDoc(snapshot(boss),{rows:[{id:'bhcs00001',name:'王○明',score:35,learned:3,done:0}],publishedAt:serverTimestamp()}));
    await assertSucceeds(setDoc(doc(boss,'vm_settings','class_progress_rollout'),{schoolRankSnapshotOnly:true},{merge:true}));
    await assertSucceeds(getDoc(snapshot(pupil)));
    await assertFails(getDocs(collection(pupil,'vm_school_rank')));
    await assertFails(getDoc(snapshot(pupil,'other')));
    await assertFails(setDoc(snapshot(pupil),{rows:[],publishedAt:serverTimestamp()}));
    await assertFails(getDocs(query(collection(pupil,'vm_rank'),where('classes','array-contains',B),limit(1))));
    await assertFails(getDocs(query(collection(pupil,'vm_rank'),orderBy('score','desc'),limit(30))));
    await assertFails(getDocs(query(collection(pupil,'vm_rank'),orderBy('score','desc'),startAfter(20),limit(30))));
    await assertSucceeds(getDocs(query(collection(pupil,'vm_rank'),where('classes','array-contains',A))));
    await assertFails(setDoc(rank(pupil,'bhcs00001'),row({score:35,week:w,weekBase:30})));
    await assertFails(setDoc(rank(pupil,'bhcs00001'),row({score:35,totalPoints:100,week:w,weekBase:30})));
    await assertSucceeds(setDoc(rank(pupil,'bhcs00001'),row({score:35,totalPoints:35,week:w,weekBase:30})));
    console.log('vocab rank privacy rules: ok (fixed snapshot, cross-class limit and cursor denied)');
  } finally { await env.cleanup(); }
})().catch(e=>{console.error(e);process.exit(1);});
