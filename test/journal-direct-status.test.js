const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  for(const width of [390,1280]) {
    const t=await launch({viewport:{width,height:844}}),{page}=t;
    try {
      await t.setupAdmin(); await t.addTeacher('合成老師','journal_test');
      await t.seed(()=>{
        window.__store.classes={a:{name:'合成班',teacherId:'journal_test',students:['甲同學','乙同學','全名很長的合成丙同學']}};
      });
      await t.logout(); await t.login('journal_test','teach123');
      await page.selectOption('#journalClassSelect','a');
      const att=page.getByRole('combobox',{name:'甲同學：出勤',exact:true});
      const hw=page.getByRole('combobox',{name:'甲同學：作業繳交',exact:true});
      assert.equal(await att.inputValue(),'present');
      await att.focus();
      await att.press('ArrowDown');
      assert.equal(await att.inputValue(),'late');
      assert.equal(await att.evaluate(x=>document.activeElement===x),true);
      await att.selectOption('absent');
      assert.equal(await att.inputValue(),'absent');
      assert.equal(await page.getByRole('combobox',{name:'乙同學：出勤',exact:true}).inputValue(),'present');
      await hw.selectOption('missing');
      await att.selectOption('leave');
      assert.equal(await hw.isDisabled(),true);
      assert.equal(await hw.locator('option:checked').textContent(),'請假，不適用');
      await att.selectOption('present');
      assert.equal(await hw.isEnabled(),true);
      assert.equal(await hw.inputValue(),'missing','local previous input preserved when cancelling leave');
      const s=await t.store();
      assert.equal(Object.keys(s.entries||{}).length,0);
      assert.equal(Object.keys(s.homeworkFollowups||{}).length,0);
      for (const id of ['attendanceGrid','homeworkGrid']) assert.equal(await page.locator('#'+id).evaluate(x=>x.scrollWidth<=x.clientWidth+1),true);
      t.log(width+'px: direct status test OK');
    } finally { await t.finish(); }
  }
})().catch(e=>{console.error(e);process.exit(1);});
