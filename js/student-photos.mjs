// 每位學生各一格的照片檢查（例如每月講義檢查）。沿用 tasks／taskSubs／taskPhotos：
//   tasks.proof === 'students'；targets 可帶 since（從哪一期開始算這一班）。
//   taskSubs 每位老師 × 每班 × 每期一筆，代號固定；checks 記每位學生的照片代號，或沒檢查到的原因和補查日期。
//   photos 欄位只在全班都處理完時才填，讓只看張數的舊程式（LINE 逾期名單）判斷正確。
//   照片一張一筆放在 taskPhotos，畫面先只列名單，點開才讀那一張。
import { collection, doc, runTransaction } from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js';
import { prepareFollowupPhoto } from './followup-photo.mjs?v=20270102-student-photos';
import { activePeriods, isRepeatTask, isStudentTask, periodDueDate, periodLabel, taipeiDay, taskPeriod } from './task-repeat.mjs?v=20270102-student-photos';

export const MAX_PER_STUDENT = 3;
export const MAX_REASON = 100;
// 一張最多 16 萬字元（約 160 KB）：看得清楚字跡，也不會太快用完免費空間
const PHOTO = { max:160000, smoothing:'high', steps:[[1400, .6], [1280, .55], [1280, .4], [1120, .4], [960, .45], [960, .3], [800, .35], [640, .35]] };
const PHOTO_ID = /^[A-Za-z0-9_-]{1,128}$/;

// ── 計算（純函式）──
export const studentSubId = (taskId, period, classId, teacherId) => [taskId, period || 'once', classId, teacherId].join('__');
const clean = list => [...new Set((Array.isArray(list) ? list : []).filter(x => typeof x === 'string' && x.trim()))];
const photosOf = row => (Array.isArray(row?.photos) ? row.photos : []).filter(id => typeof id === 'string' && PHOTO_ID.test(id));
const isCurrent = (task, period, now) => !isRepeatTask(task) || period >= taskPeriod(task, now);
// 這一期要檢查誰：本期看現在的班級名單；過去的月份看當時的名單，已經離開又沒交的人不再追
export function studentNames(task, sub, cls, period, now = Date.now()) {
  const live = clean(cls?.students), saved = clean(sub?.roster);
  if (isCurrent(task, period, now) || !saved.length) return live;
  return saved.filter(name => live.includes(name) || photosOf(sub.checks?.find(x => x.student === name)).length);
}
// 每位學生的狀態：photo 已收、redo 請重拍、later 待補查、late 補查日已過、none 還沒交
export function studentRows(task, sub, cls, period, now = Date.now()) {
  const today = taipeiDay(now), checks = Array.isArray(sub?.checks) ? sub.checks : [];
  return studentNames(task, sub, cls, period, now).map(student => {
    const row = checks.find(x => x.student === student) || {}, photos = photosOf(row);
    const state = row.redo ? 'redo' : photos.length ? 'photo' : row.reason ? (row.recheck >= today ? 'later' : 'late') : 'none';
    return { student, state, photos, reason:row.reason || '', recheck:row.recheck || '', redo:row.redo || '' };
  });
}
const settled = row => row.state === 'photo' || row.state === 'later';
// cls：undefined 表示班級還沒讀到，只能看上次存檔時的結果
export function studentClassDone(task, sub, cls, period, now = Date.now()) {
  return cls === undefined ? sub?.complete === true : studentRows(task, sub, cls, period, now).every(settled);
}
// 這一期要交的班級；後來才加入的班從 since 起算，封存或刪除的班不再追
export function dueStudentTargets(task, period, targets, lookup) {
  return targets.filter(t => {
    const cls = lookup(t.classId);
    return (!t.since || !period || t.since <= period) && cls !== null && !cls?.archived;
  });
}
const subOf = (subs, task, period, t) => subs.find(s => s.taskId === task._id && s.classId === t.classId && s.teacherId === t.teacherId && (s.period || '') === period);
export function studentTargetsPending(task, subs, period, targets, lookup, now = Date.now()) {
  return dueStudentTargets(task, period, targets, lookup)
    .filter(t => !studentClassDone(task, subOf(subs, task, period, t), lookup(t.classId), period, now));
}
// 某位老師還沒交齊的期別，新到舊
export function openStudentPeriods(task, subs, teacherId, lookup, now = Date.now()) {
  const mine = (task.targets || []).filter(t => t.teacherId === teacherId), own = subs.filter(s => s.taskId === task._id);
  return (isRepeatTask(task) ? activePeriods(task, own, now) : [''])
    .filter(period => studentTargetsPending(task, own, period, mine, lookup, now).length)
    .map(period => ({ period, late:(d => !!d && d < taipeiDay(now))(period ? periodDueDate(task, period) : task.dueDate) }));
}
// 刪除任務時要一起刪的照片（含老師換掉的舊照片），不必把照片內容讀出來
export const studentPhotoIds = subs => [...new Set(subs.flatMap(s => [...(s.checks || []).flatMap(photosOf), ...photosOf({ photos:s.dropped })]))];

// ── 存檔 ──
// change：{photo:{id,data}}、{remove:id}、{reason,recheck}、{redo}（主管請重拍）
export function applyCheck(old, change) {
  const row = { student:old.student, photos:photosOf(old), reason:old.reason || '', recheck:old.recheck || '', redo:old.redo || '' }, dropped = [];
  if (change.photo) {
    if (row.photos.includes(change.photo.id)) return { row, dropped, same:true };
    if (row.redo) { dropped.push(...row.photos); row.photos = []; }
    if (row.photos.length >= MAX_PER_STUDENT) throw Object.assign(Error('每位學生最多 ' + MAX_PER_STUDENT + ' 張。'), { shown:true });
    row.photos.push(change.photo.id); row.reason = row.recheck = row.redo = '';
  } else if (change.remove) {
    row.photos = row.photos.filter(id => id !== change.remove); dropped.push(change.remove);
  } else if (change.redo) row.redo = change.redo;
  else { row.reason = change.reason; row.recheck = change.recheck; }
  return { row, dropped };
}
async function writeCheck(db, { task, period, cls, teacher, alive = () => true }, student, change) {
  return runTransaction(db, async tx => {
    const ref = doc(db, 'taskSubs', studentSubId(task._id, period, cls._id, teacher.id)), snap = await tx.get(ref), now = Date.now();
    if (!alive()) throw Error('SESSION');
    const old = snap.exists() ? snap.data() : null;
    if (change.redo && !old) throw Error('STALE');
    const checks = (old?.checks || []).map(x => ({ ...x })), at = checks.findIndex(x => x.student === student);
    const { row, dropped, same } = applyCheck(at < 0 ? { student } : checks[at], change);
    if (same) return old;
    if (at < 0) checks.push(row); else checks[at] = row;
    const next = { taskId:task._id, taskTitle:task.title || '', teacherId:teacher.id, teacherName:teacher.name || teacher.id,
      classId:cls._id, className:cls.name || '', studentName:'', note:'', ...(period ? { period } : {}), status:'submitted', reviewNote:'',
      checks, dropped:[...(old?.dropped || []), ...dropped],
      roster:isCurrent(task, period, now) || !old?.roster?.length ? clean(cls.students) : old.roster };
    next.complete = studentClassDone(task, next, cls, period, now);
    next.photos = next.complete ? checks.flatMap(photosOf).slice(0, 30).map(id => ({ kind:'doc', id })) : [];
    // submittedAt 是交齊的時間，主管看得出有沒有過期限
    next.submittedAt = next.complete && old?.complete ? old.submittedAt : now;
    next.updatedAt = now;
    if (change.photo) tx.set(doc(db, 'taskPhotos', change.photo.id), { taskId:task._id, teacherId:teacher.id, classId:cls._id, ...(period ? { period } : {}), data:change.photo.data, createdAt:now });
    tx.set(ref, next);
    return next;
  });
}

// ── 畫面共用 ──
function el(tag, text = '', cls = '') { const n = document.createElement(tag); if (text !== '') n.textContent = text; if (cls) n.className = cls; return n; }
function btn(label, kind = 'btn-ghost') { const n = el('button', label, 'btn btn-sm ' + kind); n.type = 'button'; return n; }
const md = day => Number(day.slice(5, 7)) + '/' + Number(day.slice(8));
const STATE = { photo:['已收', 'tag-green'], redo:['請重拍', 'tag-red'], later:['待補查', 'tag-yellow'], late:['補查日已過', 'tag-red'], none:['還沒交', 'tag-red'] };
const stateTag = state => el('span', STATE[state][0], 'tag ' + STATE[state][1]);
const counts = rows => ({ total:rows.length, got:rows.filter(r => r.state === 'photo').length, later:rows.filter(r => r.state === 'later').length });
const countText = c => '已收 ' + c.got + '／應收 ' + c.total + (c.later ? '，待補查 ' + c.later : '');
function viewPhotos(host, ids, { getPhoto, openPhoto }) {
  host.replaceChildren(el('span', '讀取照片中…', 'la-note'));
  return Promise.all(ids.map(async id => {
    const src = await getPhoto(id).catch(() => '');
    if (!src) return el('span', '照片讀取失敗，請再按一次', 'la-note la-late');
    const b = el('button', '', 'sp-thumb'), img = el('img'); b.type = 'button'; b.setAttribute('aria-label', '放大照片');
    img.src = src; img.alt = '檢查照片'; b.append(img); b.onclick = () => openPhoto(id); return b;
  })).then(list => host.replaceChildren(...list));
}

// ── 老師端 ──
// 上傳中的照片放在模組裡：老師可以連續拍，重新整理清單也不會弄丟還沒傳完的
let queue = Promise.resolve(), session = {}, jobs = new Map();
const views = new WeakMap(), open = new Set();
const warn = ev => { ev.preventDefault(); ev.returnValue = ''; };
function guard() { (jobs.size ? window.addEventListener : window.removeEventListener)('beforeunload', warn); }
export const studentUploadsPending = () => jobs.size;
export function clearStudentPhotos(root) { session = {}; jobs = new Map(); open.clear(); guard(); if (root) { views.delete(root); root.replaceChildren(); } }

export function renderStudentPhotosTeacher(root, ctx) {
  const { user, tasks, subs, lookup, reminded = () => false, now = () => Date.now() } = ctx;
  const ticket = {}; views.set(root, ticket); root.replaceChildren();
  const own = session, alive = () => session === own;
  const cards = [];
  for (const task of tasks.filter(isStudentTask)) {
    const mine = (task.targets || []).filter(t => t.teacherId === user.id);
    const list = subs.filter(s => s.taskId === task._id), current = taskPeriod(task);
    const openOnes = openStudentPeriods(task, list, user.id, lookup).map(x => x.period);
    for (const period of [...new Set([current, ...openOnes])]) {
      const targets = dueStudentTargets(task, period, mine, lookup).filter(t => lookup(t.classId));
      if (targets.length) cards.push(taskCard(task, period, targets, list));
    }
  }
  root.append(...cards);
  return cards.length;

  function taskCard(task, period, targets, list) {
    const card = el('section', '', 'card la-panel sp-card'), due = period ? periodDueDate(task, period) : task.dueDate;
    card.append(el('h2', task.title + (period ? '（' + periodLabel(period) + '）' : ''), 'card-title'),
      el('p', '每位學生都要有一張照片；這次沒檢查到的，寫原因和補查日期。' + (due ? '截止 ' + md(due) + '。' : ''), 'la-note'));
    if (due && due < taipeiDay(now()) && studentTargetsPending(task, list, period, targets, lookup).length) card.append(el('p', '已過截止日，請先補完。', 'la-note la-late'));
    if (period === taskPeriod(task) && reminded(task)) card.append(el('p', '主管催繳：請完成還沒交的學生。', 'la-reminder'));
    if (task.desc) card.append(el('p', task.desc, 'la-copy'));
    for (const t of targets) card.append(classBox(task, period, t, subOf(list, task, period, t), targets.length === 1));
    return card;
  }

  function classBox(task, period, target, first, only) {
    const cls = lookup(target.classId), box = el('details', '', 'sp-class'), head = el('summary'), body = el('div');
    const id = studentSubId(task._id, period, cls._id, user.id), title = el('strong', cls.name), count = el('span', '', 'sp-count');
    let sub = first;
    const where = { task, period, cls, teacher:user, alive }, rowsNow = () => studentRows(task, sub, cls, period, now());
    box.open = only || open.has(id); box.ontoggle = () => { if (box.open) open.add(id); else open.delete(id); };
    head.append(title, count);
    const list = el('ul', '', 'sp-list'), nodes = new Map();
    const one = student => { const row = rowsNow().find(r => r.student === student); if (row && nodes.has(student)) { const next = rowNode(row); nodes.get(student).replaceWith(next); nodes.set(student, next); } paintCount(); };
    const paintCount = () => {
      const rows = rowsNow(), c = counts(rows), waiting = [...jobs.values()].filter(j => j.sub === id).length;
      count.textContent = !c.total ? '這班沒有學生名單' : (rows.every(settled) && !waiting ? '✅ ' : '') + countText(c) + (waiting ? '，' + waiting + ' 張還沒傳完' : '');
    };
    const save = async (student, change) => { sub = await writeCheck(ctx.db, where, student, change); ctx.onSaved?.(id, sub); };
    for (const row of rowsNow()) { const node = rowNode(row); nodes.set(row.student, node); list.append(node); }
    body.append(list); box.append(head, body); paintCount();
    return box;

    // 每一位學生一列；存完只重畫這一列，老師不會被捲回最上面
    function rowNode(row) {
      const li = el('li', '', 'sp-row'), line = el('div', '', 'sp-line'), acts = el('div', '', 'sp-acts'), extra = el('div', '', 'sp-extra');
      const status = el('p', '', 'la-note'); status.setAttribute('role', 'status');
      const mineJobs = [...jobs.values()].filter(j => j.sub === id && j.student === row.student);
      line.append(el('span', row.student, 'sp-name'), mineJobs.length ? el('span', mineJobs.some(j => j.error) ? '沒傳成功' : '上傳中…', 'tag ' + (mineJobs.some(j => j.error) ? 'tag-red' : 'tag-yellow')) : stateTag(row.state));
      if (row.redo) extra.append(el('p', '主管請你重拍：' + row.redo, 'la-note la-late'));
      if (row.reason) extra.append(el('p', '原因：' + row.reason + '；補查日 ' + md(row.recheck), 'la-note'));
      for (const j of mineJobs.filter(j => j.error)) {
        const again = btn('再傳一次', 'btn-teal'), drop = btn('不要這張');
        again.onclick = () => { j.error = ''; push(j); one(row.student); };
        drop.onclick = () => { jobs.delete(j.id); guard(); one(row.student); };
        const wrap = el('div', '', 'sp-acts'); wrap.append(again, drop); extra.append(el('p', j.error, 'la-note la-late'), wrap);
      }
      const full = !row.redo && row.photos.length + mineJobs.length >= MAX_PER_STUDENT;
      if (!full) acts.append(picker(row, row.redo ? '重拍' : row.photos.length ? '再拍一張' : '拍照', true), picker(row, '選照片', false));
      if (row.photos.length) {
        const view = btn('看照片'), gallery = el('div', '', 'sp-gallery');
        view.onclick = async () => {
          if (gallery.childElementCount) { gallery.replaceChildren(); view.textContent = '看照片'; return; }
          view.textContent = '收起照片'; await viewPhotos(gallery, row.photos, ctx);
          if (row.redo) return;
          [...gallery.children].forEach((n, i) => {
            if (!n.matches('.sp-thumb')) return;
            const cut = btn('移除這張'), wrap = el('div', '', 'sp-photo'); n.replaceWith(wrap); wrap.append(n, cut);
            cut.onclick = async () => { if (!ctx.confirm('確定移除這張照片？')) return; cut.disabled = true; try { await save(row.student, { remove:row.photos[i] }); one(row.student); } catch { cut.disabled = false; status.textContent = '沒有移除成功，請再試一次。'; } };
          });
        };
        acts.append(view); extra.append(gallery);
      } else if (!mineJobs.length) extra.append(reasonForm(row));
      li.append(line, acts, extra, status); return li;
    }
    function picker(row, label, camera) {
      const input = el('input'), b = btn(label, camera && row.state !== 'photo' ? 'btn-teal' : 'btn-ghost'), wrap = el('span');
      input.type = 'file'; input.accept = 'image/*'; input.hidden = true; if (camera) input.setAttribute('capture', 'environment');
      input.setAttribute('aria-label', row.student + ' ' + label);
      b.setAttribute('aria-label', row.student + ' ' + label);
      b.onclick = () => input.click();
      input.onchange = async () => {
        const file = input.files?.[0]; input.value = ''; if (!file || !alive()) return;
        const job = { id:doc(collection(ctx.db, 'taskPhotos')).id, sub:id, student:row.student, error:'' };
        jobs.set(job.id, job); guard(); one(row.student);
        job.run = async () => {
          if (!job.data) job.data = await prepareFollowupPhoto(file, '檢查', PHOTO);
          await save(row.student, { photo:{ id:job.id, data:job.data } });
          ctx.keepPhoto(job.id, job.data);
        };
        job.paint = () => (views.get(root) === ticket ? one(row.student) : ctx.reload());
        push(job);
      };
      wrap.append(b, input); return wrap;
    }
    function reasonForm(row) {
      const box2 = el('details', '', 'la-edit'), form = el('form', '', 'la-form'), why = el('input', '', 'field-input'), day = el('input', '', 'field-input'), go = btn('儲存原因', 'btn-teal'), note = el('p', '', 'la-note');
      const field = (label, n) => { const w = el('label', '', 'la-field'); n.setAttribute('aria-label', row.student + ' ' + label); w.append(el('span', label, 'field-label'), n); return w; };
      why.maxLength = MAX_REASON; why.value = row.reason; why.placeholder = '例：沒帶講義、當天沒到班'; day.type = 'date'; day.min = taipeiDay(now()); day.value = row.recheck >= day.min ? row.recheck : '';
      go.type = 'submit'; note.setAttribute('role', 'status');
      form.append(field('沒檢查到的原因', why), field('補查日期', day), go, note); box2.append(el('summary', row.reason ? '改原因或補查日期' : '這次沒檢查到'), form);
      form.onsubmit = async ev => {
        ev.preventDefault(); if (go.disabled) return;
        if (!why.value.trim()) { note.textContent = '請寫原因。'; return; }
        if (!day.value || day.value < taipeiDay(now())) { note.textContent = '請選今天或之後的補查日期。'; return; }
        go.disabled = true; note.textContent = '正在儲存…';
        try { await save(row.student, { reason:why.value.trim(), recheck:day.value }); one(row.student); } catch { go.disabled = false; note.textContent = '沒有存成功，請再試一次。'; }
      };
      return box2;
    }
  }
}
// 一張一張依序傳，避免同一班的名單互相覆蓋
function push(job) {
  const own = session;
  queue = queue.then(async () => {
    if (session !== own || !jobs.has(job.id)) return;
    try { await job.run(); if (session !== own) return; jobs.delete(job.id); }
    catch (e) { if (session !== own) return; job.error = e?.shown || /照片|裝置/.test(e?.message || '') ? e.message : '沒有傳成功，請確認網路後再傳一次。'; }
    guard(); job.paint();
  });
}

// ── 主管端 ──
export function renderStudentPhotosAdmin(box, ctx) {
  const { db, task, subs, period, periods, classes, lookup, onPeriod, getPhoto, openPhoto, ask, toast, reload, saveTargets, teacherName } = ctx;
  box.replaceChildren();
  const shown = subs.filter(s => (s.period || '') === period), targets = dueStudentTargets(task, period, task.targets || [], lookup);
  if (periods.length) {
    const bar = el('div', '', 'sp-acts'), pick = el('select', '', 'select-input sp-month'); pick.setAttribute('aria-label', '檢視月份');
    pick.append(...periods.map((p, i) => new Option(periodLabel(p) + (i ? '' : '（本月）'), p))); pick.value = period; pick.onchange = () => onPeriod(pick.value);
    bar.append(pick, el('span', '截止 ' + periodDueDate(task, period), 'la-note')); box.append(bar);
  }
  const groups = targets.map(t => ({ t, cls:lookup(t.classId), sub:subOf(subs, task, period, t) }))
    .map(g => ({ ...g, rows:studentRows(task, g.sub, g.cls, period) }));
  const sum = counts(groups.flatMap(g => g.rows)), left = groups.filter(g => !g.rows.every(settled)).length;
  box.append(el('p', countText(sum) + '。' + (left ? left + ' 個班還沒交齊。' : groups.length ? '全部交齊。' : '這個月沒有要交的班級。'), 'sp-sum'));
  for (const g of groups.sort((a, b) => Number(a.rows.every(settled)) - Number(b.rows.every(settled)))) box.append(classView(g));
  // 換老師、封存或移出名單的班：已收的照片仍查得到
  for (const s of shown.filter(s => !groups.some(g => g.sub === s))) {
    const names = { students:(s.checks || []).filter(x => photosOf(x).length).map(x => x.student) };
    if (names.students.length) box.append(classView({ t:s, cls:{ ...names, name:s.className }, sub:s, rows:studentRows(task, { ...s, roster:[] }, names, period), old:true }));
  }
  box.append(targetEditor());

  function classView({ t, cls, sub, rows, old }) {
    const d = el('details', '', 'sp-class'), head = el('summary'), body = el('div'), c = counts(rows);
    head.append(el('strong', cls.name || t.className), el('span', teacherName(t.teacherId) || t.teacherName || '', 'la-note'),
      el('span', (old ? '之前收的 ' + c.got + ' 人' : (rows.every(settled) ? '✅ ' : '') + (c.total ? countText(c) : '這班沒有學生名單')), 'sp-count'));
    const missing = rows.filter(r => !settled(r)), later = rows.filter(r => r.state === 'later'), got = rows.filter(r => r.state === 'photo');
    if (missing.length) {
      const p = el('p', '', 'sp-names'); p.append(el('b', '還沒交：'));
      p.append(document.createTextNode(missing.map(r => r.student + (r.state === 'late' ? '（補查日 ' + md(r.recheck) + ' 已過：' + r.reason + '）' : r.state === 'redo' ? '（已請老師重拍）' : '')).join('、'))); body.append(p);
    }
    if (later.length) { const p = el('p', '', 'sp-names'); p.append(el('b', '待補查：'), document.createTextNode(later.map(r => r.student + '（' + md(r.recheck) + '，' + r.reason + '）').join('、'))); body.append(p); }
    if (got.length) {
      const all = btn('看這班的照片（' + got.length + ' 人）'), list = el('ul', '', 'sp-list'); list.hidden = true;
      const show = [];
      for (const r of got) {
        const li = el('li', '', 'sp-row'), line = el('div', '', 'sp-line'), gallery = el('div', '', 'sp-gallery'), redo = btn('請老師重拍');
        line.append(el('span', r.student, 'sp-name'), old ? el('span') : redo); li.append(line, gallery); list.append(li);
        show.push(() => viewPhotos(gallery, r.photos, { getPhoto, openPhoto }));
        redo.onclick = async () => {
          const why = (ask('請寫要老師重拍的原因：') || '').trim().slice(0, MAX_REASON); if (!why) return;
          redo.disabled = true;
          try { await writeCheck(db, { task, period, cls:{ ...cls, _id:t.classId }, teacher:{ id:t.teacherId, name:sub.teacherName } }, r.student, { redo:why }); toast('已請老師重拍。'); await reload(); }
          catch { redo.disabled = false; toast('沒有存成功，請再試一次。', 'error'); }
        };
      }
      all.onclick = () => { list.hidden = !list.hidden; all.textContent = list.hidden ? '看這班的照片（' + got.length + ' 人）' : '收起照片'; if (!list.hidden) for (const f of show.splice(0)) void f(); };
      body.append(all, list);
    }
    d.append(head, body); return d;
  }
  // 換老師、開新班、升班後，在這裡更新要交的班級；舊的月份不受影響
  function targetEditor() {
    const d = el('details', '', 'la-edit'), form = el('form'), set = el('div', '', 'rt-people'), go = btn('儲存班級', 'btn-teal'), note = el('p', '', 'la-note');
    const active = classes.filter(c => !c.archived), at = taskPeriod(task), moved = [];
    const keep = c => (task.targets || []).find(t => t.classId === c._id && ctx.hasAccess(c, t.teacherId));
    const outside = active.filter(c => !(task.targets || []).some(t => t.classId === c._id));
    for (const c of active) {
      const l = el('label'), i = el('input'), old = (task.targets || []).some(t => t.classId === c._id);
      if (old && !keep(c)) moved.push(c.name);
      i.type = 'checkbox'; i.value = c._id; i.checked = old;
      l.append(i, document.createTextNode(' ' + c.name + '（' + (teacherName(keep(c)?.teacherId || c.teacherId) || '沒有老師') + '，' + clean(c.students).length + ' 人）')); set.append(l);
    }
    if (moved.length) box.append(el('p', '已換老師，請到下面「更改要交的班級」按儲存：' + moved.join('、'), 'la-note la-late'));
    go.type = 'submit'; note.setAttribute('role', 'status');
    form.append(el('p', '新加入或換老師的班，從這個月開始算；取消勾選的班不再追，已收的照片會留著。', 'la-note'), set, go, note);
    d.append(el('summary', '更改要交的班級' + (outside.length ? '（有 ' + outside.length + ' 個班沒有列入）' : '')), form);
    form.onsubmit = async ev => {
      ev.preventDefault(); if (go.disabled) return;
      const ids = [...set.querySelectorAll('input:checked')].map(i => i.value), next = [];
      for (const c of active.filter(c => ids.includes(c._id))) {
        const old = keep(c); if (old) { next.push({ ...old, className:c.name || '' }); continue; }
        const name = teacherName(c.teacherId); if (!name) { note.textContent = '「' + c.name + '」還沒有老師，請先到班級設定指定老師。'; return; }
        next.push({ classId:c._id, className:c.name || '', teacherId:c.teacherId, teacherName:name, ...(at ? { since:at } : {}) });
      }
      if (!next.length) { note.textContent = '請至少選一個班級。'; return; }
      go.disabled = true; note.textContent = '正在儲存…';
      try { await saveTargets(next); } catch { go.disabled = false; note.textContent = '沒有存成功，請重新開啟清單再試。'; }
    };
    return d;
  }
}
