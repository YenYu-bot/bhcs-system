const assert=require('node:assert/strict');
const {launch}=require('./helpers');

(async()=>{
  const t=await launch();
  try {
    const {page}=t;
    await page.setViewportSize({width:390,height:840});
    await t.setupAdmin();
    await t.addTeacher('合成甲','synthec1');
    await t.addTeacher('合成乙','synthec2');
    const admin=page.locator('#admin-tab-environment');
    const teacher=page.locator('#tab-environment');
    const open=role=>page.locator(role+' .tab').filter({hasText:'教師環境整潔'}).click();
    await open('#adminPage');
    await admin.getByLabel('老師').selectOption('synthec1');
    await admin.getByLabel('負責區域').fill('二樓走廊\n三樓洗手台');
    await admin.getByRole('button',{name:'儲存分工'}).click();
    await admin.getByText('分工已儲存。',{exact:true}).waitFor();
    assert.deepEqual((await t.store()).environmentAssignments.synthec1.areas,['二樓走廊','三樓洗手台']);
    await admin.getByLabel('老師').selectOption('synthec2');
    await admin.getByLabel('負責區域').fill('一樓玄關');
    await admin.getByRole('button',{name:'儲存分工'}).click();
    await admin.getByText('分工已儲存。',{exact:true}).waitFor();

    await t.logout();await t.login('synthec1','teach123');await open('#appPage');
    await teacher.getByLabel('二樓走廊').check();
    assert.equal(await teacher.getByText('一樓玄關',{exact:true}).count(),0);
    await teacher.getByRole('button',{name:'儲存整潔紀錄'}).click();
    await teacher.getByText('已儲存 1／2 個區域。',{exact:true}).waitFor();
    const day=await teacher.getByLabel('日期').inputValue();
    const key='environmentDays/'+day+'/teachers';
    assert.deepEqual((await t.store())[key].synthec1.completed,['二樓走廊']);
    await teacher.getByRole('button',{name:'重新讀取'}).click();
    await teacher.getByText('已儲存 1／2 個區域。',{exact:true}).waitFor();
    assert(await teacher.getByLabel('二樓走廊').isChecked());
    assert(!(await teacher.getByLabel('三樓洗手台').isChecked()));
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false);
    await t.logout();
    assert.equal(await page.locator('#teacherEnvironment').innerText(),'');
    await t.login('synthec2','teach123');await open('#appPage');
    await teacher.getByLabel('一樓玄關').waitFor();
    assert.equal(await teacher.getByText('二樓走廊',{exact:true}).count(),0);
    await t.logout();await t.login('admin','admin123');await open('#adminPage');
    await admin.getByText('2 位老師，1／3 項教師分工已完成。',{exact:true}).waitFor();
    await admin.getByText('二樓走廊：已完成',{exact:true}).waitFor();
    await admin.getByText('一樓玄關：未登記',{exact:true}).waitFor();
    await admin.getByLabel('老師').selectOption('synthec1');
    await admin.getByLabel('負責區域').fill('新區域');
    await admin.getByRole('button',{name:'儲存分工'}).click();
    await admin.getByText('分工已儲存。',{exact:true}).waitFor();
    assert.deepEqual((await t.store())[key].synthec1.areas,['二樓走廊','三樓洗手台']);
    await admin.getByText('分工已調整；此卡保留登記當時的分工。',{exact:true}).waitFor();
    await admin.getByLabel('老師').selectOption('synthec2');
    await admin.getByLabel('負責區域').fill('二樓走廊');
    await admin.getByRole('button',{name:'儲存分工'}).click();
    await admin.getByText('分工已儲存。',{exact:true}).waitFor();
    await admin.getByText('2 位老師，1／3 項教師分工已完成。',{exact:true}).waitFor();
    await admin.getByText('二樓走廊：已完成',{exact:true}).waitFor();
    await admin.getByText('二樓走廊：未登記',{exact:true}).waitFor();

    await admin.getByLabel('查詢日期').fill('2025-01-02');
    await admin.getByText('這天沒有整潔紀錄。',{exact:true}).waitFor();
    t.log('environment-cleaning.test OK');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exit(1);});
