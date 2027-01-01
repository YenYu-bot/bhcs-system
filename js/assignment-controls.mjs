// Shared by photo and text assignments. Only the instructions are editable.
export const REMINDER_INTERVAL = 15 * 60 * 1000;
export function stampMillis(stamp) {
  return typeof stamp === 'number' ? stamp : (stamp?.seconds ?? 0) * 1000 + (stamp?.nanoseconds ?? 0) / 1e6;
}
export function canRemind(stamp, now=Date.now()) {
  return !stampMillis(stamp) || now - stampMillis(stamp) >= REMINDER_INTERVAL;
}
export function assignmentStampLabel(stamp) {
  return new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',dateStyle:'short',timeStyle:'short'}).format(stampMillis(stamp));
}
// 每一次催繳的日期；需要時可以當作提醒過的紀錄
export function reminderLog(stamps) {
  const box=document.createElement('details'),head=document.createElement('summary'),list=document.createElement('p');
  box.className='la-edit';head.textContent='催繳紀錄（'+stamps.length+' 次）';
  list.className='la-copy';list.textContent=stamps.map(assignmentStampLabel).join('\n');
  box.append(head,list);return box;
}
export function sameAssignmentDetails(a,b,bodyKey) {
  return ['title',bodyKey,'dueDate'].every(k=>(a[k]??'')===(b[k]??''))
    && stampMillis(a.assignmentEditedAt)===stampMillis(b.assignmentEditedAt);
}
export function assignmentEditPatch(old, details, bodyKey, timestamp) {
  if (['title',bodyKey,'dueDate'].every(k=>(old[k]??'')===details[k])) return null;
  return {...details,assignmentEditedAt:timestamp,assignmentEditHistory:[
    ...(old.assignmentEditHistory??[]),
    {title:old.title??'',body:old[bodyKey]??'',dueDate:old.dueDate??'',editedAt:old.assignmentEditedAt??null}
  ]};
}
export function addAssignmentEditor(host,row,{bodyKey,bodyLabel,bodyRequired=false,showDue=true,save}) {
  const make=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n;};
  const details=make('details'),form=make('form'),note=make('p');
  details.className='la-edit';form.className='la-form';note.className='la-note';note.setAttribute('role','status');
  details.append(make('summary','編輯交辦'));
  function field(tag,key,label,max){
    const wrap=make('label'),e=make(tag);wrap.className='la-field';
    if(max)e.maxLength=max;
    e.className='field-input';e.value=row[key]??'';
    const caption=make('span',label);caption.className='field-label';
    wrap.append(caption,e);form.append(wrap);return e;
  }
  form.append(make('p',showDue?'只修改標題、說明和截止日期；指派對象和已送出的回報不會變更。':'只修改標題和說明；每月截止日、指派對象和已送出的回報不會變更。'));
  const title=field('input','title','修改標題',100);title.required=true;
  const body=field('textarea',bodyKey,bodyLabel,600);body.required=bodyRequired;body.rows=3;
  // 每月重複的任務沒有固定截止日，編輯時不顯示日期欄、保留原值
  const due=showDue?field('input','dueDate','修改截止日期'):{value:row.dueDate??''};if(showDue)due.type='date';
  const submit=make('button','儲存修改');submit.type='submit';submit.className='btn btn-teal btn-sm';
  form.append(submit,note);details.append(form);host.append(details);
  form.onsubmit=async event=>{
    event.preventDefault();
    if(submit.disabled)return;
    const value=title.value.trim(), content=body.value.trim();
    if(!value||(bodyRequired&&!content)){note.textContent='請填寫標題和必填內容。';return;}
    submit.disabled=true;note.textContent='正在儲存…';
    try {
      const changed=await save({title:value,[bodyKey]:content,dueDate:due.value});
      if(!changed)note.textContent='沒有需要儲存的變更。';
    }catch(e){
      note.textContent=e?.code==='STALE'?'交辦已被更新，請重新開啟清單再修改。':'未能儲存交辦，請重新開啟清單確認後再試。';
    }finally{submit.disabled=false;}
  };
  if(row.assignmentEditHistory?.length){
    const history=make('details');history.className='la-edit';
    history.append(make('summary','修改紀錄（'+row.assignmentEditHistory.length+'）'));
    if(row.assignmentEditedAt)history.append(make('p','上次修改：'+assignmentStampLabel(row.assignmentEditedAt)));
    for(const v of [...row.assignmentEditHistory].reverse()){
      const text=make('p',(v.editedAt?assignmentStampLabel(v.editedAt):'原始交辦')+'｜'+v.title+'\n截止：'+(v.dueDate||'未設定')+(v.body?'\n'+v.body:''));
      text.className='la-copy';history.append(text);
    }
    host.append(history);
  }
}
