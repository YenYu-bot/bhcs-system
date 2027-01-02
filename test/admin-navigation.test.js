const assert = require('node:assert/strict');
const { launch } = require('./helpers');

const sections = {
  '每天要看': ['overview','entries','filing','duty','quiz','homework'],
  '學生': ['student','alerts','classreport','contacts'],
  '管理': ['schedule','closures','tasks','promote','accounts','stats','rules']
};
async function check(width) {
  const t = await launch({viewport:{width,height:844}});
  const {page} = t;
  try {
    page.setDefaultTimeout(6000);
    await t.setupAdmin();
    const nav = page.getByRole('navigation',{name:'主管功能'});
    const tab = key => nav.locator('[aria-controls="admin-tab-'+key+'"]');
    async function selected(key) {
      assert.equal(await nav.locator('.tab.active[aria-current=page]').count(),1);
      assert.equal(await tab(key).getAttribute('aria-current'),'page');
      const visible = await page.locator('#adminPage [id^=admin-tab-]:visible').evaluateAll(nodes=>nodes.map(n=>n.id));
      assert.deepEqual(visible,['admin-tab-'+key]);
    }
    await selected('overview');
    assert.equal(await nav.locator('.tab').count(),17);
    for (const [group, keys] of Object.entries(sections)) {
      const groupNav = nav.getByRole('group',{name:group,exact:true});
      assert.deepEqual(await groupNav.locator('.tab').evaluateAll(ns=>ns.map(n=>n.getAttribute('aria-controls'))),
        keys.map(k=>'admin-tab-'+k));
      for (const key of keys) {
        const button = tab(key);
        const box = await button.boundingBox();
        assert.ok(box && box.x >= 0 && box.x+box.width <= width+1 && box.height >= 44, key+' fits');
        await button.click();
        await selected(key);
      }
    }
    await page.evaluate(()=>window.adminSwitchTab('entries'));
    await selected('entries');
    await tab('overview').click();
    await page.evaluate(()=>{
      const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei'}).format(new Date());
      const S=window.__store;
      S.ctStudents={s:{name:'合成甲',phones:[],sourceClasses:['測試班'],teacherIds:['t1'],active:true}};
      const contact={studentId:'s',studentName:'合成甲',teacherId:'t1',teacherName:'測試老師',date,method:'phone',flagResolvedAt:null};
      S.contacts={a:{...contact,flag:true,content:'合成需關注'},b:{...contact,flag:false,content:'合成一般紀錄'}};
      document.getElementById('adminAssignmentType').value='other';
    });
    await page.locator('#adminPage > .header').getByText('更新').click();
    const flag = nav.getByRole('button',{name:/待處理電訪/});
    await flag.waitFor();
    const fold = await page.locator('#adminTodo .at-chip').first().boundingBox();
    assert.ok(fold && fold.y+fold.height < 844,'overview task in first screen');
    assert.ok(await nav.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    t.log(width+'px: first overview item bottom '+Math.round(fold.y+fold.height)+'px, nav height '+Math.round((await nav.boundingBox()).height)+'px');
    async function flagged(){
      await selected('contacts');
      await page.locator('#ct-sec-records').waitFor();
      assert.ok(await page.locator('#ctRecFlagOnly').isChecked());
      const output=await page.locator('#ctRecordsOut').textContent();
      assert.match(output,/合成需關注/);
      assert.doesNotMatch(output,/合成一般紀錄/);
    }
    await flag.focus();
    await page.keyboard.press('Enter');
    await flagged();
    for (const [key,destination,label] of [
      ['contacts','contacts','到未填回報'],
      ['closures','closures','到停課管理'],
      ['homework','homework','到未繳交作業'],
      ['tasks','tasks','到任務派遣審核'],
      ['flags','contacts','到電訪紀錄']
    ]) {
      await tab('overview').click();
      const card=page.locator('#adminTodo details[data-key="'+key+'"]');
      await card.getByRole('button',{name:label+' →',includeHidden:true}).waitFor({state:'attached'});
      if (!await card.evaluate(d=>d.open)) await card.locator('summary').click();
      await card.getByRole('button',{name:label+' →'}).click();
      await selected(destination);
      if (key==='contacts') await page.locator('#ct-sec-missing').waitFor();
      if (key==='tasks') assert.equal(await page.locator('#adminAssignmentType').inputValue(),'homework');
      if (key==='flags') await flagged();
    }
    await t.logout();
    await t.login('admin','admin123');
    await selected('overview');
    t.log('admin-navigation.test OK: 17 destinations, 5 overview links, flag keyboard and login reset '+width);
  } finally { await t.finish(); }
}
(async()=>{await check(390);await check(1280);})().catch(e=>{console.error(e);process.exitCode=1;});
