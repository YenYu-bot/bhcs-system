const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  for(const width of [390,1280]) {
    const t=await launch({viewport:{width,height:844}}),{page}=t;
    try {
      await page.clock.setFixedTime(new Date('2026-12-15T03:00:00Z')); // Taipei 11:00
      await t.setupAdmin();
      await t.seed(()=>{
        const s=window.__store;
        s.classes=Object.fromEntries(Array.from({length:12},(_,i)=>['c'+i,{name:'合成班'+i,teacherId:'t',students:['合成生']}]));
        s.scheduleSets={std:{name:'合成課表',classDays:Object.fromEntries(Object.keys(s.classes).map(k=>[k,['一','二','三']]))}};
        s.entries={e:{classId:'c10',teacherId:'t',date:'2026-12-15',students:[]}};
        s.closures={cl:{classIds:['c11'],date:'2026-12-15',status:'approved',reason:'合成停課'}};
      });
      const banner=page.locator('#scheduleStatusBanner');
      const update=async()=>{
        await page.locator('#adminPage > .header').getByText('更新').click();
      };
      await update();
      await banner.getByText(/10 班待填/).waitFor();
      assert.equal(await banner.locator('[style*="var(--red)"]').count(),0);
      assert.match(await banner.textContent(),/已填寫 1 班/);
      assert.match(await banner.textContent(),/合成停課/);
      await page.clock.setFixedTime(new Date('2026-12-15T13:59:00Z')); // Taipei 21:59
      await update();
      await banner.getByText(/10 班待填/).waitFor();
      await page.clock.setFixedTime(new Date('2026-12-15T14:00:00Z')); // Taipei 22:00
      await update();
      await banner.getByText(/10 班尚未填寫/).waitFor();
      assert.ok(await banner.locator('[style*="var(--red)"]').count()>0);
      await page.locator('[aria-controls="admin-tab-schedule"]').click();
      await page.locator('#checkDate').fill('2026-12-16');
      await page.evaluate(()=>window.checkMissingLogs());
      const result=page.locator('#missingLogsResult');
      assert.match(await result.textContent(),/待填（12 個班級）/);
      assert.equal(await result.locator('[style*="var(--red)"]').count(),0);
      await page.locator('#checkDate').fill('2026-12-14');
      await page.evaluate(()=>window.checkMissingLogs());
      assert.match(await result.textContent(),/尚未填寫（12 個班級）/);
      assert.ok(await result.locator('[style*="var(--red)"]').count()>0);
      assert.deepEqual(t.errors,[]);
    } finally {await t.finish();}
  }
  console.log('test OK: scheduled vs filed/closed; neutral before 22 and future, red on cutoff and past at 390 and 1280');
})().catch(e=>{console.error(e);process.exitCode=1;});
