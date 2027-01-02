// 工作規則與常見問答：互動式查詢頁（老師與主管共用）＋主管版本管理。
// 程式庫是公開的：條文、問答、引導內容都不寫在這裡，只存在登入後才讀得到的 Firestore。
//   workRules/{版本id}   { label, date, content(JSON 字串), createdAt, updatedAt, publishedAt }
//   workRules/{版本id}/reads/{老師 uid} { versionId, label, uid, userId, name, at }  老師按「我已看過」的紀錄，不能改也不能刪
//   workRulesMeta/current { versionId, label, date, publishedAt, history:[{versionId,label,date,publishedAt}] }
import {addDoc,collection,deleteDoc,doc,getDocFromServer,getDocsFromServer,query,runTransaction,serverTimestamp,setDoc,updateDoc,where} from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js';

const FORMAT='bhcs-work-rules-1';
const MAX_CONTENT=800000;
const ROLES=[['care','安親班導師'],['office','行政人員'],['teach','授課老師'],['junior','國中部班導師'],['tutor','輔導老師']];
const ROLE_NAME=Object.fromEntries(ROLES);
const VIEWS=[['duty','工作職責'],['guide','遇到狀況'],['check','流程勾選'],['faq','常見問答'],['rules','規則全文']];
const mounts=new WeakMap();
let uid=0;

function el(tag,text='',cls=''){const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;}
function btn(text,cls='wr-btn'){const n=el('button',text,cls);n.type='button';return n;}
function note(text='',cls='wr-note'){const n=el('p',text,cls);n.setAttribute('role','status');return n;}
const load=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}};
const save=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value));}catch{/* 無痕模式：只在這次開啟有效 */}};
const taipeiDay=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei'}).format(new Date());
const dateLabel=iso=>/^\d{4}-\d{2}-\d{2}$/.test(iso||'')?iso.replace(/-0?/g,'/'):'日期未填';
const forRole=(roles,role)=>!role||!Array.isArray(roles)||roles.includes('all')||roles.includes(role);

// ── 內容檢查：格式不對就不存、不顯示 ──
export function parseRules(raw){
  const d=typeof raw==='string'?JSON.parse(raw):raw;
  const text=(v,max)=>typeof v==='string'&&v.length>0&&v.length<=max;
  const roles=v=>Array.isArray(v)&&v.length>0&&v.every(r=>r==='all'||r in ROLE_NAME);
  const bad=why=>{throw new Error('內容格式不正確：'+why);};
  if(!d||!Array.isArray(d.sections)||!d.sections.length)bad('沒有條文');
  const ids=new Set();
  for(const s of d.sections){
    if(!text(s.id,40)||ids.has(s.id)||!text(s.title,120)||!text(s.body,40000)||!roles(s.roles))bad('條文 '+(s.id||'未命名'));
    ids.add(s.id);
  }
  const refs=v=>Array.isArray(v)&&v.every(id=>ids.has(id));
  const faqs=d.faqs||[],guides=d.guides||[],checks=d.checks||[];
  for(const f of faqs)if(!text(f.id,40)||!text(f.q,200)||!text(f.a,4000)||!text(f.cat,40)||!roles(f.roles)||!refs(f.refs))bad('問答 '+(f.q||''));
  for(const g of guides){
    if(!text(g.title,80)||!roles(g.roles)||!g.nodes?.start)bad('引導 '+(g.title||''));
    for(const n of Object.values(g.nodes)){
      if(n.ask?!(text(n.ask,200)&&Array.isArray(n.options)&&n.options.length&&n.options.every(o=>text(o.label,120)&&g.nodes[o.to]&&(!o.roles||roles(o.roles))))
        :!(text(n.title,120)&&Array.isArray(n.steps)&&n.steps.length&&n.steps.every(s=>text(s,600))&&refs(n.refs)))bad('引導 '+g.title);
    }
  }
  for(const c of checks)if(!text(c.id,40)||!text(c.title,80)||!ids.has(c.section)||!text(c.block,40)||!roles(c.roles)||c.items&&!(Array.isArray(c.items)&&c.items.length&&c.items.every(i=>text(i?.text,300))))bad('流程 '+(c.title||''));
  const start=d.start||{},known=(list,all)=>Array.isArray(list)&&list.every(id=>all.some(x=>x.id===id));
  for(const [r,v] of Object.entries(start))if(!(r in ROLE_NAME)||!known(v?.guides,guides)||!known(v.checks,checks)||!refs(v.sections))bad('快速上手 '+r);
  const duties=d.duties||{},dutyHints=d.dutyHints||[],own=x=>ids.has(x?.section)&&(x.block===undefined||text(x.block,40)),link=x=>(!x.guide||known([x.guide],guides))&&(!x.check||known([x.check],checks));
  for(const [r,v] of Object.entries(duties))if(!(r in ROLE_NAME)||!Array.isArray(v)||!v.every(g=>text(g?.title,40)&&(Array.isArray(g.list)&&g.list.every(own)||Array.isArray(g.rows)&&g.rows.every(own)||ids.has(g.heads)||Array.isArray(g.items)&&g.items.every(i=>own(i)&&text(i.title,80)&&link(i)&&(!i.refs||refs(i.refs))))))bad('工作職責 '+r);
  if(!Array.isArray(dutyHints)||!dutyHints.every(h=>text(h?.has,40)&&roles(h.roles)&&link(h)))bad('工作職責的連結');
  return {sections:d.sections,faqs,guides,checks,start,duties,dutyHints};
}

// ── 條文標記轉成畫面（只認得條文用到的寫法；全部走 textContent，不產生 HTML）──
function inline(host,text){
  const re=/\*\*([^*]+)\*\*|\[([^\]]+)\]\((https:\/\/[^)\s]+)\)|(https:\/\/[^\s，。；）]+)/g;
  let at=0;
  for(const m of text.matchAll(re)){
    host.append(text.slice(at,m.index));
    if(m[1])host.append(el('strong',m[1]));
    else{const a=el('a',m[2]||m[4]);a.href=m[3]||m[4];a.target='_blank';a.rel='noopener noreferrer';host.append(a);}
    at=m.index+m[0].length;
  }
  host.append(text.slice(at));
  return host;
}
const cells=line=>line.trim().replace(/^\||\|$/g,'').split('|').map(s=>s.trim());
const isTable=(lines,i)=>lines[i]?.trim().startsWith('|')&&/^\s*\|[\s|:-]+\|\s*$/.test(lines[i+1]||'');
function readTable(lines,i){
  const head=cells(lines[i]),rows=[];
  for(i+=2;lines[i]?.trim().startsWith('|');i++)rows.push(cells(lines[i]));
  return {head,rows,next:i};
}
export function renderText(body){
  const root=el('div','','wr-text'),lines=body.split('\n');
  for(let i=0;i<lines.length;){
    const line=lines[i];
    if(!line.trim()){i++;continue;}
    if(isTable(lines,i)){
      const t=readTable(lines,i),table=el('table','','wr-table'),tr=el('tr'),thead=el('thead'),tbody=el('tbody');
      t.head.forEach(h=>{const th=inline(el('th'),h);th.scope='col';tr.append(th);});
      thead.append(tr);table.append(thead,tbody);
      for(const row of t.rows){
        const r=el('tr');
        row.forEach((c,k)=>{const td=inline(el('td'),c);td.dataset.label=(t.head[k]||'').replace(/\*/g,'');r.append(td);});
        tbody.append(r);
      }
      root.append(table);i=t.next;continue;
    }
    const li=line.match(/^(?:(\d+)\.|-)\s+(.*)$/);
    if(li){
      const list=el(li[1]?'ol':'ul');if(li[1])list.start=Number(li[1]);
      while(i<lines.length){
        const m=lines[i].match(/^(?:(\d+)\.|-)\s+(.*)$/);
        if(m&&!!m[1]===!!li[1]){list.append(inline(el('li'),m[2]));i++;}
        else if(list.lastChild&&/^\s{2,}\S/.test(lines[i])){list.lastChild.append(inline(el('div','','wr-sub'),lines[i].trim()));i++;}
        else if(!lines[i].trim()&&/^(?:\d+\.|-)\s/.test(lines[i+1]||'')&&/^\d/.test(lines[i+1])===!!li[1])i++;
        else break;
      }
      root.append(list);continue;
    }
    root.append(inline(el('p'),line));i++;
  }
  return root;
}
// 流程勾選：從條文節的表格或清單即時產生，條文改了就跟著改
export function checklistItems(section,block){
  const lines=section.body.split('\n');let from=0;
  if(block!=='table'){
    from=lines.findIndex(l=>l.includes('**')&&l.includes(block));
    if(from<0)return [];
    const items=[];
    for(const l of lines.slice(from+1)){
      const m=l.match(/^\d+\.\s+(.*)$/);
      if(m)items.push({text:m[1]});else if(items.length&&l.trim())break;
    }
    return items;
  }
  for(let i=0;i<lines.length;i++)if(isTable(lines,i))return readTable(lines,i).rows.map(r=>({when:r[0],text:r[1]||'',done:r[2]||''}));
  return [];
}

// ── 我的工作職責：從職務章節的清單和表格即時整理，條文改了就跟著改 ──
// 一段＝粗體標籤後面的內容，到下一個粗體標籤為止；「- **標籤：** 內容」只取那一行
function blockText(body,label){
  const lines=body.split('\n'),head=l=>/^(?:- )?\*\*([^*]+?)：?\*\*\s*(.*)$/.exec(l),from=lines.findIndex(l=>head(l)?.[1]===label);
  if(from<0)return '';
  if(lines[from].startsWith('- '))return head(lines[from])[2];
  let to=from+1;while(to<lines.length&&!lines[to].startsWith('**'))to++;
  return [head(lines[from])[2],...lines.slice(from+1,to)].join('\n').trim();
}
const tableAt=lines=>lines.findIndex((l,i)=>isTable(lines,i));
export function dutyGroups(data,role){
  const byId=new Map(data.sections.map(s=>[s.id,s])),conf=data.duties?.[role]||[];
  const seen=conf.flatMap(g=>(g.rows||[]).flatMap(r=>r.when||[]));
  const hint=item=>{
    const words=[item.words];
    for(const h of data.dutyHints||[])if(forRole(h.roles,role)&&(h.exact?item.title===h.has:item.title.includes(h.has))){words.push(h.words);item.guide||=h.guide;item.check||=h.check;}
    return {...item,words:words.filter(Boolean).join(' ')};
  };
  return conf.map(g=>{
    const items=[],notes=[];
    for(const src of g.list||[])for(const l of blockText(byId.get(src.section).body,src.block).split('\n')){
      const m=l.match(/^\d+\.\s+(.*)$/);if(!m)continue;
      const h=m[1].match(/^([^：。；，]{2,24}?(?:（[^）]*）)?)：(.+)$/);
      items.push({title:h?h[1]:m[1].replace(/。$/,''),text:h?h[2]:'',refs:[src.section]});
    }
    for(const src of g.rows||[]){
      const lines=byId.get(src.section).body.split('\n'),i=tableAt(lines);if(i<0)continue;
      const t=readTable(lines,i);
      for(const [when,title='',done=''] of t.rows)if(src.when?src.when.includes(when):!src.rest||!seen.includes(when))items.push({when,title,done:done==='—'?'':done,refs:[src.section]});
      if(src.note){const after=lines.slice(t.next),end=after.findIndex(l=>l.startsWith('**'));notes.push(...lines.slice(0,i),...end<0?after:after.slice(0,end));}
    }
    if(g.heads)for(const l of byId.get(g.heads).body.split('\n')){
      const m=l.match(/^\*\*([一二三四五六七八九十]+、[^*]+?)：\*\*/);
      if(m)items.push({title:m[1],text:blockText(byId.get(g.heads).body,m[1]),refs:[g.heads]});
    }
    for(const it of g.items||[])items.push({...it,text:it.block?blockText(byId.get(it.section).body,it.block):byId.get(it.section).body,whole:!it.block,refs:it.refs||[it.section]});
    return {title:g.title,note:notes.filter(l=>l.trim()).join('\n\n'),items:items.map(hint)};
  }).filter(g=>g.items.length);
}

// ── 搜尋 ──
const norm=s=>String(s).normalize('NFKC').toLowerCase().replace(/[\s*]/g,'');
export function searchRules(data,query,role){
  const words=String(query).split(/[\s　]+/).map(norm).filter(Boolean);
  const hit=(...parts)=>{const t=norm(parts.join(' '));return words.every(w=>t.includes(w));};
  if(!words.length)return {duties:[],guides:[],faqs:[],sections:[]};
  const duty=(role?[role]:Object.keys(data.duties||{})).flatMap(r=>dutyGroups(data,r).flatMap(g=>g.items.map(item=>({role:r,group:g.title,item}))));
  const first=d=>Number(hit(d.item.title,d.item.words||''));
  return {
    duties:duty.filter(({item:i})=>hit(i.when||'',i.title,i.words||'',i.whole?'':i.text||'')).sort((a,b)=>first(b)-first(a)),
    guides:data.guides.filter(g=>forRole(g.roles,role)&&hit(g.title,...Object.values(g.nodes).map(n=>n.ask?[n.ask,...n.options.map(o=>o.label)].join(' '):n.title))),
    faqs:data.faqs.filter(f=>forRole(f.roles,role)&&hit(f.q,f.a)).sort((a,b)=>Number(hit(b.q))-Number(hit(a.q))),
    sections:data.sections.filter(s=>forRole(s.roles,role)&&hit(s.title,s.body)).sort((a,b)=>Number(hit(b.title))-Number(hit(a.title)))
  };
}
function highlight(root,query){
  const words=String(query).split(/[\s　]+/).filter(w=>w.trim());
  if(!words.length)return root;
  const re=new RegExp('('+words.map(w=>w.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')+')','gi');
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),texts=[];
  while(walker.nextNode())texts.push(walker.currentNode);
  for(const t of texts){
    const parts=t.data.split(re);if(parts.length<2)continue;
    t.replaceWith(...parts.map((p,i)=>i%2?el('mark',p):p));
  }
  return root;
}

// ── 查詢畫面 ──
// opts.edit：主管編輯草稿時提供 {section,faq,guide} 三個函式，各放一顆「編輯」按鈕。
export function renderViewer(host,data,{userKey='',version,edit,state={}}={}){
  const byId=new Map(data.sections.map(s=>[s.id,s]));
  const roleKey='wr:role:'+userKey;
  let role=state.role??load(roleKey,'');if(role&&!(role in ROLE_NAME))role='';
  let view=state.view||'guide',guide=null,path=[],query=state.query||'';
  const quickKey='wr:quick:'+userKey;
  let quickOpen=load(quickKey,'open')!=='closed';
  const root=el('div','','wr-viewer');host.replaceChildren(root);
  const hasDuties=Object.keys(data.duties||{}).length>0;
  const quick=el('section','','wr-quick'),roleBox=el('div','','wr-roles'),searchBox=el('div','','wr-search'),tabs=el('div','','wr-tabs'),body=el('div','','wr-body'),dialog=el('dialog','','wr-dialog');
  tabs.setAttribute('role','group');tabs.setAttribute('aria-label','工作規則分類');
  quick.setAttribute('aria-label','快速上手');
  root.append(quick,roleBox,searchBox,tabs,body,dialog);
  const keep=()=>Object.assign(state,{role,view,query});

  function pickRole(next){
    role=next;choosing=false;save(roleKey,role);guide=null;path=[];keep();drawRoles();drawQuick();drawBody();
  }
  let choosing=!role;
  function drawRoles(){
    if(!choosing){   // 選好就收成一行，把手機畫面留給內容
      const change=btn('更換職務','wr-btn'),line=el('div','','wr-row wr-role-line');
      change.addEventListener('click',()=>{choosing=true;drawRoles();roleBox.querySelector('button')?.focus();});
      line.append(el('strong',role?ROLE_NAME[role]:'全部職務'),change);roleBox.replaceChildren(line);return;
    }
    roleBox.replaceChildren(el('div',role?'你的職務':'先選你的職務，只看和你有關的規定','wr-label'));
    const row=el('div','','wr-chips');
    for(const [key,name] of [...ROLES,['','全部職務']]){
      const b=btn(name,'wr-chip');b.setAttribute('aria-pressed',String(role===key));
      b.addEventListener('click',()=>pickRole(key));row.append(b);
    }
    roleBox.append(row);
  }
  // 快速上手：怎麼用＋這個職務先看什麼。看過可以收起來，按標題再打開。
  function drawQuick(){
    const toggle=btn('','wr-quick-toggle');
    toggle.append(el('strong','🚀 快速上手'),el('span',quickOpen?'收起來':'打開','wr-quick-state'));toggle.setAttribute('aria-expanded',String(quickOpen));
    const set=open=>{quickOpen=open;save(quickKey,open?'open':'closed');drawQuick();quick.querySelector('button').focus({preventScroll:true});if(!open&&quick.getBoundingClientRect().top<0)quick.scrollIntoView({block:'start'});};
    toggle.addEventListener('click',()=>set(!quickOpen));
    quick.replaceChildren(toggle);
    if(!quickOpen){quick.after(roleBox);return;}
    const how=el('ol','','wr-how');
    for(const s of ['選你的職務，只看和你有關的內容。',...hasDuties?['先看「我的工作職責」，每天、每週、每月要做的事都在裡面。']:[],'有事發生，點「遇到狀況」，照問題一步一步選。','想查規定，在搜尋框打關鍵字，例如「病假」，或看「常見問答」。','點條號看手冊原文。找不到答案，問主任。'])how.append(el('li',s));
    quick.append(how,roleBox);
    const mine=role&&data.start[role];
    if(mine){
      quick.append(el('h3','你是'+ROLE_NAME[role]+'，先看這幾項','wr-group'));
      if(data.duties[role]){
        const n=dutyGroups(data,role).reduce((sum,g)=>sum+g.items.length,0),go=btn('','wr-btn wr-primary wr-duty-go');
        go.append(el('strong','📋 我的工作職責'),el('span',n+' 項，每天到每學期'));go.addEventListener('click',()=>openDuties());quick.append(go);
      }
      const group=(label,items,open)=>{
        if(!items.length)return;
        const row=el('div','','wr-quick-list');
        for(const item of items){const b=btn((item.icon?item.icon+' ':'')+item.title,'wr-option');b.addEventListener('click',()=>open(item));row.append(b);}
        quick.append(el('div',label,'wr-label'),row);
      };
      const pick=(ids,all)=>ids.map(id=>all.find(x=>x.id===id)).filter(Boolean);
      group('最常用的引導',pick(mine.guides,data.guides),openGuide);
      group('流程和提醒',pick(mine.checks,data.checks),openCheck);
      group('重要條文',pick(mine.sections,data.sections),s=>openSection(s.id));
    }
    const done=btn('看完了，收起來');done.addEventListener('click',()=>set(false));quick.append(done);
  }
  const input=el('input','','field-input');input.type='search';input.placeholder='找規定或問題，例如：病假、補休、沒到';input.setAttribute('aria-label','搜尋工作規則與問答');input.value=query;
  let timer;input.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(()=>{query=input.value.trim();keep();drawBody();},150);});
  searchBox.append(input);
  for(const [key,name] of VIEWS){
    if(key==='duty'&&!hasDuties)continue;
    const b=btn(name,'wr-tab');b.dataset.view=key;
    b.addEventListener('click',()=>{view=key;guide=null;path=[];query=input.value='';keep();drawBody();});tabs.append(b);
  }

  // 點條號 → 直接看該條原文，不離開目前的畫面
  function openSection(id){
    const s=byId.get(id);if(!s)return;
    const close=btn('關閉'),all=btn('到規則全文看');
    close.addEventListener('click',()=>dialog.close());
    all.addEventListener('click',()=>{dialog.close();showInRules(id);});
    const head=el('h3',s.title);head.tabIndex=-1;
    const scroll=el('div','','wr-dialog-body');scroll.append(el('div',[s.part,s.chapter].filter(Boolean).join('・'),'wr-note'),renderText(s.body));
    const foot=el('div','','wr-row');foot.append(all,close);
    dialog.setAttribute('aria-label',s.title);
    dialog.replaceChildren(head,scroll,foot);
    dialog.showModal();head.focus();
  }
  dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close();});
  function refs(ids){
    const row=el('div','','wr-refs');row.append(el('span','依據','wr-note'));
    for(const id of ids){
      const s=byId.get(id);if(!s)continue;
      const b=btn(s.title.split('　')[0],'wr-ref');b.title=s.title;b.addEventListener('click',()=>openSection(id));row.append(b);
    }
    return row;
  }
  function editButton(kind,item){
    if(!edit)return '';
    const b=btn('編輯','wr-btn wr-edit');b.addEventListener('click',()=>{keep();edit[kind](item);});return b;
  }

  function showInRules(id){
    const s=byId.get(id);
    if(!forRole(s.roles,role)){role='';choosing=false;save(roleKey,role);drawRoles();drawQuick();}
    view='rules';guide=null;path=[];query=input.value='';keep();drawBody();
    const node=body.querySelector('[data-section="'+CSS.escape(id)+'"]');
    for(let p=node;p&&p!==body;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true;
    node?.scrollIntoView({block:'start'});node?.querySelector('summary')?.focus({preventScroll:true});
  }
  function openCheck(c){
    view='check';guide=null;path=[];query=input.value='';keep();drawBody();
    const box=body.querySelector('[data-check="'+CSS.escape(c.id)+'"]');if(!box)return;
    box.open=true;box.scrollIntoView({block:'start'});box.querySelector('summary').focus({preventScroll:true});
  }
  function openDuties(){
    view='duty';guide=null;path=[];query=input.value='';keep();drawBody();
    tabs.scrollIntoView({block:'start'});body.querySelector('h3')?.focus({preventScroll:true});
  }
  function openGuide(g){
    guide=g;path=[];view='guide';query=input.value='';keep();drawBody();
    tabs.scrollIntoView({block:'start'});body.querySelector('.wr-step h3')?.focus({preventScroll:true});
  }
  const scrollTop=()=>{if(root.getBoundingClientRect().top<0)tabs.scrollIntoView({block:'start'});};

  function guideList(list){
    const grid=el('div','','wr-guides');
    for(const g of list){
      const b=btn('','wr-guide');b.append(el('span',g.icon||'❓','wr-icon'),el('strong',g.title));
      b.querySelector('.wr-icon').setAttribute('aria-hidden','true');
      b.addEventListener('click',()=>openGuide(g));
      grid.append(b);
    }
    return grid;
  }
  function stepBox(key,node){
    const box=el('div','','wr-step');
    if(node.ask){
      const h=el('h3',node.ask);h.tabIndex=-1;box.append(h);
      const opts=el('div','','wr-options');
      for(const o of node.options.filter(o=>forRole(o.roles,role))){
        const b=btn(o.label,'wr-option');
        b.addEventListener('click',()=>{path.push({to:o.to,label:o.label});drawBody();scrollTop();body.querySelector('.wr-step h3')?.focus({preventScroll:true});});
        opts.append(b);
      }
      box.append(opts);
    }else{
      box.classList.add('wr-result');
      const h=el('h3',node.title);h.tabIndex=-1;box.append(el('div',node.info?'規定是這樣':'該做的事','wr-label'),h);
      const list=el(node.info?'ul':'ol','',node.info?'wr-facts':'wr-todo');
      for(const s of node.steps){
        if(node.info){list.append(inline(el('li'),s));continue;}
        const li=el('li'),label=el('label'),cb=el('input');cb.type='checkbox';
        label.append(cb,inline(el('span'),s));li.append(label);list.append(li);
      }
      box.append(list);
      if(node.note)box.append(inline(el('p','','wr-tip'),node.note));
      box.append(refs(node.refs));
    }
    return box;
  }
  function drawGuide(){
    if(!guide){
      body.append(el('p','選一個狀況，一步一步告訴你該做什麼。','wr-note'),guideList(data.guides.filter(g=>forRole(g.roles,role))));
      if(edit)body.append(el('p','要改引導的文字，先點進該狀況，再按「編輯」。','wr-note'));
      return;
    }
    const top=el('div','','wr-row'),back=btn('← 上一步'),home=btn('重新選狀況');
    back.addEventListener('click',()=>{if(path.length)path.pop();else guide=null;drawBody();});
    home.addEventListener('click',()=>{guide=null;path=[];drawBody();});
    top.append(back,home);if(edit)top.append(editButton('guide',guide));
    body.append(top,el('div',[guide.title,...path.map(p=>p.label)].join(' › '),'wr-trail'));
    const key=path.at(-1)?.to||'start';
    body.append(stepBox(key,guide.nodes[key]));
  }

  function dutyItem(it,{open=false,tag=''}={}){
    const box=el(it.text?'details':'div','',it.text?'wr-card wr-duty':'wr-duty wr-duty-row'),links=el('div','','wr-row');
    if(tag)box.append(el('div',tag,'wr-note'));
    const g=it.guide&&data.guides.find(x=>x.id===it.guide),c=it.check&&data.checks.find(x=>x.id===it.check);
    if(g){const b=btn((g.icon?g.icon+' ':'')+g.title+'的步驟');b.addEventListener('click',()=>openGuide(g));links.append(b);}
    if(c){const b=btn('☑️ '+c.title);b.addEventListener('click',()=>openCheck(c));links.append(b);}
    if(it.text){
      const sum=el('summary'),name=el('span','','wr-duty-name');
      name.append(el('strong',it.title));const lead=it.text.split('\n')[0];if(!it.whole&&!lead.startsWith('|'))name.append(el('small',lead.replace(/^(?:\d+\.|-)\s+|\*\*/g,'')));
      sum.append(name);box.open=open;box.append(sum,renderText(it.text));if(links.childNodes.length)box.append(links);box.append(refs(it.refs));
    }else{
      if(it.when)box.append(el('b',it.when,'wr-when'));
      box.append(inline(el('div'),it.title));if(it.done)box.append(inline(el('small'),'完成標準：'+it.done));if(links.childNodes.length)box.append(links);
    }
    return box;
  }
  function drawDuty(){
    const groups=role?dutyGroups(data,role):[];
    if(!groups.length){
      body.append(el('p','先選你的職務，就會列出你的全部工作。','wr-note'));
      const row=el('div','','wr-options');
      for(const [key,name] of ROLES)if(data.duties[key]){const b=btn(name,'wr-option');b.addEventListener('click',()=>pickRole(key));row.append(b);}
      body.append(row);return;
    }
    const head=el('h3',ROLE_NAME[role]+'的工作職責','wr-group');head.tabIndex=-1;
    const jump=el('div','','wr-chips'),parts=groups.map((g,i)=>{
      const p=el('details','','wr-part'),sum=el('summary');p.open=!i;p.dataset.duty=g.title;
      sum.append(el('strong',g.title),el('span',g.items.length+' 項','wr-count'));p.append(sum);
      if(g.note)p.append(inline(el('p','','wr-tip'),g.note.replace(/\n+/g,' ')));
      p.append(...g.items.map(it=>dutyItem(it)));
      const plain=[...new Set(g.items.filter(it=>!it.text).flatMap(it=>it.refs))];if(plain.length)p.append(refs(plain));
      const b=btn(g.title,'wr-chip');b.addEventListener('click',()=>{p.open=true;p.scrollIntoView({block:'start'});sum.focus({preventScroll:true});});jump.append(b);
      return p;
    });
    body.append(head,el('p','點一項看完整內容，都是手冊原文。','wr-note'),jump,...parts);
  }

  function drawChecks(){
    const lists=data.checks.filter(c=>forRole(c.roles,role));
    body.append(el('p','照手冊的流程勾選。勾選只存在這台裝置，不會傳給主任，也不取代教室日誌的紀錄。','wr-note'));
    if(!role)body.append(el('p','選了職務，就只列出你的流程。','wr-tip'));
    for(const c of lists){
      const section=byId.get(c.section),items=c.items||checklistItems(section,c.block);if(!items.length)continue;
      const daily=c.reset==='day',monthly=c.reset==='month',key='wr:check:'+userKey+':'+c.id,day=monthly?taipeiDay().slice(0,7):taipeiDay();
      const saved=load(key,{}),ticks=new Set(!daily&&!monthly||saved.day===day?saved.ticks||[]:[]);
      const box=el('details','','wr-card'),sum=el('summary'),count=el('span','','wr-count');box.dataset.check=c.id;
      const owner=!c.roles.includes('all')&&!role?'（'+c.roles.map(r=>ROLE_NAME[r]).join('、')+'）':'';
      box.open=daily&&!c.roles.includes('all')&&!!role;
      sum.append(el('strong',c.title+owner),count);box.append(sum);
      const list=el('ul','','wr-todo wr-checks');
      const show=()=>{count.textContent=ticks.size+'/'+items.length;count.classList.toggle('wr-done',ticks.size===items.length);};
      items.forEach((item,i)=>{
        const id=norm((item.when||'')+item.text).slice(0,60);
        const li=el('li'),label=el('label'),cb=el('input'),text=el('span');cb.type='checkbox';cb.checked=ticks.has(id);
        cb.addEventListener('change',()=>{cb.checked?ticks.add(id):ticks.delete(id);save(key,{day,ticks:[...ticks]});show();});
        if(item.when)text.append(el('b',item.when,'wr-when'));
        text.append(inline(el('span'),item.text));
        if(item.done)text.append(inline(el('small'),(c.id.startsWith('new')?'檢核：':'完成標準：')+item.done));
        label.append(cb,text);li.append(label);list.append(li);
      });
      for(const id of [...ticks])if(!items.some(item=>norm((item.when||'')+item.text).slice(0,60)===id))ticks.delete(id);
      const clear=btn(daily?'清除今天的勾選':'清除勾選');
      clear.addEventListener('click',()=>{ticks.clear();save(key,{day,ticks:[]});list.querySelectorAll('input').forEach(n=>{n.checked=false;});show();});
      const foot=el('div','','wr-row');foot.append(refs([c.section]),clear);
      box.append(list,foot);show();body.append(box);
    }
  }

  function faqItem(f,open=false){
    const d=el('details','','wr-card'),sum=el('summary');d.open=open;d.dataset.faq=f.id;sum.append(el('strong',f.q));
    d.append(sum,renderText(f.a),refs(f.refs),editButton('faq',f));return d;
  }
  function sectionItem(s,open=false){
    const d=el('details','','wr-card'),sum=el('summary');d.open=open;d.dataset.section=s.id;sum.append(el('strong',s.title));
    d.append(sum,renderText(s.body),editButton('section',s));return d;
  }
  function drawFaq(){
    const list=data.faqs.filter(f=>forRole(f.roles,role)),cats=[...new Set(list.map(f=>f.cat))];
    if(edit){const add=btn('＋ 新增問答');add.addEventListener('click',()=>{keep();edit.faq(null);});body.append(add);}
    if(cats.length>1){
      const jump=el('div','','wr-chips');
      cats.forEach((c,i)=>{const b=btn(c,'wr-chip');b.addEventListener('click',()=>{const h=body.querySelectorAll('.wr-group')[i];h.scrollIntoView({block:'start'});});jump.append(b);});
      body.append(jump);
    }
    for(const c of cats){body.append(el('h3',c,'wr-group'),...list.filter(f=>f.cat===c).map(f=>faqItem(f)));}
    if(!list.length)body.append(el('p','這個職務沒有問答。','wr-note'));
  }
  function drawRules(){
    const list=data.sections.filter(s=>forRole(s.roles,role));
    body.append(el('p',role?'只列出共同規定和'+ROLE_NAME[role]+'的章節。要看其他職務，上面選「全部職務」。':'列出全部章節。','wr-note'));
    for(const part of [...new Set(list.map(s=>s.part))]){
      const inPart=list.filter(s=>s.part===part);
      if(inPart.length===1){body.append(sectionItem(inPart[0]));continue;}
      const p=el('details','','wr-part'),sum=el('summary');sum.append(el('strong',part),el('span',inPart.length+' 節','wr-count'));p.append(sum);
      for(const ch of [...new Set(inPart.map(s=>s.chapter))]){
        if(ch&&ch!==part)p.append(el('h3',ch,'wr-group'));
        p.append(...inPart.filter(s=>s.chapter===ch).map(s=>sectionItem(s)));
      }
      body.append(p);
    }
  }
  function drawSearch(){
    const r=searchRules(data,query,role),total=r.duties.length+r.guides.length+r.faqs.length+r.sections.length;
    body.append(note(total?'找到 '+total+' 筆「'+query+'」':'找不到「'+query+'」。換個說法，或選「全部職務」再找；還是沒有就問主任。'));
    if(r.duties.length)body.append(el('h3','工作職責','wr-group'),...r.duties.map((d,i)=>highlight(dutyItem(d.item,{open:!i,tag:(role?'':ROLE_NAME[d.role]+'・')+d.group}),query)));
    if(r.guides.length)body.append(el('h3','遇到狀況','wr-group'),guideList(r.guides));
    if(r.faqs.length)body.append(el('h3','常見問答','wr-group'),...r.faqs.map((f,i)=>highlight(faqItem(f,i===0),query)));
    if(r.sections.length)body.append(el('h3','規則條文','wr-group'),...r.sections.map((s,i)=>highlight(sectionItem(s,!r.faqs.length&&i===0),query)));
  }
  function drawBody(){
    for(const b of tabs.children)b.setAttribute('aria-pressed',String(!query&&b.dataset.view===view));
    body.replaceChildren();
    if(query)drawSearch();
    else({duty:drawDuty,guide:drawGuide,check:drawChecks,faq:drawFaq,rules:drawRules})[view]();
  }
  drawRoles();drawQuick();drawBody();
  if(version)root.prepend(versionLine(version));
}
function versionLine(meta){
  const box=el('details','','wr-version'),sum=el('summary',meta.label+'・'+dateLabel(meta.date));
  box.append(sum);
  const old=(meta.history||[]).filter(h=>h.publishedAt!==meta.publishedAt);
  const list=el('ul');
  list.append(el('li',meta.label+'（'+dateLabel(meta.date)+'），目前版本'));
  for(const h of [...old].reverse())list.append(el('li',h.label+'（'+dateLabel(h.date)+'）'));
  box.append(el('p','版本紀錄','wr-note'),list);
  return box;
}

// ── 看過確認 ──
const OWNER_ID='bhcst0001';   // 老闆的老師帳號，不列入還沒確認的名單
const readTime=at=>typeof at==='number'?at:at?.toMillis?.()??0;
const stampLabel=(at,time)=>new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',year:'numeric',month:'numeric',day:'numeric',...(time?{hour:'2-digit',minute:'2-digit',hourCycle:'h23'}:{})}).format(new Date(readTime(at)));
// 重設密碼會換 uid、改名會換姓名，兩個有一個相同就是同一個人；帳號轉給別人時兩個都不同
const sameReader=(r,who)=>r.userId===who.userId&&(r.uid===who.uid||r.name===who.name);
// 老師端：opts { label, mine（自己的紀錄或 null）, renewed（換過版本）, confirm() → 紀錄 }
export function renderReadBox(host,{label,mine,renewed,confirm}){
  const box=el('section','','wr-read'),msg=note();box.setAttribute('aria-label','看過確認');host.replaceChildren(box);
  const draw=record=>{
    if(record){box.classList.add('wr-read-done');box.replaceChildren(el('p','✓ 已在 '+stampLabel(record.at)+' 確認看過整份「'+label+'」'));return;}
    const go=btn('我已看過整份工作規則','wr-btn wr-primary');
    go.addEventListener('click',async()=>{
      go.disabled=true;msg.textContent='記錄中…';
      try{const saved=await confirm();draw(saved);}
      catch(e){go.disabled=false;msg.textContent='沒有記錄：'+(e?.code==='permission-denied'?'資料庫權限還沒開通，或版本剛換過。請重新整理再試。':e?.code?'請檢查網路後重試。':e.message);}
    });
    box.replaceChildren(el('p',renewed?'工作規則已換成「'+label+'」，看過整份後請再確認一次。':'看過整份「'+label+'」後，請按確認。不只第一篇。','wr-read-ask'),go,
      el('p','會記下你的帳號、姓名、版本和時間，主任看得到。','wr-note'),msg);
  };
  draw(mine);
}
// 主管端：opts { versions:[{id,label,date,live}], people:[{userId,uid,name}], load(版本id) → 紀錄[] }
export function renderReadList(host,{versions,people,load}){
  const box=el('details','','wr-card wr-reads'),sum=el('summary'),body=el('div');
  box.append(sum,body);host.replaceChildren(box);
  let current=versions.find(v=>v.live)||versions[0],turn=0;
  const list=(title,rows,empty)=>{
    const ul=el('ul','','wr-readers');
    for(const r of rows){const li=el('li');li.append(el('span',r.name+'（'+r.userId+'）'));if(r.at)li.append(el('span',stampLabel(r.at,true),'wr-count'));ul.append(li);}
    return [el('h3',title+' '+rows.length+' 人','wr-group'),rows.length?ul:note(empty)];
  };
  async function draw(){
    const my=++turn,v=current;sum.replaceChildren(el('strong','誰看過了'),el('span','讀取中…','wr-count'));
    const pick=el('select','','select-input');pick.setAttribute('aria-label','選擇要看確認紀錄的版本');
    pick.append(...versions.map(x=>new Option(x.label+'（'+dateLabel(x.date)+'）'+(x.live?'・老師看到的版本':''),x.id)));pick.value=v.id;
    pick.addEventListener('change',()=>{current=versions.find(x=>x.id===pick.value);draw();});
    const again=btn('重新整理');again.addEventListener('click',()=>draw());
    const tools=el('div','','wr-row');tools.append(pick,again);body.replaceChildren(tools);
    let reads;
    try{reads=await load(v.id);}
    catch(e){if(my!==turn)return;sum.lastChild.textContent='讀不到';body.append(note(e?.code==='permission-denied'?'資料庫權限還沒開通，發布新的 Firestore 規則後才有紀錄。':'讀取失敗，請檢查網路後重試。'));return;}
    if(my!==turn)return;
    const done=[...reads].sort((a,b)=>readTime(a.at)-readTime(b.at)),waiting=people.filter(p=>p.userId!==OWNER_ID&&!reads.some(r=>sameReader(r,p))).sort((a,b)=>a.userId.localeCompare(b.userId));
    sum.lastChild.textContent=v.label+'：看過 '+done.length+' 人，還沒 '+waiting.length+' 人';
    if(!v.live)body.append(note('這是舊版本。「還沒確認」是現在的老師裡，沒有這一版紀錄的人。'));
    body.append(...list('還沒確認',waiting,'都確認了。'),...list('已確認',done,'還沒有人確認。'));
  }
  draw();
}

// ── 載入 ──
const metaRef=db=>doc(db,'workRulesMeta','current');
async function readLive(db){
  const meta=await getDocFromServer(metaRef(db));
  if(!meta.exists()||!meta.data().versionId)return null;
  const snap=await getDocFromServer(doc(db,'workRules',meta.data().versionId));
  if(!snap.exists())return null;
  return {meta:meta.data(),data:parseRules(snap.data().content)};
}
function failText(e){
  if(e?.code==='permission-denied')return '目前讀不到工作規則：資料庫權限還沒開通，或登入已失效。請重新登入；還是不行請告訴主任。';
  return '讀取失敗，請檢查網路後重試。';
}
export function clearWorkRules(root){if(root){mounts.delete(root);root.replaceChildren();}}

// 看過確認：每位老師每個版本一筆，時間由伺服器記
const readsOf=(db,versionId)=>collection(db,'workRules',versionId,'reads');
const wasRenewed=meta=>(meta.history||[]).some(h=>h.versionId&&h.versionId!==meta.versionId);
async function myRead(db,user,versionId){
  const s=await getDocsFromServer(query(readsOf(db,versionId),where('userId','==',user.id)));
  return s.docs.map(d=>d.data()).find(r=>sameReader(r,{userId:user.id,uid:user.uid,name:user.name}))||null;
}
async function confirmRead(db,user,meta){
  let failed;
  try{await setDoc(doc(db,'workRules',meta.versionId,'reads',user.uid),{versionId:meta.versionId,label:meta.label,uid:user.uid,userId:user.id,name:user.name,at:serverTimestamp()});}
  catch(e){failed=e;}   // 可能已在別的裝置按過，先看有沒有紀錄
  const saved=await myRead(db,user,meta.versionId).catch(e=>{throw failed||e;});
  if(!saved)throw failed||new Error('請重新整理再試。');
  return saved;
}
// 登入後的提醒：已開放、自己還沒確認 → { label, renewed }；其他情況（含規則還沒發布）→ null
export async function pendingRead(db,user){
  try{
    const m=await getDocFromServer(metaRef(db)),meta=m.exists()?m.data():null;
    if(!meta?.versionId||await myRead(db,user,meta.versionId))return null;
    return {label:meta.label,renewed:wasRenewed(meta)};
  }catch{return null;}
}

export async function renderTeacherRules(root,{db,user,active,onRead}){
  const ticket={};mounts.set(root,ticket);
  const alive=()=>mounts.get(root)===ticket&&active();
  const body=el('div'),panel=el('section','','wr-panel');
  panel.append(el('h2','📖 工作規則與常見問答','wr-title'),body);root.replaceChildren(panel);
  body.append(note('讀取中…'));
  try{
    const live=await readLive(db);if(!alive())return;
    if(!live){body.replaceChildren(note('工作規則還沒開放，請先問主任。'));return;}
    const ask=el('div'),view=el('div');body.replaceChildren(ask,view);
    renderViewer(view,live.data,{userKey:user.uid||user.id,version:live.meta});
    try{
      const mine=await myRead(db,user,live.meta.versionId);if(!alive())return;
      renderReadBox(ask,{label:live.meta.label,mine,renewed:wasRenewed(live.meta),confirm:async()=>{const r=await confirmRead(db,user,live.meta);onRead?.();return r;}});
    }catch(e){if(alive())ask.replaceChildren(note(e?.code==='permission-denied'?'確認功能還沒開通。':'讀不到你的確認紀錄，請檢查網路後重新整理。'));}
  }catch(e){
    if(!alive())return;
    const retry=btn('重試');retry.addEventListener('click',()=>renderTeacherRules(root,{db,user,active,onRead}));
    body.replaceChildren(note(failText(e)),retry);
  }
}

// ── 主管：版本管理 ──
const isEditing=new WeakSet();
export async function renderAdminRules(root,{db,user,active,openId}){
  if(isEditing.has(root)&&root.childElementCount&&!openId)return;   // 編輯中切走再回來，文字還在
  isEditing.delete(root);
  const ticket={};mounts.set(root,ticket);
  const alive=()=>mounts.get(root)===ticket&&active();
  const panel=el('section','','wr-panel'),manage=el('div','','wr-manage'),feedback=note(),readers=el('div'),preview=el('div');
  panel.append(el('h2','📖 工作規則與常見問答','wr-title'),manage,feedback,readers,preview);root.replaceChildren(panel);
  const viewState={};
  let versions=[],meta=null,shown=null,busy=false;
  const reload=id=>renderAdminRules(root,{db,user,active,openId:id||shown?.id||' '});

  async function run(work,done){
    if(busy||!alive())return;
    busy=true;manage.inert=true;feedback.textContent='處理中…';
    try{await work();if(alive())done?.();}
    catch(e){if(alive())feedback.textContent=e?.code==='permission-denied'?'沒有儲存：資料庫權限還沒開通，請先發布新的 Firestore 規則。':'沒有儲存：'+(e?.code?'請檢查網路後重試。':e.message);}
    finally{busy=false;manage.inert=false;}
  }
  feedback.textContent='讀取中…';
  try{
    const [m,list]=await Promise.all([getDocFromServer(metaRef(db)),getDocsFromServer(collection(db,'workRules'))]);
    if(!alive())return;
    meta=m.exists()?m.data():null;
    versions=list.docs.map(d=>({...d.data(),id:d.id})).sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
    feedback.textContent='';
  }catch(e){
    if(!alive())return;
    feedback.textContent=e?.code==='permission-denied'?'資料庫權限還沒開通：請先到 Firebase 發布新的 Firestore 規則，再重新整理。':failText(e);
    const retry=btn('重試');retry.addEventListener('click',()=>reload());manage.append(retry);return;
  }
  const isLive=v=>v.id===meta?.versionId;
  const stateOf=v=>isLive(v)?'老師看到的版本':v.publishedAt?'舊版':'草稿，老師看不到';

  function drawManage(){
    manage.replaceChildren();
    if(!versions.length)manage.append(el('p','還沒有內容。按「匯入內容檔」，選準備好的 JSON 檔。','wr-tip'));
    else if(!versions.some(isLive))manage.append(el('p','老師現在還看不到。檢查過下面的預覽，再按「開放給老師」。','wr-tip'));
    const row=el('div','','wr-row');
    const file=el('input');file.type='file';file.accept='.json,application/json';file.hidden=true;file.setAttribute('aria-label','選擇工作規則內容檔');
    const pick=btn('匯入內容檔');pick.addEventListener('click',()=>file.click());
    file.addEventListener('change',()=>{const f=file.files[0];file.value='';if(f)importFile(f);});
    row.append(pick,file);
    if(versions.length){
      const select=el('select','','select-input');select.setAttribute('aria-label','選擇要看的版本');
      select.append(...versions.map(v=>new Option(v.label+'（'+dateLabel(v.date)+'）・'+stateOf(v),v.id)));
      select.value=shown.id;select.addEventListener('change',()=>{shown=versions.find(v=>v.id===select.value);drawManage();drawPreview();});
      manage.append(select);
    }
    if(shown){
      if(!isLive(shown)){
        const open=btn('開放給老師','wr-btn wr-primary');open.addEventListener('click',()=>publish(shown));row.prepend(open);
      }else{
        const hide=btn('先不給老師看');hide.addEventListener('click',()=>{if(confirm('老師會看不到工作規則，內容還在。確定嗎？'))run(()=>updateDoc(metaRef(db),{versionId:''}),()=>reload());});row.append(hide);
      }
      if(shown.publishedAt){
        const copy=btn('修改內容');copy.addEventListener('click',()=>makeDraft(shown));row.prepend(copy);
      }else{
        const info=btn('改版本名稱、日期');info.addEventListener('click',()=>editInfo(shown));
        const del=btn('刪除草稿');del.addEventListener('click',()=>{if(confirm('刪除草稿「'+shown.label+'」？刪除後無法復原。'))run(()=>deleteDoc(doc(db,'workRules',shown.id)),()=>{shown=null;reload(' ');});});
        row.append(info,del);
      }
      const out=btn('下載備份');out.addEventListener('click',()=>download(shown));row.append(out);
    }
    manage.append(row);
  }
  function checked(content){
    parseRules(content);const text=JSON.stringify(content);
    if(new Blob([text]).size>MAX_CONTENT)throw new Error('內容太大，無法儲存。');
    return text;
  }
  async function importFile(f){
    await run(async()=>{
      if(f.size>MAX_CONTENT*2)throw new Error('檔案太大，請確認是不是選錯檔案。');
      let d;try{d=JSON.parse(await f.text());}catch{throw new Error('這不是工作規則內容檔（JSON）。');}
      if(d?.format!==FORMAT||typeof d.label!=='string'||!d.label||d.label.length>60||!/^\d{4}-\d{2}-\d{2}$/.test(d.date||''))throw new Error('這不是工作規則內容檔，請確認是不是選錯檔案。');
      const ref=await addDoc(collection(db,'workRules'),{label:d.label,date:d.date,content:checked(parseRules(d)),createdAt:Date.now(),updatedAt:Date.now(),publishedAt:0});
      shown={id:ref.id};
    },()=>reload());
  }
  async function makeDraft(from){
    await run(async()=>{
      const ref=await addDoc(collection(db,'workRules'),{label:from.label,date:taipeiDay(),content:from.content,createdAt:Date.now(),updatedAt:Date.now(),publishedAt:0});
      shown={id:ref.id};
    },()=>reload());
  }
  function publish(v){
    if(!confirm('開放「'+v.label+'（'+dateLabel(v.date)+'）」給所有登入的老師看？'))return;
    run(()=>runTransaction(db,async tx=>{
      const current=await tx.get(metaRef(db)),draft=await tx.get(doc(db,'workRules',v.id));
      if(!draft.exists())throw new Error('這個版本已經被刪除，請重新整理。');
      const d=draft.data();parseRules(d.content);
      const now=Date.now(),entry={versionId:v.id,label:d.label,date:d.date,publishedAt:now};
      const history=[...(current.exists()?current.data().history||[]:[]),entry].slice(-100);
      tx.set(metaRef(db),{...entry,history});
      tx.update(doc(db,'workRules',v.id),{publishedAt:now});
    }),()=>{shown=v;reload();});
  }
  function download(v){
    const blob=new Blob([JSON.stringify({format:FORMAT,label:v.label,date:v.date,...JSON.parse(v.content)},null,1)],{type:'application/json'});
    const a=el('a');a.href=URL.createObjectURL(blob);a.download='百宏工作規則_'+v.label+'_'+v.date+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }

  // 編輯：只改草稿，老師看到的版本不會直接被改
  function form(title,fields,onSave,onDelete){
    isEditing.add(root);
    const box=el('form','','wr-form'),inputs={},msg=note();box.append(el('h3',title));
    for(const f of fields){
      const wrap=el('label','','wr-field'),n=el(f.rows?'textarea':'input','',f.rows?'field-input wr-area':'field-input');
      if(f.rows)n.rows=f.rows;if(f.type)n.type=f.type;n.value=f.value||'';n.required=!f.optional;if(f.max)n.maxLength=f.max;
      wrap.append(el('span',f.label,'field-label'),n);inputs[f.key]=n;box.append(wrap);
      if(f.hint)box.append(el('p',f.hint,'wr-note'));
    }
    const row=el('div','','wr-row'),ok=btn('儲存','wr-btn wr-primary'),no=btn('取消');ok.type='submit';row.append(ok,no);
    const leave=()=>{isEditing.delete(root);manage.inert=false;drawManage();drawPreview();};
    no.addEventListener('click',leave);
    if(onDelete){const d=btn('刪除這一題');d.addEventListener('click',()=>{if(confirm('刪除這一題？'))submit(onDelete);});row.append(d);}
    box.append(row,msg);
    async function submit(work){
      if(busy)return;busy=true;row.inert=true;msg.textContent='儲存中…';
      try{
        await work(Object.fromEntries(Object.entries(inputs).map(([k,n])=>[k,n.value.trim()])));
        if(alive()){isEditing.delete(root);manage.inert=false;drawManage();drawPreview();feedback.textContent='已儲存草稿。老師要等你按「開放給老師」才看得到。';}
      }catch(e){if(alive())msg.textContent='沒有儲存：'+(e?.code?'請檢查網路或權限後重試。':e.message);}
      finally{busy=false;row.inert=false;}
    }
    box.addEventListener('submit',e=>{e.preventDefault();submit(onSave);});
    manage.inert=true;feedback.textContent='';preview.replaceChildren(box);box.scrollIntoView({block:'start'});
  }
  async function storeDraft(v,change){
    const content=JSON.parse(v.content);change(content);const text=checked(content);
    await runTransaction(db,async tx=>{
      const ref=doc(db,'workRules',v.id),now=await tx.get(ref);
      if(!now.exists()||now.data().publishedAt||now.data().updatedAt!==v.updatedAt)throw new Error('這份草稿在別的地方改過了。先複製你的文字，按「取消」後重新整理再改。');
      const stamp=Math.max(Date.now(),v.updatedAt+1);
      tx.update(ref,{content:text,updatedAt:stamp});v.nextStamp=stamp;
    });
    v.content=text;v.updatedAt=v.nextStamp;delete v.nextStamp;
  }
  function editInfo(v){
    form('版本名稱與日期',[{key:'label',label:'版本名稱',value:v.label,max:60},{key:'date',label:'日期',value:v.date,type:'date'}],async x=>{
      if(!x.label||!/^\d{4}-\d{2}-\d{2}$/.test(x.date))throw new Error('請填版本名稱和日期。');
      const stamp=Date.now();await updateDoc(doc(db,'workRules',v.id),{label:x.label,date:x.date,updatedAt:stamp});
      Object.assign(v,{label:x.label,date:x.date,updatedAt:stamp});
    });
  }
  const MARK='清單每行用「1. 」或「- 」開頭，粗體用 **文字**，表格用 | 分欄。';
  const draftEdit=v=>({
    section:s=>form('修改條文',[{key:'title',label:'標題',value:s.title,max:120},{key:'body',label:'內容',value:s.body,rows:16,hint:MARK+'改了條文，記得看相關的問答和引導要不要一起改。'}],
      x=>storeDraft(v,c=>{const t=c.sections.find(n=>n.id===s.id);t.title=x.title;t.body=x.body;})),
    faq:f=>form(f?'修改問答':'新增問答',[
      {key:'q',label:'問題',value:f?.q,max:200},{key:'a',label:'答案',value:f?.a,rows:9,hint:MARK},
      {key:'cat',label:'分類',value:f?.cat||'其他',max:40},
      {key:'refs',label:'依據條號（用逗號分開）',value:(f?.refs||[]).map(id=>refName(v,id)).join('，'),optional:true,hint:'例如：第 21 條，1-6'},
      {key:'roles',label:'給哪些職務看（空白就是全部）',value:(f?.roles||[]).filter(r=>r!=='all').map(r=>ROLE_NAME[r]).join('，'),optional:true,hint:ROLES.map(r=>r[1]).join('、')}
    ],x=>storeDraft(v,c=>{
      const item={id:f?.id||'u'+Date.now().toString(36)+(uid++),cat:x.cat,q:x.q,a:x.a,refs:readRefs(c,x.refs),roles:readRoles(x.roles)};
      const at=f?c.faqs.findIndex(n=>n.id===f.id):-1;if(at<0)(c.faqs||=[]).push(item);else c.faqs[at]=item;
    }),f&&(()=>storeDraft(v,c=>{c.faqs=c.faqs.filter(n=>n.id!==f.id);}))),
    guide:g=>{
      const fields=[];
      for(const [k,n] of Object.entries(g.nodes)){
        if(n.ask)fields.push({key:k,label:'問題',value:[n.ask,...n.options.map(o=>'- '+o.label)].join('\n'),rows:n.options.length+2,hint:'第一行是問題，下面每行是一個選項。選項數量不能增減。'});
        else fields.push({key:k,label:'結論',value:[n.title,...n.steps.map(s=>'- '+s),...(n.note?['補充：'+n.note]:[])].join('\n'),rows:n.steps.length+4,hint:'第一行是結論，「- 」每行一個步驟，最後可以加一行「補充：」。'});
      }
      form('修改引導：'+g.title,fields,x=>storeDraft(v,c=>{
        const t=c.guides.find(n=>n.id===g.id);
        for(const [k,n] of Object.entries(t.nodes)){
          const lines=x[k].split('\n').map(s=>s.trim()).filter(Boolean),head=lines.shift(),items=lines.filter(s=>s.startsWith('- ')).map(s=>s.slice(2).trim());
          if(n.ask){
            if(items.length!==n.options.length)throw new Error('「'+head+'」的選項數量不能增減。');
            n.ask=head;n.options.forEach((o,i)=>{o.label=items[i];});
          }else{
            n.title=head;n.steps=items;const extra=lines.find(s=>s.startsWith('補充：'));
            if(extra)n.note=extra.slice(3);else delete n.note;
          }
        }
      }));
    }
  });
  const shortName=s=>s.title.split('　')[0];
  const refName=(v,id)=>{const s=JSON.parse(v.content).sections.find(n=>n.id===id);return !s?id:/^\d-\d/.test(s.title)?s.id:shortName(s);};
  function readRefs(c,text){
    return [...new Set(text.split(/[,，、\n]/).map(norm).filter(Boolean).map(t=>{
      const s=c.sections.find(n=>norm(n.id)===t||norm(shortName(n))===t);
      if(!s)throw new Error('找不到條號「'+t+'」。');return s.id;
    }))];
  }
  function readRoles(text){
    const names=text.split(/[,，、\n]/).map(s=>s.trim()).filter(Boolean);
    if(!names.length)return ['all'];
    return names.map(n=>{const r=ROLES.find(x=>x[1]===n);if(!r)throw new Error('沒有「'+n+'」這個職務。');return r[0];});
  }
  function drawPreview(){
    preview.replaceChildren();if(!shown)return;
    try{
      const draft=!shown.publishedAt;
      preview.append(el('p',draft?'以下是草稿預覽，和老師看到的畫面一樣，多了「編輯」。':'以下是老師看到的畫面。','wr-note'));
      const host=el('div');preview.append(host);
      const live=isLive(shown)?meta:{label:shown.label,date:shown.date,history:[]};
      renderViewer(host,parseRules(shown.content),{userKey:'admin',version:live,edit:draft?draftEdit(shown):null,state:viewState});
    }catch(e){preview.append(note('這個版本的內容無法顯示：'+e.message));}
  }
  shown=versions.find(v=>v.id===openId)||versions.find(isLive)||versions[0]||null;
  drawManage();drawPreview();
  const opened=versions.filter(v=>v.publishedAt);
  if(opened.length){
    try{
      const t=await getDocsFromServer(collection(db,'teachers'));if(!alive())return;
      renderReadList(readers,{versions:opened.map(v=>({id:v.id,label:v.label,date:v.date,live:isLive(v)})),
        people:t.docs.map(d=>({uid:d.id,userId:d.data().userId||'',name:d.data().name||''})).filter(p=>p.userId),
        load:async id=>(await getDocsFromServer(readsOf(db,id))).docs.map(d=>d.data())});
    }catch{if(alive())readers.replaceChildren(note('讀不到老師名單，請重新整理。'));}
  }
}
