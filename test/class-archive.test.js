const assert=require('node:assert/strict');
const {launch}=require('./helpers');

(async()=>{
  const width=process.env.MOBILE==='0'?1280:390;
  const t=await launch({viewport:{width,height:850}}),{page}=t;
  try{
    await page.clock.setFixedTime(new Date('2026-12-15T08:00:00Z'));
    await t.setupAdmin();
    await t.addTeacher('合成老師','archive_teacher');
    await t.seed(()=>{
      window.__store.classes={sample:{teacherId:'archive_teacher',name:'合成班級',students:['合成生']}};
      window.__store.entries={old:{teacherId:'archive_teacher',teacherName:'合成老師',classId:'sample',className:'合成班級',
        date:'2026-12-14',weekday:'一',students:['合成生'],attendance:{合成生:'present'},notes:'合成歷史仍在'}};
    });
    const before=(await t.store()).entries.old;
    await t.logout();await t.login('archive_teacher','teach123');
    await page.locator('#journalClassSelect').selectOption('sample');
    await page.locator('#teacherClassroomDuty').getByRole('checkbox',{name:'合成生',exact:true}).check();
    await page.locator('#fNotes').fill('未封存的班級正常儲存');
    await page.getByRole('button',{name:'儲存日誌至雲端'}).click();
    await page.locator('#toast').getByText('☁️ 已儲存至雲端！',{exact:true}).waitFor();
    assert.equal((await t.store()).entries['daily_2026-12-15_sample'].notes,'未封存的班級正常儲存');
    await t.revealTeacherMore();
    await page.locator('#appPage .tab').filter({hasText:'班級管理'}).click();
    const list=page.locator('#classList');
    await list.getByText('停用請洽主管封存',{exact:true}).waitFor();
    assert.equal(await list.locator('[onclick*="deleteClass"],[data-journal-click="deleteClass"]').count(),0);
    await list.getByRole('button',{name:'編輯'}).click();
    await page.locator('#className').waitFor();
    assert.equal(await page.locator('#className').inputValue(),'合成班級');
    await page.evaluate(()=>window.closeClassModal());
    await t.logout();await t.login('admin','admin123');
    await page.locator('#adminPage .tab').filter({hasText:'升班管理'}).click();
    const manage=page.locator('#promoteClassList');
    await manage.getByRole('button',{name:'封存'}).click();
    await manage.getByText('已封存',{exact:true}).waitFor();
    assert.equal((await t.store()).classes.sample.archived,true);
    assert.deepEqual((await t.store()).entries.old,before);
    await t.logout();await t.login('archive_teacher','teach123');
    assert.equal(await page.locator('#journalClassSelect option[value="sample"]').count(),0);
    await t.revealTeacherMore();
    await page.locator('#appPage .tab').filter({hasText:'歷史記錄'}).click();
    const history=page.locator('#historyList .entry-card').filter({hasText:'2026-12-14'});
    await history.locator('.entry-header').click();
    await history.getByText('合成歷史仍在',{exact:true}).waitFor();
    await t.logout();await t.login('admin','admin123');
    await page.locator('#adminPage .tab').filter({hasText:'升班管理'}).click();
    await manage.getByRole('button',{name:'解封'}).click();
    await manage.getByRole('button',{name:'封存'}).waitFor();
    assert.equal((await t.store()).classes.sample.archived,false);
    assert.deepEqual((await t.store()).entries.old,before);
    await t.logout();await t.login('archive_teacher','teach123');
    await page.locator('#journalClassSelect option[value="sample"]').waitFor({state:'attached'});
    assert.deepEqual(t.errors,[]);
    t.log('test OK: teachers see archive guidance; admin archive/unarchive preserves class and teacher history at '+width+'px');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exitCode=1;});
