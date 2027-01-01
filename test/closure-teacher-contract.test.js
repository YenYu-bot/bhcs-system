const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
 const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
 const from=new Date(Date.now()+8*3600000-86400000).toISOString().slice(0,10);
 const to=new Date(Date.now()+8*3600000+86400000).toISOString().slice(0,10);
 const earlier=new Date(Date.now()+8*3600000-2*86400000).toISOString().slice(0,10);
 for(const width of [390,1280]){
   const t=await launch({viewport:{width,height:844},timezoneId:'Asia/Taipei'}),{page}=t;
   try{
     await t.setupAdmin();await t.addTeacher('合成老師','owner');await t.logout();
     await page.evaluate(({from,to,earlier})=>{
       const s=window.__store;
       const filler=Array.from({length:20},(_,i)=>({teacherId:'mock'+i,type:'co'}));
       const co={teacherId:'owner',type:'co'},active={teacherId:'owner',type:'sub',from,to};
       const shared=(name,members)=>({name,teacherId:'other',students:[],members,memberIds:members.map(m=>m.teacherId)});
       s.classes={
         own:{name:'主導合成班',teacherId:'owner',students:[]},
         co:shared('共授合成班',[co]),
         active:shared('當期代理班',[active]),
         longCo:shared('第21位共授班',[...filler,co]),
         longSub:shared('第21位代理班',[...filler,active]),
         expired:shared('期滿代理班',[{teacherId:'owner',type:'sub',from:earlier,to:from}]),
         foreign:{name:'無權合成班',teacherId:'other',students:[]},
         archived:{name:'封存合成班',teacherId:'owner',archived:true,students:[]},
         stale:shared('重新核對班',[co])
       };
     },{from,to,earlier});
     await t.login('owner','teach123');
     await page.locator('[onclick="openTeacherClosure()"]').click();
     const select=page.locator('#closureClass');
     await select.waitFor();
     assert.deepEqual((await select.locator('option').evaluateAll(ns=>ns.map(n=>n.value))).sort(),['active','co','longCo','longSub','own','stale']);
     // Reorder only the backing class while the form remains open. A fresh
     // read must select the new current member position rather than stale UI.
     await page.evaluate(()=>{const c=window.__store.classes.longCo;c.members.unshift({teacherId:'new-mock',type:'co'});c.memberIds=c.members.map(m=>m.teacherId);});
     for(const [id,memberPosition] of [['own',-1],['co',0],['active',0],['longCo',21],['longSub',20]]){
       await select.selectOption(id);await page.locator('#closureDate').fill(today);await page.locator('#closureReason').fill('合成停課');
       await page.locator('#teacherClosurePanel button.btn-teal').click();
       await page.waitForFunction(id=>Object.values(window.__store.closures||{}).some(x=>x.classIds[0]===id)&&document.getElementById('closureReason')?.value==='',id);
       const current=Object.values((await t.store()).closures).find(x=>x.classIds[0]===id);
       assert.deepEqual(current,{date:today,dateEnd:'',scope:'class',classIds:[id],reason:'合成停課',status:'pending',createdRole:'teacher',createdBy:'owner',createdByName:'合成老師',createdAt:current.createdAt,memberPosition});
       assert.ok(Number.isSafeInteger(current.createdAt));
     }
     // An apparently available class loses membership before the action.
     await page.evaluate(()=>{const c=window.__store.classes.stale;c.members=[];c.memberIds=[];});
     await select.selectOption('stale');await page.locator('#closureDate').fill(today);await page.locator('#closureReason').fill('不應寫入');
     await page.locator('#teacherClosurePanel button.btn-teal').click();
     await page.locator('#toast').getByText(/請重新整理後再試/).waitFor();
     assert.equal(Object.keys((await t.store()).closures).length,5);
     assert.equal(await page.locator('#closureReason').inputValue(),'不應寫入');
     assert.deepEqual(t.errors,[]);
   }finally{await t.finish();}
 }
 console.log('test OK: fresh selected-class contract for owner/co/active substitute beyond 16, reordered index and stale access rejected at 390/1280');
})().catch(e=>{console.error(e);process.exitCode=1;});
