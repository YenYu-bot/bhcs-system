const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../gas/Code.gs'), 'utf8'), ctx);

const iso = '2026-12-12';
const fake = (classId, className, attendance, extra = {}) => ({
  classId, className, attendance, date:iso, savedAt:10, ...extra
});
let entries = [
  fake('a', '合成數學', {'合成出勤':true,'合成遲到':'late','合成病假':'sick','合成事假':'leave','合成曠課':'absent','合成舊制':false,'合成舊名冊':'absent'}, {students:['合成出勤','合成遲到','合成病假','合成事假','合成曠課','合成舊制']}),
  fake('a', '合成數學', {'合成已更正':'absent'}, {savedAt:9}),
  fake('b', '合成加課', {'合成跨班':'leave'}),
  fake('c', '舊日誌', {'舊日誌的學生':'leave'}, {date:'2025-12-12'}),
  fake('d', '無年日誌', {'無年日誌的學生':'leave'}, {date:'12/12'}),
  fake('e', '另一班', {'合成舊副本':'absent'}, {savedAt:1,_id:'other'}),
  fake('e', '另一班', {'合成尚未出勤登記':true}, {savedAt:1,_id:'daily_2026-12-12_e'}),
];
const summary = ctx.studentAbsenceSummary_(iso, entries);
assert.match(summary,/今日學生缺課（5 筆）/);
assert.match(summary,/合成數學｜合成病假/);
assert.match(summary,/合成數學｜合成事假/);
assert.match(summary,/合成數學｜合成舊制/);
assert.match(summary,/合成加課｜合成跨班/);
assert.doesNotMatch(summary,/合成出勤|合成遲到|合成已更正|合成舊副本|舊名冊|舊日誌的學生|無年日誌的學生/);
assert.match(ctx.studentAbsenceSummary_(iso,[]),/沒有可核對/);
assert.match(ctx.studentAbsenceSummary_(iso,[fake('a','A',{})]),/未列缺課/);
assert.match(ctx.studentAbsenceSummary_(iso,[fake('a','A',null)]),/未記錄可核對的出勤/);
assert.match(ctx.studentAbsenceSummary_(iso,Array(500).fill(entries[0])),/達上限/);

ctx.Utilities={formatDate:(_,__,fmt)=>fmt==='u'?'6':iso};
ctx.fsList_=key=>key==='classes'?[{_id:'a',teacherId:'staff1',name:'合成數學'}]:[];
ctx.resolveScheduleSet_=()=>({name:'合成課表',classDays:{a:['六']}});
let reads=0, pushes=[], logs=[];
ctx.fsEntriesByDate_=date=>{assert.equal(date,iso);reads++;return entries;};
ctx.Logger={log:s=>logs.push(s)};
ctx.environmentSummary_=()=> '清潔回報合成';
ctx.homeworkFollowupSummary_=()=> '作業回報合成';
ctx.contactSummary_=()=> '電訪回報合成';
ctx.taskOverdueSummary_=()=> '';
ctx.prop_=key=>key==='LINE_TARGET'?'synthetic-recipient':'synthetic';
ctx.UrlFetchApp={fetch(_,opt){pushes.push(JSON.parse(opt.payload));return {getResponseCode:()=>200}}};
ctx.dailyCheckCore_();
assert.equal(reads,1,'日誌填寫和缺課共用同一次查詢');
assert.equal(pushes.length,1,'同一次 LINE 推播');
assert.equal(pushes[0].to,'synthetic-recipient');
assert.equal(pushes[0].messages.length,1);
const report=pushes[0].messages[0].text;
assert.match(report,/合成病假/);
assert.match(report,/加課/);
assert.doesNotMatch(report,/合成病假（病假）|合成事假（事假）|合成舊制（曠課）/);
assert.match(report,/1 個班級都已完成日誌/);
assert.match(report,/清潔回報合成/);
assert.match(report,/電訪回報合成/);
assert.doesNotMatch(logs.join('\n'),/合成病假/);

entries = [fake('b','合成加課',Object.fromEntries(Array.from({length:400},(_,i)=>['合成長名單'+i,'leave'])))];
ctx.resolveScheduleSet_=()=>({name:'合成課表',classDays:{}});
ctx.dailyCheckCore_();
assert.equal(reads,2);
assert.equal(pushes.length,2);
assert.ok(pushes[1].messages.length>1 && pushes[1].messages.length<=5);
assert.ok(pushes[1].messages.every(m=>m.text.length<=4900));
assert.match(pushes[1].messages.map(m=>m.text).join('\n'),/合成長名單399/);
assert.match(pushes[1].messages.map(m=>m.text).join('\n'),/作業回報合成/);

ctx.fsEntriesByDate_=()=>{throw new Error('synthetic read failure')};
ctx.dailyCheckCore_();
assert.match(pushes.at(-1).messages[0].text,/今日學生缺課：無法讀取/);
assert.match(pushes.at(-1).messages[0].text,/電訪回報合成/);
ctx.resolveScheduleSet_=()=>({name:'合成課表',classDays:{a:['六']}});
assert.throws(()=>ctx.dailyCheckCore_(),/synthetic read failure/);
console.log('student-absence-daily-report.test OK');
