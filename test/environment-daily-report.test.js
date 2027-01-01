const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const ctx=vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../gas/Code.gs'),'utf8'),ctx);
const at='2027-01-08', prev='2027-01-07';
const names=['完成','未到期','待掃','待確認','未分配'];
const roster=names.map((name,i)=>({userId:'id'+i,name})).concat([{userId:'id5',name:'未設定區域'},{userId:'bhcst0001',name:'免清掃甲'},{userId:'admin',name:'免清掃乙'},{userId:'bhcst0011',name:'免清掃丙'},{userId:'bhcst0012',name:'免清掃丁'},{userId:'bhcst0013',name:'免清掃戊'}]);
const config=(i,areas=['走廊','玄關'])=>({_id:'id'+i,teacherId:'id'+i,areas});
const record=(i,date,completed=['走廊','玄關'],areas=['走廊','玄關'])=>({...config(i,areas),date,completed});
const records={
  teachers:roster, classes:[], closures:[],
  environmentAssignments:[config(0),config(1),config(2),config(3),config(4,[]),config(99)],
  ['environmentDays/'+at+'/teachers']:[record(0,at,['玄關','走廊']),record(3,at,['舊區域'],['舊區域']),record(5,at,[],[])],
  ['environmentDays/'+prev+'/teachers']:[record(1,prev),record(2,prev,['走廊'])],
  'environmentDays/2027-01-06/teachers':[record(2,'2027-01-06')]
};
ctx.fsList_=key=>records[key]??[];
const read=()=>ctx.environmentSummary_(at,roster);
assert.match(read(),/今日完成 2 位、未到期 1 位、待打掃 1 位、逾期 1 位、分工調整待確認 1 位/);
assert.match(read(),/待打掃：待掃/);assert.match(read(),/分工調整待確認：待確認/);
assert.match(read(),/超過 2 個工作日未清掃，今天務必完成：未分配/);
assert.doesNotMatch(read(),/免清掃|走廊|玄關/);
assert.equal(ctx.environmentPreviousDay_(at),prev);
const savedAssignments=records.environmentAssignments;
records.environmentAssignments=[];
assert.match(read(),/今日完成 1 位/);
assert.doesNotMatch(read(),/免清掃/);
records.environmentAssignments=savedAssignments;

// Thursday→Friday→weekend→Monday (due)→Tuesday (overdue).
const wa=[{userId:'week1',name:'合成週末老師'}];
const original=ctx.fsList_;
ctx.fsList_=key=>key==='environmentDays/2027-01-07/teachers'
  ?[{_id:'week1',teacherId:'week1',date:'2027-01-07',areas:[],completed:[]}]:[];
assert.match(ctx.environmentSummary_('2027-01-09',wa),/週六、週日不計入/);
assert.match(ctx.environmentSummary_('2027-01-10',wa),/不發逾期提醒/);
assert.match(ctx.environmentSummary_('2027-01-11',wa),/待打掃 1 位、逾期 0 位/);
assert.match(ctx.environmentSummary_('2027-01-12',wa),/今天務必完成：合成週末老師/);
assert.deepEqual(Array.from(ctx.environmentHistoryDays_('2027-01-11')),['2027-01-10','2027-01-09','2027-01-08','2027-01-07']);
assert.match(ctx.environmentSummary_('2026-12-07',wa),/未到期 1 位/);
assert.match(ctx.environmentSummary_('2026-12-08',wa),/待打掃 1 位、逾期 0 位/);
assert.match(ctx.environmentSummary_('2026-12-09',wa),/逾期 1 位/);
const newTeacher=[{...wa[0],createdAt:Date.parse('2027-01-12T01:00:00Z')}];
assert.match(ctx.environmentSummary_('2027-01-12',newTeacher),/未到期 1 位/);
// 國定假日與主任標示的日期不計入：12/31（四）掃完，1/1 放假，1/4 未到期、1/5 到期、1/6 才逾期。
let days={off:[],work:[]};
ctx.fsList_=key=>key==='scheduleConfig'?[{_id:'current'},{_id:'cleaningDays',...days}]
  :key==='environmentDays/2026-12-31/teachers'?[{_id:'week1',teacherId:'week1',date:'2026-12-31',areas:[],completed:[]}]:[];
assert.match(ctx.environmentSummary_('2027-01-01',wa),/國定假日或不計入的日期/);
assert.match(ctx.environmentSummary_('2027-01-04',wa),/未到期 1 位/);
assert.match(ctx.environmentSummary_('2027-01-05',wa),/待打掃 1 位、逾期 0 位/);
assert.match(ctx.environmentSummary_('2027-01-06',wa),/逾期 1 位/);
days.work=['2027-01-01'];
assert.match(ctx.environmentSummary_('2027-01-05',wa),/逾期 1 位/,'a holiday the supervisor counts as a workday');
days={off:[{date:'2027-01-05',teacherId:'week1'},{date:'2027-01-06',teacherId:'week1'}],work:[]};
assert.match(ctx.environmentSummary_('2027-01-06',wa),/逾期 0 位、請假 1 位/);
assert.match(ctx.environmentSummary_('2027-01-07',wa),/待打掃 1 位、逾期 0 位/);
days.off=[{date:'2027-01-04',teacherId:''}];
assert.match(ctx.environmentSummary_('2027-01-04',wa),/不計入的日期/);
assert.match(ctx.environmentSummary_('2027-01-06',wa),/待打掃 1 位、逾期 0 位/);
// 請假一個月回來：不會一上班就逾期
days.off=Array.from({length:40},(_,i)=>({date:new Date(Date.parse('2027-03-01')+i*86400000).toISOString().slice(0,10),teacherId:'week1'}));
ctx.fsList_=key=>key==='scheduleConfig'?[{_id:'cleaningDays',...days}]:[];
assert.match(ctx.environmentSummary_('2027-04-12',wa),/未到期 1 位/);
assert.match(ctx.environmentSummary_('2027-04-13',wa),/待打掃 1 位、逾期 0 位/);
assert.match(ctx.environmentSummary_('2027-04-14',wa),/逾期 1 位/);
ctx.fsList_=original;

// Exact daily report assembly and production truncation, without contacting Firebase or LINE.
ctx.Utilities={formatDate:(_,__,s)=>s==='u'?'5':at};
ctx.resolveScheduleSet_=()=>({name:'合成課表',classDays:{}});
ctx.contactSummary_=()=> '很長的電訪回報'.repeat(1000);
ctx.taskOverdueSummary_=()=> '';
ctx.Logger={log(){}};
ctx.prop_=()=> 'synthetic';
let line='';
ctx.UrlFetchApp={fetch(_,opt){line=JSON.parse(opt.payload).messages[0].text;return {getResponseCode:()=>200}}};
ctx.dailyCheckCore_();
assert.equal(line.length,4900);
assert.match(line,/教師環境整潔.*今日完成 2 位/);
assert.match(line,/今天務必完成：未分配/);
assert.match(line,/🔗 https:/);
ctx.fsList_=key=>key==='environmentAssignments'?(()=>{throw Error('Synthetic query error')})():records[key]??[];
ctx.dailyCheckCore_();
assert.match(line,/教師環境整潔：無法讀取/);
assert.match(line,/日誌無需填寫/);
assert.match(line,/很長的電訪回報/);
console.log('environment-daily-report.test OK');
