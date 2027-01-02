import {renderHomeworkPhotoClose} from './homework-followup.mjs?v=20261218-homework-direct';
import {STREAK_STEP} from './quiz-streak.mjs?v=202701020230';
import {followupStatus, followupCloseBlock} from './followup-plan.mjs?v=202612150815';
import {renderFollowupPlanEditor, renderTutoringPhotoClose} from './followup-plan-ui.mjs?v=202612150815';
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
export function renderStudentDashboard(root,{today,active,load,closeHomework,finishQuiz,planHomework,openQuiz,saveMakeup,finishMakeup}){
  const ticket={};contexts.set(root,ticket);
  const alive=()=>contexts.get(root)===ticket&&active();
  const panel=el('section','','card sd-panel');
  const header=el('div','','sd-head'), refresh=button('重新整理'), body=el('div');
  header.append(el('h2','學生待辦主控面板','card-title'),refresh);
  const feedback=statusLine();
  panel.append(header,el('p','集中查看自己負責班級尚未完成的項目，不限原登記日期。完成後會從這裡移除，原紀錄仍保留。','sd-note'),feedback,body);
  root.replaceChildren(panel);
  let busy=false, current=[], failures=0, hadLoad=false, makeupStatus='inactive', streaks=[], canFinishMakeup=false;
  const isPending=task=>task.type!=='makeup'||!task.actionDate;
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
        feedback.textContent=success;remove(task);
      }
    }catch(e){
      if(alive())onError(e?.code==='STALE'?'紀錄已變更，請重新整理後再處理。':
        e?.code==='permission-denied'?'無法存檔：請確認你仍是這個班的任課老師。':
        ['PHOTO','PLAN'].includes(e?.code)?e.message:'尚未確認完成，請重新整理再試。');
    }finally{busy=false;if(alive())refresh.disabled=false;}
  };
  function homeworkControls(task){
    return renderHomeworkPhotoClose({
      title:'補交並上傳照片',submitLabel:'上傳並結案',
      alive,isBusy:()=>busy,
      submit:(file,note)=>run(task,()=>closeHomework(task,file,alive),message=>{note.textContent=message;},task.student+'的作業已結案。')
    });
  }
  function makeupControls(task){
    const box=el('details','','sd-homework');
    box.append(el('summary',task.actionDate?'更改補課日期':'登記補課日期'));
    const form=el('div','','sd-file sd-makeup'), label=el('label','補課日期'), day=el('input');
    const save=button('儲存補課日期'), note=statusLine();
    day.type='date';day.min=task.date;day.value=task.actionDate||'';
    day.setAttribute('aria-label','補課日期');label.append(day);
    const sync=()=>{save.disabled=busy||!day.value||!day.validity.valid||day.value===task.actionDate;};
    day.oninput=sync;
    save.onclick=async()=>{
      if(!alive()||busy||save.disabled)return;
      const value=day.value;
      busy=true;refresh.disabled=day.disabled=true;sync();
      note.textContent='正在儲存…';
      try{
        await saveMakeup(task,value,alive);
        if(!alive())return;
        current=current.map(x=>x.key===task.key?{...x,actionDate:value}:x);
        busy=false;draw();
        feedback.textContent=task.student+'的補課日期已登記：'+value+'。';
        const history=body.querySelector('.sd-makeup-history');
        if(history){history.open=true;history.querySelector('summary').focus();}
      }catch(e){
        if(alive())note.textContent=e?.code==='STALE'?'出勤或補課日期已變更，請重新整理。':
          e?.code==='INPUT'?e.message:'無法儲存補課日期，請確認連線與班級權限後再試。';
      }finally{busy=false;if(alive()){refresh.disabled=day.disabled=false;sync();}}
    };
    form.append(label,save,note);box.append(form);sync();return box;
  }
  function makeupDone(task){
    const done=button('確認已補課'), note=statusLine(), box=el('div');
    done.setAttribute('aria-label','確認 '+task.student+' 已補課');
    done.onclick=async()=>{
      if(busy||!alive()||!window.confirm('確定「'+task.student+'」已在 '+task.actionDate+' 補完課？確認後不能再改日期。'))return;
      done.disabled=true;note.textContent='正在儲存…';
      await run(task,()=>finishMakeup(task,alive),message=>{note.textContent=message;},task.student+'的補課已完成。');
      if(alive()&&done.isConnected)done.disabled=false;
    };
    box.append(done,note);return box;
  }
  function streakBox(){
    const box=el('section','','sd-group sd-streaks'), list=el('ul','','sd-list');
    box.append(el('h3','連續未達標（'+streaks.length+'）'));
    for(const x of [...streaks].sort((a,b)=>b.count-a.count||zh(a.className,b.className))){
      const li=el('li','','sd-task'), main=el('div','','sd-info');
      main.append(el('strong',x.student),el('span',x.className,'sd-class'));
      li.append(main,el('p','每週小考連續 '+x.count+' 次未達標（'+x.from+' 到 '+x.last+'）','sd-note'),el('p',STREAK_STEP[x.level],'sd-due'));
      list.append(li);
    }
    box.append(list);return box;
  }
  function taskCard(task){
    const li=el('li','','sd-task');
    const main=el('div','','sd-info');
    main.append(el('strong',task.student),el('span',task.className,'sd-class'));
    if(task.reminded)main.append(el('span','主管提醒','tag tag-yellow'));
    li.append(main,el('p',(task.type==='homework'?'登記日期 ':task.type==='makeup'?'原缺課日 ':'小考日期 ')+task.date+(task.detail?' · '+task.detail:''),'sd-note'));
    if(task.type==='makeup'){
      li.append(el('p',task.actionDate?'補課日期｜'+task.actionDate:'待登記補課日期','sd-due'),makeupControls(task));
      if(canFinishMakeup&&task.actionDate&&task.actionDate<=today)li.append(makeupDone(task));
      return li;
    }
    if(task.type==='homework'){
      li.append(el('p',followupStatus(task,'留班'),'sd-note'));
      li.append(renderFollowupPlanEditor({row:task,kind:'留班',minDay:task.date,alive,isBusy:()=>busy,save:async plan=>{
        busy=true;refresh.disabled=true;
        try{
          await planHomework(task,plan,alive);
          if(alive()){
            current=current.map(item=>item.key===task.key?{...item,...plan}:item);
            feedback.textContent=plan.parentConfirmed?'已記錄家長確認。':'已儲存留班安排，待家長確認。';draw();
          }
        }finally{busy=false;if(alive())refresh.disabled=false;}
      }}));
      li.append(homeworkControls(task));
      return li;
    }
    if(task.type==='tutoring'){
      li.append(el('p',followupStatus(task,'輔導'),'sd-note'));
      const block=followupCloseBlock(task,'輔導');
      if(block)li.append(el('p',block,'sd-note'));
      else li.append(renderTutoringPhotoClose({isBusy:()=>busy,alive,close:file=>
        run(task,()=>finishQuiz(task,alive,file),message=>{feedback.textContent=message;},task.student+'的輔導已結案。')
      }));
      const edit=button('到每週小考看輔導安排');
      edit.onclick=()=>{if(!busy&&alive())openQuiz(task);};
      li.append(edit);return li;
    }
    if(task.actionDate)li.append(el('p','安排日期：'+task.actionDate,'sd-note'));
    const label='標記試卷已完成';
    const done=button(label), note=statusLine();
    if(task.actionDate&&task.actionDate>today){done.disabled=true;note.textContent='尚未到安排日期。';}
    done.onclick=async()=>{
      if(busy||!alive()||!window.confirm('確定「'+task.student+'」已完成'+'試卷'+'？'))return;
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
    if(streaks.length)body.append(streakBox());
    const groups=el('div','','sd-groups');
    for(const [key,label] of Object.entries(types)){
      const group=el('section','','sd-group'), entries=orderStudentTasks(current.filter(x=>x.type===key&&isPending(x)),today);
      if(key==='makeup'&&makeupStatus!=='active'){
        group.append(el('h3',label));
        const message=makeupStatus==='inactive'?'補課登記尚未啟用。':
          makeupStatus==='unavailable'?'讀不到補課設定，請重新整理。':'有部分補課紀錄讀取失敗。';
        group.append(el('p',message,'sd-note'));
        if(!entries.length){groups.append(group);continue;}
      }else group.append(el('h3',label+'（'+entries.length+'）'));
      if(!entries.length)group.append(el('p',failures?'目前讀到 0 筆。':'目前沒有這類待辦。','sd-note'));
      else{
        const list=el('ul','','sd-list');
        for(const task of entries)list.append(taskCard(task));
        group.append(list);
      }
      groups.append(group);
    }
    body.append(groups);
    const registered=orderStudentTasks(current.filter(x=>x.type==='makeup'&&x.actionDate),today);
    if(registered.length){
      const history=el('details','','sd-makeup-history'),list=el('ul','','sd-list');
      history.append(el('summary','已登記補課日期（'+registered.length+'）'));
      for(const task of registered)list.append(taskCard(task));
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
      current=result.items;failures=result.failures;makeupStatus=result.makeupStatus;streaks=result.streaks||[];canFinishMakeup=Boolean(result.canFinishMakeup);hadLoad=true;
      if(result.classCount===0&&!failures){
        feedback.textContent='尚未分配班級，請聯絡主管。';
        return;
      }
      const pending=current.filter(isPending).length;
      feedback.textContent=failures?'':pending?'共 '+pending+' 筆待辦。':'目前沒有待辦。';
      draw();
    }catch{
      if(alive()){hadLoad=false;feedback.textContent='讀不到學生待辦，請按「重新整理」再試。';}
    }finally{busy=false;if(alive())refresh.disabled=false;}
  }
  refresh.onclick=reload;
  reload();
}
