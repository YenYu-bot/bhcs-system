// 分工是主管設定；教師只能寫自己的逐日完成紀錄。
import { collection, doc, getDocFromServer, getDocsFromServer, runTransaction, serverTimestamp, setDoc } from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js';
import { staffLeaveRef } from './staff-leave.mjs?v=202701020230';
import { HOLIDAYS, addWorkdays, lookback, offReason, readOffDays, shiftDay } from './off-days.mjs?v=202701020230';

const MAX_AREAS=6;
const CLEANING_EXEMPT=new Set(['admin','bhcst0001','bhcst0011','bhcst0012','bhcst0013']);
const needsCleaning=id=>typeof id==='string'&&/^[a-z0-9._-]{2,30}$/.test(id)&&!CLEANING_EXEMPT.has(id);
const own=new Map();
let teacherTimer;
const unique=a=>[...new Set(a)];
const equalAreas=(a,b)=>a.length===b.length&&a.every(x=>b.includes(x));
const offsetDay=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
// Start new overdue counting on the first weekday after rollout; don't retroactively flag old blanks.
const CLEANING_BASELINE='2026-12-04';
const finished=(row,areas)=>row&&equalAreas(row.a,areas)&&equalAreas(row.c,areas);
// days：不計入日期的設定；history 由近到遠
function cleanState(areas,day,today,history,createdAt,days,id){
  if(finished(today,areas))return 'done';
  const off=offReason(days,day,id);
  if(off)return off==='weekend'?'weekend':'off';
  if(today&&!equalAreas(today.a,areas))return 'changed';
  const last=history.find(([,row])=>finished(row,areas))?.[0];
  const accountStart=Number.isFinite(createdAt)&&createdAt>0?offsetDay(schoolDate(new Date(createdAt)),-1):'';
  // 長假或長期請假時，往回看的範圍內不滿兩個計入日，就從範圍的第一天起算，不當成逾期
  const need=lookback(days,day,id), short=need.filter(d=>!offReason(days,d,id)).length<2;
  const anchor=[last||'',CLEANING_BASELINE,accountStart,short?need.at(-1):''].sort().at(-1);
  const dueOn=addWorkdays(days,anchor,2,id);
  if(day<dueOn)return 'tomorrow';
  if(day===dueOn)return 'due';
  return 'overdue';
}
const offText={closed:'今天是主任標示的不計入日期，不催掃。若已打掃，仍可登記。',leave:'你今天請假，不計入清掃期限。',holiday:'今天是國定假日，不計入清掃期限，不催掃。若已打掃，仍可登記。'};
const offConfig=db=>doc(db,'scheduleConfig','cleaningDays');
async function loadOffDays(db){
  const [set,leave]=await Promise.all([getDocFromServer(offConfig(db)),getDocFromServer(staffLeaveRef(db)).catch(()=>null)]);
  return readOffDays(set.data(),leave?.data());
}
export function schoolDate(date=new Date()){
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date).map(x=>[x.type,x.value]));
  return p.year+'-'+p.month+'-'+p.day;
}
function validDay(s){
  if(!/^20\d{2}-(0[1-9]|1[0-2])-([012][0-9]|3[01])$/.test(s))return false;
  const d=new Date(s+'T00:00:00Z');
  return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s&&s<=schoolDate();
}
function node(tag,text,classes){
  const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(classes)n.className=classes;return n;
}
function btn(text,kind='ghost'){const b=node('button',text,'btn btn-'+kind);b.type='button';return b;}
function label(text,input){const l=node('label',undefined,'ec-field');l.append(node('span',text,'field-label'),input);return l;}
function card(title,text){
  const div=node('section',undefined,'card ec-card');
  div.append(node('h3',title,'card-title'));if(text)div.append(node('p',text,'ec-help'));
  return div;
}
function status(parent){const p=node('p','', 'ec-status');p.setAttribute('role','status');p.setAttribute('aria-live','polite');parent.append(p);return p;}
function say(p,text,bad=false){p.textContent=text;p.dataset.error=String(bad);}
function workDay(db,date,id){return doc(db,'environmentDays',date,'teachers',id);}
function reminder(db,day,id){return doc(db,'environmentCleaningReminders',day,'teachers',id);}
const needsReminder=state=>state==='due'||state==='overdue';
const millis=v=>typeof v==='number'?v:(v?.toMillis?.()??0);
const cooldown=15*60*1000;
function assigned(db,id){return doc(db,'environmentAssignments',id);}
function readAreas(x){
  if(!Array.isArray(x)||x.length>MAX_AREAS||x.some(v=>typeof v!=='string'||!v.trim()||v.length>60)||unique(x).length!==x.length)throw Error('分工資料格式不正確，請聯絡主管。');
  return x;
}
function recordData(d){
  const a=readAreas(d.areas), c=readAreas(d.completed);
  if(c.some(v=>!a.includes(v)))throw Error('完成紀錄與分工不符，請聯絡主管。');
  return {a,c};
}
function context(root,o,admin){
  if(!root||!o?.user||!!o.user.isAdmin!==admin)return null;
  const tag=Symbol();own.set(root,tag);
  const alive=()=>own.get(root)===tag&&root.isConnected&&o.getUser()===o.user;
  root.classList.add('ec-grid');root.replaceChildren();
  return alive;
}
// 考核彙整用：某段期間每個人的打掃完成天數和逾期天數；facts 是 monthly-review.mjs 的計算
export async function readCleaningMonth(db,{from,to,teachers,facts}){
  const plan=await loadOffDays(db), staff=teachers.filter(t=>needsCleaning(t.userId));
  let first=from;for(const t of staff){const d=lookback(plan,from,t.userId).at(-1);if(d<first)first=d;}
  const days=[];for(let d=first;d<=to;d=shiftDay(d,1))days.push(d);
  const done=new Map(staff.map(t=>[t.userId,new Set()]));
  await Promise.all(days.map(async day=>{
    for(const row of (await getDocsFromServer(collection(db,'environmentDays',day,'teachers'))).docs){
      if(!done.has(row.id))continue;
      const r=recordData(row.data());
      if(finished(r,r.a))done.get(row.id).add(day);
    }
  }));
  const out=new Map();
  for(const t of staff){
    const made=millis(t.createdAt), since=[CLEANING_BASELINE,made>0?schoolDate(new Date(made)):''].sort().at(-1);
    const x=facts(done.get(t.userId),{from,to,plan,id:t.userId,since});if(x)out.set(t.userId,x);
  }
  return out;
}
export function resetEnvironmentCleaning(){
  clearTimeout(teacherTimer);
  for(const root of own.keys())root.replaceChildren();
  own.clear();
}
function dayInput(){const d=node('input',undefined,'field-input');d.type='date';d.max=schoolDate();d.value=d.max;return d;}
const friendly=(e,fallback)=>e?.code==='permission-denied'?'目前沒有權限。功能剛加入時，請主管確認教室日誌的雲端規則已更新。':fallback;

export function renderTeacherEnvironment(root,o){
  const alive=context(root,o,false);if(!alive)return;
  const {db,user}=o, id=user.id;
  if(!needsCleaning(id))return;
  const panel=card('請記得打掃負責的環境區域');
  const content=node('div',undefined,'ec-home-body'), feedback=status(panel);
  panel.append(content);root.append(panel);
  let rev=0;
  const load=async()=>{
    const run=++rev, day=schoolDate();
    clearTimeout(teacherTimer);
    const nextMidnight=Date.parse(offsetDay(day,1)+'T00:00:00+08:00');
    teacherTimer=setTimeout(()=>{if(alive())void load();},Math.max(1000,nextMidnight-Date.now()+1000));
    const fresh=()=>alive()&&rev===run;
    content.replaceChildren();
    delete panel.dataset.state;
    say(feedback,'讀取清潔狀態…');
    try{
      const config=await getDocFromServer(assigned(db,id));
      if(!fresh())return;
      const areas=config.exists()?readAreas(config.data().areas):[];
      const plan=await loadOffDays(db);
      if(!fresh())return;
      const days=[day,...lookback(plan,day,id)];
      const docs=await Promise.all(days.map(date=>getDocFromServer(workDay(db,date,id))));
      if(!fresh())return;
      if(day!==schoolDate()){void load();return;}
      const current=docs.map((d,i)=>{
        if(!d.exists())return null;
        const row=d.data();if(row.teacherId!==id||row.date!==days[i])throw Error('紀錄不相符');
        return recordData(row);
      });
      const state=cleanState(areas,day,current[0],days.slice(1).map((date,i)=>[date,current[i+1]]),user.createdAt,plan,id);
      panel.dataset.state=state;
      const list=node('ul',undefined,'ec-areas');
      for(const area of areas)list.append(node('li',area));
      if(areas.length)content.append(list);
      if(state==='done'){say(feedback,'今天已完成，下次提醒：'+addWorkdays(plan,day,2,id)+'。');return;}
      if(state==='changed'){say(feedback,'今天已留有舊分工紀錄，主管已調整區域。原紀錄保留，請從明天起按新分工登記。');return;}
      const urgent='已超過 2 個工作日未登記清掃，今天務必完成打掃工作！';
      const weekend='週六、週日不計入清掃期限，今天不催掃。若已打掃，仍可登記。';
      say(feedback,state==='overdue'?urgent:state==='weekend'?weekend:state==='off'?offText[offReason(plan,day,id)]:state==='tomorrow'
        ?'尚未到期，下次提醒：'+addWorkdays(plan,day,1,id)+'。':'今天需要清掃。請選擇是否已完成所有負責區域。');
      if(needsReminder(state)){
        const notice=await getDocFromServer(reminder(db,day,id)).catch(()=>null);
        if(!fresh()||day!==schoolDate())return;
        if(notice?.exists())content.append(node('p','主管提醒：請在今天完成打掃，完成後按「已經完成清掃」。','tag tag-yellow'));
      }
      const save=btn('已經完成清掃','teal'), later=btn('還沒完成'), refresh=btn('重新讀取');
      const actions=node('div',undefined,'ec-toolbar');
      refresh.onclick=load;
      later.onclick=()=>{
        if(!fresh())return;
        if(day!==schoolDate()){void load();return;}
        say(feedback,state==='overdue'?urgent:state==='weekend'?weekend:state==='off'?offText[offReason(plan,day,id)]:'至少每兩天要打掃一次唷！週六、週日不計。');
      };
      actions.append(save,later,refresh);content.append(actions);
      save.onclick=async()=>{
        if(!fresh()||save.disabled)return;
        if(day!==schoolDate()){void load();return;}
        save.disabled=later.disabled=refresh.disabled=true;
        say(feedback,'正在登記…');
        try{
          await runTransaction(db,async tx=>{
            const ref=workDay(db,day,id), live=await tx.get(ref), settings=await tx.get(assigned(db,id));
            if(!fresh()||day!==schoolDate())throw Error('STALE');
            const active=settings.exists()?readAreas(settings.data().areas):[];
            if(!equalAreas(active,areas))throw Error('STALE');
            const old=live.exists()?recordData(live.data()):null;
            if(old&&!equalAreas(old.a,active))throw Error('STALE');
            if(finished(old,active))return;
            const snapshot=old?.a??active;
            tx.set(ref,{teacherId:id,date:day,areas:snapshot,completed:snapshot,updatedAt:serverTimestamp()});
          });
          if(fresh()){
            window.alert('主任會檢查唷！');
            await load();
          }
        }catch(e){if(fresh())say(feedback,e.message==='STALE'?'分工或日期已變更，請先按「重新讀取」。':friendly(e,'未能確認已登記，請先按「重新讀取」。'),true);}
        finally{if(fresh())save.disabled=later.disabled=refresh.disabled=false;}
      };
    }catch(e){
      if(!fresh())return;
      say(feedback,friendly(e,'無法確認清潔狀態，請重新讀取。'),true);
      const refresh=btn('重新讀取');refresh.onclick=load;content.append(refresh);
    }
  };
  void load();
}

export function renderAdminEnvironment(root,o){
  const alive=context(root,o,true);if(!alive)return;
  const {db}=o;
  const settings=card('設定教師整潔分工（選填）','不設定也能登記清掃。若想列出區域，請選擇老師，每行填一個區域（最多 6 個）。已登記的日期保留當時分工；若同日更改區域，隔天起依新分工登記。');
  const teacher=node('select',undefined,'select-input');teacher.disabled=true;
  const editor=node('textarea',undefined,'field-input');editor.rows=4;editor.maxLength=365;editor.placeholder='例如：二樓走廊\n三樓洗手台';editor.disabled=true;
  const save=btn('儲存分工','teal');save.disabled=true;const saveNote=status(settings);
  settings.append(label('老師',teacher),label('負責區域（每行一個）',editor),save);
  const report=card('查看教師完成情況','依週一至週五計算，扣掉國定假日和下方標示的日期，逾期會高亮；過去只顯示已登記的紀錄。');
  const controls=node('div',undefined,'ec-toolbar'),date=dayInput(),refresh=btn('重新讀取');
  controls.append(label('查詢日期',date),refresh);report.append(controls);
  const msg=status(report),rows=node('div',undefined,'ec-summary');report.append(rows);
  const editBox=node('details',undefined,'ec-admin-settings');editBox.append(node('summary','設定清潔分工'),settings);
  const offBox=node('details',undefined,'ec-admin-settings');offBox.append(node('summary','設定不計入打掃期限的日期'));
  root.append(report,offBox,editBox);
  let roster=new Map(), profiles=new Map(), accountStarts=new Map(), assignRev=0, reportRev=0;
  function fieldBusy(b){teacher.disabled=editor.disabled=save.disabled=b;}
  function displayAssignments(areas){editor.value=areas.join('\n');}
  const select=async()=>{
    const key=teacher.value, rev=++assignRev;
    editor.value='';editor.disabled=save.disabled=true;
    if(!roster.has(key)){say(saveNote,'請先選擇一位老師。');return;}
    say(saveNote,'讀取分工…');
    try{
      const d=await getDocFromServer(assigned(db,key));if(!alive()||rev!==assignRev)return;
      displayAssignments(d.exists()?readAreas(d.data().areas):[]);editor.disabled=save.disabled=false;
      say(saveNote,d.exists()?'分工已載入。':'尚未設定分工。');
    }catch(e){if(alive()&&rev===assignRev)say(saveNote,friendly(e,'讀取失敗，請重新選擇老師。'),true);}
  };
  const reportLoad=async()=>{
    const day=date.value,rev=++reportRev;rows.replaceChildren();
    if(!validDay(day)){say(msg,'請選擇今天或過去的有效日期。',true);return;}
    say(msg,'讀取完成狀態…');
    try{
      const today=day===schoolDate();
      const plan=today?await loadOffDays(db):readOffDays();
      if(!alive()||rev!==reportRev)return;
      // 每位老師要往回看的天數不同（有人請假），取最長的一段
      const historyDays=today?[...roster.keys()].map(id=>lookback(plan,day,id)).reduce((a,b)=>b.length>a.length?b:a,lookback(plan,day,'')):[];
      const [records,assigns,...prior]=await Promise.all([
        getDocsFromServer(collection(db,'environmentDays',day,'teachers')),
        today?getDocsFromServer(collection(db,'environmentAssignments')):null,
        ...historyDays.map(d=>getDocsFromServer(collection(db,'environmentDays',d,'teachers')))
      ]);
      if(!alive()||rev!==reportRev)return;
      const map=new Map(), currentAreas=new Map();
      const past=prior.map((snapshot,i)=>{
        const entries=new Map();
        for(const doc of snapshot.docs){const d=doc.data();if(d.teacherId===doc.id&&d.date===historyDays[i])entries.set(doc.id,recordData(d));}
        return [historyDays[i],entries];
      });
      const history=id=>past.map(([d,entries])=>[d,entries.get(id)]);
      if(today)for(const id of roster.keys())currentAreas.set(id,[]);
      for(const doc of assigns?.docs??[]){
        if(currentAreas.has(doc.id))currentAreas.set(doc.id,readAreas(doc.data().areas));
      }
      for(const [id,a] of currentAreas){
        map.set(id,{a,c:[],registered:false,state:cleanState(a,day,null,history(id),accountStarts.get(id),plan,id)});
      }
      for(const row of records.docs){
        if(!needsCleaning(row.id))continue;
        const d=row.data();if(d.teacherId!==row.id||d.date!==day)throw Error('紀錄不相符');
        const record=recordData(d), active=currentAreas.get(row.id)??[];
        const changed=today&&!equalAreas(record.a,active);
        const state=today?cleanState(active,day,record,history(row.id),accountStarts.get(row.id),plan,row.id):null;
        map.set(row.id,{...record,registered:true,changed,state,updatedAt:d.updatedAt});
      }
      let total=0,complete=0,done=0,tomorrow=0,due=0,overdue=0;
      const sorted=[...map].sort(([x],[y])=>(roster.get(x)||x).localeCompare(roster.get(y)||y,'zh-TW'));
      for(const [key,x] of sorted){
        const article=node('article',undefined,'ec-person');
        if(x.state)article.dataset.state=x.state;
        const last=typeof x.updatedAt?.toDate==='function'?x.updatedAt.toDate():Number.isFinite(x.updatedAt)?new Date(x.updatedAt):null;
        const time=last&&Number.isFinite(+last)?new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(last):'';
        const badge={done:'今天已完成',tomorrow:'未到期',due:'今天應打掃',overdue:'逾期｜今天務必完成',weekend:'週末不催掃',off:'今天不計入',changed:'分工調整待確認'};
        article.append(node('h4',roster.get(key)||key),node('p',(badge[x.state]||(x.registered?'已登記':'未登記'))+(x.registered&&time?' '+time:'')+(x.a.length?' · '+x.c.length+'／'+x.a.length+' 個區域完成':''),'ec-help'));
        if(currentAreas.has(key)){if(x.state==='done')done++;else if(x.state==='tomorrow')tomorrow++;else if(x.state==='overdue')overdue++;else if(x.state!=='weekend'&&x.state!=='off')due++;}
        if(x.changed)article.append(node('p','分工已調整；此卡保留登記當時的分工。','ec-help'));
        const list=node('ul');
        for(const area of x.a)list.append(node('li',area+'：'+(x.c.includes(area)?'已完成':x.registered?'未勾選':'未登記')));
        if(today&&needsReminder(x.state)&&profiles.has(key)){
          const send=btn('提醒打掃','teal'), info=status(article);
          article.append(send);
          send.onclick=async()=>{
            const valid=()=>alive()&&rev===reportRev&&date.value===day&&schoolDate()===day;
            if(!valid()||send.disabled)return;
            send.disabled=true;say(info,'正在確認清掃狀態…');
            try{
              const result=await runTransaction(db,async tx=>{
                const ref=reminder(db,day,key);
                const [old, config, teacher, ...docs]=await Promise.all([
                  tx.get(ref),tx.get(assigned(db,key)),tx.get(doc(db,'teachers',profiles.get(key))),
                  ...[day,...historyDays].map(d=>tx.get(workDay(db,d,key)))
                ]);
                if(!valid())throw Error('STALE');
                if(!teacher.exists()||teacher.data().userId!==key)return 'skip';
                const areas=config.exists()?readAreas(config.data().areas):[];
                const records=docs.map((d,i)=>{
                  if(!d.exists())return null;
                  if(d.data().teacherId!==key||d.data().date!==[day,...historyDays][i])throw Error('STALE');
                  return recordData(d.data());
                });
                if(!needsReminder(cleanState(areas,day,records[0],historyDays.map((d,i)=>[d,records[i+1]]),teacher.data().createdAt,plan,key)))return 'skip';
                if(old.exists()&&Date.now()-millis(old.data().at)<cooldown)return 'recent';
                tx.set(ref,{at:serverTimestamp()});
                return 'sent';
              });
              if(!valid())return;
              say(info,result==='sent'?'已設定站內提醒。':result==='recent'?'15 分鐘內已提醒過。':'狀態已更新，不發提醒。');
              if(result==='sent'||result==='recent')setTimeout(()=>{if(valid())send.disabled=false;},cooldown);
            }catch(e){
              if(valid()){say(info,friendly(e,'無法確認提醒結果，請重新讀取後再試。'),true);send.disabled=false;}
            }
          };
        }
        article.append(list);rows.append(article);total+=x.a.length;complete+=x.c.length;
      }
      const closedDay=today&&offReason(plan,day,'');
      say(msg,today?(closedDay&&closedDay!=='weekend'?'今天不計入清掃期限（'+(closedDay==='holiday'?HOLIDAYS[day]:'主任標示')+'），今日自願登記 '+done+' 位。':!closedDay?'今日完成 '+done+' 位、未到期 '+tomorrow+' 位、待打掃或待確認 '+due+' 位、逾期 '+overdue+' 位。'
        :'週末不計入清掃期限，今日自願登記 '+done+' 位。')
        :map.size?map.size+' 位老師已登記'+(total?'，'+complete+'／'+total+' 項教師分工已完成。':'。'):'這天沒有整潔紀錄。');
    }catch(e){if(alive()&&rev===reportRev)say(msg,friendly(e,'無法讀取完成狀態，請按「重新讀取」。'),true);}
  };
  // 主任標示不計入的日期：全部人，或某位老師請假
  function offEditor(){
    const box=card('不計入打掃期限的日期','週六、週日和國定假日已自動扣掉。請假系統核准的整天假也會扣掉。補假、停班或其他情形，在這裡加日期。');
    const from=node('input',undefined,'field-input'),to=node('input',undefined,'field-input'),who=node('select',undefined,'select-input');
    from.type=to.type='date';
    who.append(new Option('全部的人',''),...[...roster].map(([id,name])=>new Option(name+' 請假',id)));
    const add=btn('加入','teal'),info=status(box),list=node('div',undefined,'ec-summary');
    const bar=node('div',undefined,'ec-toolbar');bar.append(label('第一天',from),label('最後一天（選填）',to),label('適用',who),add);
    box.append(bar,list);offBox.append(box);
    const change=async edit=>{
      add.disabled=true;say(info,'正在儲存…');
      try{
        await runTransaction(db,async tx=>{
          const live=await tx.get(offConfig(db));
          if(!alive())throw Error('STALE');
          const next=readOffDays(live.data());edit(next);
          next.off.sort((a,b)=>a.date.localeCompare(b.date)||a.teacherId.localeCompare(b.teacherId));
          tx.set(offConfig(db),{off:next.off,work:next.work,updatedAt:serverTimestamp()});
        });
        if(!alive())return;
        await show();say(info,'已儲存。');void reportLoad();
      }catch(e){if(alive())say(info,friendly(e,'沒有確認存檔，請重新讀取後再試。'),true);}
      finally{add.disabled=false;}
    };
    const show=async()=>{
      const plan=readOffDays((await getDocFromServer(offConfig(db))).data());
      if(!alive())return;
      list.replaceChildren();
      const since=shiftDay(schoolDate(),-14);
      // 同一人連續的日期併成一列，方便閱讀
      const groups=[];
      for(const x of [...plan.off].filter(x=>x.date>=since).sort((a,b)=>a.teacherId.localeCompare(b.teacherId)||a.date.localeCompare(b.date))){
        const last=groups.at(-1);
        if(last&&last.teacherId===x.teacherId&&shiftDay(last.to,1)===x.date)last.to=x.date;
        else groups.push({teacherId:x.teacherId,from:x.date,to:x.date});
      }
      for(const g of groups){
        const row=node('div',undefined,'ec-toolbar'),del=btn('移除');
        row.append(node('span',g.from+(g.to===g.from?'':' 到 '+g.to)+'｜'+(g.teacherId?(roster.get(g.teacherId)||g.teacherId)+' 請假':'全部的人')),del);
        del.onclick=()=>{del.disabled=true;void change(n=>{n.off=n.off.filter(x=>!(x.teacherId===g.teacherId&&x.date>=g.from&&x.date<=g.to));});};
        list.append(row);
      }
      if(!groups.length)list.append(node('p','目前沒有另外標示的日期。','ec-help'));
    };
    add.onclick=()=>{
      const first=from.value,last=to.value||from.value;
      const span=first&&last?Math.round((Date.parse(last)-Date.parse(first))/86400000):-1;
      if(span<0||span>200){say(info,'請選擇正確的起訖日期，一次最多 200 天。',true);return;}
      const teacherId=who.value;
      void change(n=>{for(let i=0;i<=span;i++){const date=shiftDay(first,i);if(!n.off.some(x=>x.date===date&&x.teacherId===teacherId))n.off.push({date,teacherId});}});
    };
    void show().catch(()=>{if(alive())say(info,'讀不到已標示的日期，請重新開啟。',true);});
  }
  teacher.onchange=select;date.onchange=refresh.onclick=reportLoad;
  save.onclick=async()=>{
    const id=teacher.value;
    if(!alive()||save.disabled||!roster.has(id))return;
    const raw=editor.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    if(raw.length>MAX_AREAS||raw.some(x=>x.length>60)||unique(raw).length!==raw.length){
      say(saveNote,'最多 6 個區域，每個限 60 字，不可重複。',true);return;
    }
    fieldBusy(true);say(saveNote,'正在儲存分工…');
    try{
      await setDoc(assigned(db,id),{teacherId:id,areas:raw,updatedAt:serverTimestamp()});
      if(alive()){displayAssignments(raw);say(saveNote,'分工已儲存。');void reportLoad();}
    }catch(e){if(alive())say(saveNote,friendly(e,'分工尚未儲存，請再試。'),true);}
    finally{if(alive())fieldBusy(false);}
  };
  void (async()=>{
    say(saveNote,'讀取教室日誌教師名冊…');
    try{
      const teachers=await getDocsFromServer(collection(db,'teachers'));if(!alive())return;
      profiles=new Map(teachers.docs.map(d=>[d.data().userId,d.id]));
      const activeTeachers=teachers.docs.map(x=>x.data()).filter(x=>needsCleaning(x.userId));
      roster=new Map(activeTeachers.map(x=>[x.userId,x.name||x.userId]));
      accountStarts=new Map(activeTeachers.map(x=>[x.userId,x.createdAt]));
      const first=node('option','請選擇老師');first.value='';teacher.append(first);
      for(const [id,name] of [...roster].sort((a,b)=>a[1].localeCompare(b[1],'zh-TW'))){
        const option=node('option',name+'（'+id+'）');option.value=id;teacher.append(option);
      }
      teacher.disabled=!roster.size;
      offEditor();
      say(saveNote,roster.size?'請先選擇一位老師。':'尚無教師帳號。');
      await reportLoad();
    }catch(e){if(alive()){say(saveNote,friendly(e,'無法讀取教師名冊。請離開本頁後重新開啟。'),true);say(msg,'名冊未讀取，無法顯示完成狀態。',true);}}
  })();
}
