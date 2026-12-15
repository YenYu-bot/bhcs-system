// Synthetic roster only. Browser uses test/mocks, never Firebase production.
const assert = require('node:assert/strict');
const {launch} = require('./helpers');
(async () => {
  for (const width of [390,1280]) {
    const t = await launch({viewport:{width,height:844}});
    const {page} = t;
    try {
      await t.setupAdmin();
      await t.seed(() => {
        window.__store.ctStudents = {
          noPhone: {name:'合成甲',phones:[],sourceClasses:['測試班'],teacherIds:['t1'],classTeachers:{測試班:'t1'},active:true},
          a: {name:'合成乙',phones:['0900000001'],sourceClasses:['測試班'],teacherIds:['t1'],classTeachers:{測試班:'t1'},active:true},
          b: {name:'合成乙',phones:['0900000001'],sourceClasses:['他班'],teacherIds:['t2'],classTeachers:{他班:'t2'},active:true},
          keep: {name:'合成丙',phones:['0900000002'],sourceClasses:['測試班'],teacherIds:['t1'],classTeachers:{測試班:'t1'},active:true}
        };
      });
      await page.click('text=📞 電訪管理');
      await page.click('#ctSubTabs >> text=📥 匯入名冊');
      await page.fill('#ctImportTextClass','測試班');
      await page.fill('#ctImportTextArea','合成甲 0900000009\n合成乙 0900000001\n合成新生 0900000007');
      await page.click('text=解析文字');
      const result = () => t.store().then(s=>({students:s.ctStudents,snapshots:s.ctSnapshots || {}}));
      const before = await result();
      const run = () => page.click('text=✅ 匯入勾選的學生');
      const checkToast = async str => { await page.waitForFunction(v=>document.querySelector('#toast').textContent.includes(v),str); };
      const decisions = page.locator('#ctImportPreview .ct-import-decision');
      assert.equal(await decisions.count(),2);
      await run(); await checkToast('同名學生尚未確認');
      assert.deepEqual(await result(),before);
      await decisions.nth(0).selectOption('noPhone');
      await decisions.nth(1).selectOption('a');
      await page.check('#ctImportReplace');
      await page.locator('#ctImportPreview tbody input[type=checkbox]').last().uncheck();
      await run(); await checkToast('只接受完整名冊');
      assert.deepEqual(await result(),before);
      await page.locator('#ctImportPreview tbody input[type=checkbox]').last().check();
      await t.seed(()=>{ window.__rejectMockBatch=true; });
      await run(); await checkToast('匯入未確認完成');
      assert.deepEqual(await result(),before,'batch failure must leave roster and snapshots as-is');
      await t.seed(()=>{ window.__rejectMockBatch=false; window.__store.ctStudents.keep.updatedAt=42; });
      await run(); await checkToast('雲端名冊已變動');
      const changed = await result();
      assert.equal(changed.students.keep.active,true);
      assert.deepEqual(changed.snapshots,{});
      assert.deepEqual(await decisions.allTextContents().then(x=>x.length),2);
      await decisions.nth(0).selectOption('noPhone');
      await decisions.nth(1).selectOption('a');
      await run(); await checkToast('匯入完成');
      const out = await result();
      assert.equal(Object.keys(out.snapshots).length,1);
      assert.deepEqual(out.students.noPhone.phones,['0900000009']);
      assert.deepEqual(out.students.b,before.students.b,'other homonym unaffected');
      assert.equal(out.students.keep.active,false);
      assert.equal(Object.values(out.students).filter(s=>s.name==='合成新生').length,1);
      console.log(width+'px: ambiguity, incomplete replacement, failed batch, stale preview and confirmed import passed');
    } finally { await t.finish(); }
  }
})().catch(e=>{ console.error(e);process.exitCode=1; });
