// 分工是主管設定；教師只能寫自己的逐日完成紀錄。
import { collection, doc, getDoc, getDocs, runTransaction, serverTimestamp, setDoc } from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js';

const MAX_AREAS=6;
const own=new Map();
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const unique=a=>[...new Set(a)];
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
function assigned(db,id){return doc(db,'environmentAssignments',id);}
function readAreas(x){
  if(!Array.isArray(x)||x.length>MAX_AREAS||x.some(v=>typeof v!=='string'||!v.trim()||v.length>60)||unique(x).length!==x.length)throw Error('分工資料格式不正確，請聯絡主管。');
  return x;
}
function recordData(d){
  const a=readAreas(d.areas), c=readAreas(d.completed);
  if(!a.length||c.some(v=>!a.includes(v)))throw Error('完成紀錄與分工不符，請聯絡主管。');
  return {a,c};
}
function context(root,o,admin){
  if(!root||!o?.user||!!o.user.isAdmin!==admin)return null;
  const tag=Symbol();own.set(root,tag);
  const alive=()=>own.get(root)===tag&&root.isConnected&&o.getUser()===o.user;
  root.classList.add('ec-grid');root.replaceChildren();
  return alive;
}
export function resetEnvironmentCleaning(){
  for(const root of own.keys())root.replaceChildren();
  own.clear();
}
function dayInput(){const d=node('input',undefined,'field-input');d.type='date';d.max=schoolDate();d.value=d.max;return d;}
const friendly=(e,fallback)=>e?.code==='permission-denied'?'目前沒有權限。功能剛加入時，請主管確認教室日誌的雲端規則已更新。':fallback;

export function renderTeacherEnvironment(root,o){
  const alive=context(root,o,false);if(!alive)return;
  const {db,user}=o, id=user.id;
  const panel=card('教師環境整潔','整理完自己負責的區域後再勾選。這份紀錄不會寫進教室日誌。');
  const date=dayInput(), controls=node('div',undefined,'ec-toolbar');
  const refresh=btn('重新讀取');
  controls.append(label('日期',date),refresh);panel.append(controls);
  const body=node('div'), feedback=status(panel);panel.append(body);root.append(panel);
  let rev=0;
  const load=async()=>{
    const run=++rev, day=date.value;
    const fresh=()=>alive()&&rev===run&&date.value===day;
    body.replaceChildren();
    if(!validDay(day)){say(feedback,'請選擇今天或過去的有效日期。',true);return;}
    say(feedback,'讀取中…');
    try{
      const [config,entry]=await Promise.all([getDoc(assigned(db,id)),getDoc(workDay(db,day,id))]);
      if(!fresh())return;
      const row=entry.exists()?entry.data():null, baseline=row?recordData(row):null;
      if(row&&(row.teacherId!==id||row.date!==day))throw Error('紀錄不相符');
      const areas=baseline?.a??(day===schoolDate()&&config.exists()?readAreas(config.data().areas):[]);
      if(!areas.length){
        say(feedback,day===schoolDate()?'目前沒有分配給你的區域，請主管先設定。':'這天沒有整潔紀錄。');
        return;
      }
      const list=node('fieldset',undefined,'ec-checklist');
      list.append(node('legend','我負責的區域'));
      const boxes=areas.map((area,i)=>{
        const box=node('input');box.type='checkbox';box.checked=baseline?.c.includes(area)??false;
        box.id='environment-area-'+i;box.disabled=day!==schoolDate();
        const l=node('label',undefined,'ec-check');l.htmlFor=box.id;l.append(box,node('span',area));list.append(l);return box;
      });
      body.append(list);
      if(day!==schoolDate()){say(feedback,'歷史紀錄僅供查閱。');return;}
      const save=btn('儲存整潔紀錄','teal');body.append(save);
      const saved=baseline?.c??[];
      say(feedback,baseline?'已儲存 '+saved.length+'／'+areas.length+' 個區域。':'尚未儲存，完成後請勾選。');
      save.onclick=async()=>{
        if(!fresh()||save.disabled)return;
        if(day!==schoolDate()){say(feedback,'日期已換日，請選今天再登記。',true);return;}
        const checked=areas.filter((_,i)=>boxes[i].checked);
        date.disabled=refresh.disabled=save.disabled=true;boxes.forEach(x=>x.disabled=true);
        say(feedback,'正在儲存…');
        try{
          await runTransaction(db,async tx=>{
            const ref=workDay(db,day,id), live=await tx.get(ref);
            const current=live.exists()?recordData(live.data()):null;
            if(!fresh()||day!==schoolDate())throw Error('畫面或日期已切換');
            if(!same(current,baseline))throw Error('STALE');
            const settings=live.exists()?null:await tx.get(assigned(db,id));
            if(!fresh()||day!==schoolDate())throw Error('畫面或日期已切換');
            const active=current?.a??(settings?.exists()?readAreas(settings.data().areas):[]);
            if(!same(active,areas))throw Error('STALE');
            tx.set(ref,{teacherId:id,date:day,areas,completed:checked,updatedAt:serverTimestamp()});
          });
          if(fresh())await load();
        }catch(e){if(fresh())say(feedback,e.message==='STALE'?'分工或既有紀錄剛變更，請先按「重新讀取」再儲存。':friendly(e,'尚未儲存，請確認連線後再試。'),true);}
        finally{if(alive()){date.disabled=refresh.disabled=save.disabled=false;boxes.forEach(x=>x.disabled=false);}}
      };
    }catch(e){if(fresh())say(feedback,friendly(e,'讀取失敗，請按「重新讀取」。'),true);}
  };
  date.onchange=refresh.onclick=load;void load();
}

export function renderAdminEnvironment(root,o){
  const alive=context(root,o,true);if(!alive)return;
  const {db}=o;
  const settings=card('設定教師整潔分工','選擇老師，每行填一個區域（最多 6 個）。沒有負責區域時可留空；已登記的日期保留當時分工。');
  const teacher=node('select',undefined,'select-input');teacher.disabled=true;
  const editor=node('textarea',undefined,'field-input');editor.rows=4;editor.maxLength=365;editor.placeholder='例如：二樓走廊\n三樓洗手台';editor.disabled=true;
  const save=btn('儲存分工','teal');save.disabled=true;const saveNote=status(settings);
  settings.append(label('老師',teacher),label('負責區域（每行一個）',editor),save);
  const report=card('查看教師完成情況','當日顯示各區域的完成狀態；查舊日期只顯示當天已登記的紀錄。');
  const controls=node('div',undefined,'ec-toolbar'),date=dayInput(),refresh=btn('重新讀取');
  controls.append(label('查詢日期',date),refresh);report.append(controls);
  const msg=status(report),rows=node('div',undefined,'ec-summary');report.append(rows);
  root.append(settings,report);
  let roster=new Map(), assignRev=0, reportRev=0;
  function fieldBusy(b){teacher.disabled=editor.disabled=save.disabled=b;}
  function displayAssignments(areas){editor.value=areas.join('\n');}
  const select=async()=>{
    const key=teacher.value, rev=++assignRev;
    editor.value='';editor.disabled=save.disabled=true;
    if(!roster.has(key)){say(saveNote,'請先選擇一位老師。');return;}
    say(saveNote,'讀取分工…');
    try{
      const d=await getDoc(assigned(db,key));if(!alive()||rev!==assignRev)return;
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
      const [records,assigns]=await Promise.all([getDocs(collection(db,'environmentDays',day,'teachers')),today?getDocs(collection(db,'environmentAssignments')):null]);
      if(!alive()||rev!==reportRev)return;
      const map=new Map(), currentAreas=new Map();
      for(const doc of assigns?.docs??[]){
        if(!roster.has(doc.id))continue;
        const a=readAreas(doc.data().areas);currentAreas.set(doc.id,a);if(a.length)map.set(doc.id,{a,c:[],registered:false});
      }
      for(const row of records.docs){
        const d=row.data();if(d.teacherId!==row.id||d.date!==day)throw Error('紀錄不相符');
        const record=recordData(d), active=currentAreas.get(row.id)??[];
        const changed=today&&(record.a.length!==active.length||record.a.some(area=>!active.includes(area)));
        map.set(row.id,{...record,registered:true,changed,updatedAt:d.updatedAt});
      }
      let total=0,complete=0;
      const sorted=[...map].sort(([x],[y])=>(roster.get(x)||x).localeCompare(roster.get(y)||y,'zh-TW'));
      for(const [key,x] of sorted){
        const article=node('article',undefined,'ec-person');
        const last=typeof x.updatedAt?.toDate==='function'?x.updatedAt.toDate():Number.isFinite(x.updatedAt)?new Date(x.updatedAt):null;
        const time=last&&Number.isFinite(+last)?new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(last):'';
        article.append(node('h4',roster.get(key)||key),node('p',(x.registered?'已登記'+(time?' '+time:''):'未登記')+' · '+x.c.length+'／'+x.a.length+' 個區域完成','ec-help'));
        if(x.changed)article.append(node('p','分工已調整；此卡保留登記當時的分工。','ec-help'));
        const list=node('ul');
        for(const area of x.a)list.append(node('li',area+'：'+(x.c.includes(area)?'已完成':x.registered?'未勾選':'未登記')));
        article.append(list);rows.append(article);total+=x.a.length;complete+=x.c.length;
      }
      say(msg,map.size?map.size+' 位老師，'+complete+'／'+total+' 項教師分工已完成。':today?'今天沒有教師整潔分工或登記。':'這天沒有整潔紀錄。');
    }catch(e){if(alive()&&rev===reportRev)say(msg,friendly(e,'無法讀取完成狀態，請按「重新讀取」。'),true);}
  };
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
      const teachers=await getDocs(collection(db,'teachers'));if(!alive())return;
      roster=new Map(teachers.docs.map(x=>x.data()).filter(x=>typeof x.userId==='string'&&x.userId).map(x=>[x.userId,x.name||x.userId]));
      const first=node('option','請選擇老師');first.value='';teacher.append(first);
      for(const [id,name] of [...roster].sort((a,b)=>a[1].localeCompare(b[1],'zh-TW'))){
        const option=node('option',name+'（'+id+'）');option.value=id;teacher.append(option);
      }
      teacher.disabled=!roster.size;
      say(saveNote,roster.size?'請先選擇一位老師。':'尚無教師帳號。');
      await reportLoad();
    }catch(e){if(alive()){say(saveNote,friendly(e,'無法讀取教師名冊。請離開本頁後重新開啟。'),true);say(msg,'名冊未讀取，無法顯示完成狀態。',true);}}
  })();
}
