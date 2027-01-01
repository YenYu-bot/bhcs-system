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
  state.target='U'+'a'.repeat(32);
  ctx.prop_=key=>{assert.equal(key,'LINE_TARGET');return state.target;};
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
  const intended=Array.from(ctx.monthlyContactBuild_(state.day).messages);
  ctx.testMonthlyContactSetup();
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
  state.rows.ctStudents=Array.from({length:180},(_,i)=>({
    _id:'s'+i,name:'合成學生'+i+'甲'.repeat(50),teacherIds:['t','t'],sourceClasses:['合成班']
  }));
  const report=ctx.monthlyContactBuild_(state.day);
  assert.equal(report.total,180);
  assert.ok(report.messages.length>1);
  assert.ok(report.messages.every(m=>m.length<=4400 && m.includes('合成老師')));
  ctx.linePush_=msg=>{
    if(state.pushes.length) throw Error('synthetic partial send');
    state.pushes.push(msg);
  };
  assert.throws(()=>ctx.monthlyContactReport(),/synthetic partial send/);
  assert.equal(state.pushes.length,1);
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
for(const day of ['2026-12-08','2026-12-10']){
  const {ctx,state}=setup(day);
  ctx.fsList_=()=>assert.fail('非 9 日不應讀取名冊');
  assert.throws(()=>ctx.monthlyContactReport(),/每月 9 日/);
  assert.equal(state.pushes.length,0);
  assert.equal(state.values.has('LAST_MONTHLY_SUCCESS'),false);
}
for(const target of ['', 'C'+'b'.repeat(32), 'R'+'d'.repeat(32), 'U123', 'U'+'z'.repeat(32)]){
  const {ctx,state}=setup();
  state.target=target;
  ctx.fsList_=()=>assert.fail('非一對一不應讀取名冊');
  assert.throws(()=>ctx.monthlyContactReport(),/一對一/);
  assert.equal(state.pushes.length,0);
  assert.equal(state.values.has('LAST_MONTHLY_SUCCESS'),false);
}
{
  const {ctx,state}=setup('2027-01-09');
  state.rows.ctStudents.push({_id:'off',name:'已停用學生',teacherIds:['t'],active:false});
  state.rows.ctStudents[0].classTeachers={'指定班':'t'};
  ctx.fsContactsBetween_=(from,to)=>{
    assert.equal(from,'2026-12-11');
    assert.equal(to,'2027-01-09');
    return [];
  };
  ctx.monthlyContactReport();
  assert.equal(state.pushes.length,1);
  assert.match(state.pushes[0],/2026-12-11～2027-01-10/);
  assert.match(state.pushes[0],/【指定班】合成學生/);
  assert.doesNotMatch(state.pushes[0],/已停用學生/);
}
{
  const {ctx}=setup();
  const deleted=[],created=[];
  ctx.ScriptApp.deleteTrigger=t=>deleted.push(t.getHandlerFunction());
  ctx.ScriptApp.newTrigger=name=>{
    const builder={
      timeBased:()=>builder,everyMinutes:n=>{assert.equal(n,10);return builder;},atHour:()=>builder,nearMinute:()=>builder,everyDays:()=>builder,
      inTimezone:tz=>{assert.equal(tz,'Asia/Taipei');return builder;},
      create:()=>created.push(name)
    };
    return builder;
  };
  ctx.installTrigger();
  assert.deepEqual(deleted,['dailyCheck','healthCheck']);
  assert.deepEqual(created,['dailyCheck','healthCheck','leaveSync']);
}
console.log('line-report-health.test OK');
