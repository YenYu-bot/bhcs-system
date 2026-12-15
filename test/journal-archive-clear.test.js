const assert = require('node:assert/strict');
const {launch} = require('./helpers');
(async () => {
  for (const width of [390,1280]) {
    const t=await launch({viewport:{width,height:844}}); const {page}=t;
    try {
      await t.setupAdmin();
      await t.seed(()=>{
        window.__store.entries={a:{notes:'舊版本',date:'2026-12-15'},b:{notes:'另一份',date:'2026-12-15'}};
      });
      await page.click('text=⚙️ 帳號管理');
      const panel=page.locator('#resetPanel');
      const activate=async()=>{
        await panel.locator('#archiveName').fill('合成清空');
        await panel.locator('input[value=entries]').check();
        t.setPrompts(['封存']);
        await panel.getByRole('button',{name:'封存並清空'}).click();
      };
      const msg=v=>page.waitForFunction(s=>document.querySelector('#toast').textContent.includes(s),v);
      await t.seed(()=>{window.__beforeMockTransaction=()=>{window.__store.entries.a.notes='教師剛修改';};});
      await activate(); await msg('整批未清空');
      let out=await t.store();
      assert.equal(out.entries.a.notes,'教師剛修改');
      assert.equal(out.entries.b.notes,'另一份');
      assert.equal(Object.keys(out.archives||{}).length,0);
      assert.equal(Object.keys(out.archiveChunks||{}).length,0);
      await t.seed(()=>{window.__rejectMockTransaction=true;});
      await activate(); await msg('封存失敗');
      out=await t.store();
      assert.equal(Object.keys(out.entries).length,2);
      assert.equal(Object.keys(out.archives||{}).length,0);
      await t.seed(()=>{
        window.__rejectMockTransaction=false;
        window.__beforeMockTransaction=()=>{window.__store.entries.newEntry={notes:'確認後新增',date:'2026-12-15'};};
      });
      await activate(); await msg('已封存 2 筆並清空');
      out=await t.store();
      assert.deepEqual(Object.keys(out.entries),['newEntry']);
      assert.equal(out.entries.newEntry.notes,'確認後新增');
      assert.equal(Object.values(out.archives)[0].cleared,true);
      const archived=Object.values(out.archiveChunks).flatMap(c=>JSON.parse(c.data));
      assert.deepEqual(archived.map(x=>[x._id,x.notes]).sort(),[['a','教師剛修改'],['b','另一份']]);
      await panel.getByText('合成清空',{exact:true}).waitFor();
      // 超過上限時不截斷清除。
      await t.seed(()=>{
        window.__store.entries=Object.fromEntries(Array.from({length:151},(_,i)=>['x'+i,{notes:'合成'}]));
      });
      await activate(); await msg('超過 150 筆');
      out=await t.store();
      assert.equal(Object.keys(out.entries).length,151);
      assert.equal(Object.keys(out.archives).length,1);
      console.log(width+'px: 保留新增與修改，拒絕交易不部分清空，超限不清空');
    } finally {await t.finish();}
  }
})().catch(e=>{ console.error(e);process.exitCode=1; });
