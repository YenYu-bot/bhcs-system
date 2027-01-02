// 教室日誌顯示已核准的請假：老師看得到誰請假，主任可以帶出代課設定；沒同步時不顯示
const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  const t=await launch({viewport:{width:390,height:850}}),{page}=t;
  const noon=d=>new Date(d+'T04:00:00Z');
  try{
    await page.clock.setFixedTime(noon('2027-01-07'));
    await t.setupAdmin();await t.addTeacher('合成甲','sl_a');await t.addTeacher('合成乙','sl_b');
    await page.locator('#adminTab0').click();
    assert.equal(await page.locator('#adminStaffLeave').innerText(),'','nothing is shown before the first sync');
    await t.seed(()=>{
      window.__store.classes={c1:{name:'合成數學班',teacherId:'sl_a',students:['甲'],members:[],memberIds:[]},c2:{name:'合成英文班',teacherId:'sl_a',students:['甲'],members:[],memberIds:[]}};
      window.__store.scheduleSets={s:{name:'合成課表',classDays:{c1:['五'],c2:['一']}}};
      window.__store.scheduleConfig={staffLeave:{syncedAt:Date.now(),items:[
        {date:'2027-01-08',teacherId:'sl_a',name:'合成甲',start:'',end:'',deputy:'合成乙'},{date:'2027-01-07',teacherId:'sl_b',name:'合成乙',start:'13:00',end:'15:00',deputy:''},
        {date:'2027-01-01',teacherId:'sl_b',name:'過去的假',start:'',end:'',deputy:''},{date:'bad',name:'壞資料'}]}};
    });
    await page.click('#adminPage >> text=🔄 更新');
    const panel=page.locator('#adminStaffLeave');
    await panel.getByText('整天 · 代理：合成乙',{exact:true}).waitFor();
    assert.deepEqual(await panel.locator('.at-name').allTextContents(),['合成乙','合成甲']);
    assert.equal(await panel.getByRole('button',{name:'設定 合成英文班 代課'}).count(),0,'only classes that meet that day');
    await panel.getByRole('button',{name:'設定 合成數學班 代課'}).click();
    await page.locator('#memberPanel').waitFor();
    assert.equal(await page.locator('#memberTeacherSel').inputValue(),'sl_b');
    assert.equal(await page.locator('#memberTypeSel').inputValue(),'sub');
    assert.equal(await page.locator('#memberFrom').inputValue(),'2027-01-08');assert.equal(await page.locator('#memberTo').inputValue(),'2027-01-08');
    assert.deepEqual((await t.store()).classes.c1.members,[],'nothing changes until the supervisor confirms');
    await page.locator('#memberPanel').getByRole('button',{name:/加入/}).click();
    await page.getByText('💾 已更新協作老師').waitFor();
    await page.locator('#adminTab0').click();
    await panel.getByText('合成數學班：合成乙 代課',{exact:true}).waitFor();
    await t.logout();await t.login('sl_b','teach123');
    const mine=page.locator('#teacherStaffLeave');
    await mine.getByText('13:00 到 15:00',{exact:true}).waitFor();
    assert.equal(await mine.getByRole('button').count(),0);
    assert.doesNotMatch(await mine.innerText(),/過去的假|壞資料/);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=390));
    // 隔天：甲請整天假，不催掃
    await t.logout();await page.clock.setFixedTime(noon('2027-01-08'));await t.login('sl_a','teach123');
    await page.locator('#teacherEnvironment').getByText('你今天請假，不計入清掃期限。',{exact:true}).waitFor();
    assert.equal(t.errors.length,0);
    t.log('test OK: approved leave is visible without type or reason, substitute form is prefilled, cleaning skips leave');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exitCode=1;});
