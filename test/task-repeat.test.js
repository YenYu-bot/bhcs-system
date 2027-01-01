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
  // 漏交的月份保留在清單（從派出那個月起）
  const started={...monthly,startPeriod:'2026-10'};
  assert.deepEqual(m.taskPeriods(started,[],at('2027-01-03T04:00:00Z')),['2027-01','2026-12','2026-11','2026-10']);
  assert.deepEqual(m.overduePeriods(started,[],at('2027-01-03T04:00:00Z')),['2026-12','2026-11','2026-10']);
  // 每週、每季、每學期、每年
  const day=d=>at(d+'T04:00:00Z');
  const weekly={repeat:'weekly',dueDay:3}, semester={repeat:'semester',dueDates:{S1:'09-14',S2:'02-24'}}, yearly={repeat:'yearly',dueDates:{Y:'01-31'}}, quarterly={repeat:'quarterly'};
  assert.equal(m.taskPeriod(weekly,day('2027-01-03')),'2026-12-28','Sunday belongs to the week that began on Monday');
  assert.equal(m.effectiveDueDate(weekly,day('2027-01-03')),'2026-12-30');
  assert.equal(m.taskPeriod(semester,day('2027-01-31')),'2026-S1');
  assert.equal(m.taskPeriod(semester,day('2027-02-01')),'2026-S2');
  assert.equal(m.taskPeriod(semester,day('2027-08-01')),'2027-S1');
  assert.equal(m.effectiveDueDate(semester,day('2027-01-31')),'2026-09-14');
  assert.equal(m.effectiveDueDate(semester,day('2027-02-01')),'2027-02-24');
  assert.equal(m.effectiveDueDate({repeat:'semester'},day('2027-02-01')),'2027-07-31');
  assert.equal(m.effectiveDueDate({repeat:'semester',dueDates:{S1:'01-10'}},day('2026-12-01')),'2027-01-10');
  assert.equal(m.periodLabel('2026-S1'),'115 學年上學期');
  assert.equal(m.effectiveDueDate(yearly,day('2027-06-01')),'2027-01-31');
  assert.equal(m.effectiveDueDate(quarterly,day('2027-02-10')),'2027-03-31');
  assert.equal(m.effectiveDueDate({repeat:'yearly',dueDates:{Y:'02-29'}},day('2027-06-01')),'2027-12-31','a date missing this year falls back to the last day');
  // 派出時這一期已過期限，就從下一期開始，不會一派出就逾期
  assert.equal(m.firstPeriod({repeat:'monthly',dueDay:5},day('2027-01-20')),'2027-02');
  assert.equal(m.firstPeriod({repeat:'monthly',dueDay:5},day('2027-01-05')),'2027-01');
  assert.equal(m.firstPeriod(semester,day('2027-01-02')),'2026-S2');
  assert.deepEqual(m.activePeriods({repeat:'monthly',startPeriod:'2027-02'},[],day('2027-01-20')),[]);
  console.log('• test OK: monthly period, Taipei rollover, due days, per-month submissions and reminders');
})().catch(e=>{console.error(e);process.exitCode=1;});
