// Daily assignments travel with the journal; prior per-lesson records are lookup-only.
import {classroomDutyExemption} from './class-exemptions.mjs?v=20261215-class-exemptions2';
const MAX_STUDENTS = 10, MAX_TEACHERS = 6, MAX_TOTAL = 10;
const DATE = /^[1-9]\d{3}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const mounts = new Map();

function validDate(date) {
  if (!DATE.test(date)) return false;
  const utc = new Date(date + 'T00:00:00Z');
  return Number.isFinite(utc.getTime()) && utc.toISOString().slice(0,10) === date;
}
export function classroomDutyKey(date, slot) {
  return /^20/.test(date) && validDate(date) && TIME.test(slot) ? date+'_'+slot : '';
}
export function dailyJournalId(classId,date) { return 'daily_'+date+'_'+classId; }
function el(tag,text,cls) {
  const node=document.createElement(tag);
  if (text!=null) node.textContent=text;
  if (cls) node.className=cls;
  return node;
}
function field(label,input) {
  const node=el('label',null,'duty-field');
  node.append(el('span',label,'field-label'),input);
  return node;
}
function button(text) { const node=el('button',text,'btn btn-ghost'); node.type='button'; return node; }
function status(text) { const node=el('p',text,'duty-note'); node.setAttribute('role','status'); return node; }
function cleanList(arr) {
  return [...new Set((Array.isArray(arr)?arr:[]).filter(x=>typeof x==='string'&&x.trim()))];
}
function rosterIndex(records) {
  return new Map(records.filter(x=>typeof x.userId==='string'&&x.userId&&typeof x.name==='string'&&x.name)
    .sort((a,b)=>a.name.localeCompare(b.name,'zh-TW')||a.userId.localeCompare(b.userId))
    .map(x=>[x.userId,x.name]));
}
function rosterLabel(groups,id) {
  const name=groups.get(id);
  return !name ? id+'（不在目前教師名冊）' : [...groups.values()].filter(x=>x===name).length > 1 ? name+'（'+id+'）' : name;
}
const noDailyDuty=classroomDutyExemption;
export function resetClassroomDuty() {
  for (const node of mounts.keys()) node.replaceChildren();
  mounts.clear();
}

export function getDailyClassroomDuty(root,classId,date,{focus=true}={}) {
  const m=mounts.get(root);
  if (!m || m.classId!==classId || m.date!==date || !m.current) return {error:'請等候值日生名單載入，再儲存日誌。',reason:'loading'};
  return m.current(focus);
}

export function renderDailyClassroomDuty(root,{user,getUser,cls,date,explicitEdit,readEntries,readTeachers,openExisting,onStatus=()=>{}}) {
  if (!root || !user) return;
  if (!cls) { mounts.delete(root); root.replaceChildren(); return; }
  const key=JSON.stringify([user.uid,cls._id,date,explicitEdit?._id,cls.name,cls.students,cls.teacherId,cls.memberIds,cls.members]);
  if (mounts.get(root)?.key===key) return;
  const m={key,classId:cls._id,date,current:null};
  mounts.set(root,m);
  const alive=()=>mounts.get(root)===m && getUser()?.uid===user.uid;
  const exempt=noDailyDuty(cls);
  const card=el('section',null,'card duty-card');
  card.append(el('h2',exempt?'教室值日生（本班免排）':'教室值日生（必填）','card-title'));
  root.replaceChildren(card);
  if (!validDate(date)) {
    card.append(status(explicitEdit?'這是未記錄完整年份的舊日誌，不補登值日生。':'請先在上方選擇上課日期。'));
    return;
  }
  card.append(el('p',cls.name+'｜'+date,'duty-context'),
    el('p',exempt?'本班不需排值日生，可直接儲存日誌。':'請從本班學生或本班老師至少選一位。可複選，會與當日日誌一起儲存。','duty-note'));
  const message=status('正在載入名冊及當日日誌…');
  const options=el('div');
  const retry=button('重新載入名冊');
  retry.hidden=true;
  card.append(message,options,retry);
  async function load() {
    retry.hidden=true;
    m.current=null;
    onStatus();
    message.textContent='正在載入名冊及當日日誌…';
    try {
      const [records,roster]=await Promise.all([explicitEdit?Promise.resolve([explicitEdit]):readEntries(cls._id,date),exempt?[]:readTeachers()]);
      if (!alive()) return;
      if (records.length>1) throw new Error('duplicate-entries');
      const existing=records[0]||null;
      if (existing && !explicitEdit) {
        const edit=button('編輯當日日誌');
        edit.addEventListener('click',()=>{ if(alive()) openExisting(existing); });
        options.append(edit);
        message.textContent='這個班級當日已有日誌。請開啟原紀錄，以免覆寫原本內容。';
        m.current=()=>({error:'請按「編輯當日日誌」，從原紀錄修改，避免覆寫。',reason:'existing'});
        return;
      }
      if(exempt){message.textContent='本班免排值日生，既有登記保留。';m.current=()=>({existing});return;}
      const old=existing?.classroomDuty;
      const studentIds=cleanList(cls.students);
      const teacherNames=rosterIndex(roster);
      const positions=new Map();
      if(teacherNames.has(cls.teacherId)&&cls.teacherId!=='admin')positions.set(cls.teacherId,-1);
      const memberIds=new Set(cleanList(cls.memberIds));
      (Array.isArray(cls.members)?cls.members:[]).forEach((member,i)=>{
        const id=member?.teacherId;
        if(id==='admin'||!teacherNames.has(id)||!memberIds.has(id)||positions.has(id))return;
        const active=(value,compare)=>!value||(validDate(value)&&compare(value));
        if(member.type==='co'||(member.type==='sub'&&active(member.from,x=>x<=date)&&active(member.to,x=>x>=date)))positions.set(id,i);
      });
      const checks=[];
      function addGroup(legend,available,previous,type,label) {
        const group=el('fieldset',null,'duty-picker');
        group.append(el('legend',legend));
        const grid=el('div',null,'duty-options');
        for (const id of available) {
          const row=el('label'), check=el('input');
          check.type='checkbox';
          check.defaultChecked=previous.includes(id);
          const active=available.includes(id);
          row.append(check,el('span',label(id,active)));
          grid.append(row);
          checks.push({id,type,check,active});
        }
        group.append(grid);
        if (!grid.children.length) group.append(el('p','目前名冊沒有可選人員。','duty-note'));
        options.append(group);
      }
      const priorStudents=cleanList(old?.students), priorTeachers=cleanList(old?.teachers);
      const allowedTeachers=[...teacherNames.keys()].filter(id=>positions.has(id));
      const hasRemoved=priorStudents.some(id=>!studentIds.includes(id))||priorTeachers.some(id=>!positions.has(id));
      let forceReplace=false;
      if(hasRemoved){
        const preserve=status('舊名單含目前不可選的人員。只修改日誌內容時，原值日生不會變動。');
        const change=button('改用目前勾選的名單');
        change.setAttribute('aria-pressed','false');
        change.onclick=()=>{
          forceReplace=!forceReplace;
          change.setAttribute('aria-pressed',String(forceReplace));
          change.textContent=forceReplace?'取消指定更新名單':'改用目前勾選的名單';
          preserve.textContent=forceReplace?'儲存時會以目前勾選的名單更新。請至少選一位。':'舊名單含目前不可選的人員。只修改日誌內容時，原值日生不會變動。';
          onStatus();
        };
        card.insertBefore(preserve,options);
        card.insertBefore(change,options);
      }
      addGroup('班級學生',studentIds,priorStudents,'students',id=>id);
      addGroup('本班老師',allowedTeachers,priorTeachers,'teachers',id=>rosterLabel(teacherNames,id));
      const pick=()=>{
        const students=checks.filter(x=>x.type==='students'&&x.check.checked).map(x=>x.id);
        const teachers=checks.filter(x=>x.type==='teachers'&&x.check.checked).map(x=>x.id);
        return {students,teachers,...(teachers.length?{teacherPositions:teachers.map(id=>positions.get(id))}:{})};
      };
      const initial=JSON.stringify(pick());
      const update=()=>{
        const picked=pick(), total=picked.students.length+picked.teachers.length;
        for(const x of checks) x.check.disabled=!x.check.checked&&(!x.active||total>=MAX_TOTAL||(x.type==='students'?picked.students.length>=MAX_STUDENTS:picked.teachers.length>=MAX_TEACHERS));
        message.textContent=total?'已選 '+total+' 位。最多 10 位，其中教師最多 6 位。':'尚未選擇值日生。';
        if(m.current) onStatus();
      };
      checks.forEach(x=>x.check.addEventListener('change',update));
      update();
      m.current=focus=>{
        const value=pick();
        if(old&&!forceReplace&&JSON.stringify(value)===initial)return {existing};
        const n=value.students.length+value.teachers.length;
        if (!n) { if(focus) options.querySelector('input:not(:disabled)')?.focus(); return {error:'請至少選一位本班學生或老師當值日生。',reason:'missing'}; }
        return {value,existing};
      };
    } catch (e) {
      if (!alive()) return;
      retry.hidden=e?.message==='duplicate-entries';
      message.textContent=retry.hidden?'此班當日有多筆日誌。請從「歷史記錄」直接編輯要處理的原日誌。':'無法載入值日生資料，請確認網路後重新載入。';
      m.current=()=>({error:message.textContent,reason:'failed'});
    } finally { if(alive()) onStatus(); }
  }
  retry.addEventListener('click',load);
  load();
}

export function renderClassroomDuty(root,{user,getUser,classes,allEntries,teachers,readLegacy,today,dataState,scheduleFor}) {
  if (!root || !user?.isAdmin) return;
  const before=mounts.get(root);
  const same=before?.uid===user.uid;
  const m={uid:user.uid};
  mounts.set(root,m);
  const alive=()=>mounts.get(root)===m&&getUser()?.uid===user.uid;
  const card=el('section',null,'card duty-card'), controls=el('div',null,'duty-fields');
  const cls=el('select',null,'select-input'), date=el('input',null,'field-input');
  const placeholder=el('option','所有當日有課班級'); placeholder.value=''; cls.append(placeholder);
  for(const c of classes) { const o=el('option',c.name+(c.archived?'（已封存）':'')); o.value=c._id; cls.append(o); }
  if(same) cls.value=before.cls.value;
  date.type='date';date.min='1000-01-01';date.max='9999-12-31';date.value=same?before.date.value:today;
  controls.append(field('班級',cls),field('上課日期',date));
  const daily=el('div'), legacy=el('details'), slot=el('input',null,'field-input'), read=button('查閱舊節次'), message=status('');
  slot.type='time';slot.step='60'; slot.value=same?before.slot.value:'';
  legacy.append(el('summary','查閱舊版按節次登記'),el('p','新登記按日查看。過去按節次登記的名單仍保留原樣。','duty-note'),field('原上課開始時間',slot),read,message);
  card.append(el('h2','教室值日生','card-title'),controls,daily,legacy);
  root.replaceChildren(card);
  Object.assign(m,{cls,date,slot});
  const teacherNames=rosterIndex(teachers);
  let generation=0;
  function refresh() {
    generation++; daily.replaceChildren(); message.textContent='';
    const day=date.value;
    read.disabled=!cls.value||!classroomDutyKey(day,slot.value);
    if(!validDate(day)){daily.append(status('請選擇有效的上課日期。'));return;}
    if(dataState!=='ready'){daily.append(status(dataState==='error'?'無法確認當日課表或日誌，請按「更新」再試。':'正在讀取課表、停課和日誌…'));return;}
    const agenda=scheduleFor(day);
    const entriesByClass=new Map();
    for(const entry of allEntries){
      if(entry.date!==day||!entry.classId)continue;
      if(!entriesByClass.has(entry.classId))entriesByClass.set(entry.classId,[]);
      entriesByClass.get(entry.classId).push(entry);
    }
    const catalog=new Map(classes.map(c=>[c._id,c]));
    function view(cls){
      const entries=(entriesByClass.get(cls._id)||[]).filter(e=>cleanList(e.classroomDuty?.students).length||cleanList(e.classroomDuty?.teachers).length);
      return {cls,entries,exempt:noDailyDuty(cls)};
    }
    function classCard(row){
      const item=el('article',null,'duty-overview-item');
      const title=row.cls.name||row.cls._id;
      const state=row.exempt?'本班免排值日生':row.entries.length?'已排值日生':'尚未排值日生';
      item.dataset.state=row.exempt?'exempt':row.entries.length?'assigned':'missing';
      item.append(el('h3',title,'card-title'),el('p',state+(row.extra?' · 有當日日誌（未列入當日課表）':''),'duty-note'));
      const names=new Set();
      for(const entry of row.entries){
        for(const name of cleanList(entry.classroomDuty.students))names.add('學生：'+name);
        for(const id of cleanList(entry.classroomDuty.teachers))names.add('教師：'+rosterLabel(teacherNames,id));
      }
      if(names.size){
        if(row.exempt)item.append(el('p','既有登記（保留）','duty-note'));
        const list=el('ul');
        for(const name of names)list.append(el('li',name));
        item.append(list);
      }
      return item;
    }
    if(cls.value){
      const selected=catalog.get(cls.value);
      if(!selected){daily.append(status('找不到選擇的班級。'));return;}
      if(agenda.isClosed(selected._id))daily.append(status('這個班級當日停課，不列入未排。'));
      const selection=view(selected);
      if(selection.exempt||selection.entries.length||agenda.open.some(c=>c._id===selected._id))daily.append(classCard(selection));
      else daily.append(status('這一天尚無隨日誌儲存的值日生名單。'));
      return;
    }
    const rows=agenda.open.map(view);
    const scheduledIds=new Set(rows.map(x=>x.cls._id));
    for(const [id,entries] of entriesByClass){
      if(!scheduledIds.has(id)&&!agenda.isClosed(id)){
        const name=entries.find(x=>x.className)?.className;
        rows.push({...view(catalog.get(id)||{_id:id,name:name||id}),extra:true});
      }
    }
    const exempt=rows.filter(x=>x.exempt).length;
    const assigned=rows.filter(x=>!x.exempt&&x.entries.length).length;
    const missing=rows.length-assigned-exempt;
    daily.append(status((agenda.configured?'當日課表：'+(agenda.name||'未命名'):'當日沒有適用課表，僅列實際已登記日誌')+
      '。有課 '+rows.length+' 班：已排 '+assigned+'、未排 '+missing+'、免排 '+exempt+'。'));
    if(!rows.length&&agenda.configured)daily.append(el('p','沒有需列出的上課班級。','duty-note'));
    const grid=el('div',null,'duty-overview-grid');
    const priority=x=>x.exempt?2:x.entries.length?1:0;
    for(const row of rows.sort((a,b)=>priority(a)-priority(b)||(a.cls.name||'').localeCompare(b.cls.name||'','zh-TW')))grid.append(classCard(row));
    daily.append(grid);
    if(agenda.closed.length)daily.append(status('當日停課（不列入未排）：'+agenda.closed.map(c=>c.name||c._id).join('、')+'。'));
  }
  for(const x of [cls,date,slot]) x.addEventListener('change',refresh);
  read.addEventListener('click',async()=>{
    const key=classroomDutyKey(date.value,slot.value);
    if(!cls.value||!key)return;
    const seq=++generation;
    message.textContent='讀取舊紀錄…';read.disabled=true;
    try {
      const snap=await readLegacy(cls.value,key);
      if(!alive()||seq!==generation)return;
      const record=snap.exists()?snap.data():null;
      message.textContent=record ? (record.withdrawn?'已撤回 · 原登記名單：':'本節打掃人員：')+cleanList(record.students).join('、') : '此節次沒有舊紀錄。';
    } catch { if(alive()&&seq===generation)message.textContent='無法查閱舊紀錄，請稍後再試。'; }
    finally { if(alive()&&seq===generation)read.disabled=false; }
  });
  refresh();
}
