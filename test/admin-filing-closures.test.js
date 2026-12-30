const assert=require('node:assert/strict');
const {launch}=require('./helpers');

(async()=>{
  for(const width of [390,1280]){
    const t=await launch({viewport:{width,height:844}}),{page}=t;
    try{
      // Saturday, 2026-12-26 11:00 Taipei. Historical dates must be overdue.
      await page.clock.setFixedTime(new Date('2026-12-26T03:00:00Z'));
      await t.setupAdmin();
      await t.seed(()=>{
        const s=window.__store;
        s.teachers={a:{userId:'t',name:'合成老師'}};
        s.classes={
          a:{name:'應補甲',teacherId:'t',students:[]},
          b:{name:'已填乙',teacherId:'t',students:[]},
          c:{name:'停課丙',teacherId:'t',students:[]},
          d:{name:'待審丁',teacherId:'t',students:[]},
          e:{name:'舊誌戊',teacherId:'t',students:[]},
          f:{name:'封存己',teacherId:'t',students:[],archived:true},
          g:{name:'今日庚',teacherId:'t',students:[]},
          h:{name:'拒絕辛',teacherId:'t',students:[]}
        };
        s.scheduleSets={std:{name:'合成課表',classDays:{a:['五'],b:['五'],c:['五'],d:['五'],e:['五'],f:['五'],g:['六'],h:['五']}}};
        s.scheduleConfig={current:{mode:'auto'}};
        s.entries={b:{classId:'b',date:'2026-12-25',teacherId:'t',students:[]},old:{classId:'e',date:'12/25',teacherId:'t',students:[]}};
        s.closures={c:{classIds:['c'],scope:'class',date:'2026-12-25',status:'approved',reason:'已停課'},d:{classIds:['d'],scope:'class',date:'2026-12-25',status:'pending',reason:'待確認'},h:{classIds:['h'],scope:'class',date:'2026-12-25',status:'rejected',reason:'已駁回'}};
        window.__journalQueries=[];
      });
      await page.locator('#adminPage > .header').getByText('更新').click();
      await page.locator('[aria-controls="admin-tab-filing"]').click();
      await page.locator('#filingFrom').fill('2026-12-25');
      await page.locator('#filingTo').fill('2026-12-26');
      await page.getByRole('button',{name:'查詢／更新',exact:true}).click();
      const out=page.locator('#adminFilingResults');
      await out.getByText('逾期未填 2 筆・未到期待填 1 筆').waitFor();
      assert.match(await out.textContent(),/已填 1 筆｜停課 2 筆｜年份待確認 1 筆/);
      assert.match(await out.textContent(),/應補甲/);
      assert.match(await out.textContent(),/拒絕辛/);
      assert.match(await out.textContent(),/舊誌戊/);
      for(const name of ['已填乙','停課丙','待審丁','封存己'])assert.doesNotMatch(await out.textContent(),new RegExp(name));
      const today=out.locator('section.card').filter({hasText:'2026-12-26（待填'});
      assert.equal(await today.getByText('提醒負責老師').count(),0);
      const yesterday=out.locator('section.card').filter({hasText:'2026-12-25（逾期未填'});
      assert.equal(await yesterday.getByText('提醒負責老師').count(),1);
      const logs=await t.store(), before=Object.keys(logs.entries||{}).length;
      const initialClosures=Object.keys(logs.closures||{}).length;
      // Direct stop action preselects one class and date; just opening cannot write.
      await yesterday.locator('.at-actions').filter({hasText:'應補甲'}).getByRole('button',{name:'登記停課',exact:true}).click();
      await page.locator('#admClosureFrom').waitFor();
      assert.equal(await page.locator('#admClosureFrom').inputValue(),'2026-12-25');
      assert.equal(await page.locator('#admClosureScope').inputValue(),'class');
      assert.deepEqual(await page.locator('.admClosureCls:checked').evaluateAll(ns=>ns.map(n=>n.value)),['a']);
      assert.equal(await page.locator('#closureAdmin').count(),1);
      assert.equal(Object.keys((await t.store()).closures).length, initialClosures);
      await page.locator('#admClosureReason').fill('主管登記測試');
      await page.evaluate(()=>{window.__origConfirm=window.confirm;window.confirm=()=>false;});
      await page.locator('#admClosureSubmit').click();
      assert.equal(Object.keys((await t.store()).closures).length, initialClosures);
      await page.evaluate(()=>{window.confirm=window.__origConfirm;});
      await page.locator('#admClosureSubmit').click();
      await page.locator('#closureAdmin').getByText('主管登記測試',{exact:false}).last().waitFor();
      const created=Object.entries((await t.store()).closures).find(([id,c])=>c.reason==='主管登記測試');
      assert.ok(created);assert.equal(created[1].status,'approved');assert.deepEqual(created[1].classIds,['a']);
      assert.equal(Object.keys((await t.store()).entries).length,before);
      await page.getByRole('button',{name:'返回未完成日誌'}).click();
      await out.getByText('逾期未填 1 筆・未到期待填 1 筆').waitFor();
      assert.doesNotMatch(await out.textContent(),/應補甲/);
      // All-school requires explicit choice and must not delete existing records.
      await page.locator('[aria-controls="admin-tab-closures"]').click();
      await page.locator('#admClosureScope').waitFor();
      assert.equal(await page.locator('#admClosureScope').inputValue(),'class');
      await page.locator('#admClosureScope').selectOption('all');
      await page.locator('#admClosureFrom').fill('2026-12-25');
      await page.locator('#admClosureTo').fill('2026-12-26');
      await page.locator('#admClosureReason').fill('全校停課測試');
      await page.locator('#admClosureSubmit').click();
      await page.locator('#closureAdmin').getByText('全校停課測試',{exact:false}).last().waitFor();
      await page.getByRole('button',{name:'返回未完成日誌'}).click();
      await out.getByText('逾期未填 0 筆・未到期待填 0 筆').waitFor();
      assert.equal(Object.keys((await t.store()).entries).length,before);
      assert.match(await out.textContent(),/沒有未完成日誌/);
      // Removing the all-school exception restores only unfiled, unclosed sessions.
      await page.locator('[aria-controls="admin-tab-closures"]').click();
      const allRow=page.locator('#closureAdmin > div').filter({hasText:'全校停課測試'});
      // Cancel must not write; the confirmation must explain overlap and already-filed/schedule checks.
      const closuresBeforeDelete=(await t.store()).closures;
      await page.evaluate(()=>{window.__origConfirm=window.confirm;window.confirm=text=>{window.__closureDeleteCopy=text;return false;};});
      await allRow.getByRole('button',{name:'🗑',exact:true}).click();
      const copy=await page.evaluate(()=>window.__closureDeleteCopy);
      assert.match(copy,/課表/);
      assert.match(copy,/其他停課（含待確認）/);
      assert.match(copy,/已填日誌/);
      assert.match(copy,/不一定恢復為應填日誌/);
      assert.deepEqual((await t.store()).closures,closuresBeforeDelete);
      await page.evaluate(()=>{window.confirm=window.__origConfirm;});
      await allRow.getByRole('button',{name:'🗑',exact:true}).click();
      await page.locator('#closureAdmin').getByText('全校停課測試',{exact:false}).waitFor({state:'detached'});
      await page.getByRole('button',{name:'返回未完成日誌'}).click();
      await out.getByText('逾期未填 1 筆・未到期待填 1 筆').waitFor();
      for(const name of ['應補甲','已填乙','停課丙','待審丁','封存己'])assert.doesNotMatch(await out.textContent(),new RegExp(name));
      assert.equal(Object.keys((await t.store()).entries).length,before);
      // Failed server verification must never show a false empty result or expose controls.
      await page.evaluate(()=>{window.__mockDeniedServerCollection='entries';});
      await page.getByRole('button',{name:'查詢／更新',exact:true}).click();
      await out.getByText(/無法確認課表、停課或日誌/).waitFor();
      assert.equal(await out.getByRole('button').count(),0);
      await page.evaluate(()=>{window.__mockDeniedServerCollection=null;});
      await page.locator('#filingFrom').fill('2026-11-01');
      await page.getByRole('button',{name:'查詢／更新',exact:true}).click();
      await out.getByText(/最多 31 天/).waitFor();
      // Keep the old weekly-schedule entry available, using the very same form.
      await page.locator('[aria-controls="admin-tab-schedule"]').click();
      await page.locator('#scheduleClosureSlot #admClosureSubmit').waitFor();
      assert.equal(await page.locator('#closureAdmin').count(),1);
      assert.deepEqual(t.errors,[]);
    }finally{await t.finish();}
  }
  console.log('test OK: admin range, due/unknown/closure states, confirmation, individual and all-school closures, no journal deletion, failure closed at 390/1280');
})().catch(e=>{console.error(e);process.exitCode=1;});
