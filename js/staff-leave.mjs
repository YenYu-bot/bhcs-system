// 已核准的員工請假：只有姓名、日期、時段和代理人，不含假別與原因。
// 由 Apps Script 每 10 分鐘從請假系統同步到 scheduleConfig/staffLeave，網頁只讀不寫。
import { doc, getDocFromServer } from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js';
const DAY = /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const STALE_MS = 24 * 3600000;
export const staffLeaveRef = db => doc(db, 'scheduleConfig', 'staffLeave');
const WEEK = '日一二三四五六';
export function readStaffLeave(data) {
  const text = v => typeof v === 'string' ? v : '';
  const items = (Array.isArray(data?.items) ? data.items : []).filter(x => DAY.test(x?.date || '') && text(x.name)).map(x => ({
    date:x.date, teacherId:text(x.teacherId), name:text(x.name), deputy:text(x.deputy),
    start:TIME.test(x.start || '') && TIME.test(x.end || '') ? x.start : '', end:TIME.test(x.start || '') && TIME.test(x.end || '') ? x.end : ''
  })).sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name, 'zh-Hant'));
  return { items, syncedAt:Number(data?.syncedAt) || 0 };
}
export const leaveTime = x => x.start ? x.start + ' 到 ' + x.end : '整天';
const dayLabel = d => Number(d.slice(5, 7)) + '/' + Number(d.slice(8)) + '（' + WEEK[new Date(d + 'T00:00:00Z').getUTCDay()] + '）';
const addDay = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
function el(tag, text = '', cls = '') { const n = document.createElement(tag); if (text) n.textContent = text; if (cls) n.className = cls; return n; }

// options.classesOn(teacherId, date)：主任端用，回傳當天這位老師要上的班 [{id, name, sub}]；openSub(classId, item)：打開代課設定
export async function renderStaffLeave(root, { db, today, active, days = 7, classesOn, openSub }) {
  if (!root) return;
  root.replaceChildren();
  let data;
  try { data = (await getDocFromServer(staffLeaveRef(db))).data(); } catch { data = null; }
  if (!active()) return;
  if (!data) return;   // 同步還沒啟用：不顯示空的區塊
  const plan = readStaffLeave(data), admin = !!classesOn, last = addDay(today, days);
  const rows = plan.items.filter(x => x.date >= today && x.date <= last), stale = Date.now() - plan.syncedAt > STALE_MS;
  if (!rows.length && !(admin && stale)) return;
  const panel = el('section', '', 'card at-panel');
  panel.append(el('h2', '🗓 同仁請假', 'card-title'));
  if (stale) panel.append(el('p', '請假資料超過一天沒有更新，可能不是最新的' + (admin ? '，請檢查 Apps Script 的執行記錄。' : '。'), 'at-note at-attention'));
  const list = el('ul', '', 'at-list');
  for (const x of rows) {
    const li = el('li', '', 'at-row');
    li.append(el('span', x.date === today ? '今天' : dayLabel(x.date), 'tag ' + (x.date === today ? 'tag-yellow' : 'tag-blue')),
      el('span', x.name, 'at-name'), el('span', leaveTime(x) + (x.deputy ? ' · 代理：' + x.deputy : ''), 'at-meta'));
    if (admin) {
      const classes = x.teacherId ? classesOn(x.teacherId, x.date) : [];
      if (!x.teacherId) li.append(el('span', '找不到對應的老師帳號', 'at-meta'));
      for (const c of classes) {
        if (c.sub) { li.append(el('span', c.name + '：' + c.sub + ' 代課', 'tag tag-green')); continue; }
        const b = el('button', '設定 ' + c.name + ' 代課', 'btn btn-ghost btn-sm'); b.type = 'button'; b.onclick = () => openSub(c.id, x); li.append(b);
      }
    }
    list.append(li);
  }
  panel.append(list); root.append(panel);
}
