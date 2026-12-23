// 作業抽查「每月重複」的月份計算（純函式，不開瀏覽器）
const assert=require('node:assert/strict');
(async()=>{
  const m=await import('../js/task-repeat.mjs');
  const monthly={repeat:'monthly',dueDay:25}, endOfMonth={repeat:'monthly',dueDay:null}, once={dueDate:'2026-12-10'};
  const at=s=>Date.parse(s);
  // 台北時間換月：UTC 11/30 16:00 已經是台北 12/1 00:00
  assert.equal(m.taipeiMonth(at('2026-11-30T15:59:59Z')),'2026-11');
  assert.equal(m.taipeiMonth(at('2026-11-30T16:00:00Z')),'2026-12');
  assert.equal(m.taipeiMonth(at('2026-12-31T16:00:00Z')),'2027-01');   // 跨年
  assert.equal(m.taskPeriod(once),'');
  assert.equal(m.taskPeriod(monthly,at('2026-12-21T04:00:00Z')),'2026-12');
  // 截止日：指定日或月底（含閏年二月）
  assert.equal(m.monthlyDueDate(monthly,'2027-02'),'2027-02-25');
  assert.equal(m.monthlyDueDate(endOfMonth,'2027-02'),'2027-02-28');
  assert.equal(m.monthlyDueDate(endOfMonth,'2028-02'),'2028-02-29');
  assert.equal(m.monthlyDueDate(endOfMonth,'2026-12'),'2026-12-31');
  assert.equal(m.monthlyDueDate({repeat:'monthly',dueDay:31},'2026-11'),'2026-11-30','out-of-range day falls back to month end');
  assert.equal(m.effectiveDueDate(once),'2026-12-10');
  assert.equal(m.effectiveDueDate(monthly,at('2027-01-03T04:00:00Z')),'2027-01-25');
  assert.equal(m.dueRuleLabel(monthly),'每月 25 日前');
  assert.equal(m.dueRuleLabel(endOfMonth),'每月月底前');
  assert.equal(m.periodLabel('2027-01'),'2027 年 1 月');
  // 每月任務只算當月；上個月的照片留在上個月
  const subs=[
    {_id:'dec',period:'2026-12',classId:'c1',photos:[{id:'p1'}]},
    {_id:'jan',period:'2027-01',classId:'c1',photos:[{id:'p2'}]},
    {_id:'bad',period:'2099-01',classId:'c1',photos:[{id:'p3'}]},
  ];
  assert.deepEqual(m.subsInPeriod(monthly,subs,'2026-12').map(s=>s._id),['dec']);
  assert.deepEqual(m.subsInPeriod(monthly,subs,'2027-01').map(s=>s._id),['jan']);
  assert.deepEqual(m.subsInPeriod(monthly,subs,'2027-02'),[],'a new month starts empty');
  assert.equal(m.subsInPeriod(once,subs),subs,'one-off tasks keep every submission');
  assert.deepEqual(m.taskPeriods(monthly,subs,at('2027-01-03T04:00:00Z')),['2027-01','2026-12'],'no future months');
  assert.deepEqual(m.taskPeriods(monthly,[],at('2027-01-03T04:00:00Z')),['2027-01']);
  assert.deepEqual(m.taskPeriods(once,subs),[]);
  // 催繳只在同一個月有效
  assert.ok(m.reminderActive({...monthly,reminderPeriod:'2026-12'},at('2026-12-21T04:00:00Z')));
  assert.ok(!m.reminderActive({...monthly,reminderPeriod:'2026-12'},at('2027-01-01T04:00:00Z')));
  assert.ok(m.reminderActive(once));
  // 同班同學生、不同月份不會累加到同一筆
  const slot={classId:'c1',studentName:'',period:'2027-01'};
  assert.ok(!m.sameSubmissionSlot(monthly,subs[0],slot));
  assert.ok(m.sameSubmissionSlot(monthly,subs[1],slot));
  assert.ok(m.sameSubmissionSlot(once,subs[0],slot),'one-off tasks still merge by class + student');
  console.log('• test OK: monthly period, Taipei rollover, due days, per-month submissions and reminders');
})().catch(e=>{console.error(e);process.exitCode=1;});
