// UI and sorting for teachers' open work. Data is always read from the original records.
const types={homework:'缺繳作業',worksheet:'加發試卷',tutoring:'需要輔導',makeup:'缺席補課'};
const contexts=new WeakMap();
function el(tag,text='',className='') {
  const n=document.createElement(tag);
  if(text)n.textContent=text;
  if(className)n.className=className;
  return n;
}
function button(text) {
  const node=el('button',text,'btn btn-ghost btn-sm');
  node.type='button';return node;
}
function statusLine(text='') {
  const n=el('p',text,'sd-note');
  n.setAttribute('role','status');return n;
}
const zh=(a,b)=>a.localeCompare(b,'zh-Hant');
export function orderStudentTasks(items,today) {
  const dueRank=item=>item.actionDate===today?0:item.actionDate&&item.actionDate<today?1:item.actionDate?3:2;
  return [...items].sort((a,b)=>a.type==='tutoring'&&b.type==='tutoring'
    ? dueRank(a)-dueRank(b) || zh(a.actionDate||'',b.actionDate||'') || zh(a.actionTime||'',b.actionTime||'') || zh(a.student,b.student)
    : zh(a.date,b.date) || zh(a.className,b.className) || zh(a.student,b.student));
}
export function clearStudentDashboard(root){
  if(root){contexts.delete(root);root.replaceChildren();}
}
export function renderStudentDashboard(root,{today,active,load,closeHomework,finishQuiz,saveMakeup,closeMakeup,readMakeupProof,canCompleteMakeup}){
  const ticket={};contexts.set(root,ticket);
  const alive=()=>contexts.get(root)===ticket&&active();
  const panel=el('section','','card sd-panel');
  const header=el('div','','sd-head'), refresh=button('重新整理'), body=el('div');
  header.append(el('h2','學生待辦主控面板','card-title'),refresh);
  const feedback=statusLine();
  panel.append(header,el('p','集中查看自己負責班級尚未完成的項目，不限原登記日期。完成後會從這裡移除，原紀錄仍保留。','sd-note'),feedback,body);
  root.replaceChildren(panel);
  let busy=false, current=[], failures=0, hadLoad=false;
  const remove=task=>{current=current.filter(x=>x.key!==task.key);draw();refresh.focus();};
  const run=async(task,fn,onError,success)=>{
    if(!alive()||busy)return;
    busy=true;refresh.disabled=true;
    try{
      const newRevision=await fn();
      if(alive()){
        if(task.type!=='homework'&&Number.isInteger(newRevision)){
          current=current.map(item=>item.classId===task.classId&&item.week===task.week&&item.revision===task.revision
            ? {...item,revision:newRevision}:item);
        }
        feedback.textContent=success;
        if(task.type==='makeup'){current=current.map(x=>x.key===task.key?{...x,closed:true,proofKind:newRevision}:x);draw();refresh.focus();}
        else remove(task);
      }
    }catch(e){
      if(alive())onError(e?.code==='STALE'?'紀錄已變更，請重新整理後再處理。':
        e?.code==='permission-denied'?'無法存檔：請確認你仍是這個班的任課老師。':
        ['PHOTO','INPUT'].includes(e?.code)?e.message:'尚未確認完成，請重新整理再試。');
    }finally{busy=false;if(alive())refresh.disabled=false;}
  };
  function homeworkControls(task){
    const box=el('details','','sd-homework');
    box.append(el('summary','補交並上傳照片'));
    const form=el('div','','sd-file'), label=el('label','選擇作業照片'), file=el('input'), send=button('上傳並結案'), note=statusLine();
    file.type='file';file.accept='image/jpeg,image/png,image/webp,image/heic,image/heif';
    file.setAttribute('aria-label','選擇作業照片');
    label.append(file);send.disabled=true;
    file.onchange=()=>{send.disabled=!file.files?.length;note.textContent='';};
    send.onclick=async()=>{
      if(!file.files?.length||busy)return;
      const picked=file.files[0];
      file.disabled=send.disabled=true;note.textContent='正在處理照片…';
      await run(task,()=>closeHomework(task,picked,alive),message=>{note.textContent=message;},task.student+'的作業已結案。');
      if(alive()&&send.isConnected){file.disabled=send.disabled=false;}
    };
    form.append(el('p','只拍作業內容，不要拍到學生的臉或其他個資。','sd-note'),label,send,note);
    box.append(form);return box;
  }
  function labeled(text,input){
    const label=el('label',text);input.setAttribute('aria-label',text);label.append(input);return label;
  }
  function makeupControls(task){
    const box=el('details','','sd-homework');
    box.append(el('summary',task.closed?'查看補課證明':task.actionDate?'更改時間／上傳證明':'登記補課時間'));
    const form=el('div','','sd-file sd-makeup'), note=statusLine();
    if(task.closed){
      const view=button('載入證明照片');
      view.onclick=async()=>{
        if(!alive())return;
        view.disabled=true;
        try{
          const src=await readMakeupProof(task);
          if(!alive()||!view.isConnected)return;
          const img=el('img');img.alt=task.proofKind==='exam'?'補課考卷':'補課講義';img.src=src;form.append(img);
          view.remove();
        }catch{if(alive()&&view.isConnected){note.textContent='讀不到證明，請重新整理再試。';view.disabled=false;}}
      };
      form.append(view,note);box.append(form);return box;
    }
    const day=el('input'), time=el('input'), save=button('儲存補課時間');
    day.type='date';day.min=task.date;day.value=task.actionDate||'';
    time.type='time';time.value=task.actionTime||'';
    form.append(labeled('補課日期',day),labeled('補課時間',time),save);
    const kind=el('select'), file=el('input'), close=button('上傳並完成補課');
    function syncControls(){
      save.disabled=busy||!day.value||!time.value;
      close.disabled=busy||!kind.value||!file.files?.length||day.value!==task.actionDate||time.value!==task.actionTime||!canCompleteMakeup?.(task.actionDate,task.actionTime);
    }
    day.oninput=time.oninput=syncControls;
    save.onclick=async()=>{
      if(!alive()||busy)return;
      const d=day.value,t=time.value;
      busy=true;refresh.disabled=day.disabled=time.disabled=true;
      syncControls();note.textContent='正在儲存…';
      try{
        await saveMakeup(task,d,t,alive);
        if(!alive())return;
        const updated={...task,actionDate:d,actionTime:t};
        busy=false;
        current=current.map(x=>x.key===task.key?updated:x);
        const replacement=taskCard(updated);
        box.closest('li').replaceWith(replacement);
        replacement.querySelector('details').open=true;
        replacement.querySelector('summary').focus();
        feedback.textContent=task.student+'的補課時間已儲存，補完後請上傳證明。';
      }catch(e){
        if(alive())note.textContent=e?.code==='STALE'?'出勤或補課時間已變更，請重新整理。':
          e?.code==='INPUT'?e.message:'無法儲存補課時間，請確認連線與班級權限後再試。';
      }finally{busy=false;if(alive()){refresh.disabled=day.disabled=time.disabled=false;syncControls();}}
    };
    if(task.actionDate){
      if(canCompleteMakeup?.(task.actionDate,task.actionTime)){
        file.type='file';file.accept='image/jpeg,image/png,image/webp,image/heic,image/heif';
        for(const [value,label] of [['','請選擇'],['exam','補課考卷'],['handout','補課講義']]){
          const o=el('option',label);o.value=value;kind.append(o);
        }
        file.onchange=kind.onchange=syncControls;
        close.onclick=async()=>{
          if(close.disabled||busy)return;
          const type=kind.value,picked=file.files[0];
          day.disabled=time.disabled=file.disabled=kind.disabled=save.disabled=close.disabled=true;
          note.textContent='正在上傳補課證明…';
          await run(task,async()=>{await closeMakeup(task,type,picked,alive);return type;},message=>{note.textContent=message;},task.student+'的補課已完成。');
          if(alive()&&box.isConnected){day.disabled=time.disabled=file.disabled=kind.disabled=false;syncControls();}
        };
        form.append(el('p','請只拍補課考卷或講義，不拍學生的臉或無關個資。','sd-note'),labeled('證明類型',kind),labeled('補課證明照片',file),close);
      }else form.append(el('p','補課時間尚未到。補完後回來重新整理，即可上傳證明。','sd-note'));
    }
    form.append(note);box.append(form);
    syncControls();
    return box;
  }
  function taskCard(task){
    const li=el('li','','sd-task');
    const main=el('div','','sd-info');
    main.append(el('strong',task.student),el('span',task.className,'sd-class'));
    li.append(main,el('p',(task.type==='homework'?'登記日期 ':task.type==='makeup'?'原缺課日 ':'小考日期 ')+task.date+(task.detail?' · '+task.detail:''),'sd-note'));
    if(task.type==='makeup'){
      const progress=task.closed?'已完成補課':task.actionDate?'已排補課':'待登記補課時間';
      li.append(el('p',progress+(task.actionDate?'｜'+task.actionDate+' '+task.actionTime:''),'sd-due'),makeupControls(task));
      return li;
    }
    if(task.actionDate) {
      const due=task.type==='tutoring'&&task.actionDate===today?'今天輔導｜':task.actionDate<today?'已過安排日期｜':'預定｜';
      li.append(el('p',due+task.actionDate+(task.actionTime?' '+task.actionTime:''),
        'sd-due'+(task.actionDate<=today?' sd-attention':'')));
    }
    if(task.type==='homework'){li.append(homeworkControls(task));return li;}
    if(task.type==='tutoring')li.append(el('p','請先與家長確認輔導日期和時間。','sd-note'));
    const label=task.type==='tutoring'?'標記輔導已完成':'標記試卷已完成';
    const done=button(label), note=statusLine();
    if(task.actionDate&&task.actionDate>today){done.disabled=true;note.textContent='尚未到安排日期。';}
    done.onclick=async()=>{
      if(busy||!alive()||!window.confirm('確定「'+task.student+'」已完成'+(task.type==='tutoring'?'輔導':'試卷')+'？'))return;
      done.disabled=true;note.textContent='正在儲存…';
      await run(task,()=>finishQuiz(task,alive),message=>{note.textContent=message;},task.student+'的項目已移出待辦。');
      if(alive()&&done.isConnected)done.disabled=false;
    };
    li.append(done,note);return li;
  }
  function draw(){
    body.replaceChildren();
    if(failures)body.append(el('p','部分班級或週次無法讀取，以下清單不完整。請重新整理再確認。','sd-warning'));
    if(!hadLoad)return;
    const groups=el('div','','sd-groups');
    for(const [key,label] of Object.entries(types)){
      const group=el('section','','sd-group'), entries=orderStudentTasks(current.filter(x=>x.type===key&&!x.closed),today);
      group.append(el('h3',label+'（'+entries.length+'）'));
      if(!entries.length)group.append(el('p',failures?'目前讀到 0 筆。':'目前沒有這類待辦。','sd-note'));
      else{
        const list=el('ul','','sd-list');
        for(const task of entries)list.append(taskCard(task));
        group.append(list);
      }
      groups.append(group);
    }
    body.append(groups);
    const completed=orderStudentTasks(current.filter(x=>x.type==='makeup'&&x.closed),today);
    if(completed.length){
      const history=el('details','','sd-makeup-history'),list=el('ul','','sd-list');
      history.append(el('summary','已完成補課紀錄（'+completed.length+'）'));
      for(const task of completed)list.append(taskCard(task));
      history.append(list);body.append(history);
    }
  }
  async function reload(){
    if(!alive()||busy)return;
    refresh.disabled=busy=true;
    feedback.textContent='正在查詢學生待辦…';body.replaceChildren();
    try{
      const result=await load(alive);
      if(!alive())return;
      current=result.items;failures=result.failures;hadLoad=true;
      if(result.classCount===0&&!failures){
        feedback.textContent='尚未分配班級，請聯絡主管。';
        return;
      }
      const count=current.filter(x=>!x.closed).length;
      feedback.textContent=failures?'':count?'共 '+count+' 筆待辦。':'目前沒有待辦。';
      draw();
    }catch{
      if(alive()){hadLoad=false;feedback.textContent='讀不到學生待辦，請按「重新整理」再試。';}
    }finally{busy=false;if(alive())refresh.disabled=false;}
  }
  refresh.onclick=reload;
  reload();
}
