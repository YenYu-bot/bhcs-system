const assert = require('node:assert/strict');
const {launch} = require('./helpers');
(async ()=>{
  for (const width of [390,1280]) {
    const t=await launch({viewport:{width,height:844}}); const {page}=t;
    try {
      const s=await page.evaluate(()=>{
        const color=getComputedStyle(document.documentElement).getPropertyValue('--muted').trim();
        const pick=sel=>getComputedStyle(document.querySelector(sel)).fontSize;
        return {color,label:pick('#appPage .field-label'),input:pick('#appPage input.field-input')};
      });
      assert.equal(s.color,'rgba(230,237,243,.72)');
      assert.equal(s.label,width===390?'13px':'11px');
      assert.equal(s.input,width===390?'16px':'14px');
      await t.setupAdmin(); await t.addTeacher('合成老師','bhcst0088'); await t.logout(); await t.login('bhcst0088','teach123');
      assert.equal(await page.locator('#appPage').isVisible(),true);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
      t.log(width+'px: teacher readability test OK');
    } finally {await t.finish();}
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
