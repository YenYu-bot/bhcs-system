// 定期任務：同一筆任務依週期（每週／每月／每季／每學期／每年）重新計算進度，不靠排程另外產生資料。
// 每筆繳交記錄 (taskSubs) 帶 period，照片仍存在原本的 taskPhotos，
// 只是用繳交記錄的期別分開，所以上一期的照片一直留在上一期；漏交的期別也會保留在清單裡。
const MONTH = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
const DAY = /^[1-9]\d{3}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const REPEATS = { weekly:'每週', monthly:'每月', quarterly:'每三個月', semester:'每學期', yearly:'每年' };
const PERIOD_SHAPE = { weekly:DAY, monthly:MONTH, quarterly:/^[1-9]\d{3}-Q[1-4]$/, semester:/^[1-9]\d{3}-S[12]$/, yearly:/^[1-9]\d{3}$/ };
const WEEKDAY = ['一','二','三','四','五','六','日'];
const MAX_PERIODS = 60;   // 清單最多往回列幾期

export function isMonthlyTask(task) {
  return task?.repeat === 'monthly';
}
export function isRepeatTask(task) {
  return Object.hasOwn(REPEATS, task?.repeat || '');
}
// 用文字回報、不需照片的任務（定期工作）
export function isTextTask(task) {
  return task?.proof === 'text';
}
// 每位學生各一格照片的任務（例如每月講義檢查）
export function isStudentTask(task) {
  return task?.proof === 'students';
}
export function taipeiDay(now = Date.now()) {
  return new Date(now + 8 * 3600000).toISOString().slice(0, 10);
}
// 台北時間的月份鍵，例如 '2026-12'
export function taipeiMonth(now = Date.now()) {
  return taipeiDay(now).slice(0, 7);
}
const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const addMonths = (month, n) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};
function lastDay(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
const monthEnd = month => month + '-' + String(lastDay(month)).padStart(2, '0');
// 某一天屬於哪一期。每週以星期一的日期為鍵；學期：8 月到隔年 1 月是上學期 (S1)，2 月到 7 月是下學期 (S2)，年份用學年開始那一年。
export function periodOfDay(repeat, day) {
  const y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7));
  if (repeat === 'weekly') return addDays(day, -((new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7));
  if (repeat === 'monthly') return day.slice(0, 7);
  if (repeat === 'quarterly') return y + '-Q' + Math.ceil(m / 3);
  if (repeat === 'semester') return m >= 8 ? y + '-S1' : (y - 1) + (m === 1 ? '-S1' : '-S2');
  if (repeat === 'yearly') return String(y);
  return '';
}
// 這一期的第一天與最後一天
export function periodRange(repeat, period) {
  if (!PERIOD_SHAPE[repeat]?.test(period || '')) return null;
  const y = Number(period.slice(0, 4));
  if (repeat === 'weekly') return { from:period, to:addDays(period, 6) };
  if (repeat === 'monthly') return { from:period + '-01', to:monthEnd(period) };
  if (repeat === 'quarterly') {
    const first = y + '-' + String((Number(period.at(-1)) - 1) * 3 + 1).padStart(2, '0');
    return { from:first + '-01', to:monthEnd(addMonths(first, 2)) };
  }
  if (repeat === 'semester') return period.endsWith('S1')
    ? { from:y + '-08-01', to:(y + 1) + '-01-31' } : { from:(y + 1) + '-02-01', to:(y + 1) + '-07-31' };
  return { from:y + '-01-01', to:y + '-12-31' };
}
// 這個任務「現在」對應的期別；不重複的任務回傳 ''
export function taskPeriod(task, now = Date.now()) {
  return isRepeatTask(task) ? periodOfDay(task.repeat, taipeiDay(now)) : '';
}
// 只留下指定期別的繳交；不重複的任務全部保留（舊行為）
export function subsInPeriod(task, subs, period = taskPeriod(task)) {
  if (!isRepeatTask(task)) return subs;
  return subs.filter(s => s.period === period);
}
export function validDueDay(day) {
  return Number.isInteger(day) && day >= 1 && day <= 28;
}
// 每月任務在某個月的截止日：dueDay 1–28，沒設就是月底
export function monthlyDueDate(task, period) {
  if (!MONTH.test(period)) return '';
  const day = validDueDay(task.dueDay) ? task.dueDay : lastDay(period);
  return period + '-' + String(day).padStart(2, '0');
}
// 某一期裡的「月-日」落在哪一天；不在這一期內就回傳 ''
function dayInRange(range, monthDay) {
  if (!/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(monthDay || '')) return '';
  for (const year of [range.from.slice(0, 4), range.to.slice(0, 4)]) {
    const day = year + '-' + monthDay;
    if (Number(monthDay.slice(3)) <= lastDay(day.slice(0, 7)) && day >= range.from && day <= range.to) return day;
  }
  return '';
}
// 各週期的截止日。每週：dueDay 1（週一）到 7（週日），沒設是週五；
// 每學期：dueDates {S1:'09-15', S2:'02-25'}；每年：dueDates {Y:'01-31'}；沒設就是這一期的最後一天。
export function periodDueDate(task, period) {
  if (isMonthlyTask(task)) return monthlyDueDate(task, period);
  const range = periodRange(task?.repeat, period);
  if (!range) return '';
  if (task.repeat === 'weekly') return addDays(range.from, (task.dueDay >= 1 && task.dueDay <= 7 ? task.dueDay : 5) - 1);
  return dayInRange(range, task.dueDates?.[task.repeat === 'semester' ? period.slice(-2) : 'Y']) || range.to;
}
export function effectiveDueDate(task, now = Date.now()) {
  return isRepeatTask(task) ? periodDueDate(task, taskPeriod(task, now)) : (task.dueDate || '');
}
export function periodLabel(period) {
  period = period || '';
  if (MONTH.test(period)) { const [y, m] = period.split('-'); return y + ' 年 ' + Number(m) + ' 月'; }
  if (DAY.test(period)) { const to = addDays(period, 6); return period.slice(5).replace('-', '/') + ' 到 ' + to.slice(5).replace('-', '/') + ' 這週'; }
  if (PERIOD_SHAPE.quarterly.test(period)) return period.slice(0, 4) + ' 年第 ' + period.at(-1) + ' 季';
  if (PERIOD_SHAPE.semester.test(period)) return (Number(period.slice(0, 4)) - 1911) + ' 學年' + (period.endsWith('S1') ? '上' : '下') + '學期';
  if (PERIOD_SHAPE.yearly.test(period)) return period + ' 年';
  return '';
}
export function dueRuleLabel(task) {
  if (task?.repeat === 'weekly') return '每週' + WEEKDAY[(task.dueDay >= 1 && task.dueDay <= 7 ? task.dueDay : 5) - 1] + '前';
  if (isRepeatTask(task) && !isMonthlyTask(task)) {
    const md = key => (task.dueDates?.[key] || '').replace('-', '/');
    if (task.repeat === 'semester' && (md('S1') || md('S2'))) return '每學期（上學期 ' + (md('S1') || '1/31') + '、下學期 ' + (md('S2') || '7/31') + ' 前）';
    return REPEATS[task.repeat] + (task.repeat === 'yearly' && md('Y') ? ' ' + md('Y') + ' 前' : '結束前');
  }
  return validDueDay(task.dueDay) ? '每月 ' + task.dueDay + ' 日前' : '每月月底前';
}
// 可檢視的期別：從派出那一期到現在，新到舊；沒人繳交的期別也保留。不會出現未來的期別。
export function taskPeriods(task, subs, now = Date.now()) {
  if (!isRepeatTask(task)) return [];
  const shape = PERIOD_SHAPE[task.repeat], current = taskPeriod(task, now);
  const set = new Set([current]);
  for (const s of subs) if (shape.test(s.period || '') && s.period <= current) set.add(s.period);
  if (shape.test(task.startPeriod || '')) {
    for (let p = current, n = 0; p > task.startPeriod && n < MAX_PERIODS; n++) {
      p = periodOfDay(task.repeat, addDays(periodRange(task.repeat, p).from, -1));
      set.add(p);
    }
  }
  return [...set].sort().reverse();
}
// 這個任務真正開始算的期別：派出時當期已過截止日的，從下一期開始
export function firstPeriod(task, now = Date.now()) {
  const current = taskPeriod(task, now);
  if (!current || periodDueDate(task, current) >= taipeiDay(now)) return current;
  return periodOfDay(task.repeat, addDays(periodRange(task.repeat, current).to, 1));
}
export function activePeriods(task, subs, now = Date.now()) {
  return taskPeriods(task, subs, now).filter(p => p >= (task.startPeriod || ''));
}
// 已經過了截止日的期別（含本期），新到舊
export function overduePeriods(task, subs, now = Date.now()) {
  const today = taipeiDay(now);
  return activePeriods(task, subs, now).filter(p => periodDueDate(task, p) < today);
}
// 站內催繳只算當期；換期後舊的催繳不再顯示
export function reminderActive(task, now = Date.now()) {
  return !isRepeatTask(task) || task.reminderPeriod === taskPeriod(task, now);
}
// 新增繳交時同任務 + 同班級 + 同學生 + 同期別才累加
export function sameSubmissionSlot(task, sub, { classId, studentName, period }) {
  return sub.classId === classId && (sub.studentName || '') === studentName
    && (!isRepeatTask(task) || sub.period === period);
}
