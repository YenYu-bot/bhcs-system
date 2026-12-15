const assert = require('node:assert/strict');
const {launch} = require('./helpers');
(async () => {
  for (const width of [390,1280]) {
    const t=await launch({viewport:{width,height:844}}); const {page}=t;
    try {
      await t.setupAdmin();
      await t.seed(()=>{
        const state=window.__store;
        const make=(name)=>({name,phones:[],sourceClasses:['合成班'],teacherIds:[],active:true});
        state.ctStudents={a:make('合成甲現況'),b:make('合成乙現況'),extra:make('合成新增'),history:make('合成有電訪')};
        state.contacts={historic:{studentId:'history',teacherId:'t1',date:'2025-01-03',method:'phone'}};
        state.ctSnapshots={old:{label:'合成快照',createdAt:Date.UTC(2025,0,1),count:2,students:[
          {...make('合成甲快照'),_id:'a'},{...make('合成乙快照'),_id:'b'}
        ]}};
      });
      await page.click('text=📞 電訪管理');
      await page.click('#ctSubTabs >> text=📥 匯入名冊');
      const run=()=>page.locator('#ctSnapshotList button').first().click();
      const msg=text=>page.waitForFunction(v=>document.querySelector('#toast').textContent.includes(v),text);
      const before=await t.store();
      const unchanged=async()=>{const after=await t.store(); for(const key of ['ctSnapshots','ctStudents','contacts']) assert.deepEqual(after[key],before[key]);};
      await t.seed(()=>{window.__mockDeniedServerCollection='contacts';});
      await run(); await msg('還原未確認完成');
      await unchanged();
      await t.seed(()=>{window.__mockDeniedServerCollection='';window.__rejectMockBatch=true;});
      await run(); await msg('還原未確認完成');
      await unchanged();
      await t.seed(()=>{window.__rejectMockBatch=false;});
      await run(); await msg('已還原 2 位');
      const after=await t.store();
      assert.equal(after.ctStudents.a.name,'合成甲快照');assert.equal(after.ctStudents.b.name,'合成乙快照');
      assert.equal(after.ctStudents.extra.active,false);
      assert.deepEqual(after.ctStudents.history,before.ctStudents.history);
      assert.deepEqual(after.contacts,before.contacts);
      const safety=Object.values(after.ctSnapshots).find(s=>s.label==='還原前');
      assert.deepEqual(safety.students.map(({_id,...s})=>s),Object.values(before.ctStudents));
      console.log(width+'px 名冊還原驗收通過');
    } finally {await t.finish();}
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
