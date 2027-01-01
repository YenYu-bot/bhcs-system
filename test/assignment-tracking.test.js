// 交辦追蹤：一次派多位老師、完成標準與佐證、逾期、進度與延期申請、催繳紀錄；規則未發布時不顯示新按鈕
const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  const t=await launch({viewport:{width:390,height:850}}),{page}=t;
  const admin=page.locator('#adminLearningAssignments'),teacher=page.locator('#teacherLearningAssignments');
  const adminTab=async()=>{await page.locator('#adminPage').getByRole('button',{name:/主管交辦/}).click();await page.locator('#adminAssignmentType').selectOption('other');};
  const teacherTab=async()=>{await t.revealTeacherMore();await page.locator('#teacherAssignmentsTab').click();};
  const card=(root,who)=>root.locator('article.la-task').filter({hasText:who});
  const noon=d=>new Date(d+'T04:00:00Z');
  const rows=async()=>Object.values((await t.store()).learningAssignments);
  try{
    await page.clock.setFixedTime(noon('2027-01-05'));
    await t.setupAdmin();await t.addTeacher('合成甲','tr_a');await t.addTeacher('合成乙','tr_b');
    await t.seed(()=>{window.__mockDeniedDocs=['ruleFeatures'];});
    await adminTab();
    await admin.getByLabel('帶入檢核表（選填）').selectOption({label:'員工離職'});
    assert.match(await admin.getByLabel('交辦內容',{exact:true}).inputValue(),/結算特休與補休/);
    await admin.getByLabel('交辦標題',{exact:true}).fill('整理教具櫃');
    await admin.getByLabel('交辦內容',{exact:true}).fill('清點並貼標籤');
    await admin.getByLabel('完成標準（選填）').fill('每一格都有標籤');
    await admin.getByLabel('需要的佐證（選填）').fill('照片');
    await admin.getByLabel('截止日期（選填）').fill('2027-01-08');
    await admin.getByLabel('負責回報老師').selectOption('tr_a');
    await admin.getByText('同時派給其他老師',{exact:true}).click();
    await admin.locator('.rt-pick').filter({hasText:'合成乙'}).locator('input').check();
    await admin.getByRole('button',{name:'送出交辦'}).click();
    await card(admin,'合成乙').waitFor();
    let data=await rows();
    assert.deepEqual(data.map(x=>x.teacherId).sort(),['tr_a','tr_b']);
    assert.ok(data.every(x=>x.instructions==='清點並貼標籤\n完成標準：每一格都有標籤\n需要的佐證：照片'&&x.dueDate==='2027-01-08'));
    // 規則還沒發布：原有回報照常，沒有延期按鈕
    await t.logout();await t.login('tr_a','teach123');await teacherTab();
    await teacher.getByText('填寫完成情況',{exact:true}).waitFor();
    assert.equal(await teacher.getByText('回報進度或申請延期').count(),0);
    await t.seed(()=>{window.__mockDeniedDocs=[];});
    await teacher.getByRole('button',{name:'更新學習表現交辦'}).click();
    // 期限前回報進度，不改期限
    await teacher.getByText('回報進度或申請延期',{exact:true}).click();
    await teacher.getByLabel('目前進度',{exact:true}).fill('完成一半');
    await teacher.getByRole('button',{name:'送出進度'}).click();
    await teacher.getByText('進行中',{exact:true}).waitFor();
    // 申請延期：期限要等主任同意才改
    await teacher.getByText('回報進度或申請延期',{exact:true}).click();
    await teacher.getByLabel('目前進度',{exact:true}).fill('標籤紙還沒到貨');
    await teacher.getByLabel('預計完成日（選填）',{exact:true}).fill('2027-01-12');
    await teacher.getByRole('button',{name:'送出進度'}).click();
    await teacher.getByText('申請延期，等主任決定：2027-01-12',{exact:true}).waitFor();
    await teacher.getByText('先前的進度（1）',{exact:true}).waitFor();
    assert.equal((await rows()).find(x=>x.teacherId==='tr_a').dueDate,'2027-01-08');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=390));
    await t.logout();
    // 過了期限：乙逾期；甲的延期由主任決定
    await page.clock.setFixedTime(noon('2027-01-09'));
    await t.login('tr_b','teach123');
    await page.getByText('其中 1 件已逾期，請優先處理。',{exact:true}).waitFor();
    await t.logout();await t.login('admin','admin123');await adminTab();
    await card(admin,'合成乙').getByText('逾期｜待回報',{exact:true}).waitFor();
    await card(admin,'合成甲').getByRole('button',{name:'同意延到 2027-01-12'}).click();
    await admin.getByText('已同意延期，截止日改為 2027-01-12。',{exact:true}).waitFor();
    const approved=(await rows()).find(x=>x.teacherId==='tr_a');
    assert.equal(approved.dueDate,'2027-01-12');assert.equal(approved.extension,'approved');
    assert.equal(approved.assignmentEditHistory[0].dueDate,'2027-01-08');
    assert.equal(await card(admin,'合成甲').getByText(/^逾期/).count(),0);
    // 每次催繳都留日期
    await card(admin,'合成乙').getByRole('button',{name:'提醒未回報'}).click();
    await card(admin,'合成乙').getByText(/上次站內催繳/).waitFor();
    await page.clock.setFixedTime(new Date('2027-01-09T05:00:00Z'));
    await admin.getByRole('button',{name:'更新其他交辦'}).click();
    await card(admin,'合成乙').getByRole('button',{name:'提醒未回報'}).click();
    await card(admin,'合成乙').getByText('催繳紀錄（2 次）',{exact:true}).waitFor();
    assert.equal(t.errors.length,0);
    t.log('test OK: multi-teacher dispatch, standards, overdue, progress, extension approval and reminder log');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exitCode=1;});
