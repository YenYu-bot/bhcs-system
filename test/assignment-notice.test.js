const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  const t=await launch({viewport:{width:390,height:850}}),{page}=t;
  const notice=page.locator('#teacherAssignmentNotice');
  const teacher=page.locator('#teacherLearningAssignments'), admin=page.locator('#adminLearningAssignments');
  const adminTab=()=>page.locator('#adminPage').getByRole('button',{name:/主管交辦/}).click();
  const otherType=()=>page.locator('#adminAssignmentType').selectOption('other');
  const count=async n=>notice.getByText('主管交辦：'+n+' 件待你處理',{exact:true}).waitFor();
  try{
    await t.setupAdmin();await t.addTeacher('合成甲老師','notice_a');await t.addTeacher('合成乙老師','notice_b');
    await t.seed(()=>{window.__store.tasks={
      pending:{title:'待繳作業',status:'open',assignees:['notice_a'],minPhotos:2},
      rejected:{title:'要補的作業',status:'open',assignees:['notice_a'],minPhotos:1},
      submitted:{title:'已交作業',status:'open',assignees:['notice_a'],minPhotos:1},
      closed:{title:'已關閉',status:'closed',assignees:['notice_a']},
      target:{title:'別人的任務',status:'open',targets:[{teacherId:'notice_a_other',classId:'c'}]},
    };window.__store.taskSubs={
      r:{taskId:'rejected',teacherId:'notice_a',status:'rejected',photos:[{}]},
      s:{taskId:'submitted',teacherId:'notice_a',status:'submitted',photos:[{}]},
    };});
    await adminTab();await otherType();
    await admin.getByLabel('回報老師').selectOption('notice_a');
    assert.equal(await admin.getByLabel('調查班級').count(),0,'custom work is not tied to a class');
    await admin.getByLabel('交辦標題').fill('確認下週用品');
    await admin.getByLabel('交辦內容').fill('  ');
    await admin.getByRole('button',{name:'送出交辦'}).click();
    await admin.getByText('請填寫交辦內容。').waitFor();
    await admin.getByLabel('交辦內容').fill('確認白板筆，回報缺少的顏色。');
    await admin.getByRole('button',{name:'送出交辦'}).click();
    await admin.getByText('確認下週用品',{exact:true}).waitFor();
    assert.equal(Object.values((await t.store()).learningAssignments)[0].kind,'other');
    await t.logout();await t.login('notice_a','teach123');
    await count(3);
    assert.ok(await page.locator('#tab-journal').isVisible(),'notification does not interrupt journal');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=390));
    await notice.getByRole('button',{name:'查看交辦'}).click();
    await teacher.getByText('確認白板筆，回報缺少的顏色。').waitFor();
    await teacher.getByText('填寫完成情況',{exact:true}).click();
    await teacher.getByLabel('完成情況').fill('黑色不足，已告知櫃台。');
    await teacher.getByRole('button',{name:'送出交辦回報'}).click();
    await teacher.getByText('待主管確認',{exact:true}).waitFor();
    await count(2);
    await t.logout();assert.equal(await notice.isVisible(),false);
    await t.login('notice_b','teach123');
    assert.equal(await notice.isVisible(),false);
    await t.revealTeacherMore(); await page.locator('#teacherAssignmentsTab').click();
    await teacher.getByText('目前沒有學習表現交辦。').waitFor();
    assert.equal(await teacher.getByText('確認下週用品',{exact:true}).count(),0);
    await t.logout();await t.login('admin','admin123');await adminTab();await otherType();
    await page.setViewportSize({width:1280,height:900});
    await admin.getByText('完成情況：黑色不足，已告知櫃台。').waitFor();
    await admin.getByText('請老師補充',{exact:true}).click();
    await admin.getByLabel('補充原因').fill('請補上短缺的數量。');
    await admin.getByRole('button',{name:'退回補充'}).click();
    await admin.getByText('需補充',{exact:true}).waitFor();
    await t.logout();await t.login('notice_a','teach123');await count(3);
    await notice.getByRole('button',{name:'查看交辦'}).click();
    await teacher.getByText('主管請補充：請補上短缺的數量。').waitFor();
    assert.equal(t.errors.length,0);
    t.log('test OK: custom dispatch, pending/rejected notice on login, no cross-account carryover, resubmission prompt and mobile width');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exitCode=1;});
