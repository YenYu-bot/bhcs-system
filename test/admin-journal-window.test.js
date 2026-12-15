const assert=require('node:assert/strict');
const {launch}=require('./helpers');

(async()=>{
  const t=await launch({viewport:{width:process.env.MOBILE==='0'?1280:390,height:850}}),{page}=t;
  try {
    await page.clock.setFixedTime(new Date('2026-12-15T04:00:00Z'));
    await t.setupAdmin();await t.logout();
    await page.evaluate(()=>{
      window.__journalQueries=[];
      window.__store.classes={c:{name:'合成甲班',teacherId:'test_teacher',students:['合成生']}};
      window.__store.schedule={test_teacher:{days:['二']}};
      const row={classId:'c',className:'合成甲班',teacherId:'test_teacher',teacherName:'合成老師',students:['合成生'],attendance:{合成生:'present'}};
      window.__store.entries=Object.fromEntries(Array.from({length:120},(_,i)=>['old'+i,{...row,date:'2026-06-16',notes:'不是近期紀錄',savedAt:i}]));
      window.__store.entries.old0={...row,date:'2026-06-15',todayProgress:'舊資料照常產生報表'};
      window.__store.entries.today={...row,date:'2026-12-15',notes:'今天有填',savedAt:1000};
      window.__store.entries.recent={...row,date:'2026-12-01',notes:'近期',savedAt:999};
      window.__store.entries.legacy={...row,date:'12/15',notes:'舊格式',savedAt:2};
    });
    await t.login('admin','admin123');
    await page.getByText(/較早或年份未記錄的日誌尚未載入/).waitFor();
    const queries=()=>page.evaluate(()=>window.__journalQueries);
    assert.deepEqual((await queries()).map(x=>x.count).sort(),[1,2]);
    assert.ok((await queries()).every(x=>x.clauses.length>0),'登入沒有讀全部 entries');
    await page.locator('#adminPage .tab').filter({hasText:'所有日誌'}).click();
    await page.locator('#entriesList .entry-card').first().waitFor();
    assert.equal(await page.locator('#entriesList .entry-card').count(),2);
    assert.equal((await queries()).length,2,'切換日誌列表不重讀');
    await page.locator('#adminPage .tab').filter({hasText:'學生查詢'}).click();
    await page.locator('#adminStudentInput').fill('合成生');
    await page.locator('#adminStudentStart').fill('2026-06-15');
    await page.locator('#adminStudentEnd').fill('2026-06-15');
    await page.locator('#admin-tab-student').getByRole('button',{name:'產生學生報表'}).click();
    await page.locator('#adminStudentOutput').getByText('舊資料照常產生報表',{exact:true}).waitFor();
    assert.equal((await queries()).at(-1).count,1);
    assert.equal((await queries()).at(-1).clauses.length,2);
    await page.locator('#adminPage .tab').filter({hasText:'所有日誌'}).click();
    await page.evaluate(()=>{window.__mockDeniedServerCollection='entries';});
    await page.locator('#loadFullJournalHistory').click();
    await page.getByText(/讀不到完整歷史/).waitFor();
    assert.equal(await page.locator('#entriesList .entry-card').count(),2,'讀取失敗保留近期資料');
    await page.evaluate(()=>{window.__mockDeniedServerCollection=null;});
    await page.locator('#loadFullJournalHistory').click();
    await page.getByText(/顯示完整歷史/).waitFor();
    assert.equal(await page.locator('#entriesList .entry-card').count(),123);
    assert.equal((await queries()).at(-1).count,123);
    assert.deepEqual((await queries()).at(-1).clauses,[]);
    assert.deepEqual(t.errors,[]);
    t.log('test OK: login reads 2 ISO journals + 1 day-alias journal of 123; selected older range reads 1; explicit full history reads 123');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exitCode=1;});
