// 教室值日生：合成班級、日誌與假 Firebase；不讀寫任何正式資料。
const assert = require('node:assert/strict');
const { launch } = require('./helpers');
(async () => {
  const { classroomDutyKey } = await import('../js/classroom-duty.mjs');
  assert.equal(classroomDutyKey('2028-02-29','09:30'),'2028-02-29_09:30');
  assert.equal(classroomDutyKey('2026-02-29','09:30'),'');
  assert.equal(classroomDutyKey('2026-12-05','24:00'),'');
  const t=await launch(), {page}=t;
  await page.setViewportSize({width:390,height:850});
  await t.setupAdmin();
  await t.addTeacher('合成老師甲','teacher_a');
  await t.addTeacher('合成協作老師','teacher_b');
  await t.addTeacher('合成其他老師','teacher_c');
  await t.seed(()=>{
    window.__store.classes = {
      duty_class:{teacherId:'teacher_a',name:'合成英文班',students:['合成生甲','合成生乙','合成生丙'],memberIds:['teacher_b'],members:[{teacherId:'teacher_b',type:'co'}]},
      unrelated:{teacherId:'teacher_c',name:'合成別班',students:['合成生丁']}
    };
  });
  await t.logout();await t.login('teacher_a','teach123');
  await page.locator('#appPage .tab').getByText('教室值日生').click();
  const view=page.locator('#teacherClassroomDuty');
  await view.getByRole('combobox',{name:'班級',exact:true}).waitFor();
  assert.deepEqual(await view.getByRole('combobox',{name:'班級',exact:true}).locator('option').allTextContents(),['請選擇班級','合成英文班']);
  await view.getByRole('combobox',{name:'班級',exact:true}).selectOption('duty_class');
  await view.getByLabel('上課日期',{exact:true}).fill('2026-12-04');
  assert.equal(await view.getByRole('button',{name:'開啟本節'}).isEnabled(),false);
  async function open(time){
    await view.getByLabel('本節開始時間',{exact:true}).fill(time);
    await view.getByRole('button',{name:'開啟本節'}).click();
    await view.getByRole('group',{name:/下課打掃人員/}).waitFor();
  }
  await open('15:00');
  const save=view.getByRole('button',{name:'儲存值日生'});
  assert.equal(await save.isEnabled(),false);
  await view.getByRole('checkbox',{name:'合成生甲'}).check();
  await view.getByRole('checkbox',{name:'合成生乙'}).check();
  await save.click();
  await view.getByText('已儲存本節值日生，共 2 位。').waitFor();
  await open('17:00');
  assert.equal(await view.getByRole('checkbox',{name:'合成生甲'}).isChecked(),false);
  await view.getByRole('checkbox',{name:'合成生丙'}).check();
  await save.click();
  await view.getByText('已儲存本節值日生，共 1 位。').waitFor();
  await open('17:00');
  await view.getByRole('heading',{name:'合成英文班｜2026-12-04 17:00'}).waitFor();
  await view.getByRole('button',{name:'撤回本節登記'}).click();
  await view.getByText('這筆已撤回，不再是有效的值日安排。').waitFor();
  const withdrawn=() => t.store().then(x=>x['classes/duty_class/classroomDuty']['2026-12-04_17:00']);
  assert.deepEqual((await withdrawn()).students,['合成生丙']);
  assert.equal((await withdrawn()).withdrawn,true);
  await view.getByRole('button',{name:'恢復原登記'}).click();
  await view.getByRole('checkbox',{name:'合成生丙'}).waitFor();
  assert.equal(await view.getByRole('checkbox',{name:'合成生丙'}).isChecked(),true);
  assert.equal((await withdrawn()).withdrawn,false);
  assert.equal((await withdrawn()).withdrawnBy,'teacher_a');
  await view.getByRole('button',{name:'撤回本節登記'}).click();
  await view.getByText('這筆已撤回，不再是有效的值日安排。').waitFor();
  await open('15:00');
  assert.equal(await view.getByRole('checkbox',{name:'合成生甲'}).isChecked(),true);
  // Another teacher updated after opening. The transaction must not overwrite unseen changes.
  await t.seed(()=>{
    window.__store['classes/duty_class/classroomDuty']['2026-12-04_15:00'].students=['合成生乙'];
  });
  await view.getByRole('checkbox',{name:'合成生甲'}).uncheck();
  await save.click();
  await view.getByText(/這節紀錄已被別人更新/).waitFor();
  assert.equal(Object.keys((await t.store())['classes/duty_class/classroomDuty']).length,2);
  assert.equal(Object.keys((await t.store()).entries||{}).length,0,'duty must not create journal entries');
  assert.equal(await view.evaluate(el=>el.getBoundingClientRect().right<=window.innerWidth),true,'duty panel fits mobile');
  await t.logout(); await t.login('teacher_b','teach123');
  assert.equal(await page.locator('#tab-journal').isVisible(),true,'logout resets protected tabs');
  await page.locator('#appPage .tab').getByText('教室值日生').click();
  await view.getByRole('combobox',{name:'班級',exact:true}).selectOption('duty_class');
  await view.getByLabel('上課日期',{exact:true}).fill('2026-12-04');
  await open('15:00');
  assert.equal(await view.getByRole('checkbox',{name:'合成生乙'}).isChecked(),true);
  await t.logout(); await t.login('teacher_c','teach123');
  await page.locator('#appPage .tab').getByText('教室值日生').click();
  assert.deepEqual(await view.getByRole('combobox',{name:'班級',exact:true}).locator('option').allTextContents(),['請選擇班級','合成別班']);
  await t.logout(); await t.login('admin','admin123');
  await page.setViewportSize({width:1280,height:900});
  await page.locator('#adminPage .tab').getByText('教室值日生').click();
  const mgr=page.locator('#adminClassroomDuty');
  await mgr.getByRole('combobox',{name:'班級',exact:true}).selectOption('duty_class');
  await mgr.getByLabel('上課日期',{exact:true}).fill('2026-12-04');
  await mgr.getByLabel('本節開始時間',{exact:true}).fill('17:00');
  await mgr.getByRole('button',{name:'查閱本節'}).click();
  await mgr.getByText('已撤回 · 原登記名單').waitFor();
  assert.deepEqual(await mgr.getByRole('listitem').allTextContents(),['合成生丙']);
  assert.equal(await mgr.getByRole('button',{name:'儲存值日生'}).count(),0);
  t.log('classroom-duty.test OK'); await t.finish();
})().catch(e=>{console.error('FAILED',e);process.exit(1);});
