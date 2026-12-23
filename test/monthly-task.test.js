// 主管交辦「每月重複」：主任設一次，老師每個月重新看到任務；上個月的照片留在上個月。
const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  const t=await launch({viewport:{width:390,height:850}}),{page}=t;
  const adminTab=()=>page.locator('#adminPage').getByRole('button',{name:/主管交辦/}).click();
  const teacherList=page.locator('#teacherTaskList');
  const openTeacherTasks=async()=>{await t.revealTeacherMore();await page.locator('#teacherAssignmentsTab').click();};
  const photo=async()=>Buffer.from(await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=80;c.height=50;
    const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,80,50);x.fillStyle='#111';x.fillText('SYNTHETIC',6,20);
    return c.toDataURL('image/png').split(',')[1];
  }),'base64');
  const upload=async className=>{
    await teacherList.getByRole('button',{name:/上傳作業/}).click();
    await page.locator('#taskClassSel').selectOption({label:className});
    await page.locator('#taskPhotoInput').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:await photo()});
    await page.locator('#taskPhotoPreview img').first().waitFor();
    await page.locator('#taskUploadPanel').getByRole('button',{name:/送出/}).click();
    await page.getByText(/已上傳 1 張/).waitFor();
  };
  try{
    await page.clock.setFixedTime(new Date('2026-12-21T04:00:00Z'));
    await t.setupAdmin();await t.addTeacher('合成老師','month_t');
    await t.seed(()=>{window.__store.classes={
      c1:{teacherId:'month_t',name:'合成一班',students:['合成生甲']},
      c2:{teacherId:'month_t',name:'合成二班',students:['合成生乙']}
    };});
    await adminTab();
    await page.locator('#newTaskTitle').fill('講義考卷檢查');
    await page.locator('#newTaskRepeat').selectOption('monthly');
    assert.equal(await page.locator('#newTaskDue').isVisible(),false,'monthly tasks have no fixed date');
    await page.locator('#newTaskDueDay').selectOption('25');
    await page.locator('#taskAssigneePicker .taskAssignee').first().waitFor({state:'attached'});
    const form=page.locator('#adminHomeworkAssignments');
    await form.getByRole('button',{name:'全選'}).click();
    await form.getByRole('button',{name:/派遣任務/}).click();
    await page.getByText('✅ 已派遣每月任務：講義考卷檢查').waitFor();
    let store=await t.store();
    const [taskId,task]=Object.entries(store.tasks)[0];
    assert.equal(task.repeat,'monthly');assert.equal(task.dueDay,25);assert.equal(task.dueDate,'');
    assert.equal(task.targets.length,2);
    assert.equal(await page.locator('#newTaskRepeat').inputValue(),'','form resets to one-off');
    const adminCard=page.locator('#adminTaskList > .card').filter({hasText:'講義考卷檢查'});
    await adminCard.getByText(/每月重複（每月 25 日前）/).waitFor();
    await adminCard.getByText('本月 0/2 班已交齊').waitFor();

    // 12 月：老師上傳一班
    await t.logout();await t.login('month_t','teach123');await openTeacherTasks();
    await teacherList.getByText(/每月重複 · 本月（2026 年 12 月）/).waitFor();
    await teacherList.getByText(/截止：2026-12-25/).waitFor();
    await upload('合成一班');
    await teacherList.getByText(/合成一班 1\/1/).waitFor();
    store=await t.store();
    let subs=Object.values(store.taskSubs);
    assert.equal(subs.length,1);assert.equal(subs[0].period,'2026-12');assert.equal(subs[0].taskId,taskId);
    assert.ok(Object.values(store.taskPhotos).every(p=>p.period==='2026-12'));

    // 換到 1 月：同一筆任務自動重新出現，進度從 0 開始，12 月的照片不混進來
    await page.clock.setFixedTime(new Date('2027-01-03T04:00:00Z'));
    await openTeacherTasks();
    await teacherList.getByText(/每月重複 · 本月（2027 年 1 月）/).waitFor();
    await teacherList.getByText(/截止：2027-01-25/).waitFor();
    await teacherList.getByText(/合成一班 0\/1/).waitFor();
    assert.equal(await teacherList.locator('img').count(),0,'last month photos are not shown as this month');
    await upload('合成一班');
    store=await t.store();
    subs=Object.values(store.taskSubs).sort((a,b)=>a.period.localeCompare(b.period));
    assert.deepEqual(subs.map(s=>s.period),['2026-12','2027-01'],'new month gets its own submission record');
    assert.equal(subs[0].photos.length,1,'December record keeps its photo');

    // 主任：本月進度、可切回 12 月看照片
    await t.logout();await t.login('admin','admin123');await adminTab();
    await page.setViewportSize({width:1280,height:900});
    await adminCard.getByText('本月 1/2 班已交齊').waitFor();
    await adminCard.getByRole('button',{name:/檢視/}).click();
    const month=adminCard.locator('select[id^="taskPeriod_"]');
    await month.waitFor();
    assert.deepEqual(await month.locator('option').allTextContents(),['2027 年 1 月（本月）','2026 年 12 月']);
    await adminCard.getByText('截止 2027-01-25').waitFor();
    await month.selectOption('2026-12');
    await adminCard.getByText('截止 2026-12-25').waitFor();
    await adminCard.getByText('尚未交齊（1 個班級）').waitFor();
    await adminCard.getByText('合成老師 · 合成二班').waitFor();
    assert.equal(await adminCard.locator('img').count(),1,'December photo still attached to December');
    // 每月任務的編輯不顯示固定截止日
    await adminCard.getByText('編輯交辦',{exact:true}).click();
    assert.equal(await adminCard.getByLabel('修改截止日期').count(),0);
    assert.equal(t.errors.length,0);
    t.log('test OK: monthly task created once, rolls over by Taipei month, keeps each month photos, admin month picker');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exitCode=1;});
