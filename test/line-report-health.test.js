const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../gas/Code.gs'),'utf8');

function setup(day='2026-12-09'){
  const values=new Map(), notices=[], pushes=[], logs=[];
  const props={
    getProperty:key=>values.get(key)||null,
    setProperty:(key,value)=>values.set(key,value),
    deleteProperty:key=>values.delete(key)
  };
  const state={day, fail:[], pushes, notices, logs, values,
    triggers:['dailyCheck','healthCheck','monthlyContactReport'],
    rows:{classes:[{_id:'a',name:'合成班',teacherId:'t'}],teachers:[{userId:'t',name:'合成老師'}],
      ctStudents:[{_id:'p',name:'合成學生',teacherIds:['t'],sourceClasses:['合成班']}]}};
  const ctx=vm.createContext({
    Logger:{log:s=>logs.push(s)},
    Utilities:{formatDate:(_date,_tz,fmt)=>fmt==='u'?'3':state.day},
    PropertiesService:{getScriptProperties:()=>props},
    ScriptApp:{getProjectTriggers:()=>state.triggers.map(name=>({getHandlerFunction:()=>name}))}
  });
  vm.runInContext(source,ctx);
  ctx.fsList_=key=>{
    if(state.fail.includes(key)) throw Error('synthetic read '+key);
    return state.rows[key]||[];
  };
  ctx.fsEntriesByDate_=()=>[];
  ctx.fsContactsBetween_=()=>[];
  ctx.fsQuery_=key=>{
    if(state.fail.includes('query:'+key)) throw Error('synthetic query '+key);
    return [];
  };
  ctx.homeworkFollowupSummary_=()=> '測試作業區塊';
  ctx.environmentSummary_=()=> '測試環境區塊';
  ctx.notifyFailure_=(subject,body)=>{notices.push({subject,body});return true;};
  ctx.linePush_=(msg)=>pushes.push(msg);
  ctx.linePushMany_=(msgs)=>pushes.push(...msgs);
  return {state,ctx};
}

for(const [collection,text] of [
  ['classes','班級'],['scheduleSets','課表清單'],['scheduleConfig','課表設定'],
  ['schedule','舊版課表'],['closures','停課資料']
]){
  const {ctx,state}=setup();
  state.fail.push(collection);
  state.values.set('LAST_SUCCESS','2026-12-08');
  assert.throws(()=>ctx.dailyCheck(),new RegExp(text+'讀取失敗'));
  assert.equal(state.values.get('LAST_SUCCESS'),'2026-12-08');
  assert.equal(state.pushes.length,0,'核心失敗不可送出正常報告');
  assert.match(state.notices[0].subject,/每日檢查失敗/);
}
{
  const {ctx,state}=setup();
  state.rows.scheduleConfig=[{_id:'current',mode:'manual',activeSetId:'gone'}];
  assert.throws(()=>ctx.dailyCheck(),/手動指定的課表不存在/);
  assert.equal(state.pushes.length,0);
}
{
  const {ctx,state}=setup();
  state.rows.scheduleSets=[{_id:'a',name:'當期課表',classDays:{a:['三']}}];
  state.fail.push('tasks','query:contacts');
  ctx.dailyCheck();
  assert.match(state.pushes[0],/未填寫日誌/);
  assert.match(state.pushes[0],/需主管關注：無法讀取/);
  assert.match(state.pushes[0],/抽查任務逾期：無法讀取/);
  assert.match(state.pushes[0],/測試作業區塊/);
  assert.equal(state.values.get('LAST_SUCCESS'),state.day);
  assert.equal(state.notices.length,0);
}
{
  const {ctx,state}=setup();
  ctx.dailyCheck();
  assert.match(state.pushes[0],/今天沒有班級排課/);
  assert.equal(state.values.get('LAST_SUCCESS'),state.day);
}
{
  const {ctx,state}=setup();
  state.rows.scheduleSets=[{_id:'a',name:'當期課表',classDays:{a:['三']}}];
  ctx.fsEntriesByDate_=()=>Array(500).fill({classId:'a',date:state.day});
  assert.throws(()=>ctx.dailyCheck(),/達筆數上限/);
  assert.equal(state.pushes.length,0);
}
{
  const {ctx,state}=setup();
  state.values.set('LAST_SUCCESS',state.day);
  ctx.healthCheck();
  ctx.healthCheck();
  assert.equal(state.notices.length,1);
  assert.match(state.notices[0].subject,/每月電訪未完成名單沒有成功/);
  assert.equal(state.pushes.length,0,'healthCheck 不會補送正式名單');
  const intended=Array.from(ctx.contactMissingReport_(state.day));
  ctx.testMonthlyContactPreview();
  assert.equal(state.pushes.length,0);
  assert.equal(state.values.has('LAST_MONTHLY_SUCCESS'),false);
  ctx.monthlyContactReport();
  assert.deepEqual(state.pushes,intended,'正常 LINE 名單原樣送出');
  assert.match(state.pushes.join('\n'),/合成老師.*\n.*合成班.*合成學生/);
  assert.doesNotMatch(state.logs.join('\n'),/合成學生|合成老師/);
  assert.equal(state.values.get('LAST_MONTHLY_SUCCESS'),state.day);
  ctx.healthCheck();
  assert.equal(state.notices.length,1);
  state.triggers=state.triggers.filter(f=>f!=='monthlyContactReport');
  ctx.healthCheck();
  ctx.healthCheck();
  assert.equal(state.notices.length,2);
  assert.match(state.notices[1].subject,/觸發器未安裝/);
}
{
  const {ctx,state}=setup();
  state.values.set('LAST_SUCCESS',state.day);
  ctx.linePushMany_=()=>{throw Error('synthetic partial send');};
  assert.throws(()=>ctx.monthlyContactReport(),/synthetic partial send/);
  assert.equal(state.values.has('LAST_MONTHLY_SUCCESS'),false);
  ctx.notifyFailure_=()=>false;
  ctx.healthCheck();
  assert.equal(state.values.has('LAST_MONTHLY_HEALTH_ALERT'),false,'失敗通知未被接受時不標成已提醒');
}
{
  const {ctx,state}=setup('2026-12-15');
  state.values.set('LAST_SUCCESS',state.day);
  ctx.healthCheck();
  assert.equal(state.notices.length,0,'不追報新版上線前已過期的月報');
}
console.log('line-report-health.test OK');
