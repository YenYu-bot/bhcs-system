const { launch } = require('./helpers');
const assert = require('node:assert/strict');
(async () => {
  const t = await launch(process.env.MOBILE === '1' ? {viewport:{width:390,height:844}} : {});
  const {page} = t;
  try {
    await t.setupAdmin();
    await t.addTeacher('合成老師','t1');
    await t.seed(() => {
      window.__store.classes = {
        synth: {teacherId:'t1', name:'跨年測試班', students:['合成學生'], archived:false}
      };
      const base = {
        teacherId:'t1', teacherName:'合成老師', classId:'synth', className:'跨年測試班',
        students:['合成學生'], attendance:{'合成學生':'present'}, homework:{'合成學生':'good'}, exams:[]
      };
      window.__store.entries = {
        old: {...base, date:'01/04', weekday:'日', savedAt: Date.UTC(2026,0,4), todayProgress:'不可覆寫'},
        januaryPrior: {...base, date:'2026-01-04', weekday:'日', savedAt: Date.UTC(2026,0,4)},
        december: {...base, date:'2026-12-31', weekday:'四', savedAt: Date.UTC(2026,11,31)},
        january: {...base, date:'2027-01-01', weekday:'五', savedAt: Date.UTC(2027,0,1)}
      };
    });
    await t.logout();
    await t.login('t1','teach123');
    await page.locator('#journalForm').waitFor({state:'visible'});
    const save = async (date, message, editing=false) => {
      await page.selectOption('#journalClassSelect','synth');
      await page.fill('#fDate',date);
      if(editing)await page.locator('#teacherClassroomDuty').getByRole('button',{name:'編輯當日日誌'}).click();
      assert.equal(await page.inputValue('#fWeekday'),'一');
      await page.fill('#fProgress',message);
      await page.locator('#teacherClassroomDuty').getByRole('checkbox',{name:'合成學生',exact:true}).check();
      await page.click('#journalForm button:has-text("儲存至雲端")');
      await page.locator('#journalForm').waitFor({state:'hidden'});
    };
    const before = (await t.store()).entries.old;
    await save('2027-01-04','新年度');
    await save('2027-01-04','同日更新',true);
    const records = (await t.store()).entries;
    assert.deepEqual(records.old,before);
    assert.equal(Object.values(records).filter(e=>e.date==='2027-01-04').length,1);
    assert.equal(Object.values(records).find(e=>e.date==='2027-01-04').todayProgress,'同日更新');
    await t.revealTeacherMore(); await page.locator('#appPage').getByText('歷史記錄',{exact:false}).first().click();
    const legacy = page.locator('#historyList .entry-card').filter({hasText:'年份未記錄'});
    assert.equal(await legacy.count(),1);
    await legacy.locator('.entry-header').click().catch(()=>legacy.locator('.entry-date').click());
    await legacy.getByText('編輯',{exact:false}).click();
    assert.equal(await page.locator('#fDate').isDisabled(),true);
    await page.fill('#fProgress','指定編輯舊記錄');
    await page.click('#journalForm button:has-text("儲存至雲端")');
    await page.locator('#journalForm').waitFor({state:'hidden'});
    assert.equal((await t.store()).entries.old.date,'01/04');
    assert.equal((await t.store()).entries.old.todayProgress,'指定編輯舊記錄');
    // Test report via the regular teacher UI.
    await t.revealTeacherMore(); await page.locator('#appPage .tab').filter({hasText:'報表'}).click();
    await page.locator('#reportClassList .class-check-label').click();
    await page.fill('#reportStart','2026-12-31');
    await page.fill('#reportEnd','2027-01-01');
    await page.locator('#reportModeClass button[onclick="generateReport()"]').click();
    const result = await page.locator('#reportOutput').innerText();
    assert.match(result,/2026-12-31/);
    assert.match(result,/2027-01-01/);
    assert.match(result,/舊日誌未記錄年份/);
    assert.doesNotMatch(result,/2026-01-04/);
    await page.fill('#reportStart','');
    await page.fill('#reportEnd','');
    await page.locator('#reportModeClass button[onclick="generateReport()"]').click();
    assert.match(await page.locator('#reportOutput').innerText(),/01\/04（年份未記錄）/);
    t.log('journal-year-browser.test OK');
  } finally { await t.finish(); }
})().catch(e=>{ console.error(e); process.exitCode=1; });
