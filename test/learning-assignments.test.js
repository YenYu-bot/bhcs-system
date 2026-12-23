const assert=require('node:assert/strict');
const {launch,ROOT}=require('./helpers');
const fs=require('node:fs'),path=require('node:path');
const versions=['index.html','js/contacts.js','js/payroll-roster.mjs'].map(f=>fs.readFileSync(path.join(ROOT,f),'utf8').match(/app\.js\?v=([^"'\s]+)/)?.[1]);
assert.ok(versions[0]&&new Set(versions).size===1,'All entry points must share the same app.js instance');
(async()=>{
  const t=await launch({viewport:{width:390,height:850}}),{page}=t;
  try{
    await t.setupAdmin();await t.addTeacher('合成甲老師','la_a');await t.addTeacher('合成乙老師','la_b');
    await t.seed(()=>{window.__store.classes={
      c1:{name:'合成數學班',teacherId:'la_a',students:['合成學生甲']},
      c2:{name:'合成英文班',teacherId:'la_b',students:['合成學生乙']},
    };window.__store.tasks={existing:{title:'原作業抽查',status:'open',assignees:['la_a'],minPhotos:2}};});
    const adminTab=()=>page.locator('#adminPage').getByRole('button',{name:/主管交辦/}).click();
    const teacherTab=async()=>{await t.revealTeacherMore();return page.locator('#teacherQuickNav').getByRole('button',{name:/主管交辦/}).click();};
    const admin=page.locator('#adminLearningAssignments'), teacher=page.locator('#teacherLearningAssignments');
    await adminTab();
    await page.locator('#adminTaskList').getByText('原作業抽查',{exact:true}).waitFor();
    await page.locator('#adminAssignmentType').selectOption('learning');
    await admin.getByLabel('調查班級',{exact:true}).selectOption('c1');
    assert.deepEqual(await admin.getByLabel('負責回報老師').locator('option').allTextContents(),['請選擇老師','合成甲老師']);
    assert.deepEqual(await admin.getByLabel('調查學生').locator('option').allTextContents(),['全班概況（不指定學生）','合成學生甲']);
    await admin.getByLabel('調查學生').selectOption('合成學生甲');
    await admin.getByLabel('調查重點（選填）').fill('觀察解應用題的步驟');
    await admin.getByRole('button',{name:'派遣學習表現調查'}).click();
    await admin.getByText('待回報',{exact:true}).waitFor();
    assert.equal(Object.keys((await t.store()).tasks).length,1,'existing homework record not edited');
    await t.logout();await t.login('la_b','teach123');await teacherTab();
    await teacher.getByText('目前沒有學習表現交辦。').waitFor();
    assert.equal(await teacher.getByText('合成學生甲').count(),0);
    await t.logout();await t.login('la_a','teach123');await teacherTab();
    await page.locator('#teacherTaskList').getByRole('button',{name:/上傳作業/}).waitFor();
    await teacher.getByText('填寫學習表現',{exact:true}).click();
    await teacher.getByRole('button',{name:'送出學習表現回報'}).click();
    assert.equal(Object.values((await t.store()).learningAssignments)[0].status,'assigned');
    await teacher.getByLabel('目前學習表現',{exact:true}).fill('能說明步驟，列式前需要提示');
    await teacher.getByLabel('遇到的困難（選填）',{exact:true}).fill('找不到題目的已知條件');
    await teacher.getByRole('button',{name:'送出學習表現回報'}).click();
    await teacher.getByText('待主管確認',{exact:true}).waitFor();
    assert.equal(await teacher.locator('input[type=file]').count(),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=390));
    await t.logout();await t.login('admin','admin123');await adminTab();
    await page.locator('#adminAssignmentType').selectOption('learning');
    await admin.getByText('目前學習表現：能說明步驟，列式前需要提示').waitFor();
    await admin.getByText('請老師補充',{exact:true}).click();
    await admin.getByLabel('補充原因',{exact:true}).fill('請補上下次課堂可做的練習');
    await admin.getByRole('button',{name:'退回補充'}).click();
    await admin.getByText('需補充',{exact:true}).waitFor();
    await t.logout();await t.login('la_a','teach123');await teacherTab();
    await teacher.getByText('補充並重新回報',{exact:true}).click();
    assert.equal(await teacher.getByLabel('目前學習表現',{exact:true}).inputValue(),'能說明步驟，列式前需要提示');
    await teacher.getByLabel('建議的下一步（選填）',{exact:true}).fill('先圈關鍵數字再列式');
    await teacher.getByRole('button',{name:'送出學習表現回報'}).click();
    await teacher.getByText('待主管確認',{exact:true}).waitFor();
    await t.logout();await t.login('admin','admin123');await adminTab();
    await page.setViewportSize({width:1280,height:900});
    await page.locator('#adminAssignmentType').selectOption('learning');
    await admin.getByText('建議的下一步：先圈關鍵數字再列式').waitFor();
    // While this card was open, another supervisor returned it and the teacher
    // resubmitted. The status is again submitted, but this is not the version shown.
    await t.seed(()=>{
      const row=Object.values(window.__store.learningAssignments)[0];
      row.report.followUp='新版：先畫線段圖';
      row.submittedAt+=500;
    });
    await admin.getByRole('button',{name:'確認回報'}).click();
    await admin.getByText('這筆交辦已變更，請先更新清單。',{exact:true}).waitFor();
    assert.equal(Object.values((await t.store()).learningAssignments)[0].status,'submitted');
    await admin.getByRole('button',{name:'更新學習表現交辦'}).click();
    await admin.getByText('建議的下一步：新版：先畫線段圖').waitFor();
    await admin.getByRole('button',{name:'確認回報'}).click();
    await admin.getByText('已確認（1）',{exact:true}).waitFor();
    const row=Object.values((await t.store()).learningAssignments)[0];
    assert.equal(row.status,'reviewed');assert.equal(row.teacherId,'la_a');assert.equal(row.student,'合成學生甲');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=1280));
    assert.equal(t.errors.length,0);
    t.log('test OK: dispatch, class/student scope, text-only report, return and review, homework unchanged, 390/1280');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exit(1)});
