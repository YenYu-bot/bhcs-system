const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  for(const width of [390,1280]){
    const t=await launch({viewport:{width,height:844}}),{page}=t;
    try{
      await t.setupAdmin();
      await t.seed(()=>{
        const s=window.__store;
        s.entries={a:{notes:'原始現況'}};
        s.archives={restore87:{name:'合成還原',createdAt:10,counts:{entries:2},totalDocs:2,chunkCount:2,cleared:true}};
        s.archiveChunks={p0:{batchId:'restore87',col:'entries',seq:0,count:1,data:JSON.stringify([{_id:'a',notes:'封存甲'}])}};
      });
      await page.click('text=⚙️ 帳號管理');
      const panel=page.locator('#resetPanel');
      const run=async()=>{t.setPrompts(['還原']);await panel.getByRole('button',{name:'還原'}).click();};
      const msg=v=>page.waitForFunction(s=>document.querySelector('#toast').textContent.includes(s),v);
      const noWrites=async()=>{
        const s=await t.store();
        assert.deepEqual(s.entries,{a:{notes:'原始現況'}});
        assert.equal(s.archives.restore87.cleared,true);
        assert.equal(s.archives.restore87.restoredAt,undefined);
      };
      await run();await msg('封存段數和索引不一致');await noWrites();
      await t.seed(()=>{window.__store.archiveChunks.p1={batchId:'restore87',col:'entries',seq:1,count:1,data:'broken JSON'};});
      await run();await msg('有段落無法解析');await noWrites();
      await t.seed(()=>{window.__store.archiveChunks.p1.data=JSON.stringify([{_id:'a',notes:'重複'}]);});
      await run();await msg('有重複資料編號');await noWrites();
      await t.seed(()=>{
        window.__store.archiveChunks.p1.data=JSON.stringify([{_id:'b',notes:'封存乙'}]);
        window.__store.archiveChunks.p1.count=2;
      });
      await run();await msg('段落筆數和索引不一致');await noWrites();
      await t.seed(()=>{
        window.__store.archiveChunks.p1.count=1;
        window.__beforeMockTransaction=()=>{window.__store.archiveChunks.p0.data='[]';};
      });
      await run();await msg('核對後封存內容有變動');await noWrites();
      await t.seed(()=>{
        window.__store.archiveChunks.p0.data=JSON.stringify([{_id:'a',notes:'封存甲'}]);
        window.__rejectMockTransaction=true;
      });
      await run();await msg('mock transaction rejected');await noWrites();
      await t.seed(()=>{window.__rejectMockTransaction=false;});
      await run();await msg('已還原 2 筆');
      const out=await t.store();
      assert.deepEqual(out.entries,{a:{notes:'封存甲'},b:{notes:'封存乙'}});
      assert.equal(out.archives.restore87.cleared,false);
      assert.equal(typeof out.archives.restore87.restoredAt,'number');
      assert.equal(Object.keys(out.archiveChunks).length,2);
      t.log(width+'px: archive restore integrity test OK');
    }finally{await t.finish();}
  }
})().catch(e=>{console.error(e);process.exit(1)});
