const assert=require('node:assert/strict');
const {launch}=require('./helpers');

(async()=>{
  const v=await import('../js/class-exemptions.mjs');
  assert.equal(v.classroomDutyExemption({name:'　巫老師 '}),true);
  assert.equal(v.classWeeklyQuizExemption({name:'巫老師',weeklyQuizExempt:false}),false);
  assert.equal(v.quizSubjectExemption({name:'數理 A',subject:'社　會',weeklyQuizExempt:false}),true);
  assert.equal(v.classroomDutyExemption({name:'國文考前班'}),false);
  const width=process.env.MOBILE==='0'?1280:390;
  const t=await launch({viewport:{width,height:850}}),{page}=t;
  try {
    await page.clock.setFixedTime(new Date('2026-12-15T08:00:00Z'));
    await t.setupAdmin();
    await t.addTeacher('合成老師','exempt_teacher');
    await t.seed(()=>{
      window.__store.classes={
        normal:{name:'合成數理',teacherId:'exempt_teacher',students:['合成生']},
        inherited:{name:'巫老師',teacherId:'exempt_teacher',students:['合成生']},
        chinese:{name:'合成班國文',teacherId:'exempt_teacher',students:['合成生'],weeklyQuizExempt:false},
        social:{name:'合成班社會',teacherId:'exempt_teacher',students:['合成生']},
        subject:{name:'原班',subject:'國文',teacherId:'exempt_teacher',students:['合成生'],weeklyQuizExempt:false}
      };
    });
    await page.locator('#adminPage .tab').filter({hasText:'升班管理'}).click();
    const edit=async id=>{
      await page.locator('#promoteClassList [data-journal-click="openAdminClassModal"]').filter({
        visible:true
      }).evaluateAll((links,id)=>links.find(x=>JSON.parse(x.dataset.journalArgs)[0]===id).click(),id);
      await page.locator('#admClassDutyExempt').waitFor();
    };
    const save=async()=>{
      await page.locator('#adminClassPanel').getByRole('button',{name:'儲存變更'}).click();
      await page.locator('#adminClassPanel').waitFor({state:'detached'});
    };
    await edit('normal');
    await page.locator('#admClassDutyExempt').check();
    assert.equal(await page.locator('#admClassQuizExempt').isChecked(),false);
    await save();
    await edit('inherited');
    assert.equal(await page.locator('#admClassDutyExempt').isChecked(),true);
    assert.equal(await page.locator('#admClassQuizExempt').isChecked(),true);
    await page.locator('#admClassName').fill('合成更名班');
    await save();
    const quizCheck=page.locator('#admClassQuizExempt');
    const quizStatus=page.locator('#admClassQuizStatus');
    for (const id of ['chinese','social','subject']) {
      await edit(id);
      assert.equal(await quizCheck.isChecked(),false,'科目自動免排不能代替手動勾選');
      assert.match(await quizStatus.innerText(),/自動免排/);
      await page.locator('#admClassStudents').fill('合成生\n另一位合成生');
      await save();
      assert.equal((await t.store()).classes[id].weeklyQuizExempt,false);
      await edit(id);
      await page.locator('#admClassName').fill('合成班英文');
      assert.match(await quizStatus.innerText(),id==='subject'?/自動免排/:/每週至少安排一次/);
      await save();
      assert.equal((await t.store()).classes[id].weeklyQuizExempt,false);
    }
    await edit('chinese');
    await page.locator('#admClassName').fill('合成班國文');
    await save();
    await edit('social');
    await page.locator('#admClassName').fill('合成班社會');
    await quizCheck.check();
    await save();
    await edit('social');
    await page.locator('#admClassName').fill('保留手動免排的英文班');
    assert.match(await quizStatus.innerText(),/手動免排/);
    await save();
    let data=(await t.store()).classes;
    assert.equal(data.social.weeklyQuizExempt,true);
    assert.equal(data.normal.dutyExempt,true);
    assert.equal(data.normal.weeklyQuizExempt,false);
    assert.equal(data.inherited.dutyExempt,true);
    assert.equal(data.inherited.weeklyQuizExempt,true);
    await t.logout();await t.login('exempt_teacher','teach123');
    const select=page.locator('#journalClassSelect'),duty=page.locator('#teacherClassroomDuty');
    await select.selectOption('normal');
    await duty.getByRole('heading',{name:'教室值日生（本班免排）'}).waitFor();
    await page.locator('#journalExamSection summary').click();
    assert.equal(await page.locator('#openWeeklyQuiz').isVisible(),true);
    await select.selectOption('inherited');
    await duty.getByRole('heading',{name:'教室值日生（本班免排）'}).waitFor();
    await page.locator('#journalExamSection summary').click();
    assert.equal(await page.locator('#openWeeklyQuiz').isVisible(),false);
    await select.selectOption('chinese');
    await duty.getByRole('heading',{name:'教室值日生（必填）'}).waitFor();
    await page.locator('#journalExamSection summary').click();
    assert.equal(await page.locator('#openWeeklyQuiz').isVisible(),false);
    assert.deepEqual(t.errors,[]);
    t.log('test OK: separate flags on supervisor edit, legacy defaults survive rename, and subject remains quiz-exempt at '+width+'px');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exitCode=1;});
