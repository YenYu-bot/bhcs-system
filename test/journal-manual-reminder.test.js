const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
 for(const width of [390,1280]){
  const t=await launch({viewport:{width,height:844}}),{page}=t;
  try{
   await page.clock.setFixedTime(new Date('2026-12-15T11:00:00Z'));
   await t.setupAdmin();await t.addTeacher('合成甲老師','rem_a');await t.addTeacher('合成乙老師','rem_b');
   await t.seed(()=>{
     const S=window.__store, make=(name,teacherId='rem_a')=>({name,teacherId,students:['合成生']});
     S.classes={a:make('甲班'),b:make('乙班'),c:make('停課班'),d:make('舊日誌待核對班'),e:make('其他老師班','rem_b'),f:make('後來補登班')};
     S.scheduleSets={std:{name:'合成課表',classDays:Object.fromEntries(Object.keys(S.classes).map(id=>[id,['一','二','三']]))}};
     S.entries={currentB:{classId:'b',teacherId:'rem_a',date:'2026-12-15'},
       previousA:{classId:'a',teacherId:'rem_a',date:'2026-12-14'}, legacyD:{classId:'d',teacherId:'rem_a',date:'12/14'},
       previousF:{classId:'f',teacherId:'rem_a',date:'2026-12-14'}};
     S.closures={closed:{classIds:['c'],date:'2026-12-14',dateEnd:'2026-12-15',status:'approved'}};
   });
   await page.locator('#adminPage > .header').getByText('更新').click();
   const today=page.locator('#scheduleStatusBanner');
   await today.locator("button").filter({hasText:"合成甲老師｜提醒 3 班"}).waitFor({state:"attached",timeout:7000});
   await page.locator('[aria-controls="admin-tab-schedule"]').click();
   const result=page.locator('#missingLogsResult');
   await page.locator('#checkDate').fill('2026-12-16');
   await page.evaluate(()=>window.checkMissingLogs());
   assert.equal(await result.getByRole('heading',{name:'提醒負責老師'}).count(),0);
   await page.locator('#checkDate').fill('2026-12-14');
   await page.evaluate(()=>window.checkMissingLogs());
   const old=result.getByRole('button',{name:'合成甲老師｜提醒 1 班'});
   await old.click();
   await result.getByRole('button',{name:'確認提醒 合成甲老師'}).click();
   await result.getByText('已提醒 合成甲老師（1 班）。').waitFor();
   let data=await t.store();
   assert.deepEqual(Object.keys(data['journalFilingReminders/rem_a/items']),['2026-12-14_b']);
   assert.ok(!data['journalFilingReminders/rem_b/items']);
   await page.locator('#checkDate').fill('2026-12-15');
   await page.evaluate(()=>window.checkMissingLogs());
   await result.getByRole('button',{name:'合成甲老師｜提醒 3 班'}).click();
   await t.seed(()=>{window.__store.entries.lateF={classId:'f',teacherId:'rem_a',date:'2026-12-15'};});
   await result.getByRole('button',{name:'確認提醒 合成甲老師'}).click();
   await result.getByText(/已提醒 合成甲老師（2 班）.*1 班已填/).waitFor();
   data=await t.store();
   assert.deepEqual(Object.keys(data['journalFilingReminders/rem_a/items']).sort(),['2026-12-14_b','2026-12-15_a','2026-12-15_d']);
   await t.logout();await t.login('rem_b','teach123');
   assert.ok(await page.locator('#teacherFilingNotice').isHidden());
   await t.logout();await t.login('rem_a','teach123');
   const notice=page.locator('#teacherFilingNotice');
   await notice.getByText(/3 筆日誌待補填/).waitFor();
   await notice.getByRole('button',{name:'2026-12-14 乙班｜去填寫'}).click();
   assert.equal(await page.locator('#fDate').inputValue(),'2026-12-14');
   assert.equal(await page.locator('#journalClassSelect').inputValue(),'b');
   await t.seed(()=>{window.__store.entries.finishedB={classId:'b',teacherId:'rem_a',date:'2026-12-14'};});
   await page.getByTitle('重新載入資料').click();
   await notice.getByText(/2 筆日誌待補填/).waitFor();
   assert.equal(await notice.getByRole('button',{name:/2026-12-14/}).count(),0);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   assert.deepEqual(t.errors,[]);
  }finally{await t.finish();}
 }
 console.log('journal-manual-reminder.test OK: today and historical, 390/1280');
})().catch(e=>{console.error(e);process.exit(1);});
