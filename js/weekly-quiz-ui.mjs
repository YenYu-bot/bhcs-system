import {planOf, sameFollowupTime, followupStatus, followupCloseBlock, validFollowupPlan} from './followup-plan.mjs?v=20261212-parent-photo';
import {renderTutoringPhotoClose} from './followup-plan-ui.mjs?v=20261212-parent-photo';
import {quizExemption, quizWeek, quizWeekDays, quizActions, quizRowError, quizProgress, validQuizDate, validQuizTarget, validQuizScore} from './weekly-quiz.mjs?v=20261215-class-exemptions2';

const el = (tag, label='', attrs={}) => {
  const node=document.createElement(tag);
  if(label) node.textContent=label;
  for(const [key,value] of Object.entries(attrs)) node.setAttribute(key,value);
  return node;
};
const msg = (text='', tone='')=>el('p',text,{class:'wq-msg','data-tone':tone,'aria-live':'polite'});
const button=(text)=>el('button',text,{type:'button',class:'btn btn-teal btn-sm'});
const field=(label,control)=>{const box=el('label');control.setAttribute('aria-label',label);box.append(el('span',label,{class:'field-label'}),control);return box;};
const input=(type,attrs={})=>el('input','',{type,class:'field-input',...attrs});
const select=()=>el('select','',{class:'select-input'});
const card=(title)=>{const box=el('section','',{class:'card wq-form'});box.append(el('h2',title,{class:'card-title'}));return box;};
const states={missing:'尚未安排',planned:'已排日期，尚未登記成績',partial:'已小考，成績未登記齊全',recorded:'已完成小考登記'};
const actionLabels={worksheet:'加發試卷練習',tutoring:'安排輔導'};
const numberOrNull=(node)=>node.value===''?null:node.valueAsNumber;
const versions=new WeakMap();
const quizClasses=classes=>classes.filter(cls=>!cls.archived&&!quizExemption(cls));

export function renderTeacherQuiz(root, options) {
  const {today, active, read, previous, write, initial, pullExam, closeTutoring, readProof}=options;
  const classes=quizClasses(options.classes);
  const mount={}; versions.set(root,mount);
  const mounted=()=>versions.get(root)===mount && active();
  const body=el('div');
  const base=card('每週小考');
  if(!classes.length){
    base.append(msg('目前沒有需要安排每週小考的班級。'));
    root.replaceChildren(base);
    return;
  }
  base.append(msg('每個有課的適用班級，每週至少一次。先安排日期，考後登記分數；未達標要選後續處理。週一至週日算同一週。'));
  const clsSel=select(), day=input('date');
  clsSel.replaceChildren(new Option('選擇班級',''),...classes.map(c=>new Option(c.name,c._id)));
  if (initial && classes.some(c=>c._id===initial.classId)) clsSel.value=initial.classId;
  else if(classes.length===1) clsSel.value=classes[0]._id;
  day.value=validQuizDate(initial?.day)?initial.day:today;
  const toolbar=el('div','',{class:'wq-toolbar'}), run=button('查看這一週');
  toolbar.append(field('班級',clsSel),field('選擇週內任一天',day),run);
  base.append(toolbar,body);root.replaceChildren(base);
  let request=0, busy=false, dirty=false, goodClass=clsSel.value, goodDay=day.value;
  const open=async()=>{
    if(!mounted()||busy)return;
    if(dirty&&!window.confirm('這一週的修改還沒儲存。確定切換並捨棄修改？')) {clsSel.value=goodClass;day.value=goodDay;return;}
    dirty=false;goodClass=clsSel.value;goodDay=day.value;
    const seq=++request, isCurrent=()=>mounted()&&seq===request;
    const cls=classes.find(c=>c._id===clsSel.value), week=quizWeek(day.value), days=quizWeekDays(day.value);
    if(!cls||!week){body.replaceChildren(msg('請先選班級和日期。'));return;}
    body.replaceChildren(msg('正在讀取這一週…'));
    try {
      const record=await read(cls._id,week);
      const prior=record?null:await previous(cls._id,week);
      if(!isCurrent())return;
      const roster=record?.header.roster||[...new Set(cls.students||[])];
      if(!roster.length){body.replaceChildren(msg('班級沒有學生，請先補上名冊。','warn'));return;}
      if(roster.length>100){body.replaceChildren(msg('學生超過 100 人，請先聯絡主管確認班級名冊。','warn'));return;}
      const history=new Map((prior?.rows||[]).filter(Boolean).map(r=>[r.student,r.target]));
      const weekTitle=el('h3',`${week} ～ ${days[6]}`);
      const summary=msg(states[quizProgress(record).state]);
      const quizDay=input('date',{min:week,max:days[6],required:''});
      quizDay.value=record?.header.date||day.value;
      const title=input('text',{maxlength:'100',placeholder:'例如：Unit 3 單字'});
      title.value=record?.header.title||'';
      const top=el('div','',{class:'wq-fields'});
      top.append(field('小考日期',quizDay),field('考試範圍（選填）',title));
      const actions=el('div','',{class:'wq-toolbar'});
      const targetAll=input('number',{min:'60',max:'100',step:'1',placeholder:'例如：80'});
      const fill=button('帶入未設定的目標');
      actions.append(field('共用目標（可再逐人調整）',targetAll),fill);
      const rows=el('div'), note=msg(), save=button('儲存這一週');
      body.replaceChildren(weekTitle,summary,top,actions,rows,note,save);
      if(prior)summary.append(document.createTextNode('。已沿用前次個人目標，可調整。'));
      const controls=roster.map((name,i)=>{
        const old=record?.rows[i];
        const box=el('fieldset','',{class:'wq-student'}), inputs=el('div','',{class:'wq-fields'});
        box.append(el('legend',name));
        const target=input('number',{min:'60',max:'100',step:'1',placeholder:'60～100'});
        const score=input('number',{min:'0',max:'100',step:'0.01',placeholder:'百分制'});
        const absent=input('checkbox'), action=select(), actionDate=input('date'), actionTime=input('time'), done=input('checkbox'), parent=input('checkbox');
        target.value=old?.target??history.get(name)??'';
        score.value=old?.score??''; absent.checked=old?.absent===true;
        actionDate.value=old?.actionDate||''; actionTime.value=old?.actionTime||''; done.checked=old?.done===true;parent.checked=old?.parentConfirmed===true;
        const actionField=field('未達標處理',action), dateField=field('安排日期（選填）',actionDate);
        const timeField=field('輔導時間（必填，台灣時間）',actionTime);
        const parentReminder=msg('請先與家長確認輔導日期與時間，再安排學生到班。','warn');
        const parentField=el('label','',{class:'wq-switch'}), planStatus=msg(), proofBox=el('div');
        parentField.append(parent,document.createTextNode('已與家長確認'));
        const before=planOf(old);
        const planned=()=>({actionDate:actionDate.value,actionTime:actionTime.value,parentConfirmed:parent.checked});
        const sameClosure=()=>old?.action==='tutoring'&&action.value==='tutoring'&&sameFollowupTime(before,planned())&&before.parentConfirmed===parent.checked;
        const closed=()=>sameClosure()&&old.done===true;
        if(old?.action==='tutoring'&&old.done&&old.proofRevision){
          proofBox.append(photoViewer(()=>readProof(cls._id,week,i,old.proofRevision),isCurrent));
        }else if(old?.action==='tutoring'&&!old.done&&!followupCloseBlock(old,'輔導')){
          proofBox.append(renderTutoringPhotoClose({alive:isCurrent,isBusy:()=>busy,close:async file=>{
            if(dirty)throw Object.assign(new Error('請先儲存這一週的修改，再上傳照片結案。'),{code:'DIRTY'});
            busy=true;run.disabled=save.disabled=clsSel.disabled=day.disabled=true;
            const editing=[...body.querySelectorAll('input,select,button')].filter(n=>!n.disabled);
            editing.forEach(n=>n.disabled=true);
            try{
              await closeTutoring({classId:cls._id,week,position:i,revision:record.header.revision,student:name,type:'tutoring',...before},isCurrent,file);
              busy=false;run.disabled=clsSel.disabled=day.disabled=false;
              if(isCurrent())await open();
            }finally{busy=false;run.disabled=save.disabled=clsSel.disabled=day.disabled=false;editing.forEach(n=>n.disabled=false);}
          }}));
        }
        const syncPlan=()=>{
          const tutoring=action.value==='tutoring';
          parentField.hidden=planStatus.hidden=!tutoring;
          proofBox.hidden=!sameClosure();
          if(!tutoring){parent.checked=false;return;}
          const reset=before.parentConfirmed&&!sameFollowupTime(before,planned());
          parent.disabled=!validFollowupPlan(actionDate.value,actionTime.value,quizDay.value)||reset||closed();
          if(reset)parent.checked=false;
          planStatus.textContent=closed()?'已完成輔導'+(old?.proofRevision?' · 已有照片':'（舊紀錄）'):
            reset?'時間已更改，儲存後請重新與家長確認。':
            followupStatus(planned(),'輔導')+(parent.checked&&!before.parentConfirmed?'，請儲存這一週。':'')+
            (!proofBox.childElementCount&&sameClosure()&&before.parentConfirmed?'。'+followupCloseBlock(planned(),'輔導'):'');
        };
        const absentField=el('label','',{class:'wq-switch'}), doneField=el('label','',{class:'wq-switch'});
        absentField.append(absent,document.createTextNode('缺考（不算 0 分）'));
        doneField.append(done,document.createTextNode('輔導／練習已完成'));
        const hint=msg();
        inputs.append(field('個人目標',target),field('小考得分',score),actionField,dateField,timeField,absentField,doneField);
        box.append(inputs,parentReminder,parentField,planStatus,proofBox,hint);rows.append(box);
        const draw=(preferred=action.value)=>{
          const opts=quizActions(numberOrNull(target),numberOrNull(score));
          const needs=opts.some(Boolean)&&!absent.checked;
          action.replaceChildren(new Option(needs?'請選一項':'不適用',''),...opts.filter(Boolean).map(v=>new Option(actionLabels[v],v)));
          action.value=opts.includes(preferred)?preferred:'';
          actionField.hidden=!needs;
          const tutoring=action.value==='tutoring';
          dateField.hidden=!action.value;
          doneField.hidden=!action.value||tutoring;
          timeField.hidden=parentReminder.hidden=!tutoring;
          const dateLabel=tutoring?'輔導日期（必填）':'安排日期（選填）';
          dateField.querySelector('span').textContent=dateLabel;
          actionDate.setAttribute('aria-label',dateLabel);
          actionDate.required=actionTime.required=tutoring;
          if(!tutoring)actionTime.value='';
          if(!action.value){actionDate.value='';done.checked=false;}
          syncPlan();
          score.disabled=absent.checked;
          box.dataset.review=String(needs);
          hint.textContent=absent.checked?'缺考：不列入低分判定。':!opts.length?'':!needs?'已達標。':opts.length===1?'低於 60 分或距目標超過 15 分：只能安排輔導。':'距目標 15 分內且至少 60 分：可加發試卷或安排輔導。';
        };
        draw(old?.action||'');
        target.oninput=score.oninput=()=>{dirty=true;done.checked=false;draw();};
        absent.onchange=()=>{dirty=true;if(absent.checked)score.value='';done.checked=false;draw();};
        action.onchange=()=>{dirty=true;actionDate.value='';actionTime.value='';done.checked=parent.checked=false;draw();};
        actionDate.oninput=actionTime.oninput=()=>{dirty=true;done.checked=false;syncPlan();};
        parent.onchange=()=>{dirty=true;syncPlan();};
        done.onchange=()=>{dirty=true;};
        const value=()=>({
          position:i,student:name,target:numberOrNull(target),score:numberOrNull(score),absent:absent.checked,
          action:action.value,...planned(),done:action.value==='tutoring'?closed():done.checked,
          ...(closed()&&old.proofRevision?{proofRevision:old.proofRevision}:{})
        });
        return {target,score,absent,draw,name,value,box,syncPlan};
      });
      title.oninput=()=>{dirty=true;};quizDay.oninput=()=>{dirty=true;controls.forEach(row=>row.syncPlan());};
      fill.onclick=()=>{
        if(!validQuizTarget(numberOrNull(targetAll))){note.textContent='請輸入 60～100 分的共用目標。';targetAll.focus();return;}
        for(const row of controls)if(row.target.value===''){row.target.value=targetAll.value;row.draw();dirty=true;}
      };
      const exam=pullExam?.(cls._id,quizDay.value);
      if(exam && !record){
        const copy=button('帶入日誌成績');
        copy.title='採用這天日誌中第一筆有分數的考試，換算成百分制';
        actions.append(copy);
        copy.onclick=()=>{
          const source=pullExam(cls._id,quizDay.value);
          if(!source){note.textContent='這一天沒有可帶入的日誌分數。';return;}
          if(!title.value)title.value=String(source.range||'').slice(0,100);
          for(const row of controls)if(row.score.value===''&&!row.absent.checked&&Object.hasOwn(source.scores,row.name)){
            row.score.value=source.scores[row.name];row.draw();dirty=true;
          }
        };
      }
      save.onclick=async()=>{
        if(!isCurrent()||busy)return;
        if(!validQuizDate(quizDay.value)||quizWeek(quizDay.value)!==week){note.textContent='小考日期必須在這一週內。';quizDay.focus();return;}
        for(const row of controls){
          const issue=quizRowError(row.value(),quizDay.value,today);
          if(issue){note.dataset.tone='warn';note.textContent=row.name+'：'+issue;row.box.scrollIntoView({block:'nearest'});return;}
        }
        busy=true;save.disabled=run.disabled=clsSel.disabled=day.disabled=true;
        const frozen=[...body.querySelectorAll('input,select,button')].filter(node=>!node.disabled);
        const studentRows=controls.map(r=>r.value());
        const header={week,date:quizDay.value,title:title.value.trim(),roster};
        for(const node of frozen)node.disabled=true;
        note.textContent='正在儲存…';note.dataset.tone='';
        try {
          await write(cls._id,header,studentRows,record?.header.revision||0);
          dirty=false;busy=false;run.disabled=clsSel.disabled=day.disabled=false;
          if(isCurrent())await open();
        } catch(e) {
          if(!isCurrent())return;
          note.textContent=e?.message==='WQ_CONFLICT'?'這一週剛被其他人更新。請先記下修改，再重新讀取。':'沒有儲存成功。請確認網路或班級權限後重試。';
          note.dataset.tone='warn';
        } finally {busy=false;save.disabled=run.disabled=clsSel.disabled=day.disabled=false;for(const node of frozen)node.disabled=false;}
      };
    } catch{if(isCurrent())body.replaceChildren(msg('讀不到小考紀錄，請重試。若持續發生，請聯絡主管確認權限。','warn'));}
  };
  mount.canLeave=()=>!busy&&(!dirty||window.confirm('這一週的修改還沒儲存。確定離開？'));
  run.onclick=clsSel.onchange=day.onchange=open;
  open();
}

export function canLeaveQuiz(root){return versions.get(root)?.canLeave?.()!==false;}
export function resetWeeklyQuiz(root){if(root){versions.delete(root);root.replaceChildren();}}

export function renderAdminQuiz(root,{today,classes,active,read,readProof,schedule}) {
  const mount={};versions.set(root,mount);
  const base=card('每週小考｜主管總覽'), day=input('date'), out=el('div'), toolbar=el('div','',{class:'wq-toolbar'}), reload=button('查詢這一週');
  day.value=validQuizDate(root.dataset.weekDay)?root.dataset.weekDay:today;
  toolbar.append(field('選擇週內任一天',day),reload);
  base.append(toolbar,out);root.replaceChildren(base);
  let request=0;
  const render=async()=>{
    const seq=++request;
    const alive=()=>seq===request&&versions.get(root)===mount&&active();
    const week=quizWeek(day.value), days=quizWeekDays(day.value);
    if(!week){out.replaceChildren(msg('請選擇日期。'));return;}
    root.dataset.weekDay=day.value;
    out.replaceChildren(msg('正在查詢各班…'));
    const results=await Promise.all(quizClasses(classes).map(async cls=>{
      try{return {cls,plan:schedule(cls,days),record:await read(cls._id,week)};}
      catch{return {cls,error:true};}
    }));
    if(!alive())return;
    out.replaceChildren(el('h3',`${week} ～ ${days[6]}`));
    if(!results.length){out.append(msg(classes.length?'目前沒有需要安排每週小考的班級。':'沒有可列出的班級；請確認班級資料已載入。'));return;}
    results.sort((a,b)=>{
      const weight=r=>r.error?0:r.record?(quizProgress(r.record).scores?3:1):r.plan===true?1:2;
      return weight(a)-weight(b);
    });
    for(const item of results) {
      const {cls,record,plan,error}=item, p=quizProgress(record);
      const status=error?'無法查詢':
        !record?(plan===false?'課表無上課（含停課）':plan==null?'尚未安排｜本週課表未完整':'尚未安排'):states[p.state];
      const heading=`${cls.name}｜${status}`;
      if(!record){out.append(el('div',heading,{class:'wq-summary'}));continue;}
      const details=el('details','',{class:'wq-summary'});
      details.append(el('summary',heading+`｜${record.header.date}｜待跟進 ${p.pending} 人`));
      if(record.header.title)details.append(msg(record.header.title));
      for(const [i,name] of record.header.roster.entries()){
        const row=record.rows[i];
        const label=row?`${name}：目標 ${row.target}；${row.absent?'缺考':row.score==null?'未登記成績':`得分 ${row.score}`}${row.action?'；'+actionLabels[row.action]+(row.actionDate?' '+row.actionDate:'')+(row.actionTime?' '+row.actionTime:'')+(row.done?'（已完成）':row.action==='tutoring'?(row.parentConfirmed?'（家長已確認，待結案）':'（待家長確認）'):'（待跟進）'):''}`:`${name}：未登記`;
        details.append(msg(label));
        if(row?.action==='tutoring'&&row.done&&row.proofRevision)details.append(photoViewer(()=>readProof(cls._id,week,i,row.proofRevision),alive));
      }
      out.append(details);
    }
  };
  reload.onclick=day.onchange=render;
  render();
}

function photoViewer(read,alive){
  const wrap=el('div'), toggle=button('查看輔導照片'), image=el('img','',{class:'hw-proof',alt:'輔導成果照片'}), note=msg();
  image.hidden=true;wrap.append(toggle,note,image);
  toggle.onclick=async()=>{
    if(!alive()||toggle.disabled)return;
    if(!image.hidden){image.hidden=true;image.removeAttribute('src');toggle.textContent='查看輔導照片';return;}
    toggle.disabled=true;note.textContent='正在讀取照片…';
    try{
      const data=await read();
      if(!alive()||!wrap.isConnected)return;
      image.src=data;image.hidden=false;toggle.textContent='收起輔導照片';note.textContent='';
    }catch{if(alive())note.textContent='讀不到輔導照片，請重試。';}
    finally{toggle.disabled=false;}
  };
  return wrap;
}
