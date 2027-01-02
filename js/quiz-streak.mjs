// 連續未達標：每週小考由新到舊，同一位學生連續幾次低於自己的目標。
// 缺考或還沒登記的週次略過不算；中間隔超過三週（例如寒暑假）就不算連續。
const DAY = 86400000, MAX_GAP = 21;
export const STREAK_CALL = 2, STREAK_MEET = 4, STREAK_WEEKS = 8;
const gap = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);
// 逐週餵入（新到舊）。回傳 false 表示已經沒有需要再往前看的學生
export function streakCounter() {
  const students = new Map();
  return {
    add(header, rows) {
      (header.roster || []).forEach((name, i) => {
        const x = students.get(name) || { student:name, count:0, from:'', last:'', open:true };
        students.set(name, x);
        const row = rows[i];
        if (!x.open || !row || row.absent || !Number.isFinite(row.score) || !Number.isFinite(row.target)) return;
        if (row.score >= row.target || (x.from && gap(header.date, x.from) > MAX_GAP)) { x.open = false; return; }
        x.count++; x.from = header.date; x.last ||= header.date;
      });
      return [...students.values()].some(x => x.open);
    },
    // today：最近一次離今天超過三週的不提示
    result: today => [...students.values()].filter(x => x.count >= STREAK_CALL && gap(x.last, today) <= MAX_GAP)
      .map(({ student, count, from, last }) => ({ student, count, from, last, level:count >= STREAK_MEET ? 'meet' : 'call' }))
  };
}
export const STREAK_STEP = {
  call:'請電訪家長、安排加強輔導，並記在電訪表。',
  meet:'請報告主任、約家長面談，並訂書面補強計畫。'
};
// 一班的連續未達標。readWeek(id) 讀那一週的 {header, rows}；weeks 是 [{id, date}]
export async function classStreaks(weeks, today, readWeek, alive = () => true) {
  const counter = streakCounter();
  for (const w of weeks.filter(w => w.date <= today).sort((a, b) => b.date.localeCompare(a.date)).slice(0, STREAK_WEEKS)) {
    if (!alive()) return [];
    const record = await readWeek(w.id);
    if (record && !counter.add(record.header, record.rows)) break;
  }
  return counter.result(today);
}
