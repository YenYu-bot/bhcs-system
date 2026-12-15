const assert = require('node:assert/strict');
const {launch} = require('./helpers');

(async () => {
  for (const width of [390,1280]) {
    const t=await launch({viewport:{width,height:844}});
    const {page}=t;
    try {
      await t.setupAdmin();
      await t.seed(()=>{window.__store.entries={sample:{date:'2026-12-15',classId:'fake',notes:'合成日誌'}};});
      await page.click('text=⚙️ 帳號管理');
      const panel=page.locator('#resetPanel');
      await panel.getByText('尚無封存記錄').waitFor();
      await panel.locator('#archiveName').fill('合成封存');
      await panel.locator('input[value=entries]').check();
      await panel.getByRole('button',{name:'只封存不清空'}).click();
      await panel.getByText('合成封存',{exact:true}).waitFor();
      const after=await t.store(), archive=Object.values(after.archives)[0];
      assert.equal(archive.cleared,false);
      assert.deepEqual(archive.counts,{entries:1});
      assert.equal(after.entries.sample.notes,'合成日誌');
      const [download]=await Promise.all([page.waitForEvent('download'),panel.getByRole('button',{name:'下載'}).click()]);
      const fs=require('node:fs');
      const payload=JSON.parse(fs.readFileSync(await download.path(),'utf8'));
      assert.equal(payload.collections.entries[0]._id,'sample');
      assert.equal(payload.collections.entries[0].notes,'合成日誌');
      t.setPrompts(['不要還原']);
      await panel.getByRole('button',{name:'還原'}).click();
      await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('已取消'));
      assert.deepEqual((await t.store()).entries,after.entries);
      assert.equal(Object.values((await t.store()).archives)[0].restoredAt,undefined);
      console.log(width+'px 封存面板、保留原件、下載及取消還原通過');
    } finally {await t.finish();}
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
