const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  const t=await launch({viewport:{width:390,height:844}}),{page}=t;
  const admin=page.locator('#adminLearningAssignments');
  const tab=()=>page.locator('#adminPage').getByRole('button',{name:/主管交辦/}).click();
  const select=type=>page.locator('#adminAssignmentType').selectOption(type);
  const card=(root,title)=>root.locator(':scope > .card:not(.la-panel), article.la-task').filter({has:page.getByText(title,{exact:true})});
  const notice=page.locator('#teacherAssignmentNotice');
  try{
    await t.setupAdmin();await t.addTeacher('合成老師甲','edit_a');await t.addTeacher('合成老師乙','edit_b');
    await t.seed(()=>{
      const base={status:'assigned',kind:'other',teacherId:'edit_a',teacherName:'合成老師甲',instructions:'原說明',dueDate:''};
      window.__store.learningAssignments={
        pending:{...base,title:'待回報交辦'},
        submitted:{...base,title:'已送出交辦',status:'submitted',report:{performance:'原回報'}},
        learning:{...base,kind:'learning',title:'學習交辦',classId:'c1',className:'合成班'}
      };
      window.__store.tasks={h:{title:'作業抽查',desc:'舊作業說明',status:'open',minPhotos:2,targets:[
        {teacherId:'edit_a',classId:'c1',className:'合成一班'},{teacherId:'edit_a',classId:'c2',className:'合成二班'},{teacherId:'edit_b',classId:'c3',className:'合成三班'}]},
        race:{title:'最新狀態核對',status:'open',minPhotos:1,assignees:['edit_b']},
        closed:{title:'已結束的作業',status:'closed',assignees:['edit_a']}};
      window.__store.taskSubs={
        a1:{taskId:'h',classId:'c1',teacherId:'edit_a',status:'submitted',photos:[{},{}]},
        a2:{taskId:'h',classId:'c2',teacherId:'edit_a',status:'submitted',photos:[{}]},
        b:{taskId:'h',classId:'c3',teacherId:'edit_b',status:'submitted',photos:[{},{}]}
      };
    });
    await tab();
    const homework=page.locator('#adminTaskList');
    let h=card(homework,'作業抽查');
    const race=card(homework,'最新狀態核對');
    await race.getByRole('button',{name:/提醒未回報/}).waitFor();
    await t.seed(()=>{window.__store.taskSubs.late={taskId:'race',teacherId:'edit_b',status:'submitted',photos:[{}]}});
    await race.getByRole('button',{name:/提醒未回報/}).click();
    await page.getByText('已無需要提醒的老師。',{exact:true}).waitFor();
    assert.equal((await t.store()).tasks.race.remindedAt,undefined);
    assert.equal(await card(homework,'已結束的作業').getByRole('button',{name:/提醒未回報/}).count(),0);
    await h.getByText('2/3 班已交齊').waitFor();
    await h.getByRole('button',{name:/檢視/}).click();
    await h.getByText('尚未交齊（1 個班級）').waitFor();
    await h.getByText('edit_a · 合成二班').waitFor();
    await h.getByRole('button',{name:'提醒未回報（1 位）'}).click();
    await h.getByText(/上次站內催繳/).waitFor();
    assert.deepEqual((await t.store()).tasks.h.reminderTeacherIds,['edit_a']);
    assert.ok(await h.getByRole('button',{name:'提醒未回報（1 位）'}).isDisabled());
    await h.getByText('編輯交辦',{exact:true}).click();
    await h.getByLabel('修改任務說明').fill('新作業說明');
    await h.getByRole('button',{name:'儲存修改'}).click();
    await h.getByText('修改紀錄（1）').waitFor();
    assert.equal((await t.store()).tasks.h.assignmentEditHistory[0].body,'舊作業說明');
    assert.equal((await t.store()).taskSubs.a2.photos.length,1);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=390));
    await page.setViewportSize({width:1280,height:900});
    await t.seed(()=>{window.__mockDeniedServerCollection='taskSubs'});
    await select('other');await select('homework');
    await h.getByText('無法確認繳交狀態，暫不能催繳。').waitFor();
    assert.equal(await h.getByText(/班已交齊/).count(),0);
    assert.equal(await h.getByRole('button',{name:/提醒未回報/}).count(),0);
    await h.getByRole('button',{name:/檢視/}).click();
    await h.getByText('讀不到繳交紀錄，請關閉後重新檢視。').waitFor();
    await t.seed(()=>{window.__mockDeniedServerCollection=null});
    await select('other');
    const pending=card(admin,'待回報交辦'),submitted=card(admin,'已送出交辦');
    await pending.getByRole('button',{name:'提醒未回報',exact:true}).click();
    await pending.getByText(/上次站內催繳/).waitFor();
    assert.equal(await submitted.getByRole('button',{name:'提醒未回報',exact:true}).count(),0);
    await submitted.getByText('編輯交辦',{exact:true}).click();
    await submitted.getByLabel('修改交辦內容').fill('新說明');
    await submitted.getByLabel('修改截止日期').fill('2026-12-19');
    await submitted.getByRole('button',{name:'儲存修改'}).click();
    await submitted.getByText('新說明',{exact:true}).waitFor();
    const row=(await t.store()).learningAssignments.submitted;
    assert.equal(row.status,'submitted');
    assert.deepEqual(row.report,{performance:'原回報'});
    assert.equal(row.assignmentEditHistory[0].body,'原說明');
    await select('learning');
    await card(admin,'學習交辦').getByText('編輯交辦',{exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=1280));
    await page.setViewportSize({width:390,height:844});
    await t.logout();await t.login('edit_b','teach123');
    assert.equal(await notice.isVisible(),false);
    await t.logout();await t.login('edit_a','teach123');
    await notice.getByText('主管已催繳 2 件，請優先處理。').waitFor();
    await notice.getByRole('button',{name:'查看交辦'}).click();
    await page.getByText('主管催繳：請完成並回報。',{exact:true}).waitFor();
    await page.getByText('主管催繳：請完成未繳交的作業抽查。',{exact:true}).waitFor();
    await page.getByText('新作業說明',{exact:true}).waitFor();
    await t.seed(()=>{window.__store.taskSubs.a2.photos.push({})});
    await t.logout();await t.login('edit_a','teach123');
    await notice.getByText('主管已催繳 1 件，請優先處理。').waitFor();
    await page.setViewportSize({width:1280,height:900});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=1280));
    assert.equal(t.errors.length,0);
    t.log('test OK: text/homework audit, retain submissions, selective reminder, stale progress, 390/1280');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exitCode=1;});
