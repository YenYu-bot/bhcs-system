const assert=require('node:assert/strict');
const {launch}=require('./helpers');

(async()=>{
  const t=await launch({viewport:{width:390,height:840}});
  try {
    const {page}=t;
    const first='2026-12-31', second='2027-01-01', due='2027-01-04', overdue='2027-01-05';
    const schoolNoon=iso=>new Date(iso+'T04:00:00Z');
    await page.clock.setFixedTime(schoolNoon('2026-12-07'));
    await t.setupAdmin();
    await t.addTeacher('合成甲','synthec1');
    await t.addTeacher('合成乙','synthec2');
    await t.addTeacher('無指定分工','synthec3');
    const exempt=['bhcst0001','bhcst0011','bhcst0012','bhcst0013'];
    for(const id of exempt)await t.addTeacher('免清掃 '+id,id);
    await page.clock.setFixedTime(schoolNoon(first));
    const admin=page.locator('#adminEnvironmentPanel');
    const teacher=page.locator('#teacherEnvironment');
    const openAdmin=async()=>{await page.locator('#adminTab0').click();await admin.locator(':scope>summary').click();await admin.getByText('設定清潔分工',{exact:true}).click();};
    const assign=async(id,text)=>{
      await admin.getByLabel('老師').selectOption(id);
      await admin.getByLabel('負責區域').fill(text);
      await admin.getByRole('button',{name:'儲存分工'}).click();
      await admin.getByText('分工已儲存。',{exact:true}).waitFor();
    };
    const complete=teacher.getByRole('button',{name:'已經完成清掃',exact:true});
    const recordCompletion=async()=>{
      const before=t.dialogs.length;
      await complete.click();
      await teacher.getByText('今天已完成，下次提醒：',{exact:false}).waitFor();
      assert.deepEqual(t.dialogs.slice(before),['alert:主任會檢查唷！']);
    };
    await openAdmin();
    await assign('synthec1','二樓走廊\n三樓洗手台');
    await assign('synthec2','一樓玄關');
    const nudge=admin.locator('.ec-person',{has:page.getByRole('heading',{name:'合成甲',exact:true})}).getByRole('button',{name:'提醒打掃'});
    await nudge.click();
    await admin.getByText('已設定站內提醒。',{exact:true}).waitFor();
    assert.equal(await nudge.isDisabled(),true);
    assert.equal((await t.store())['environmentDays/'+first+'/teachers']?.synthec1,undefined);
    assert.deepEqual((await t.store()).environmentAssignments.synthec1.areas,['二樓走廊','三樓洗手台']);

    await t.logout();await t.login('synthec1','teach123');
    await teacher.getByText('已超過 2 個工作日未登記清掃，今天務必完成打掃工作！',{exact:true}).waitFor();
    assert.equal(await teacher.locator('.ec-card[data-state=overdue]').count(),1);
    assert.equal(await page.locator('#appPage .tab').filter({hasText:'教師環境整潔'}).count(),0);
    assert.equal(await teacher.getByText('一樓玄關',{exact:true}).count(),0);
    await teacher.getByRole('heading',{name:'請記得打掃負責的環境區域'}).waitFor();
    const dialogsBefore=t.dialogs.length;
    await teacher.getByRole('button',{name:'還沒完成'}).click();
    await teacher.getByText('已超過 2 個工作日未登記清掃，今天務必完成打掃工作！',{exact:true}).waitFor();
    assert.equal(t.dialogs.length,dialogsBefore);
    assert.equal((await t.store())['environmentDays/'+first+'/teachers']?.synthec1,undefined);
    await teacher.getByText(/主管提醒：請在今天完成打掃/).waitFor();
    await recordCompletion();
    assert.equal(await teacher.getByText(/主管提醒：請在今天完成打掃/).count(),0);
    await teacher.getByText('今天已完成，下次提醒：2027-01-04。',{exact:true}).waitFor();
    const key='environmentDays/'+first+'/teachers';
    const snapshot=(await t.store())[key].synthec1;
    assert.deepEqual(snapshot.completed,['二樓走廊','三樓洗手台']);
    assert.equal(await teacher.getByRole('button',{name:'已經完成清掃'}).count(),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false);
    await t.logout();
    assert.equal(await teacher.innerText(),'');
    await t.login('synthec2','teach123');
    assert.equal(await teacher.getByText(/主管提醒：請在今天完成打掃/).count(),0);
    await teacher.getByText('一樓玄關',{exact:true}).waitFor();
    assert.equal(await teacher.getByText('二樓走廊',{exact:true}).count(),0);
    await t.logout();
    for(const id of exempt){
      await t.login(id,'teach123');
      assert.equal(await teacher.innerText(),'');
      await t.logout();
    }
    await t.login('synthec3','teach123');
    await teacher.getByRole('heading',{name:'請記得打掃負責的環境區域'}).waitFor();
    await teacher.getByRole('button',{name:'還沒完成'}).click();
    await teacher.getByText('已超過 2 個工作日未登記清掃，今天務必完成打掃工作！',{exact:true}).waitFor();
    assert.equal((await t.store())[key]?.synthec3,undefined);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false);
    await recordCompletion();
    assert.deepEqual((await t.store())[key].synthec3.completed,[]);
    await t.logout();

    await page.clock.setFixedTime(schoolNoon(second));
    await t.login('synthec1','teach123');
    await teacher.getByText('尚未到期，下次提醒：2027-01-04。',{exact:true}).waitFor();
    assert.equal((await t.store())['environmentDays/'+second+'/teachers']?.synthec1,undefined);
    await t.logout();
    await t.login('synthec3','teach123');
    await teacher.getByText('尚未到期，下次提醒：2027-01-04。',{exact:true}).waitFor();
    await t.logout();
    await t.login('admin','admin123');
    await openAdmin();
    await admin.getByText('今日完成 0 位、未到期 2 位、待打掃或待確認 0 位、逾期 1 位。',{exact:true}).waitFor();
    await admin.locator('.ec-person[data-state=overdue]').getByText('合成乙',{exact:true}).waitFor();
    await admin.getByLabel('查詢日期').fill(first);
    await admin.getByText('2 位老師已登記，2／2 項教師分工已完成。',{exact:true}).waitFor();
    assert.equal(await admin.getByRole('button',{name:'提醒打掃'}).count(),0);
    await t.logout();

    for(const weekend of ['2027-01-02','2027-01-03']){
      await page.clock.setFixedTime(schoolNoon(weekend));
      await t.login('synthec1','teach123');
      await teacher.getByText('週六、週日不計入清掃期限',{exact:false}).waitFor();
      assert.equal(await teacher.locator('.ec-card[data-state=overdue]').count(),0);
      await teacher.getByRole('button',{name:'還沒完成'}).click();
      assert.equal((await t.store())['environmentDays/'+weekend+'/teachers']?.synthec1,undefined);
      await t.logout();
    }
    await page.clock.setFixedTime(schoolNoon(due));
    await t.login('synthec1','teach123');
    await teacher.getByText('今天需要清掃',{exact:false}).waitFor();
    assert.equal(await teacher.locator('.ec-card[data-state=overdue]').count(),0);
    await teacher.getByRole('button',{name:'還沒完成'}).click();
    await teacher.getByText('至少每兩天要打掃一次唷！週六、週日不計。',{exact:true}).waitFor();
    await recordCompletion();
    await teacher.getByText('今天已完成，下次提醒：2027-01-06。',{exact:true}).waitFor();
    assert.deepEqual((await t.store())[key].synthec1,snapshot);
    await t.logout();
    await t.login('admin','admin123');
    await openAdmin();
    await assign('synthec1','新區域');
    await admin.getByText('分工已調整；此卡保留登記當時的分工。',{exact:true}).waitFor();
    await t.logout();await t.login('synthec1','teach123');
    await teacher.getByText('主管已調整區域',{exact:false}).waitFor();
    assert.equal(await teacher.getByRole('button',{name:'已經完成清掃'}).count(),0);
    assert.deepEqual((await t.store())['environmentDays/'+due+'/teachers'].synthec1.areas,['二樓走廊','三樓洗手台']);
    await t.logout();
    await page.clock.setFixedTime(schoolNoon(overdue));
    await t.login('synthec3','teach123');
    await teacher.getByText('已超過 2 個工作日未登記清掃，今天務必完成打掃工作！',{exact:true}).waitFor();
    assert.equal(await teacher.locator('.ec-card[data-state=overdue]').count(),1);
    await recordCompletion();
    assert.equal(await teacher.locator('.ec-card[data-state=overdue]').count(),0);
    t.log('environment-cleaning.test OK');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exit(1);});
