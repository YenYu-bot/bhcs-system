import { planOf, sameFollowupTime, validFollowupPlan } from './followup-plan.mjs?v=20261212-parent-photo';

export function renderFollowupPlanEditor({row,kind,minDay,save,alive,isBusy=()=>false}){
  const before=planOf(row);
  const el=(tag,txt='')=>{const n=document.createElement(tag);n.textContent=txt;return n;};
  const form=el('details');form.className='hw-completion';
  form.append(el('summary',before.actionDate?'修改'+kind+'安排':'安排'+kind));
  const fields=el('div');fields.className='hw-files';
  const day=el('input'), time=el('input'), check=el('input'), confirm=el('label'), note=el('p'), submit=el('button','儲存'+kind+'安排');
  function field(name,input){
    const label=el('label');label.className='hw-field';
    const text=el('span',name);text.className='field-label';label.append(text,input);
    return label;
  }
  day.type='date';time.type='time';check.type='checkbox';day.min=minDay;
  day.className=time.className='field-input';
  day.value=before.actionDate;time.value=before.actionTime;check.checked=before.parentConfirmed;
  confirm.append(check,document.createTextNode('已與家長確認'));confirm.className='wq-switch';
  submit.type='button';submit.className='btn btn-teal btn-sm';
  note.className='hw-status';note.setAttribute('role','status');
  fields.append(field(kind+'日期',day),field(kind+'時間（台灣時間）',time));
  form.append(fields,confirm,el('p','請先跟家長確認到班時間；尚未聯絡到，可以先儲存安排。'),submit,note);
  const value=()=>({actionDate:day.value,actionTime:time.value,parentConfirmed:check.checked});
  let saving=false;
  const sync=(clearNote=true)=>{
    const valid=validFollowupPlan(day.value,time.value,minDay);
    const changed=before.parentConfirmed&&!sameFollowupTime(before,value());
    check.disabled=saving||!valid||changed;
    if(changed||!valid)check.checked=false;
    submit.disabled=saving||!valid||(sameFollowupTime(before,value())&&before.parentConfirmed===check.checked);
    if(!saving&&clearNote)note.textContent=changed?'時間已更改，儲存後請重新與家長確認。':'';
  };
  day.oninput=time.oninput=check.onchange=sync;sync();
  submit.onclick=async()=>{
    if(!alive()||isBusy()||submit.disabled)return;
    const plan=value();saving=true;day.disabled=time.disabled=true;sync();
    note.textContent='正在儲存安排…';
    try{await save(plan);}
    catch(e){if(alive())note.textContent=e.code==='STALE'?'安排已變更，請重新讀取後再試。':e.code==='PLAN'?e.message:'沒有儲存成功，請確認網路與班級權限後重試。';}
    finally{saving=false;day.disabled=time.disabled=false;sync(false);}
  };
  return form;
}

export function renderTutoringPhotoClose({isBusy,close,alive}){
  const form=document.createElement('details');form.className='hw-completion';
  const summary=document.createElement('summary');summary.textContent='上傳輔導照片結案';
  const note=document.createElement('p');note.className='hw-status';note.setAttribute('role','status');
  const files=document.createElement('div');files.className='hw-files';
  let file=null;
  const ready=document.createElement('button');
  ready.type='button';ready.className='btn btn-teal btn-sm';ready.textContent='上傳照片並結案';ready.disabled=true;
  const inputs=[];
  for(const [name,camera] of [['選擇輔導成果照片',false],['用相機拍攝輔導成果',true]]){
    const label=document.createElement('label');label.className='hw-field';
    const text=document.createElement('span');text.className='field-label';text.textContent=name;
    const input=document.createElement('input');input.type='file';input.accept='image/jpeg,image/png,image/webp,image/heic,image/heif';
    if(camera)input.setAttribute('capture','environment');
    inputs.push(input);label.append(text,input);files.append(label);
    input.onchange=()=>{
      if(input.files.length){
        for(const other of inputs)if(other!==input)other.value='';
        file=input.files[0];
      }else if(inputs.every(other=>!other.files.length))file=null;
      ready.disabled=!file;note.textContent=file?'已選擇照片，可以上傳。':'';
    };
  }
  ready.onclick=async()=>{
    if(!file||ready.disabled||!alive()||isBusy())return;
    ready.disabled=true;for(const input of inputs)input.disabled=true;
    note.textContent='正在處理並上傳照片…';
    try{await close(file);}
    catch(e){if(alive())note.textContent=e.code==='STALE'?'紀錄已變更，請重新讀取後再試。':
      ['PHOTO','PLAN','DIRTY'].includes(e.code)?e.message:'尚未確認結案，請重新讀取再試。';}
    finally{ready.disabled=!file;for(const input of inputs)input.disabled=false;}
  };
  const help=document.createElement('p');help.className='hw-help';help.textContent='只拍輔導成果（例如完成的講義），不要拍到學生的臉或其他個資。';
  files.append(ready);form.append(summary,help,files,note);
  return form;
}
