// Keep classroom duty data separate from the journal and its shared reports.
const MAX_DUTY_STUDENTS = 10;
const DATE_PATTERN = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const mounts = new Map();
export function classroomDutyKey(date, slot) {
  if (!DATE_PATTERN.test(date) || !TIME_PATTERN.test(slot)) return '';
  const parsed = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return '';
  return date + '_' + slot;
}
function todayTaipei() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return p.year + '-' + p.month + '-' + p.day;
}
function elem(tag, text, cls) {
  const x = document.createElement(tag);
  if (text != null) x.textContent = text;
  if (cls) x.className = cls;
  return x;
}
function label(text, input) {
  const x = elem('label', null, 'duty-field');
  x.append(elem('span', text, 'field-label'), input);
  return x;
}
function button(text, cls = 'btn btn-ghost') {
  const x = elem('button', text, cls);
  x.type = 'button';
  return x;
}
function snapshotSignature(snapshot) {
  if (!snapshot.exists()) return '';
  const {students, updatedAt, updatedBy, withdrawn, withdrawnBy, withdrawnAt} = snapshot.data();
  return JSON.stringify([students, updatedAt, updatedBy, withdrawn, withdrawnBy, withdrawnAt]);
}
function usableClass(c) {
  return c && typeof c._id === 'string' && c._id.length > 0 && !c._id.includes('/');
}
export function resetClassroomDuty() {
  for (const node of mounts.keys()) node.replaceChildren();
  mounts.clear();
}
export function classroomDutyHasUnsavedChanges(root) {
  return mounts.get(root)?.hasUnsavedChanges?.() ?? false;
}
export function renderClassroomDuty(root, {user, getUser, classes, api, context = null}) {
  if (!root || !user) return;
  // The dashboard normally keeps the tab mounted. Rebuild only on reentry/roster refresh.
  const before = mounts.get(root);
  const same = before?.uid === user.uid;
  const generation = {};
  const classList = classes.filter(usableClass);
  const boundClass = context && classList.find(c => c._id === context.classId);
  if (context && !boundClass) {
    mounts.delete(root);
    root.replaceChildren();
    return;
  }
  const boundKey = boundClass && JSON.stringify([boundClass._id, context.date, boundClass.name, boundClass.students]);
  if (boundKey && same && before.boundKey === boundKey) return;
  const alive = () => mounts.get(root)?.generation === generation && getUser()?.uid === user.uid;
  const card = elem('section', null, 'card duty-card');
  card.append(elem('h2', '教室值日生', 'card-title'),
    elem('p', user.isAdmin ? '選班級、上課日期及開始時間，查閱該節下課的打掃名單。' :
      '沿用上方班級和日期。選擇這節課的開始時間，再勾選下課打掃的學生。值日生與日誌分開儲存，不登記也能存日誌。', 'duty-note'));

  const cls = elem('select', null, 'select-input');
  const select = elem('option', classList.length ? '請選擇班級' : '沒有可用班級');
  select.value = '';
  cls.append(select);
  for (const c of classList) {
    const o = elem('option', c.name + (c.archived ? '（已封存）' : ''));
    o.value = c._id;
    cls.append(o);
  }
  const date = elem('input', null, 'field-input');
  date.type = 'date'; date.min = '2000-01-01'; date.max = '2099-12-31';
  date.value = context ? context.date : (same ? before.date.value : todayTaipei());
  const validBoundDate = !context || !!classroomDutyKey(context.date, '00:00');
  const slot = elem('input', null, 'field-input');
  slot.type = 'time'; slot.step = '60';
  slot.value = !context && same ? before.slot.value : '';
  cls.value = same && classList.some(c => c._id === before.cls.value) ? before.cls.value : (classList.length === 1 ? classList[0]._id : '');
  const controls = elem('div', null, 'duty-fields');
  if (boundClass) {
    cls.value = boundClass._id;
    card.append(elem('p', boundClass.name+'｜'+(context.date || '未選擇日期'), 'duty-context'));
  } else {
    controls.append(label('班級', cls), label('上課日期', date));
  }
  controls.append(label('本節開始時間', slot));
  const read = button(user.isAdmin ? '查閱本節' : '開啟本節');
  const action = elem('div', null, 'duty-actions');
  action.append(read);
  const message = elem('p', context && !context.date ? '請先在上方選擇完整日期。只有月日的舊日誌不能登記值日生。' : classList.length ?
    '同一天有多節課時，請選各節的開始時間。' :
    (user.isAdmin ? '目前沒有可查閱的班級。' : '目前沒有指派給你的班級。'), 'duty-note');
  message.setAttribute('role', 'status'); message.setAttribute('aria-live', 'polite');
  const editor = elem('div');
  card.append(controls, action, message, editor);
  root.replaceChildren(card);
  let revision = 0, busy = false, selected = null, dirty = false, saving = false;
  mounts.set(root, {uid:user.uid, generation, cls, date, slot, boundKey, hasUnsavedChanges:()=>dirty||saving});

  function announce(text, error = false) {
    message.textContent = text;
    message.classList.toggle('duty-error', error);
  }
  function key() { return classroomDutyKey(date.value, slot.value); }
  function updateRead() {
    read.disabled = busy || !cls.value || !key();
    for (const el of [cls, date, slot]) el.disabled = busy || !validBoundDate;
  }
  function resetSelection() {
    revision++; dirty = false; selected = null; editor.replaceChildren();
    announce('開啟本節後，即可' + (user.isAdmin ? '查看打掃安排。' : '選取或修改打掃人員。'));
    updateRead();
  }
  for (const el of [cls, date, slot]) {
    el.addEventListener('input', resetSelection);
    el.addEventListener('change', resetSelection);
  }

  async function openSlot() {
    if (busy || !alive()) return;
    const ident = key();
    const c = classList.find(x => x._id === cls.value);
    if (!ident || !c) return;
    const request = ++revision;
    const entryDate = date.value, entrySlot = slot.value;
    busy = true; dirty = false; updateRead(); selected = null; editor.replaceChildren();
    announce('讀取本節資料…');
    try {
      const snapshot = await api.read(c._id, ident);
      if (!alive() || revision !== request) return;
      const prior = snapshot.exists() ? snapshot.data() : null;
      const stored = Array.isArray(prior?.students) ? prior.students.filter(x => typeof x === 'string') : [];
      const inactive=prior?.withdrawn===true, label=c.name+'｜'+entryDate+' '+entrySlot;
      selected = {classId:c._id, ident, date:entryDate, slot:entrySlot, signature:snapshotSignature(snapshot)};
      editor.append(elem('h3',label,'card-title'));
      const changeButton=(restore,onBusy)=>{
        const control=button(restore?'恢復原登記':'撤回本節登記');
        control.addEventListener('click',async()=>{
          if(busy||!alive()||!selected||selected.ident!==key()||selected.classId!==cls.value)return;
          if(!confirm((restore?'恢復':'撤回')+'這一節的值日生登記？\n'+label+(restore?'':'\n原名單會保留供查閱，不再列為值日安排。')))return;
          busy=true;control.disabled=true;updateRead();onBusy?.();
          try{
            await api.write(c._id,ident,{updatedBy:user.id},selected.signature,snapshotSignature,restore?'restore':'withdraw');
            if(!alive()||revision!==request)return;
            busy=false;
            await openSlot();
          }catch(e){
            if(alive()&&revision===request)announce(e?.code==='duty-changed'?'這節紀錄已被別人更新，請重新開啟本節。':'無法更改這節的登記狀態，請重新開啟本節再試。',true);
          }finally{if(alive()&&revision===request){busy=false;control.disabled=false;updateRead();onBusy?.();}}
        });
        return control;
      };
      if (user.isAdmin||inactive) {
        const title = elem('h4', inactive?'已撤回 · 原登記名單':'本節打掃人員');
        const names = elem('ul');
        for (const name of stored) names.append(elem('li', name));
        editor.append(title, stored.length ? names : elem('p', '尚未登記值日生。', 'duty-note'));
        announce(inactive?'這筆已撤回，不再是有效的值日安排。':stored.length ? '已讀取 '+stored.length+' 位值日生。' : '這一節還沒有值日生紀錄。');
        if(inactive&&!user.isAdmin){
          if(stored.length&&stored.every(name=>Array.isArray(c.students)&&c.students.includes(name)))editor.append(changeButton(true));
          else editor.append(elem('p','原名單和目前班級名冊不同，不能直接恢復。','duty-note'));
        }
        return;
      }
      const roster = [...new Set((Array.isArray(c.students) ? c.students : []).filter(x => typeof x === 'string' && x.trim()))];
      if (!roster.length) {
        announce('班級名冊沒有學生，請先在班級管理確認名單。', true);
        return;
      }
      const group = elem('fieldset', null, 'duty-picker');
      group.append(elem('legend', '下課打掃人員（可複選，最多 '+MAX_DUTY_STUDENTS+' 人）'));
      const options = elem('div', null, 'duty-options');
      const checks = roster.map(name => {
        const check = elem('input');
        check.type = 'checkbox';
        check.checked = stored.includes(name);
        const row = elem('label');
        row.append(check, elem('span', name));
        options.append(row);
        return {name, check};
      });
      const save = button('儲存值日生', 'btn btn-teal');
      let withdraw=null;
      function chosen() { return checks.filter(x => x.check.checked).map(x => x.name); }
      function capacity() {
        const count = chosen().length;
        save.disabled = busy || count === 0 || count > MAX_DUTY_STUDENTS;
        if(withdraw)withdraw.disabled=busy;
        for (const x of checks) x.check.disabled = busy || (!x.check.checked && count >= MAX_DUTY_STUDENTS);
      }
      for (const {check} of checks) check.addEventListener('change', () => {
        dirty = checks.some(x=>x.check.checked!==stored.includes(x.name));
        if (dirty) announce('名單已變更，請按「儲存值日生」。若不想保留改動，請重新開啟本節。');
        capacity();
      });
      group.append(options);
      const former = stored.filter(x => !roster.includes(x));
      if (former.length) group.append(elem('p', '上次登記但已不在班級名冊：'+former.join('、')+'。若重新儲存，將以目前勾選人員為準。', 'duty-note'));
      const buttons=elem('div',null,'duty-actions');
      buttons.append(save);
      if(prior){withdraw=changeButton(false,capacity);buttons.append(withdraw);}
      editor.append(group, buttons);
      announce(stored.length ? '已讀取原登記，變更後請按「儲存值日生」。' : '這一節尚未登記。請勾選負責打掃的學生。');
      save.addEventListener('click', async () => {
        if (!alive() || busy || !selected || selected.ident !== key() || selected.classId !== cls.value) return;
        const names = chosen();
        if (!names.length || names.length > MAX_DUTY_STUDENTS) return;
        const entry = selected;
        const data = {date:entry.date, slot:entry.slot, students:names, updatedBy:user.id, updatedAt:Date.now()};
        const expected = entry.signature;
        busy = true; saving = true; updateRead(); capacity();
        announce('儲存中…');
        try {
          await api.write(entry.classId, entry.ident, data, expected, snapshotSignature);
          if (alive()) {
            busy=false;
            await openSlot();
            if(alive()&&selected)announce('已儲存本節值日生，共 '+names.length+' 位。');
          }
        } catch (e) {
          if (alive()) announce(e?.code === 'duty-changed' ? '這節紀錄已被別人更新。請重新開啟本節，再核對儲存。' : '無法儲存值日生。請確認班級權限、名冊及網路，再試一次。', true);
        } finally {
          if (alive()) { busy = false; saving = false; updateRead(); capacity(); }
        }
      });
      // openSlot releases the loading gate before making controls interactive.
      busy = false;
      capacity();
    } catch (e) {
      if (alive() && revision === request) announce('無法讀取本節紀錄。請確認班級權限與網路後重試。', true);
    } finally {
      if (alive()) { busy = false; updateRead(); }
    }
  }
  updateRead();
  read.addEventListener('click', openSlot);
}
