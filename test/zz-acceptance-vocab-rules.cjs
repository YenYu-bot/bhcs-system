// 外部驗收用（不合併）：在 Firestore 模擬器上重放 VocabMaster 上線版前端的實際讀寫順序，
// 逐項記錄規則的結果（ALLOW／DENY）並和預期比對。全部是合成資料。
const fs=require('node:fs');
const {initializeTestEnvironment}=require('@firebase/rules-unit-testing');
const {doc,collection,getDoc,getDocs,query,where,orderBy,limit,setDoc,updateDoc,deleteDoc,serverTimestamp,writeBatch}=require('firebase/firestore');
(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST) throw Error('Use only the Firestore emulator.');
  const env=await initializeTestEnvironment({projectId:'demo-vocab-acceptance',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  const as=(uid,email)=>env.authenticatedContext(uid,{email}).firestore();
  const boss=as('boss','admin@bhcs.local');
  const tA=as('uA','bhcst0101@bhcs.local'), tB=as('uB','bhcst0102@bhcs.local'), tNone=as('uN','bhcst0103@bhcs.local'), tEmpty=as('uE','bhcst0104@bhcs.local');
  const s1=as('u1','bhcs00001@stu.bhcs.local'), s2=as('u2','bhcs00002@stu.bhcs.local'), sXY=as('u3','bhcs00003@stu.bhcs.local'), sNew=as('u9','bhcs00009@stu.bhcs.local');
  const X='國中-甲班', Y='國中-乙班', D='2026-12-10', OLD='2026-12-01';
  const rows=[]; let bad=0;
  const probe=async(group,name,expect,fn)=>{
    let got,note='';
    try{ const r=await fn(); got='ALLOW'; if(r&&typeof r.size==='number') note=' ('+r.size+' docs)'; }
    catch(e){ got=(e.code==='permission-denied'||/PERMISSION_DENIED|permission/i.test(e.message))?'DENY':'ERROR:'+String(e.message).slice(0,80); }
    const ok=got===expect; if(!ok) bad++;
    rows.push(`${ok?'ok  ':'DIFF'} | ${group} | ${name} | expect ${expect} | got ${got}${note}`);
    return got;
  };
  const sum=(d,c,id,day=D)=>doc(d,'vm_class_progress',c,'days',day,'students',id);
  const dayList=(d,c,day=D)=>collection(d,'vm_class_progress',c,'days',day,'students');
  const roster=(d,c)=>query(collection(d,'vm_accounts'),where('classes','array-contains',c));
  try{
    await env.withSecurityRulesDisabled(async c=>{
      const d=c.firestore();
      const set=(col,id,v)=>setDoc(doc(d,col,id),v);
      await set('teachers','uA',{userId:'bhcst0101',name:'合成師甲'}); await set('teachers','uB',{userId:'bhcst0102',name:'合成師乙'});
      await set('teachers','uN',{userId:'bhcst0103',name:'合成師無文件'}); await set('teachers','uE',{userId:'bhcst0104',name:'合成師未分班'});
      await set('vm_accounts','bhcst0101',{role:'admin',assignedClasses:[X]}); await set('vm_accounts','bhcst0102',{role:'admin',assignedClasses:[Y]});
      await set('vm_accounts','bhcst0104',{role:'admin',assignedClasses:[]});
      for(const [id,uid,cls,name] of [['bhcs00001','u1',[X],'合成甲生'],['bhcs00002','u2',[Y],'合成乙生'],['bhcs00003','u3',[X,Y],'合成跨班生'],['bhcs00009','u9',[X],'合成新生']]){
        await set('vm_accounts',id,{role:'student',name,nameKey:name,classes:cls,uid,authEmail:id+'@stu.bhcs.local'});
        await set('vm_uids',uid,{accountId:id,role:'student'}); await set('logins',id,{authEmail:id+'@stu.bhcs.local',uid});
      }
      for(const id of ['bhcs00001','bhcs00002','bhcs00003']){
        await set('vm_users',id,{score:10,known:{},sr:{},completed_courses:[],daily_progress:{},quiz_stats:{},achievements:[],joinDate:OLD});
        await set('vm_rank',id,{name:id,score:10,classes:[],learned:0,done:0,updatedAt:1});
      }
      // 舊進度：有原紀錄、沒有摘要（不補登的情境）
      await setDoc(doc(d,'vm_users','bhcs00002'),{daily_progress:{[Y+'_'+OLD]:{quizDone:true,finalPct:70,studyDone:true}}},{merge:true});
      await set('vm_settings','account_counter',{studentNext:20});
      await set('vm_settings','class_progress_rollout',{teacherSummariesOnly:true});
      await set('vm_class_settings',X,{newWordsPerDay:5}); await set('vm_class_settings',Y,{newWordsPerDay:5});
      await set('vm_classes',X,{id:X,level:'國中',grade:'甲班'}); await set('vm_classes',Y,{id:Y,level:'國中',grade:'乙班'});
      await set('vm_bundles','_index',{c:1,w:{}});
    });

    // ── A1 老師甲（只負責甲班），隔離開啟 ──
    let g='A1 老師甲';
    await probe(g,'名冊查詢：甲班 (array-contains)','ALLOW',()=>getDocs(roster(tA,X)));
    await probe(g,'名冊查詢：乙班','DENY',()=>getDocs(roster(tA,Y)));
    await probe(g,'讀全部帳號','DENY',()=>getDocs(collection(tA,'vm_accounts')));
    await probe(g,'單筆帳號：乙班學生','DENY',()=>getDoc(doc(tA,'vm_accounts','bhcs00002')));
    await probe(g,'單筆帳號：跨班學生','ALLOW',()=>getDoc(doc(tA,'vm_accounts','bhcs00003')));
    await probe(g,'單筆帳號：老師乙的負責班級','DENY',()=>getDoc(doc(tA,'vm_accounts','bhcst0102')));
    await probe(g,'今日摘要清單：甲班','ALLOW',()=>getDocs(dayList(tA,X)));
    await probe(g,'今日摘要清單：乙班','DENY',()=>getDocs(dayList(tA,Y)));
    await probe(g,'單筆摘要：乙班的跨班學生','DENY',()=>getDoc(sum(tA,Y,'bhcs00003')));
    await probe(g,'完整進度 get：本班學生','DENY',()=>getDoc(doc(tA,'vm_users','bhcs00001')));
    await probe(g,'完整進度 list','DENY',()=>getDocs(collection(tA,'vm_users')));
    await probe(g,'改本班學生分數','DENY',()=>updateDoc(doc(tA,'vm_users','bhcs00001'),{score:0}));
    await probe(g,'刪本班學生完整進度','DENY',()=>deleteDoc(doc(tA,'vm_users','bhcs00001')));
    await probe(g,'寫摘要（老師不能代寫）','DENY',()=>setDoc(sum(tA,X,'bhcs00001'),{status:'completed',accuracy:100,updatedAt:serverTimestamp()}));
    await probe(g,'班級設定 get：乙班','DENY',()=>getDoc(doc(tA,'vm_class_settings',Y)));
    await probe(g,'班級設定 write：甲班','ALLOW',()=>setDoc(doc(tA,'vm_class_settings',X),{newWordsPerDay:6}));
    await probe(g,'每日指定 write：乙班','DENY',()=>setDoc(doc(tA,'vm_daily_plan',Y+'_'+D),{wordIds:['w1']}));
    await probe(g,'把乙班學生拉進甲班','DENY',()=>updateDoc(doc(tA,'vm_accounts','bhcs00002'),{classes:[Y,X]}));
    await probe(g,'把跨班學生移出乙班（不是自己的班）','DENY',()=>updateDoc(doc(tA,'vm_accounts','bhcs00003'),{classes:[X]}));
    await probe(g,'在乙班新增學生','DENY',()=>setDoc(doc(tA,'vm_accounts','bhcs00020'),{role:'student',name:'合成',nameKey:'合成',classes:[Y],uid:'u20',authEmail:'bhcs00020@stu.bhcs.local',createdAt:1,createdBy:'bhcst0101'}));
    await probe(g,'開啟／關閉隔離開關','DENY',()=>setDoc(doc(tA,'vm_settings','class_progress_rollout'),{teacherSummariesOnly:false}));
    // 以下是「隔離沒有涵蓋」的集合：記錄實際結果
    g='A1 老師甲（未涵蓋的集合）';
    await probe(g,'讀全校排名摘要（姓名、分數、班級）','ALLOW',()=>getDocs(collection(tA,'vm_rank')));
    await probe(g,'改乙班學生的排名分數','DENY',()=>updateDoc(doc(tA,'vm_rank','bhcs00002'),{score:9999}));
    await probe(g,'刪乙班學生的排名摘要','DENY',()=>deleteDoc(doc(tA,'vm_rank','bhcs00002')));
    await probe(g,'改乙班的班級定義 vm_classes','DENY',()=>setDoc(doc(tA,'vm_classes',Y),{id:Y,level:'國中',grade:'被改名'}));
    await probe(g,'改教材 vm_bundles（設計上所有老師可改）','ALLOW',()=>setDoc(doc(tA,'vm_bundles','_index'),{c:2,w:{}}));

    // ── A2 未分班老師 ──
    for(const [who,t] of [['無帳號文件',tNone],['assignedClasses 為空',tEmpty]]){
      g='A2 未分班老師（'+who+'）';
      await probe(g,'名冊查詢：甲班','DENY',()=>getDocs(roster(t,X)));
      await probe(g,'今日摘要清單：甲班','DENY',()=>getDocs(dayList(t,X)));
      await probe(g,'完整進度 get','DENY',()=>getDoc(doc(t,'vm_users','bhcs00001')));
      await probe(g,'讀全校排名摘要','DENY',()=>getDocs(collection(t,'vm_rank')));
      await probe(g,'班級設定 get：甲班','DENY',()=>getDoc(doc(t,'vm_class_settings',X)));
    }

    // ── A3 合成新生：從零開始，照前端的實際寫入順序 ──
    g='A3 新生流程';
    const me9=doc(sNew,'vm_users','bhcs00009'), key=X+'_'+D;
    const fresh={score:0,known:{},sr:{},completed_courses:[],daily_progress:{},quiz_stats:{},achievements:[],joinDate:D,createdAt:1};
    await probe(g,'登入：讀自己的 vm_uids、帳號','ALLOW',async()=>{await getDoc(doc(sNew,'vm_uids','u9'));return getDoc(doc(sNew,'vm_accounts','bhcs00009'));});
    await probe(g,'第一次登入：建立空的學習紀錄','ALLOW',()=>setDoc(me9,fresh));
    await probe(g,'登入：寫自己的排名摘要','ALLOW',()=>setDoc(doc(sNew,'vm_rank','bhcs00009'),{name:'合成新生',score:0,classes:[X],learned:0,done:0,updatedAt:2}));
    await probe(g,'讀隔離開關','ALLOW',()=>getDoc(doc(sNew,'vm_settings','class_progress_rollout')));
    const studyDp={[key]:{total:5,done:5,doneIds:['w1','w2','w3','w4','w5'],studyDone:true,quizDone:false,forgotIds:['w2']}};
    await probe(g,'舊分頁：背完只寫原紀錄（沒有摘要）','DENY',()=>updateDoc(me9,{daily_progress:studyDp}));
    await probe(g,'背完：原紀錄＋摘要同批寫入','ALLOW',()=>{const b=writeBatch(sNew);b.update(me9,{daily_progress:studyDp,classProgressReceipt:{classId:X,day:D}});b.set(sum(sNew,X,'bhcs00009'),{status:'studied',updatedAt:serverTimestamp()});return b.commit();});
    const doneDp={[key]:{...studyDp[key],quizStarted:true,quizDone:true,finalPct:60,retries:2,totalWords:5,quizTotal:5,quizCorrect:3,wrongWords:['w1','w4'],forgotIds:['w1','w2','w4'],mode:'normal'}};
    const finishPatch={sr:{[X+'_w1']:{level:0,nextDate:'2026-12-11'}},quiz_stats:{w1:{attempts:1,correct:0}},notebook:['w1','w4'],daily_progress:doneDp,known:{w1:true,w2:true,w3:true,w4:true,w5:true},completed_courses:[],score:30};
    const finish=(acc)=>{const b=writeBatch(sNew);b.update(me9,{...finishPatch,classProgressReceipt:{classId:X,day:D}});b.set(sum(sNew,X,'bhcs00009'),acc===undefined?{status:'completed',updatedAt:serverTimestamp()}:{status:'completed',accuracy:acc,updatedAt:serverTimestamp()});return b.commit();};
    await probe(g,'完成：摘要答對率和原紀錄不一致 (100 vs 60)','DENY',()=>finish(100));
    await probe(g,'完成：摘要沒帶答對率','DENY',()=>finish(undefined));
    await probe(g,'完成：原紀錄＋摘要同批寫入 (60%)','ALLOW',()=>finish(60));
    await probe(g,'存檔逾時後重送同一批','ALLOW',()=>finish(60));
    await probe(g,'重送後分數仍是 30（不重複給分）','ALLOW',async()=>{const d=(await getDoc(me9)).data(); if(d.score!==30||d.daily_progress[key].finalPct!==60) throw Error('score='+d.score);});
    await probe(g,'完成後更新自己的排名摘要','ALLOW',()=>setDoc(doc(sNew,'vm_rank','bhcs00009'),{name:'合成新生',score:30,classes:[X],learned:5,done:0,updatedAt:3}));
    await probe(g,'讀自己的摘要','ALLOW',()=>getDoc(sum(sNew,X,'bhcs00009')));
    await probe(g,'讀同學的摘要','DENY',()=>getDoc(sum(sNew,X,'bhcs00001')));
    await probe(g,'列出全班摘要','DENY',()=>getDocs(dayList(sNew,X)));
    await probe(g,'在沒加入的乙班寫摘要','DENY',()=>setDoc(sum(sNew,Y,'bhcs00009'),{status:'study',updatedAt:serverTimestamp()}));
    await probe(g,'讀別人的完整進度','DENY',()=>getDoc(doc(sNew,'vm_users','bhcs00001')));
    await probe(g,'自由測驗：只改分數與統計（不動每日紀錄）','ALLOW',()=>updateDoc(me9,{score:40,practice:{d:D,pts:10},quiz_stats:{w1:{attempts:2,correct:1}}}));
    await probe(g,'班級榜查詢 (array-contains)','ALLOW',()=>getDocs(query(collection(sNew,'vm_rank'),where('classes','array-contains',X))));
    await probe(g,'全校榜查詢 (orderBy score desc limit 30)','ALLOW',()=>getDocs(query(collection(sNew,'vm_rank'),orderBy('score','desc'),limit(30))));
    g='A3 新生流程（已知限制）';
    await probe(g,'學生直接把自己的分數改成 999999','DENY',()=>updateDoc(me9,{score:999999}));
    await probe(g,'學生補寫過去某一天為已完成 100%（同批帶摘要）','DENY',()=>{const b=writeBatch(sNew);b.update(me9,{daily_progress:{...doneDp,[X+'_'+OLD]:{quizDone:true,studyDone:true,finalPct:100}},classProgressReceipt:{classId:X,day:OLD}});b.set(sum(sNew,X,'bhcs00009',OLD),{status:'completed',accuracy:100,updatedAt:serverTimestamp()});return b.commit();});

    // ── A4 老師端看到的結果 ──
    g='A4 老師看結果';
    await probe(g,'老師甲：甲班今日摘要有新生 60%','ALLOW',async()=>{const s=await getDocs(dayList(tA,X));const r=s.docs.find(x=>x.id==='bhcs00009');if(!r||r.data().accuracy!==60||r.data().status!=='completed')throw Error(JSON.stringify(s.docs.map(x=>[x.id,x.data().status,x.data().accuracy])));return s;});
    await probe(g,'老師乙：乙班今日摘要沒有新生','ALLOW',async()=>{const s=await getDocs(dayList(tB,Y));if(s.docs.some(x=>x.id==='bhcs00009'))throw Error('leak');return s;});
    await probe(g,'老師乙：乙班舊日期（有原紀錄、無摘要）清單是空的','ALLOW',async()=>{const s=await getDocs(dayList(tB,Y,OLD));if(s.size!==0)throw Error('size '+s.size);return s;});
    // 跨班學生：兩班各做一次，答對率不同
    const xy=doc(sXY,'vm_users','bhcs00003');
    const commit=(cls,pct,prev)=>{const dp={...prev,[cls+'_'+D]:{studyDone:true,quizDone:true,finalPct:pct,doneIds:['w1']}};const b=writeBatch(sXY);b.update(xy,{daily_progress:dp,classProgressReceipt:{classId:cls,day:D}});b.set(sum(sXY,cls,'bhcs00003'),{status:'completed',accuracy:pct,updatedAt:serverTimestamp()});return b.commit().then(()=>dp);};
    let dpXY={};
    await probe(g,'跨班學生：甲班完成 0%','ALLOW',async()=>{dpXY=await commit(X,0,dpXY);});
    await probe(g,'跨班學生：乙班完成 90%','ALLOW',async()=>{dpXY=await commit(Y,90,dpXY);});
    await probe(g,'老師甲只看到甲班的 0%','ALLOW',async()=>{const s=await getDocs(dayList(tA,X));const r=s.docs.find(x=>x.id==='bhcs00003');if(!r||r.data().accuracy!==0)throw Error(JSON.stringify(r&&r.data()));});
    await probe(g,'老師乙只看到乙班的 90%','ALLOW',async()=>{const s=await getDocs(dayList(tB,Y));const r=s.docs.find(x=>x.id==='bhcs00003');if(!r||r.data().accuracy!==90)throw Error(JSON.stringify(r&&r.data()));});
    await probe(g,'主管被移出班級後的學生不能再寫該班摘要','DENY',async()=>{await updateDoc(doc(boss,'vm_accounts','bhcs00003'),{classes:[Y]});return commit(X,50,dpXY);});

    // ── A5 主管 ──
    g='A5 主管';
    await probe(g,'讀任一學生完整進度','ALLOW',()=>getDoc(doc(boss,'vm_users','bhcs00002')));
    await probe(g,'列出全部完整進度','ALLOW',()=>getDocs(collection(boss,'vm_users')));
    await probe(g,'列出任一班摘要','ALLOW',()=>getDocs(dayList(boss,Y)));
    await probe(g,'列出全部帳號','ALLOW',()=>getDocs(collection(boss,'vm_accounts')));

    // ── A6 關閉開關（僅合成專案）對照 ──
    g='A6 開關關閉對照';
    await probe(g,'主管關閉開關','ALLOW',()=>setDoc(doc(boss,'vm_settings','class_progress_rollout'),{teacherSummariesOnly:false}));
    await probe(g,'老師甲讀乙班學生完整進度（關閉時的舊行為）','ALLOW',()=>getDoc(doc(tA,'vm_users','bhcs00002')));
    await probe(g,'未分班老師讀完整進度（關閉時的舊行為）','ALLOW',()=>getDoc(doc(tNone,'vm_users','bhcs00002')));
    await probe(g,'學生只寫原紀錄（關閉時的舊行為）','ALLOW',()=>updateDoc(me9,{daily_progress:{...doneDp,[X+'_2026-12-09']:{studyDone:true}}}));
  }finally{
    console.log('\n===== ACCEPTANCE TABLE ('+rows.length+' probes, '+bad+' differ from expectation) =====');
    for(const r of rows) console.log(r);
    console.log('===== END =====');
    await env.cleanup();
  }
})().catch(e=>{console.error('HARNESS ERROR',e);process.exit(1);});
