// Synthetic browser entry-point checks. No production staff, pupils or photos.
const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  const width=Number(process.env.HOMEWORK_VIEWPORT)||390;
  const t=await launch({viewport:{width,height:850}}), {page}=t;
  try {
    await page.clock.setFixedTime(new Date('2026-12-31T16:05:00Z')); // 2027-01-01 Taipei
    await t.setupAdmin();
    await t.addTeacher('合成老師甲','homework_a');
    await t.addTeacher('合成老師乙','homework_b');
    await t.seed(()=>{
      window.__store.classes={
        class_hw_1:{name:'合成英文班',teacherId:'homework_a',students:['合成生甲','合成生乙']},
        class_hw_2:{name:'合成數學班',teacherId:'homework_b',students:['不相干學生']},
        class_hw_archived:{name:'合成封存班',teacherId:'homework_b',students:['封存學生'],archived:true}
      };
      window.__store.homeworkFollowups={
        unrelated:{classId:'class_hw_2',student:'不相干學生',date:'2026-12-31',action:'test',status:'pending'},
        archived:{classId:'class_hw_archived',student:'封存學生',date:'2026-12-15',action:'test',status:'pending'}
      };
    });
    await t.logout();await t.login('homework_a','teach123');
    const ui=page.locator('#teacherHomeworkFollowup'), date=page.locator('#fDate');
    await page.locator('#journalClassSelect').selectOption('class_hw_1');
    const grid=page.locator('#homeworkGrid');
    const chip=name=>grid.getByRole('combobox',{name:name+'：作業繳交',exact:true});
    const actions=name=>grid.getByLabel(name+'：留班處理方式',{exact:true});
    const enroll=async(name,act)=>{
      if(!await actions(name).isVisible())await chip(name).selectOption('partial');
      const row=actions(name).locator('../..');
      await actions(name).selectOption(act);
      await row.getByRole('button',{name:'登記未繳交'}).click();
    };
    await date.fill('2026-12-31');
    await ui.getByText('目前沒有待補交作業。').waitFor();
    assert.equal(await ui.getByLabel('學生',{exact:true}).count(),0,'no second student picker');
    assert.equal(await grid.getByRole('combobox',{name:/留班處理方式/}).count(),0,'completed students need no action');
    assert.equal(await page.getByText('作業繳交與補交',{exact:false}).count(),1);
    await chip('合成生甲').selectOption('partial');
    assert.equal(await actions('合成生乙').count(),0);
    assert.equal(await grid.getByRole('button',{name:'登記未繳交'}).isEnabled(),false);
    await actions('合成生甲').selectOption('copy');
    await chip('合成生乙').selectOption('partial');
    assert.equal(await actions('合成生甲').inputValue(),'copy','another student must not reset this selection');
    await chip('合成生乙').selectOption('missing'); // also support 未完成／沒帶
    assert.equal(await actions('合成生乙').isVisible(),true);
    assert.equal(await grid.evaluate(x=>x.scrollWidth<=x.clientWidth+1),true);
    await enroll('合成生甲','copy');
    await ui.getByText('已登記欠交作業。',{exact:true}).waitFor();
    let store=await t.store();
    const id=Object.keys(store.homeworkFollowups).find(id=>!['unrelated','archived'].includes(id));
    assert.match(id,/^[a-f0-9]{64}$/);
    assert.equal(store.homeworkFollowups[id].date,'2026-12-31');
    assert.equal(store.homeworkFollowups[id].createdBy,'homework_a');
    assert.equal(store.homeworkFollowups[id].status,'pending');
    assert.equal(store.homeworkFollowups[id].action,'copy');
    await grid.getByText('留班罰寫 · 已登記，待補交',{exact:true}).waitFor();
    await chip('合成生甲').selectOption('good');
    assert.equal(await actions('合成生甲').count(),0,'existing follow-up persists when journal status is corrected');

    assert.equal(Object.keys((await t.store()).homeworkFollowups).length,3);
    assert.equal((await t.store()).homeworkFollowups[id].action,'copy');
    await date.fill('2027-01-01');
    await ui.getByText('2026-12-31 · 留班罰寫').waitFor();
    assert.equal(await grid.getByText('留班罰寫 · 已登記，待補交',{exact:true}).count(),0,'previous date should only show in history list');
    await enroll('合成生乙','test');
    await ui.getByText('2027-01-01 · 留班寫考卷').waitFor();
    assert.equal(await ui.getByText('不相干學生',{exact:true}).count(),0);
    const item=ui.locator('article').filter({has:page.getByRole('heading',{name:'合成生甲'})});
    assert.equal(await item.getByText('已補交？上傳照片結案').count(),0);
    await item.getByText('安排留班',{exact:true}).click();
    await item.getByLabel('留班日期',{exact:true}).fill('2026-12-31');
    await item.getByLabel('留班時間（台灣時間）').fill('23:53');
    await item.getByRole('button',{name:'儲存留班安排'}).click();
    await item.getByText('2026-12-31 23:53 · 待家長確認',{exact:true}).waitFor();
    assert.equal(await item.getByText('已補交？上傳照片結案').count(),0);
    await item.getByText('修改留班安排',{exact:true}).click();
    await item.getByRole('checkbox',{name:'已與家長確認'}).check();
    await item.getByRole('button',{name:'儲存留班安排'}).click();
    await item.getByText('2026-12-31 23:53 · 已與家長確認',{exact:true}).waitFor();
    await item.getByText('修改留班安排',{exact:true}).click();
    await item.getByLabel('留班時間（台灣時間）').fill('23:54');
    assert.equal(await item.getByRole('checkbox',{name:'已與家長確認'}).isEnabled(),false);
    assert.equal(await item.getByRole('checkbox',{name:'已與家長確認'}).isChecked(),false);
    await item.getByRole('button',{name:'儲存留班安排'}).click();
    await item.getByText('2026-12-31 23:54 · 待家長確認',{exact:true}).waitFor();
    await item.getByText('修改留班安排',{exact:true}).click();
    await item.getByRole('checkbox',{name:'已與家長確認'}).check();
    await item.getByRole('button',{name:'儲存留班安排'}).click();
    await item.getByText('2026-12-31 23:54 · 已與家長確認',{exact:true}).waitFor();
    await item.getByText('已補交？上傳照片結案').click();
    assert.equal(await item.evaluate(x=>x.scrollWidth<=x.clientWidth+1),true);
    const save=item.getByRole('button',{name:'上傳照片並結案'});
    const upload=item.getByLabel('選擇作業照片');
    assert.equal(await save.isEnabled(),false);
    await upload.setInputFiles({name:'bad.png',mimeType:'image/png',buffer:Buffer.from('not a photo')});
    await save.click();
    await item.getByText('讀不到照片。請改用 JPG 或 PNG 重拍、上傳。').waitFor();
    assert.equal((await t.store()).homeworkFollowups[id].status,'pending');
    const photo=await page.evaluate(()=>{
      const c=document.createElement('canvas');c.width=96;c.height=60;
      const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,96,60);x.fillStyle='#111';x.fillText('SYNTHETIC',9,20);
      return c.toDataURL('image/png').split(',')[1];
    });
    await upload.setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(photo,'base64')});
    await save.click();
    await ui.getByText('照片已上傳，這筆作業已結案。',{exact:true}).waitFor();
    await ui.getByRole('heading',{name:'尚未補交（1 筆）'}).waitFor();
    store=await t.store();
    assert.equal(store.homeworkFollowups[id].status,'closed');
    assert.equal(store.homeworkFollowups[id].closedDate,'2027-01-01');
    assert.equal(store.homeworkFollowups[id].closedBy,'homework_a');
    assert.equal(store.homeworkFollowups[id].image,undefined);
    const proof=store['homeworkFollowups/'+id+'/evidence'].work;
    assert.deepEqual(Object.keys(proof),['image']);
    assert.match(proof.image,/^data:image\/jpeg;base64,/);
    assert.ok(proof.image.length<=250000);
    await ui.getByText('所選日期的已補交紀錄（1 筆）').click();
    await ui.getByRole('button',{name:'查看作業照片'}).click();
    await ui.getByRole('img',{name:'補交的作業照片'}).waitFor();
    assert.equal(await ui.evaluate(x=>x.getBoundingClientRect().right<=window.innerWidth),true);
    const openFix=async(root,name)=>{
      const card=root.locator('article').filter({has:page.getByRole('heading',{name,exact:true})}).filter({hasText:'更正／作廢誤登'});
      await card.getByText('更正／作廢誤登',{exact:true}).click();
      return card;
    };
    const bFix=await openFix(ui,'合成生乙');
    assert.equal(await bFix.getByRole('button',{name:'確認更正／作廢'}).isEnabled(),false);
    await bFix.getByLabel('處理選項').selectOption('replace');
    await bFix.getByLabel('更正原因').selectOption('wrongAction');
    assert.equal(await bFix.getByRole('button',{name:'確認更正／作廢'}).isEnabled(),false);
    await bFix.getByLabel('正確留班方式').selectOption('copy');
    await bFix.getByRole('button',{name:'確認更正／作廢'}).click();
    await ui.getByText('已更正，舊紀錄已作廢。',{exact:true}).waitFor();
    await ui.getByText('2027-01-01 · 留班罰寫',{exact:true}).waitFor();
    const bVersions=Object.values((await t.store()).homeworkFollowups).filter(x=>x.student==='合成生乙');
    assert.equal(bVersions.length,2);
    assert.equal(bVersions.find(x=>x.status==='voided').voidedBy,'homework_a');
    assert.equal(bVersions.find(x=>x.status==='voided').action,'test');
    assert.equal(bVersions.find(x=>x.status==='pending').action,'copy');
    await t.logout();await t.login('homework_b','teach123');
    await page.locator('#journalClassSelect').selectOption('class_hw_2');
    assert.equal(await grid.getByRole('button',{name:/合成生/}).count(),0);
    await ui.getByRole('heading',{name:'不相干學生'}).waitFor();
    assert.equal(await ui.getByRole('heading',{name:/合成生/}).count(),0);
    await t.logout();await t.login('admin','admin123');
    await page.getByRole('navigation',{name:'主管功能'}).getByRole('button',{name:'未繳交作業',exact:true}).click();
    const manager=page.locator('#adminHomeworkFollowup');
    await manager.getByRole('heading',{name:'尚未補交（3 筆）'}).waitFor();
    assert.equal(await page.locator('#adminHomeworkClass').inputValue(),'');
    assert.equal(await page.locator('#adminHomeworkDate').isVisible(),false);
    assert.equal(await manager.getByRole('heading',{name:'合成生甲',exact:true}).count(),0);
    await manager.getByRole('heading',{name:'合成英文班｜1 筆',exact:true}).waitFor();
    await manager.getByRole('heading',{name:'合成數學班｜1 筆',exact:true}).waitFor();
    await manager.getByRole('heading',{name:'合成封存班（已封存）｜1 筆',exact:true}).waitFor();
    const allArchived=manager.locator('article').filter({has:page.getByRole('heading',{name:'封存學生',exact:true})});
    assert.equal(await allArchived.getByText('已補交？上傳照片結案').count(),0);
    const allFix=await openFix(manager,'不相干學生');
    await allFix.getByLabel('更正原因').selectOption('duplicate');
    await allFix.getByRole('button',{name:'確認更正／作廢'}).click();
    await manager.getByRole('heading',{name:'尚未補交（2 筆）'}).waitFor();
    await page.locator('#adminHomeworkClass').selectOption('class_hw_1');
    assert.equal(await page.locator('#adminHomeworkDate').isVisible(),true);
    assert.equal(await manager.getByRole('heading',{name:'封存學生',exact:true}).count(),0);
    await manager.getByRole('heading',{name:'合成生乙'}).waitFor();
    assert.equal(await manager.getByRole('button',{name:'登記未繳交'}).count(),0);
    await manager.getByText('所選日期的已補交紀錄（1 筆）').click();
    await manager.getByRole('button',{name:'查看作業照片'}).click();
    await manager.getByRole('img',{name:'補交的作業照片'}).waitFor();
    const managerFix=await openFix(manager,'合成生乙');
    await managerFix.getByLabel('更正原因').selectOption('duplicate');
    await managerFix.getByRole('button',{name:'確認更正／作廢'}).click();
    await manager.getByText('已作廢，不會再通報。',{exact:true}).waitFor();
    await manager.getByRole('heading',{name:'尚未補交（0 筆）'}).waitFor();
    assert.equal(Object.values((await t.store()).homeworkFollowups).find(x=>x.voidedBy==='admin'&&x.student==='合成生乙').status,'voided');
    await page.locator('#adminHomeworkClass').selectOption('');
    await manager.getByRole('heading',{name:'尚未補交（1 筆）'}).waitFor();
    await manager.getByRole('heading',{name:'封存學生',exact:true}).waitFor();
    await t.logout();await t.login('homework_a','teach123');
    await page.locator('#journalClassSelect').selectOption('class_hw_1');
    await enroll('合成生乙','test');
    await ui.getByText('已登記欠交作業。',{exact:true}).waitFor();
    assert.equal(Object.values((await t.store()).homeworkFollowups).filter(x=>x.student==='合成生乙'&&x.status==='pending').length,1);
    t.log('homework-followup.test OK');
  } finally {await t.finish();}
})().catch(e=>{console.error(e);process.exit(1);});
