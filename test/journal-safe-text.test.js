const assert = require('node:assert/strict');
const {launch} = require('./helpers');

(async()=>{
  const width = process.env.MOBILE === '0' ? 1280 : 390;
  const t = await launch({viewport:{width,height:850}}), {page} = t;
  const teacher = 'O\'Neil & "老師"';
  const student = 'D\'Angelo & "同學"';
  const cls = '班級 "<b data-plain-fixture>甲</b>" & 乙';
  const note = '分數<60 & <b data-plain-fixture>只是文字</b> "原文"';
  const progress = 'A&B <b data-plain-fixture>進度</b>';
  try {
    await page.clock.setFixedTime(new Date('2026-12-15T08:00:00Z'));
    await t.setupAdmin();
    await t.addTeacher(teacher,'text_teacher');
    await page.evaluate(({teacher,student,cls,note,progress})=>{
      window.__store.classes={textClass:{teacherId:'text_teacher',name:cls,students:[student]}};
      window.__store.entries={saved:{
        teacherId:'text_teacher',teacherName:teacher,classId:'textClass',className:cls,
        date:'2026-12-14',weekday:'一',students:[student],attendance:{[student]:'present'},
        homework:{[student]:'missing'},classRating:{[student]:2},todayProgress:progress,
        notes:note,todayHomework:note,nextExam:note,exams:[{id:1,range:note,mode:'score',maxScore:100,scores:{[student]:'70'}}]
      }};
    },{teacher,student,cls,note,progress});
    await t.logout();
    await t.login('text_teacher','teach123');
    const select=page.locator('#journalClassSelect');
    await select.selectOption('textClass');
    assert.match(await select.locator('option:checked').textContent(),/b data-plain-fixture/);
    const present = page.locator('#attendanceGrid .att-chip');
    assert.match(await present.innerText(), /D'Angelo & "同學"/);
    assert.equal(await present.getAttribute('onclick'),null);
    await present.getByRole('combobox').selectOption('late');
    assert.equal(await present.getByRole('combobox').inputValue(),'late');
    await page.locator('#journalRatingSection summary').click();
    await page.locator('#ratingGrid .rating-row button').nth(3).click();
    await page.locator('#ratingGrid .rating-label').getByText('4分',{exact:true}).waitFor();
    await t.revealTeacherMore(); await page.locator('#appPage .tab').filter({hasText:'歷史記錄'}).click();
    const card=page.locator('#historyList .entry-card');
    await card.locator('.entry-header').click();
    const teacherText=await card.innerText();
    assert.ok(teacherText.includes(note));
    assert.ok(teacherText.includes(progress));
    assert.ok(teacherText.includes(student));
    assert.ok(teacherText.includes(cls));

    await t.revealTeacherMore(); await page.locator('#appPage .tab').filter({hasText:'班級管理'}).click();
    await page.locator('#classList [data-journal-click="openClassModal"]').click();
    assert.equal(await page.locator('.student-build-input').first().inputValue(),student);
    assert.equal(await page.locator('[data-plain-fixture]').count(),0);

    assert.equal((await t.store()).entries.saved.notes,note);
    await page.evaluate(()=>window.closeClassModal());
    await t.logout();
    await t.login('admin','admin123');
    await page.locator('#adminPage .tab').filter({hasText:'所有日誌'}).click();
    const recent=page.locator('#entriesList .entry-card');
    await recent.locator('.entry-header').click();
    assert.ok((await recent.innerText()).includes(note));
    await recent.locator('[data-journal-click="openAdminEditModal"]').click();
    assert.equal(await page.locator('#adminEditNotes').inputValue(),note);
    assert.equal(await page.locator('#adminEditExams input[placeholder="考試範圍"]').inputValue(),note);
    assert.equal(await page.locator('[data-plain-fixture]').count(),0);
    await page.evaluate(()=>window.closeAdminEditModal());
    await page.locator('#adminPage .tab').filter({hasText:'帳號管理'}).click();
    const reset=page.locator('#teacherList [data-journal-click="resetPassword"]');
    assert.equal(await reset.getAttribute('onclick'),null);
    page.removeAllListeners('dialog');
    let seen='';
    page.on('dialog', d=>{seen=d.message();return d.dismiss();});
    await reset.click();
    assert.ok(seen.includes(teacher));
    assert.deepEqual(t.errors,[]);
    t.log('test OK: benign tags render as literal text; punctuation survives UI callbacks and edit fields at '+width+'px');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exitCode=1;});
