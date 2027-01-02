// 每月考核彙整：把系統已有的紀錄整理成每人一張，只列事實，不評分，也不影響薪資。
import { addWorkdays, lookback, offReason, shiftDay } from './off-days.mjs?v=202701020230';
import { periodDueDate, periodLabel } from './task-repeat.mjs?v=20270102-student-photos';

const DATE = /^20\d{2}-\d{2}-\d{2}$/;
export const taipeiOf = ms => Number.isFinite(ms) && ms > 0 ? new Date(ms + 8 * 3600000).toISOString().slice(0, 10) : '';
const millis = v => typeof v === 'number' ? v : v?.toMillis?.() ?? 0;
// 彙整範圍：整個月；本月只算到昨天
export function reviewRange(month, today) {
  const [y, m] = month.split('-').map(Number), last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10), end = shiftDay(today, -1);
  return { from:month + '-01', to:last < end ? last : end, partial:last > end };
}
export function daysOf(from, to) { const out = []; for (let d = from; d <= to; d = shiftDay(d, 1)) out.push(d); return out; }
// 那天是誰負責這一班：有期限的代課老師優先，其次看接班紀錄；無法確認時回傳 ''
export function teacherOn(cls, day) {
  const sub = (cls.members || []).find(m => m.type === 'sub' && (m.from || m.to) && (!m.from || m.from <= day) && (!m.to || day <= m.to));
  if (sub) return sub.teacherId;
  if (day < taipeiOf(millis(cls.createdAt))) return '';
  const starts = (cls.teacherStarts || []).filter(x => DATE.test(x?.date || '')).sort((a, b) => a.date.localeCompare(b.date));
  if (!starts.length) return cls.teacherId || '';
  const now = starts.filter(x => x.date <= day).at(-1);
  // 從日誌補登的接班紀錄，之前也是同一位老師
  return now ? now.teacherId : starts[0].source === 'journal' ? starts[0].teacherId : '';
}
// open(classId, day)：那天有排課而且沒停課
export function journalFacts(classes, days, filed, open) {
  const out = new Map();
  for (const day of days) for (const cls of classes) {
    if (!open(cls._id, day)) continue;
    const id = teacherOn(cls, day); if (!id) continue;
    const x = out.get(id) || { total:0, done:0, missing:[] }; out.set(id, x);
    x.total++;
    if (filed.has(cls._id + '|' + day)) x.done++; else x.missing.push(day.slice(5).replace('-', '/') + ' ' + (cls.name || cls._id));
  }
  return out;
}
// 這個月開始、而且已經結束的週
export function reviewWeeks(from, to) {
  return daysOf(from, to).filter(d => new Date(d + 'T00:00:00Z').getUTCDay() === 1 && shiftDay(d, 6) <= to);
}
// state：'recorded' 全部登記、'partial' 部分登記，其餘算沒有
export function quizFacts(classes, weeks, stateOf, open, exempt) {
  const out = new Map();
  for (const cls of classes) {
    if (exempt(cls)) continue;
    for (const week of weeks) {
      const day = daysOf(week, shiftDay(week, 6)).filter(d => open(cls._id, d)).at(-1); if (!day) continue;
      const id = teacherOn(cls, day); if (!id) continue;
      const x = out.get(id) || { total:0, done:0, missing:[] }; out.set(id, x);
      const state = stateOf(cls._id, week);
      x.total++;
      if (state === 'recorded') x.done++; else x.missing.push(week.slice(5).replace('-', '/') + ' 那週 ' + (cls.name || cls._id) + (state === 'partial' ? '（成績沒登記完）' : ''));
    }
  }
  return out;
}
// 打掃：done 是那個人有完成紀錄的日期。回傳完成天數，以及超過兩個工作日還沒打掃的天數
export function cleaningFacts(done, { from, to, plan, id, since }) {
  const start = [from, since || ''].sort().at(-1); if (start > to) return null;
  const first = shiftDay(lookback(plan, from, id).at(-1), -1);
  let last = [first, since ? shiftDay(since, -1) : ''].sort().at(-1), count = 0; const late = [];
  for (const day of daysOf(shiftDay(first, 1), to)) {
    if (done.has(day)) { last = day; if (day >= from) count++; continue; }
    if (day < start || offReason(plan, day, id)) continue;
    if (day > addWorkdays(plan, last, 2, id)) late.push(day.slice(5).replace('-', '/'));
  }
  return { done:count, late };
}
// 交辦：截止日在範圍內的每一件。items: [{teacherId, title, due, state:'done'|'open', at}]
export function assignmentFacts(items) {
  const out = new Map();
  for (const x of items) {
    const r = out.get(x.teacherId) || { total:0, done:0, late:[], open:[] }; out.set(x.teacherId, r);
    r.total++;
    const label = x.title + '（截止 ' + x.due.slice(5).replace('-', '/') + '）';
    if (x.state !== 'done') r.open.push(label);
    else if (x.at && x.at > x.due) r.late.push(label + '，' + x.at.slice(5).replace('-', '/') + ' 完成');
    else r.done++;
  }
  return out;
}
export const textAssignmentItem = x => ({ teacherId:x.teacherId, title:x.title || '', due:x.dueDate,
  state:['submitted', 'reviewed'].includes(x.status) ? 'done' : 'open', at:taipeiOf(millis(x.submittedAt)) });
export const routineItem = (task, period, id, sub) => ({ teacherId:id, title:(task.title || '') + '・' + periodLabel(period), due:periodDueDate(task, period),
  state:sub && sub.status !== 'rejected' ? 'done' : 'open', at:taipeiOf(millis(sub?.submittedAt)) });
export function headcount(classes, id) {
  return classes.filter(c => c.teacherId === id).map(c => {
    const start = (c.teacherStarts || []).filter(x => x.teacherId === id).at(-1), now = (c.students || []).length;
    return (c.name || c._id) + '：目前 ' + now + ' 人' + (start ? '，接班時 ' + start.count + ' 人（' + start.date + '）' : '，沒有接班人數紀錄');
  });
}

function el(tag, text = '', cls = '') { const n = document.createElement(tag); if (text !== '') n.textContent = text; if (cls) n.className = cls; return n; }
function table(rows) {
  const t = el('table', '', 'mr-table'), h = t.createTHead().insertRow(), b = t.createTBody();
  for (const x of ['項目', '應完成', '已完成', '說明']) h.append(el('th', x));
  for (const r of rows) {
    const tr = b.insertRow();
    r.slice(0, 3).forEach(x => { tr.insertCell().textContent = String(x); });
    const cell = tr.insertCell(); for (const line of r[3].length ? r[3] : ['']) cell.append(el('div', line));
  }
  return t;
}
const lines = (label, list) => list.length ? [label + '：' + list.join('、')] : [];
// data 的每一項是 Map 或 null（讀取失敗）；讀不到的要寫明，不能當成沒做
export function reviewRows(data, id) {
  const get = (key, name, fn) => data[key] === null ? [name, '—', '—', ['這一項讀取失敗，請重新產生。']] : fn(data[key].get(id));
  const simple = (name, none) => x => x ? [name, x.total, x.done, lines('缺', x.missing)] : [name, '—', '—', [none]];
  return [
    get('journals', '教室日誌', simple('教室日誌', '這個月沒有排到課')),
    get('quizzes', '每週小考', simple('每週小考', '沒有要登記小考的班')),
    get('contacts', '電訪', x => x ? ['電訪', x.total, x.total - x.missing, [data.contactLabel]] : ['電訪', '—', '—', ['沒有負責電訪的學生']]),
    get('cleaning', '打掃', x => x ? ['打掃', '每兩個工作日一次', x.done + ' 天', lines('超過期限還沒打掃的日子', x.late)] : ['打掃', '—', '—', ['不用登記']]),
    get('assignments', '交辦與定期工作', x => x ? ['交辦與定期工作', x.total, x.done + x.late.length, [...lines('期限後才完成', x.late), ...lines('還沒完成', x.open)]] : ['交辦與定期工作', '—', '—', ['這個月沒有到期的項目']])
  ];
}
function sheet(data, teacher) {
  const box = el('article', '', 'mr-sheet print-page');
  box.append(el('h3', teacher.name + '　' + data.label), table(reviewRows(data, teacher.userId)));
  const heads = headcount(data.classes, teacher.userId);
  if (heads.length) { box.append(el('h4', '班級人數')); const ul = el('ul'); for (const x of heads) ul.append(el('li', x)); box.append(ul); }
  box.append(el('p', '只列系統紀錄，不是評分。因請假沒做的項目要先排除；產假、陪產、育兒、家庭照顧等依法不能列入考績的假，不能當成沒完成。', 'la-note'));
  return box;
}
const mounts = new WeakMap();
export function renderMonthlyReview(root, { today, teachers, active, load, streaks, print }) {
  const ticket = {}; mounts.set(root, ticket);
  const alive = () => mounts.get(root) === ticket && active();
  const panel = el('section', '', 'card la-panel'), bar = el('div', '', 'mr-bar'), status = el('p', '', 'la-note'), body = el('div');
  const month = el('input', '', 'field-input'), who = el('select', '', 'select-input');
  month.type = 'month'; month.max = today.slice(0, 7); month.value = shiftDay(today.slice(0, 7) + '-01', -1).slice(0, 7); month.setAttribute('aria-label', '彙整月份');
  who.setAttribute('aria-label', '老師'); who.append(new Option('全部的人', ''), ...teachers.map(t => new Option(t.name, t.userId)));
  const button = (text, kind) => { const b = el('button', text, 'btn btn-sm ' + kind); b.type = 'button'; return b; };
  const go = button('產生彙整', 'btn-teal'), out = button('列印', 'btn-ghost'), watch = button('查連續未達標的學生', 'btn-ghost');
  out.hidden = true; status.setAttribute('role', 'status');
  bar.append(month, who, go, out, watch);
  panel.append(el('h2', '每月考核彙整', 'card-title'), el('p', '把日誌、小考、電訪、打掃、交辦的紀錄整理成每人一張，給主任考核時參考。這裡不打分數，也不會改薪資。', 'la-note'), bar, status, body);
  root.replaceChildren(panel);
  let data = null, busy = false;
  const draw = () => { body.replaceChildren(); if (!data) return; for (const t of teachers) if (!who.value || who.value === t.userId) body.append(sheet(data, t)); };
  const clear = () => { data = null; out.hidden = true; body.replaceChildren(); };
  const run = async (text, fn) => {
    if (busy || !alive()) return;
    busy = true; go.disabled = watch.disabled = true; clear(); status.textContent = text;
    try { await fn(); } catch { if (alive()) status.textContent = '讀取失敗，請再試一次。'; } finally { busy = false; go.disabled = watch.disabled = false; }
  };
  month.onchange = clear; who.onchange = draw;
  go.onclick = () => run('正在整理紀錄…', async () => {
    if (!/^20\d{2}-\d{2}$/.test(month.value) || month.value > today.slice(0, 7)) { status.textContent = '請選這個月或之前的月份。'; return; }
    const result = await load(month.value, alive); if (!alive()) return;
    data = result; draw(); out.hidden = false; status.textContent = data.note;
  });
  out.onclick = () => { if (data) print([...body.children]); };
  watch.onclick = () => run('正在核對各班小考…', async () => {
    const r = await streaks(alive); if (!alive()) return;
    status.textContent = (r.items.length ? '共 ' + r.items.length + ' 位學生連續兩次以上未達標。' : '沒有學生連續兩次以上未達標。') + (r.failures ? '有 ' + r.failures + ' 個班讀取失敗，清單不完整。' : '');
    const ul = el('ul'); for (const x of r.items) ul.append(el('li', x.className + '　' + x.student + '：連續 ' + x.count + ' 次（' + x.from + ' 到 ' + x.last + '）' + (x.level === 'meet' ? '，應約家長面談並訂補強計畫' : '，應電訪家長') + '。' + x.teacher));
    body.append(ul);
  });
}
export function clearMonthlyReview(root) { if (root) { mounts.delete(root); root.replaceChildren(); } }
