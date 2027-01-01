// 定期工作：主任設定一次，每期自動出現；漏做的期別會留著；用文字回報，不混進照片抽查
const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  const t=await launch({viewport:{width:390,height:850}}),{page}=t;
  const admin=page.locator('#adminRoutineTasks'),teacher=page.locator('#teacherRoutineTasks');
  const adminTab=async()=>{await page.locator('#adminPage').getByRole('button',{name:/主管交辦/}).click();await page.locator('#adminAssignmentType').selectOption('routine');};
  const teacherTab=async()=>{await t.revealTeacherMore();await page.locator('#teacherAssignmentsTab').click();};
  const noon=d=>new Date(d+'T04:00:00Z');
  const report=async(root,text)=>{
    await root.getByText('回報完成',{exact:true}).first().click();
    await root.getByLabel('完成情況',{exact:true}).first().fill(text);
    await root.getByRole('button',{name:'送出完成回報'}).first().click();
  };
  try{
    await page.clock.setFixedTime(noon('2027-01-04'));
    await t.setupAdmin();await t.addTeacher('合成行政','rt_a');await t.addTeacher('合成老師','rt_b');
    await adminTab();
    await admin.getByText('還沒有定期工作。',{exact:true}).waitFor();
    await admin.getByText('新增定期工作',{exact:true}).click();
    await admin.getByLabel('從手冊帶入').selectOption({label:'每月｜通知繳費（行政）'});
    assert.equal(await admin.getByLabel('每月截止').inputValue(),'5');
    assert.equal(await admin.getByLabel('每週截止').isVisible(),false);
    await admin.getByRole('button',{name:'派出定期工作'}).click();
    await admin.getByText('請至少勾選一位負責人。',{exact:true}).waitFor();
    await admin.getByRole('checkbox',{name:'合成行政'}).check();
    await admin.getByRole('checkbox',{name:'主任'}).check();
    await admin.getByRole('button',{name:'派出定期工作'}).click();
    await admin.getByText('已派出，從 2027 年 1 月 開始。',{exact:true}).waitFor();
    const [taskId,task]=Object.entries((await t.store()).tasks)[0];
    assert.equal(task.proof,'text');assert.equal(task.startPeriod,'2027-01');assert.deepEqual(task.assignees,['admin','rt_a']);
    await admin.getByText('2027 年 1 月，截止 2027-01-05',{exact:true}).waitFor();
    // 不會混進照片抽查
    await page.locator('#adminAssignmentType').selectOption('homework');
    await page.locator('#adminTaskList').getByText('尚未派遣任何任務').waitFor();
    await adminTab();
    await report(admin,'主任已核對');
    await admin.getByText('主任已核對',{exact:true}).waitFor();
    await t.logout();
    // 沒被指派的老師看不到
    await t.login('rt_b','teach123');await teacherTab();
    await page.locator('#teacherTaskList').getByText('目前沒有待辦的抽查任務').waitFor();
    assert.equal(await teacher.innerText(),'');
    await t.logout();
    // 1 月沒做，到 2 月：兩期都要做，1 月標逾期
    await page.clock.setFixedTime(noon('2027-02-03'));
    await t.login('rt_a','teach123');
    await page.getByText('主管交辦：1 件待你處理',{exact:true}).waitFor();
    await page.getByText('其中 1 件已逾期，請優先處理。',{exact:true}).waitFor();
    await teacherTab();
    assert.deepEqual(await teacher.locator('.rt-period .tag').allTextContents(),['待完成','逾期']);
    await report(teacher,'2 月已通知');
    await teacher.getByText('✅ 2027 年 2 月 已完成（2027-02-03）',{exact:true}).waitFor();
    assert.deepEqual(await teacher.locator('.rt-period .tag').allTextContents(),['逾期']);
    const sub=(await t.store()).taskSubs[taskId+'__2027-02__rt_a'];
    assert.equal(sub.note,'2 月已通知');assert.equal(sub.status,'submitted');assert.deepEqual(sub.photos,[]);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=390));
    await t.logout();await t.login('admin','admin123');
    // 首頁待辦列出逾期的那一期，照片待審核不算定期工作
    const todo=page.locator('#adminTodo');
    await todo.locator('details[data-key=assign]').getByText('合成行政 · 2027 年 1 月 · 截止 2027-01-05',{exact:true}).waitFor();
    assert.equal(await todo.locator('.at-chip',{hasText:'抽查照片'}).locator('.at-chip-num').textContent(),'0');
    await adminTab();
    await admin.getByText('過去 1 期，1 期有人沒做',{exact:true}).waitFor();
    // 退回後老師要補做
    t.setPrompts(['請補上名單核對結果']);
    await admin.locator('.rt-row').filter({hasText:'2 月已通知'}).getByRole('button',{name:'退回'}).click();
    await admin.getByText('退回：請補上名單核對結果',{exact:true}).waitFor();
    await t.logout();await t.login('rt_a','teach123');await teacherTab();
    await teacher.getByText('主任請補做：請補上名單核對結果',{exact:true}).waitFor();
    await report(teacher,'名單已核對');
    await teacher.getByText('✅ 2027 年 2 月 已完成（2027-02-03）',{exact:true}).waitFor();
    assert.equal(Object.keys((await t.store()).taskSubs).length,2,'one record per person per period');
    assert.equal(t.errors.length,0);
    t.log('test OK: routine work repeats by period, keeps missed periods, text reports and returns');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exitCode=1;});
