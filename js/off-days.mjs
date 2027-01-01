// 打掃期限不計入的日子：週六、週日、國定假日，以及主任標示的日期（全部人或某位老師請假）。
// 存在 scheduleConfig/cleaningDays：{ off:[{date, teacherId}]（teacherId 空白＝全部）, work:[date]（國定假日但照常計入） }
// 國定假日的固定清單和 gas/Code.gs 的 ENVIRONMENT_HOLIDAYS 要一致；補假日由主任自行加入。
export const HOLIDAYS = {
  '2026-12-25':'行憲紀念日', '2027-01-01':'開國紀念日', '2027-02-04':'小年夜', '2027-02-05':'除夕', '2027-02-06':'春節初一', '2027-02-07':'春節初二',
  '2027-02-08':'春節初三', '2027-02-28':'和平紀念日', '2027-04-04':'兒童節', '2027-04-05':'清明節', '2027-05-01':'勞動節', '2027-06-09':'端午節',
  '2027-09-15':'中秋節', '2027-09-28':'教師節', '2027-10-10':'國慶日', '2027-10-25':'臺灣光復節', '2027-12-25':'行憲紀念日'
};
const DAY = /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const MAX_LOOKBACK = 21;
export const shiftDay = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
// leave：scheduleConfig/staffLeave，已核准的整天假也不計入本人的期限
export function readOffDays(data, leave) {
  const off = (Array.isArray(data?.off) ? data.off : []).filter(x => DAY.test(x?.date || '')).map(x => ({ date:x.date, teacherId:typeof x.teacherId === 'string' ? x.teacherId : '' }));
  for (const x of Array.isArray(leave?.items) ? leave.items : []) {
    if (DAY.test(x?.date || '') && typeof x.teacherId === 'string' && x.teacherId && !x.start) off.push({ date:x.date, teacherId:x.teacherId });
  }
  const work = (Array.isArray(data?.work) ? data.work : []).filter(d => DAY.test(d));
  return { off, work };
}
// 這一天為什麼不計入；要計入就回傳 ''
export function offReason(config, day, teacherId) {
  const dow = new Date(day + 'T00:00:00Z').getUTCDay();
  if (dow === 0 || dow === 6) return 'weekend';
  if (config.off.some(x => x.date === day && x.teacherId === '')) return 'closed';
  if (config.off.some(x => x.date === day && x.teacherId && x.teacherId === teacherId)) return 'leave';
  return HOLIDAYS[day] && !config.work.includes(day) ? 'holiday' : '';
}
export function addWorkdays(config, day, n, teacherId) {
  while (n > 0) { day = shiftDay(day, 1); if (!offReason(config, day, teacherId)) n--; }
  return day;
}
// 往回找到兩個計入日為止要看的日期；放長假時最多看 MAX_LOOKBACK 天
export function lookback(config, day, teacherId) {
  const out = [];
  for (let left = 2; left > 0 && out.length < MAX_LOOKBACK;) {
    day = shiftDay(day, -1); out.push(day);
    if (!offReason(config, day, teacherId)) left--;
  }
  return out;
}
