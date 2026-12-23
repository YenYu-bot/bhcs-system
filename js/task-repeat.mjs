// 作業抽查「每月重複」：同一筆任務每個月重新計算進度。
// 每筆繳交記錄 (taskSubs) 帶 period:'YYYY-MM'，照片仍存在原本的 taskPhotos，
// 只是用繳交記錄的月份分開，所以上個月的照片一直留在上個月。
const MONTH = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;

export function isMonthlyTask(task) {
  return task?.repeat === 'monthly';
}
// 台北時間的月份鍵，例如 '2026-12'
export function taipeiMonth(now = Date.now()) {
  return new Date(now + 8 * 3600000).toISOString().slice(0, 7);
}
// 這個任務「現在」對應的月份；不重複的任務回傳 ''
export function taskPeriod(task, now = Date.now()) {
  return isMonthlyTask(task) ? taipeiMonth(now) : '';
}
// 只留下指定月份的繳交；不重複的任務全部保留（舊行為）
export function subsInPeriod(task, subs, period = taskPeriod(task)) {
  if (!isMonthlyTask(task)) return subs;
  return subs.filter(s => s.period === period);
}
export function validDueDay(day) {
  return Number.isInteger(day) && day >= 1 && day <= 28;
}
function lastDay(period) {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
// 每月任務在某個月的截止日：dueDay 1–28，沒設就是月底
export function monthlyDueDate(task, period) {
  if (!MONTH.test(period)) return '';
  const day = validDueDay(task.dueDay) ? task.dueDay : lastDay(period);
  return period + '-' + String(day).padStart(2, '0');
}
export function effectiveDueDate(task, now = Date.now()) {
  return isMonthlyTask(task) ? monthlyDueDate(task, taipeiMonth(now)) : (task.dueDate || '');
}
export function periodLabel(period) {
  if (!MONTH.test(period || '')) return '';
  const [y, m] = period.split('-');
  return y + ' 年 ' + Number(m) + ' 月';
}
export function dueRuleLabel(task) {
  return validDueDay(task.dueDay) ? '每月 ' + task.dueDay + ' 日前' : '每月月底前';
}
// 可檢視的月份：有繳交的月份加上本月，新到舊；不會出現未來的月份
export function taskPeriods(task, subs, now = Date.now()) {
  if (!isMonthlyTask(task)) return [];
  const current = taipeiMonth(now);
  const set = new Set([current]);
  for (const s of subs) if (MONTH.test(s.period || '') && s.period <= current) set.add(s.period);
  return [...set].sort().reverse();
}
// 站內催繳只算當月；換月後舊的催繳不再顯示
export function reminderActive(task, now = Date.now()) {
  return !isMonthlyTask(task) || task.reminderPeriod === taipeiMonth(now);
}
// 新增繳交時同任務 + 同班級 + 同學生 + 同月份才累加
export function sameSubmissionSlot(task, sub, { classId, studentName, period }) {
  return sub.classId === classId && (sub.studentName || '') === studentName
    && (!isMonthlyTask(task) || sub.period === period);
}
