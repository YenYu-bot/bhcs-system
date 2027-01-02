// 定期工作：沿用 tasks／taskSubs，同一筆任務依期別重新計算，用文字回報、不必上傳照片。
// 每人每期一份回報，文件代號固定為「任務__期別__帳號」，重複按也不會多一筆。
import { addDoc, collection, doc, getDocsFromServer, query, runTransaction, serverTimestamp, updateDoc, where } from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js';
import { REPEATS, activePeriods, dueRuleLabel, firstPeriod, isRepeatTask, isTextTask, periodDueDate, periodLabel, taipeiDay, taskPeriod } from './task-repeat.mjs?v=20270102-student-photos';
export const DIRECTOR = 'admin';
const MAX_NOTE = 400;
const mounts = new WeakMap();
// 從手冊已寫的工作整理，沒有新增工作；主任可以改字、改期限再派。
export const ROUTINE_SUGGESTIONS = [
  { title:'通知繳費', desc:'學費每月 5 日前通知繳費。（2-3）', repeat:'monthly', dueDay:5, who:'行政' },
  { title:'未繳費電話提醒', desc:'15 日仍未繳的電話提醒。（2-3）', repeat:'monthly', dueDay:15, who:'行政' },
  { title:'補收臨時訂餐餐費', desc:'補收上個月的臨時訂餐餐費。（2-3、2-5）', repeat:'monthly', dueDay:null, who:'行政' },
  { title:'盤點耗材、試卷與憑證', desc:'每月最後一個上班日盤點。（2-3）', repeat:'monthly', dueDay:null, who:'行政' },
  { title:'核薪時給遲到提醒', desc:'當月遲到早退超過 15 分鐘的人，給書面提醒並登記日期。（第 21 條）', repeat:'monthly', dueDay:10, who:'主任' },
  { title:'召開勞資會議', desc:'至少每三個月一次，會議紀錄簽署並留存。（第 41 條）', repeat:'quarterly', who:'主任' },
  { title:'期初會議', desc:'開學前依附錄的檢核表確認各項準備。（附錄）', repeat:'semester', dueDates:{S1:'08-31',S2:'02-10'}, who:'主任、行政' },
  { title:'回報訂書', desc:'最晚開學前 3 週把書名、出版社、本數報給櫃台。（1-3、3-3、4-3）', repeat:'semester', dueDates:{S1:'08-10',S2:''}, who:'班導師、授課老師' },
  { title:'交教學進度表', desc:'開學第二週結束前交主任核定。（3-5）', repeat:'semester', dueDates:{S1:'09-14',S2:'02-24'}, who:'授課老師' },
  { title:'更新接送名單與接送人', desc:'更新學生資料、接送名單、接送人和法院文件。（1-5、共通規定）', repeat:'semester', dueDates:{S1:'09-14',S2:'02-24'}, who:'安親班導師' },
  { title:'避難疏散與點名演練', desc:'每學期一次停電、地震、火災的演練。（共通規定）', repeat:'semester', who:'主任' },
  { title:'大掃除', desc:'每學期參加大掃除。（各章第 3 節）', repeat:'semester', who:'全體' },
  { title:'結算班級人數', desc:'和接班時的人數比較。（1-9、3-9、4-9）', repeat:'semester', who:'主任' },
  { title:'核對特休並書面通知', desc:'核對前一年的特休結算，把今年的特休日數和剩餘日數用書面通知員工。（第 10 條）', repeat:'yearly', dueDates:{Y:'01-31'}, who:'主任' }
];

function el(tag, text = '', cls = '') {
  const n = document.createElement(tag);
  if (text) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
function btn(label, primary = false) {
  const n = el('button', label, 'btn btn-sm ' + (primary ? 'btn-teal' : 'btn-ghost'));
  n.type = 'button'; return n;
}
function field(label, node) {
  const w = el('label', '', 'la-field');
  node.setAttribute('aria-label', label);
  w.append(el('span', label, 'field-label'), node); return w;
}
function note(text = '') { const n = el('p', text, 'la-note'); n.setAttribute('role', 'status'); return n; }
const dateLabel = ms => new Date((ms || 0) + 8 * 3600000).toISOString().slice(0, 10);
export const isRoutine = task => isTextTask(task) && isRepeatTask(task);
export const routineSubId = (taskId, period, userId) => taskId + '__' + period + '__' + userId;
// 某人某一期的狀態：done 已完成、returned 退回、overdue 逾期、open 待完成
export function routineState(task, subs, userId, period, now = Date.now()) {
  const sub = subs.find(s => s.taskId === task._id && s.teacherId === userId && s.period === period);
  const late = periodDueDate(task, period) < taipeiDay(now);
  if (sub && sub.status !== 'rejected') return { key:'done', sub };
  return { key:sub ? 'returned' : late ? 'overdue' : 'open', sub, late };
}
// 還沒完成的期別，新到舊
export function openRoutinePeriods(task, subs, userId, now = Date.now()) {
  return activePeriods(task, subs.filter(s => s.taskId === task._id), now)
    .map(period => ({ period, ...routineState(task, subs, userId, period, now) })).filter(x => x.key !== 'done');
}
const LABEL = { done:'已完成', returned:'退回補做', overdue:'逾期', open:'待完成' };
function stateTag(key) { return el('span', LABEL[key], 'tag ' + (key === 'done' ? 'tag-green' : key === 'open' ? 'tag-yellow' : 'tag-red')); }

async function complete(db, task, period, who, text) {
  return runTransaction(db, async tx => {
    const ref = doc(db, 'taskSubs', routineSubId(task._id, period, who.id)), old = await tx.get(ref), now = Date.now();
    if (old.exists() && old.data().status !== 'rejected') return false;
    const data = { taskId:task._id, taskTitle:task.title, teacherId:who.id, teacherName:who.name, classId:'', className:'', studentName:'',
      photos:[], note:text, period, status:'submitted', reviewNote:'', submittedAt:old.exists() ? old.data().submittedAt || now : now, updatedAt:now };
    tx.set(ref, data); return true;
  });
}
function completeForm(task, period, onSave) {
  const box = el('details', '', 'la-edit'), form = el('form', '', 'la-form'), text = el('textarea', '', 'field-input'), status = note();
  text.rows = 2; text.maxLength = MAX_NOTE; text.required = true; text.placeholder = '做了什麼、結果如何。其他老師看得到，請不要寫學生或家長的個人狀況。';
  const go = btn('送出完成回報', true); go.type = 'submit';
  form.append(field('完成情況', text), go, status);
  form.onsubmit = async ev => {
    ev.preventDefault();
    if (go.disabled) return;
    if (!text.value.trim()) { status.textContent = '請寫完成情況。'; return; }
    go.disabled = true; status.textContent = '正在儲存…';
    try { await onSave(text.value.trim()); } catch { status.textContent = '還沒確認存檔，請重新開啟清單再看。'; go.disabled = false; }
  };
  box.append(el('summary', '回報完成'), form); return box;
}

export function clearRoutineTasks(root) { if (root) { mounts.delete(root); root.replaceChildren(); } }

// 老師端：本期與還沒完成的前幾期。tasks／subs 由主管交辦頁一次讀好傳進來。
export function renderRoutineTeacher(root, { db, user, tasks, subs, reload, toast }) {
  root.replaceChildren();
  const mine = tasks.filter(isRoutine);
  if (!mine.length) return;
  const panel = el('section', '', 'card la-panel');
  panel.append(el('h2', '定期工作', 'card-title'));
  for (const task of mine) {
    const card = el('article', '', 'la-task'), head = el('div', '', 'la-header');
    const open = openRoutinePeriods(task, subs, user.id), now = taskPeriod(task);
    head.append(el('h3', task.title), el('span', '🔁 ' + dueRuleLabel(task), 'la-status'));
    card.append(head);
    if (task.desc) card.append(el('p', task.desc, 'la-copy'));
    if (task.startPeriod > now) card.append(el('p', '從 ' + periodLabel(task.startPeriod) + ' 開始。', 'la-note'));
    else if (!open.some(x => x.period === now)) {
      const done = routineState(task, subs, user.id, now).sub;
      card.append(el('p', '✅ ' + periodLabel(now) + ' 已完成' + (done ? '（' + dateLabel(done.updatedAt) + '）' : ''), 'la-note'));
    }
    for (const x of open) {
      const row = el('div', '', 'rt-period'), line = el('p', '', 'la-note');
      line.append(stateTag(x.key), document.createTextNode(' ' + periodLabel(x.period) + '，截止 ' + periodDueDate(task, x.period)));
      row.append(line);
      if (x.key === 'returned' && x.sub.reviewNote) row.append(el('p', '主任請補做：' + x.sub.reviewNote, 'la-copy'));
      row.append(completeForm(task, x.period, async text => {
        await complete(db, task, x.period, user, text); toast('已回報完成。'); await reload();
      }));
      card.append(row);
    }
    panel.append(card);
  }
  root.append(panel);
}

// 主任端：派定期工作、看每一期誰還沒做
export function renderRoutineAdmin(root, { db, user, active, teachers, toast, confirm }) {
  const ticket = {}; mounts.set(root, ticket);
  const alive = () => mounts.get(root) === ticket && active();
  const people = [{ userId:DIRECTOR, name:'主任' }, ...teachers.filter(t => t.userId !== DIRECTOR)];
  const nameOf = id => people.find(t => t.userId === id)?.name || id;
  const section = el('section', '', 'card la-panel'), body = el('div'), feedback = note(), head = el('div', '', 'la-header'), refresh = btn('更新定期工作');
  head.append(el('h2', '定期工作', 'card-title'), refresh);
  section.append(head, el('p', '設定一次，每一期會自動重新出現；沒做的期別會一直留著。老師用文字回報，不必上傳照片。', 'la-note'), dispatchForm(), feedback, body);
  root.replaceChildren(section);

  function dispatchForm() {
    const box = el('details', '', 'la-edit'), form = el('form', '', 'la-form'), status = note();
    box.append(el('summary', '新增定期工作'));
    const input = (tag, max) => { const n = el(tag, '', tag === 'select' ? 'select-input' : 'field-input'); if (max) n.maxLength = max; return n; };
    const preset = input('select'), title = input('input', 100), desc = input('textarea', 600), repeat = input('select');
    desc.rows = 3; title.required = true;
    preset.replaceChildren(new Option('自己填寫', ''), ...ROUTINE_SUGGESTIONS.map((s, i) => new Option(REPEATS[s.repeat] + '｜' + s.title + '（' + s.who + '）', String(i))));
    repeat.replaceChildren(...Object.entries(REPEATS).map(([k, v]) => new Option(v, k)));
    repeat.value = 'monthly';
    const week = input('select'), month = input('select'), s1 = input('input', 5), s2 = input('input', 5), y = input('input', 5);
    week.replaceChildren(...['週一','週二','週三','週四','週五','週六','週日'].map((v, i) => new Option(v, String(i + 1)))); week.value = '5';
    month.replaceChildren(new Option('月底', ''), ...Array.from({ length:28 }, (_, i) => new Option((i + 1) + ' 日', String(i + 1))));
    for (const n of [s1, s2, y]) n.placeholder = '月/日，不填就是最後一天';
    const due = { weekly:[field('每週截止', week)], monthly:[field('每月截止', month)], quarterly:[], semester:[field('上學期截止（8 月到 1 月）', s1), field('下學期截止（2 月到 7 月）', s2)], yearly:[field('每年截止', y)] };
    const sync = () => { for (const [k, list] of Object.entries(due)) for (const n of list) n.hidden = repeat.value !== k; };
    const who = el('fieldset', '', 'rt-people'); who.append(el('legend', '負責人'));
    for (const t of people) {
      const l = el('label'), c = el('input'); c.type = 'checkbox'; c.value = t.userId; l.append(c, document.createTextNode(' ' + t.name)); who.append(l);
    }
    const md = v => (v || '').replace('-', '/');
    preset.onchange = () => {
      const s = ROUTINE_SUGGESTIONS[Number(preset.value)];
      if (preset.value === '' || !s) return;
      title.value = s.title; desc.value = s.desc; repeat.value = s.repeat; month.value = s.dueDay ? String(s.dueDay) : '';
      s1.value = md(s.dueDates?.S1); s2.value = md(s.dueDates?.S2); y.value = md(s.dueDates?.Y); sync();
      status.textContent = '手冊寫的負責人：' + s.who + '。請勾選實際負責的人。';
    };
    repeat.onchange = sync; sync();
    const go = btn('派出定期工作', true); go.type = 'submit';
    form.append(field('從手冊帶入', preset), field('工作名稱', title), field('要做什麼、做到什麼程度', desc), field('多久一次', repeat), ...Object.values(due).flat(), who, go, status);
    // 月/日 → 'MM-DD'；null 表示格式錯
    const parse = v => {
      v = v.trim(); if (!v) return '';
      const m = /^(\d{1,2})[/-](\d{1,2})$/.exec(v); if (!m) return null;
      const a = Number(m[1]), b = Number(m[2]);
      return a >= 1 && a <= 12 && b >= 1 && b <= new Date(Date.UTC(2028, a, 0)).getUTCDate() ? String(a).padStart(2, '0') + '-' + String(b).padStart(2, '0') : null;
    };
    form.onsubmit = async ev => {
      ev.preventDefault();
      if (go.disabled || !alive()) return;
      const assignees = [...who.querySelectorAll('input:checked')].map(c => c.value);
      if (!title.value.trim()) { status.textContent = '請填工作名稱。'; return; }
      if (!assignees.length) { status.textContent = '請至少勾選一位負責人。'; return; }
      const task = { title:title.value.trim(), desc:desc.value.trim(), proof:'text', repeat:repeat.value, dueDate:'', minPhotos:0, assignees, status:'open', createdBy:user.id, createdAt:Date.now() };
      if (task.repeat === 'weekly') task.dueDay = Number(week.value);
      if (task.repeat === 'monthly') task.dueDay = month.value ? Number(month.value) : null;
      const dates = task.repeat === 'semester' ? { S1:parse(s1.value), S2:parse(s2.value) } : task.repeat === 'yearly' ? { Y:parse(y.value) } : null;
      if (dates) {
        if (Object.values(dates).includes(null)) { status.textContent = '截止日請寫「月/日」，例如 9/15。'; return; }
        const half = d => { const m = Number(d.slice(0, 2)); return m >= 2 && m <= 7 ? 'S2' : 'S1'; };
        if (task.repeat === 'semester' && ['S1', 'S2'].some(k => dates[k] && half(dates[k]) !== k)) { status.textContent = '上學期請填 8 月到 1 月的日期，下學期請填 2 月到 7 月的日期。'; return; }
        task.dueDates = dates;
      }
      task.startPeriod = firstPeriod(task);
      go.disabled = true; status.textContent = '正在派出…';
      try {
        await addDoc(collection(db, 'tasks'), task);
        if (!alive()) return;
        toast('已派出定期工作：' + task.title); form.reset(); repeat.value = 'monthly'; week.value = '5'; sync();
        status.textContent = '已派出，從 ' + periodLabel(task.startPeriod) + ' 開始。';
        await load();
      } catch { if (alive()) status.textContent = '未能確認派出，請更新清單再看。'; }
      finally { go.disabled = false; }
    };
    box.append(form); return box;
  }

  function card(task, subs) {
    const box = el('article', '', 'la-task'), top = el('div', '', 'la-header'), closed = task.status === 'closed';
    top.append(el('h3', task.title), el('span', closed ? '已停止' : '🔁 ' + dueRuleLabel(task), 'la-status'));
    box.append(top);
    if (task.desc) box.append(el('p', task.desc, 'la-copy'));
    const own = subs.filter(s => s.taskId === task._id), periods = activePeriods(task, own), now = taskPeriod(task);
    if (!periods.length) box.append(el('p', '從 ' + periodLabel(task.startPeriod) + ' 開始。', 'la-note'));
    const draw = (period, host) => {
      host.append(el('p', periodLabel(period) + '，截止 ' + periodDueDate(task, period), 'la-note'));
      for (const id of task.assignees || []) {
        const s = routineState(task, own, id, period), row = el('div', '', 'rt-row');
        row.append(stateTag(s.key), el('span', nameOf(id) + (s.sub ? '（' + dateLabel(s.sub.updatedAt) + '）' : '')));
        if (s.sub?.note) row.append(el('span', s.sub.note, 'la-note'));
        if (s.key === 'returned' && s.sub.reviewNote) row.append(el('span', '退回：' + s.sub.reviewNote, 'la-note'));
        if (s.key === 'done' && !closed) {
          const back = btn('退回'); back.onclick = () => giveBack(s.sub, back); row.append(back);
        }
        if (s.key !== 'done' && id === DIRECTOR && !closed) row.append(completeForm(task, period, async text => {
          await complete(db, task, period, { id:DIRECTOR, name:'主任' }, text); toast('已登記完成。'); await load();
        }));
        host.append(row);
      }
    };
    if (periods.includes(now)) draw(now, box);
    const past = periods.filter(p => p !== now);
    if (past.length) {
      const missed = past.filter(p => (task.assignees || []).some(id => routineState(task, own, id, p).key !== 'done'));
      const d = el('details', '', 'la-edit');
      d.append(el('summary', '過去 ' + past.length + ' 期' + (missed.length ? '，' + missed.length + ' 期有人沒做' : '，都完成了')));
      d.open = missed.length > 0; for (const p of past) draw(p, d); box.append(d);
    }
    const toggle = btn(closed ? '重新開始' : '停止這項工作');
    toggle.onclick = async () => {
      if (!alive() || toggle.disabled || (!closed && !confirm('停止「' + task.title + '」？已經回報的紀錄會保留。'))) return;
      toggle.disabled = true;
      try { await updateDoc(doc(db, 'tasks', task._id), { status:closed ? 'open' : 'closed', updatedAt:Date.now() }); await load(); }
      catch { if (alive()) { feedback.textContent = '未能確認變更，請更新清單再看。'; toggle.disabled = false; } }
    };
    box.append(toggle); return box;
  }
  async function giveBack(sub, button) {
    const why = window.prompt('請寫要補做什麼：');
    if (!alive() || !why?.trim()) return;
    button.disabled = true;
    try { await updateDoc(doc(db, 'taskSubs', sub._id), { status:'rejected', reviewNote:why.trim().slice(0, MAX_NOTE), reviewedAt:serverTimestamp() }); await load(); }
    catch { if (alive()) { feedback.textContent = '未能確認退回，請更新清單再看。'; button.disabled = false; } }
  }
  async function load() {
    if (!alive()) return;
    refresh.disabled = true; feedback.textContent = '正在讀取…';
    try {
      const snap = await getDocsFromServer(query(collection(db, 'tasks'), where('proof', '==', 'text')));
      const tasks = snap.docs.map(d => ({ ...d.data(), _id:d.id })).filter(isRoutine).sort((a, b) => (a.status === 'closed') - (b.status === 'closed') || (b.createdAt || 0) - (a.createdAt || 0));
      const subs = (await Promise.all(tasks.map(t => getDocsFromServer(query(collection(db, 'taskSubs'), where('taskId', '==', t._id)))))).flatMap(s => s.docs.map(d => ({ ...d.data(), _id:d.id })));
      if (!alive()) return;
      body.replaceChildren(...tasks.map(t => card(t, subs)));
      feedback.textContent = tasks.length ? '' : '還沒有定期工作。';
    } catch { if (alive()) { body.replaceChildren(); feedback.textContent = '讀不到定期工作，請更新再試。'; } }
    finally { if (alive()) refresh.disabled = false; }
  }
  refresh.onclick = load; load();
}
