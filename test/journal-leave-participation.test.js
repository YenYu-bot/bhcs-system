const assert = require('node:assert/strict');
const {launch} = require('./helpers');

async function runCase(leaveState) {
  const width = process.env.MOBILE === '0' ? 1280 : 390;
  const t = await launch({viewport:{width,height:850}}), {page} = t;
  try {
    await page.clock.setFixedTime(new Date('2026-12-15T08:00:00Z'));
    await t.setupAdmin();
    await t.addTeacher('合成老師','leave_teacher');
    await page.evaluate(leaveState=>{
      window.__store.classes = {leaveClass:{teacherId:'leave_teacher',name:'測試班',students:['學生甲','學生乙']}};
      window.__store.entries = {
        old:{teacherId:'leave_teacher',teacherName:'合成老師',classId:'leaveClass',className:'測試班',
          date:'2026-12-14',weekday:'一',students:['學生甲','學生乙'],attendance:{學生甲:leaveState,學生乙:'present'},
          homework:{學生甲:'missing',學生乙:'good'},classRating:{學生甲:5,學生乙:3}}
      };
    },leaveState);
    await t.logout();
    await t.login('leave_teacher','teach123');
    await page.locator('#journalClassSelect').selectOption('leaveClass');
    const duty = page.locator('#teacherClassroomDuty');
    await duty.getByRole('checkbox',{name:'學生乙',exact:true}).check();
    const attA = page.locator('#attendanceGrid .att-chip').filter({hasText:'學生甲'});
    const hwA = page.getByRole('combobox',{name:'學生甲：作業繳交',exact:true});
    const ratingA = page.locator('#ratingGrid .rating-row').filter({hasText:'學生甲'});
    await hwA.selectOption('missing');
    await page.locator('#journalRatingSection summary').click();
    await ratingA.locator('button').nth(4).click();
    await attA.getByRole('combobox').selectOption(leaveState);
    assert.equal(await hwA.locator('option:checked').textContent(),'請假，不適用');
    assert.equal(await hwA.isDisabled(),true);
    assert.equal(await ratingA.locator('button').count(),0);
    assert.equal(await page.locator('#homeworkGrid .hw-inline').first().isVisible(),false);
    // Switching between the two kinds of leave must stay disabled, then a
    // correction to late must restore the existing draft, not erase it.
    await attA.getByRole('combobox').selectOption(leaveState==='sick'?'leave':'sick');
    assert.equal(await hwA.isDisabled(),true);
    assert.equal(await ratingA.locator('button').count(),0);
    await attA.getByRole('combobox').selectOption('late');
    assert.equal(await hwA.isEnabled(),true);
    assert.equal(await hwA.inputValue(),'missing');
    assert.equal(await ratingA.locator('button.active').count(),5);
    await attA.getByRole('combobox').selectOption(leaveState);
    await page.locator('#makeupJournalHint').waitFor();
    await page.getByRole('button',{name:'儲存日誌至雲端'}).click();
    await page.locator('#journalForm').waitFor({state:'hidden'});
    const key = 'daily_2026-12-15_leaveClass';
    const first = (await t.store()).entries[key];
    assert.equal(first.attendance.學生甲,leaveState);
    assert.equal(Object.hasOwn(first.homework,'學生甲'),false);
    assert.equal(Object.hasOwn(first.classRating,'學生甲'),false);
    assert.equal(first.homework.學生乙,'good');
    assert.equal(Object.keys((await t.store()).homeworkFollowups||{}).length,0);

    await t.revealTeacherMore(); await page.locator('#appPage .tab').filter({hasText:'歷史記錄'}).click();
    const old = page.locator('#historyList .entry-card').filter({hasText:'2026-12-14'});
    await old.locator('.entry-header').click();
    await old.getByText('學生甲：請假，不適用',{exact:true}).waitFor();
    assert.equal(await old.getByText(/學生甲：.*5分/).count(),0);
    assert.equal(await old.getByText('作業1人',{exact:true}).count(),0);
    await t.revealTeacherMore(); await page.locator('#appPage .tab').filter({hasText:'報表'}).click();
    await page.locator('#reportClassList .class-check-label').click();
    await page.locator('#reportModeClass button[onclick="generateReport()"]').click();
    assert.match(await page.locator('#reportOutput').innerText(),/請假，不適用/);
    assert.equal((await t.store()).entries.old.homework.學生甲,'missing');

    await t.logout();
    await t.login('admin','admin123');
    await page.evaluate(id=>window.openAdminEditModal(id),key);
    const modal = page.locator('#adminEditModal');
    const pick = (type,name) => modal.locator('[id="adm_'+type+'_'+name+'"]');
    assert.equal(await pick('hw','學生甲').isDisabled(),true);
    assert.equal(await pick('rat','學生甲').isDisabled(),true);
    await pick('att','學生甲').selectOption('present');
    assert.equal(await pick('hw','學生甲').isEnabled(),true);
    await pick('hw','學生甲').selectOption('partial');
    await pick('rat','學生甲').selectOption('4');
    await pick('hw','學生乙').selectOption('missing');
    await pick('rat','學生乙').selectOption('2');
    await pick('att','學生乙').selectOption(leaveState);
    assert.equal(await pick('hw','學生乙').isDisabled(),true);
    assert.equal(await pick('rat','學生乙').isDisabled(),true);
    await pick('att','學生乙').selectOption(leaveState==='sick'?'leave':'sick');
    assert.equal(await pick('hw','學生乙').isDisabled(),true);
    assert.equal(await pick('rat','學生乙').isDisabled(),true);
    await pick('att','學生乙').selectOption('late');
    assert.equal(await pick('hw','學生乙').inputValue(),'missing');
    assert.equal(await pick('rat','學生乙').inputValue(),'2');
    assert.equal(await pick('hw','學生乙').isEnabled(),true);
    assert.equal(await pick('rat','學生乙').isEnabled(),true);
    await pick('att','學生乙').selectOption(leaveState);
    await page.evaluate(()=>window.saveAdminEdit());
    await modal.waitFor({state:'hidden'});
    const updated = (await t.store()).entries[key];
    assert.deepEqual(updated.homework,{'學生甲':'partial'});
    assert.deepEqual(updated.classRating,{'學生甲':4});
    assert.equal(updated.attendance.學生乙,leaveState);
    assert.deepEqual(t.errors,[]);
    t.log('test OK: '+leaveState+' skips inputs, stored values, homework follow-ups and legacy report at '+width+'px; admin reversing leave reopens fields');
  } finally {await t.finish();}
}
(async()=>{for(const state of ['leave','sick'])await runCase(state);})().catch(e=>{console.error(e);process.exitCode=1;});
