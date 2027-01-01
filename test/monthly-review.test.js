// 每月考核彙整與連續未達標的計算（只用合成資料，不開瀏覽器）
const assert = require('node:assert/strict'), path = require('node:path'), { pathToFileURL } = require('node:url');
const load = f => import(pathToFileURL(path.join(__dirname, '..', 'js', f)).href);
(async () => {
  const m = await load('monthly-review.mjs'), q = await load('quiz-streak.mjs');
  // 範圍：過去的月份整月；本月只算到昨天；每月 1 日本月還沒有資料
  assert.deepEqual(m.reviewRange('2026-12', '2027-01-15'), { from:'2026-12-01', to:'2026-12-31', partial:false });
  assert.deepEqual(m.reviewRange('2027-01', '2027-01-15'), { from:'2027-01-01', to:'2027-01-14', partial:true });
  assert.deepEqual(m.daysOf('2027-01-01', '2026-12-31'), []);
  // 誰負責：代課期間算代課老師；換老師依接班紀錄；接班前不知道是誰就不算
  const at = d => Date.parse(d + 'T02:00:00Z');
  const cls = { _id:'c', name:'合成班', teacherId:'b', createdAt:at('2026-12-02'), students:['甲', '乙'], members:[{ teacherId:'s', type:'sub', from:'2026-12-10', to:'2026-12-11' }, { teacherId:'x', type:'co' }],
    teacherStarts:[{ teacherId:'a', date:'2026-12-02', count:5 }, { teacherId:'b', date:'2026-12-16', count:4 }] };
  assert.deepEqual(['2026-12-01', '2026-12-02', '2026-12-10', '2026-12-15', '2026-12-16'].map(d => m.teacherOn(cls, d)), ['', 'a', 's', 'a', 'b']);
  assert.equal(m.teacherOn({ teacherId:'b', teacherStarts:[{ teacherId:'b', date:'2026-12-16' }] }, '2026-12-01'), '');
  assert.equal(m.teacherOn({ teacherId:'b', teacherStarts:[{ teacherId:'b', date:'2026-12-16', source:'journal' }] }, '2026-12-01'), 'b');
  assert.equal(m.teacherOn({ teacherId:'b' }, '2026-12-01'), 'b');
  // 日誌：只看有排課、沒停課的日子
  const open = (id, d) => ['2026-12-09', '2026-12-10', '2026-12-16'].includes(d);
  const j = m.journalFacts([cls], m.daysOf('2026-12-01', '2026-12-31'), new Set(['c|2026-12-09', 'c|2026-12-20']), open);
  assert.deepEqual([...j], [['a', { total:1, done:1, missing:[] }], ['s', { total:1, done:0, missing:['12/10 合成班'] }], ['b', { total:1, done:0, missing:['12/16 合成班'] }]]);
  // 小考：只算已結束的週；免排的班不列；部分登記不算完成
  assert.deepEqual(m.reviewWeeks('2026-12-01', '2026-12-31'), ['2026-12-07', '2026-12-14', '2026-12-21']);
  const z = m.quizFacts([cls, { ...cls, _id:'n' }], m.reviewWeeks('2026-12-01', '2026-12-31'), (id, w) => w === '2026-12-07' ? 'recorded' : 'partial', open, c => c._id === 'n');
  assert.deepEqual([...z], [['s', { total:1, done:1, missing:[] }], ['b', { total:1, done:0, missing:['12/14 那週 合成班（成績沒登記完）'] }]]);
  // 打掃：兩個工作日一次，假日和請假不算
  const plan = { off:[{ date:'2026-12-10', teacherId:'a' }], work:[] }, span = { from:'2026-12-07', to:'2026-12-16', plan, id:'a', since:'2026-12-04' };
  assert.deepEqual(m.cleaningFacts(new Set(['2026-12-07', '2026-12-09', '2026-12-14', '2026-12-16']), span), { done:4, late:[] });
  // 12/07 打掃後：08、09 到期，10 請假，11 起逾期
  assert.deepEqual(m.cleaningFacts(new Set(['2026-12-07']), span), { done:1, late:['12/11', '12/14', '12/15', '12/16'] });
  assert.equal(m.cleaningFacts(new Set(), { ...span, since:'2026-12-20' }), null);
  // 交辦：期限內、期限後、未完成
  const a = m.assignmentFacts([m.textAssignmentItem({ teacherId:'a', title:'甲案', dueDate:'2026-12-10', status:'reviewed', submittedAt:at('2026-12-10') }),
    m.textAssignmentItem({ teacherId:'a', title:'乙案', dueDate:'2026-12-10', status:'submitted', submittedAt:at('2026-12-12') }),
    m.routineItem({ title:'盤點', repeat:'monthly', dueDay:null, proof:'text' }, '2026-12', 'a', { status:'rejected', submittedAt:at('2026-12-30') })]).get('a');
  assert.deepEqual(a, { total:3, done:1, late:['乙案（截止 12/10），12/12 完成'], open:['盤點・2026 年 12 月（截止 12/31）'] });
  assert.deepEqual(m.headcount([cls, { ...cls, teacherStarts:[] }], 'b'), ['合成班：目前 2 人，接班時 4 人（2026-12-16）', '合成班：目前 2 人，沒有接班人數紀錄']);
  // 讀取失敗要寫明，不能變成「沒做」
  const rows = m.reviewRows({ journals:null, quizzes:new Map(), contacts:new Map([['a', { total:5, missing:2 }]]), contactLabel:'11 月份', cleaning:new Map(), assignments:new Map([['a', a]]) }, 'a');
  assert.deepEqual(rows.map(r => r.slice(0, 3)), [['教室日誌', '—', '—'], ['每週小考', '—', '—'], ['電訪', 5, 3], ['打掃', '—', '—'], ['交辦與定期工作', 3, 2]]);
  assert.match(rows[0][3][0], /讀取失敗/);

  // 連續未達標
  const week = (date, scores) => ({ id:date, date, record:{ header:{ date, roster:Object.keys(scores) }, rows:Object.values(scores).map(s => s === null ? null : s === 'x' ? { absent:true, score:null, target:80 } : { score:s, target:80 }) } });
  const run = async (weeks, today) => { let reads = 0; const r = await q.classStreaks(weeks, today, async id => { reads++; return weeks.find(w => w.id === id).record; }); return [r.map(x => [x.student, x.count, x.level, x.from, x.last]), reads]; };
  const weeks = [week('2026-11-27', { 甲:50, 乙:90, 丙:50, 丁:50 }), week('2026-12-04', { 甲:50, 乙:50, 丙:50, 丁:90 }), week('2026-12-11', { 甲:50, 乙:50, 丙:'x', 丁:50 }), week('2026-12-18', { 甲:79, 乙:90, 丙:50, 丁:50 })];
  assert.deepEqual((await run(weeks, '2026-12-20'))[0], [['甲', 4, 'meet', '2026-11-27', '2026-12-18'], ['丙', 3, 'call', '2026-11-27', '2026-12-18'], ['丁', 2, 'call', '2026-12-11', '2026-12-18']]);
  assert.deepEqual(await run([week('2026-12-11', { 甲:50 }), week('2026-12-18', { 甲:80 })], '2026-12-20'), [[], 1]);
  assert.deepEqual((await run([week('2026-11-06', { 甲:50 }), week('2026-12-18', { 甲:50 })], '2026-12-20'))[0], []);
  assert.deepEqual((await run(weeks, '2027-02-20'))[0], []);
  console.log('test OK: monthly facts by responsible teacher, cleaning workdays, late items and quiz streaks');
})().catch(e => { console.error(e); process.exitCode = 1; });
