const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const ctx=vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../gas/Code.gs'),'utf8'),ctx);
const at='2027-01-01', prev='2026-12-31';
const names=['完成','未到期','待掃','待確認','未分配'];
const roster=names.map((name,i)=>({userId:'id'+i,name})).concat([{userId:'id5',name:'未設定區域'},{userId:'bhcst0001',name:'免清掃甲'},{userId:'admin',name:'免清掃乙'},{userId:'bhcst0011',name:'免清掃丙'},{userId:'bhcst0012',name:'免清掃丁'},{userId:'bhcst0013',name:'免清掃戊'}]);
const config=(i,areas=['走廊','玄關'])=>({_id:'id'+i,teacherId:'id'+i,areas});
const record=(i,date,completed=['走廊','玄關'],areas=['走廊','玄關'])=>({...config(i,areas),date,completed});
const records={
  teachers:roster, classes:[], closures:[],
  environmentAssignments:[config(0),config(1),config(2),config(3),config(4,[]),config(99)],
  ['environmentDays/'+at+'/teachers']:[record(0,at,['玄關','走廊']),record(3,at,['舊區域'],['舊區域']),record(5,at,[],[])],
  ['environmentDays/'+prev+'/teachers']:[record(1,prev),record(2,prev,['走廊'])]
};
ctx.fsList_=key=>records[key]??[];
const read=()=>ctx.environmentSummary_(at,roster);
assert.match(read(),/今日完成 2 位、未到期 1 位、待打掃 2 位、分工調整待確認 1 位/);
assert.match(read(),/待打掃：待掃/);assert.match(read(),/分工調整待確認：待確認/);
assert.match(read(),/未分配/);
assert.doesNotMatch(read(),/免清掃|走廊|玄關/);
assert.equal(ctx.environmentPreviousDay_(at),prev);
const savedAssignments=records.environmentAssignments;
records.environmentAssignments=[];
assert.match(read(),/今日完成 1 位/);
assert.doesNotMatch(read(),/免清掃/);
records.environmentAssignments=savedAssignments;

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
assert.match(line,/🔗 https:/);
ctx.fsList_=key=>key==='environmentAssignments'?(()=>{throw Error('Synthetic query error')})():records[key]??[];
ctx.dailyCheckCore_();
assert.match(line,/教師環境整潔：無法讀取/);
assert.match(line,/日誌無需填寫/);
assert.match(line,/很長的電訪回報/);
console.log('environment-daily-report.test OK');
