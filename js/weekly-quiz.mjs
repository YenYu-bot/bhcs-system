// The weekly requirement is independent of the existing journal exam history.
const DATE = /^20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const EXEMPT_CLASSES = new Set(['巫老師', '劉老師', '薛老師']);
const EXEMPT_SUBJECT = /國\s*文|社\s*會/u;
export function quizExemption(cls) {
  const name = String(cls?.name || '').trim();
  if (EXEMPT_CLASSES.has(name)) return '指定免排班級';
  if (EXEMPT_SUBJECT.test(name) || EXEMPT_SUBJECT.test(String(cls?.subject || ''))) return '國文／社會科免排';
  return '';
}
export function validQuizDate(value) {
  if (!DATE.test(value)) return false;
  const d = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+d) && d.toISOString().slice(0, 10) === value;
}
export function quizWeek(date) {
  if (!validQuizDate(date)) return '';
  const monday = new Date(date + 'T00:00:00Z');
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const key = monday.toISOString().slice(0, 10);
  return validQuizDate(key) ? key : '';
}
export function quizWeekDays(date) {
  const week = quizWeek(date);
  return week ? Array.from({length:7}, (_, i) => new Date(Date.parse(week + 'T00:00:00Z') + i * 86400000).toISOString().slice(0, 10)) : [];
}
export function validQuizTarget(n) { return Number.isInteger(n) && n >= 60 && n <= 100; }
export function validQuizScore(n) { return Number.isFinite(n) && n >= 0 && n <= 100; }
export function quizActions(target, score) {
  if (!validQuizTarget(target) || !validQuizScore(score)) return [];
  if (score >= target) return [''];
  return score < 60 || target - score > 15 ? ['tutoring'] : ['worksheet', 'tutoring'];
}
export function quizRowError(row, quizDate, today) {
  if (!validQuizTarget(row.target)) return '請設定 60～100 分的整數目標';
  if (row.score != null && !validQuizScore(row.score)) return '成績須為 0～100 分';
  if (row.absent && row.score != null) return '缺考不應填分數';
  if (quizDate > today && (row.score != null || row.absent)) return '只能為今天或已過的日期登記成績／缺考';
  const choices = row.score == null ? [''] : quizActions(row.target, row.score);
  if (!choices.includes(row.action)) return choices.length === 1 && choices[0] === 'tutoring' ? '須安排輔導' : '請選擇輔導或加發試卷';
  if (row.action === 'tutoring' && (!validQuizDate(row.actionDate) || !TIME.test(row.actionTime))) return '請填寫輔導日期與時間，並記得與家長確認';
  if (row.action !== 'tutoring' && row.actionTime) return '只有輔導需要填寫時間';
  if (row.actionDate && (!row.action || !validQuizDate(row.actionDate) || row.actionDate < quizDate)) return '安排日期不得早於小考日期';
  if (row.done && (!row.action || quizDate > today || row.actionDate > today)) return '尚不能標為已完成';
  return '';
}
export function quizProgress(record) {
  if (!record) return {state:'missing', scores:0, absent:0, pending:0, done:0};
  const rows = record.rows;
  const scores = rows.filter(r=>r && validQuizScore(r.score)).length;
  const absent = rows.filter(r=>r?.absent).length;
  const pending = rows.filter(r=>r?.action && !r.done).length;
  const done = rows.filter(r=>r?.action && r.done).length;
  return {state:!scores ? 'planned' : scores + absent < record.header.roster.length ? 'partial' : 'recorded',scores,absent,pending,done};
}
