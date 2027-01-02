// 晚報的交辦逾期：和網站的期別算法一致，每月任務、張數不足、退件、漏交期別都要列出（不連 Firebase、LINE）
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
(async()=>{
  const m=await import('../js/task-repeat.mjs');
  const ctx=vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../gas/Code.gs'),'utf8'),ctx);
  const {HOLIDAYS}=await import('../js/off-days.mjs');
  assert.deepEqual(Array.from(ctx.ENVIRONMENT_HOLIDAYS),Object.keys(HOLIDAYS),'website and nightly report share one holiday list');
  // 逐日比對兩邊的期別、截止日與逾期期別
  const rules=[{repeat:'weekly',dueDay:3},{repeat:'weekly'},{repeat:'monthly',dueDay:10},{repeat:'monthly',dueDay:null},{repeat:'quarterly'},
    {repeat:'semester',dueDates:{S1:'01-10',S2:'02-24'}},{repeat:'semester'},{repeat:'yearly',dueDates:{Y:'02-29'}},{repeat:'yearly',dueDates:{Y:'01-31'}}];
  for(let i=0;i<800;i++){
    const day=new Date(Date.UTC(2026,11,1)+i*86400000).toISOString().slice(0,10), now=Date.parse(day+'T04:00:00Z');
    for(const rule of rules){
      const period=m.taskPeriod(rule,now), task={...rule,startPeriod:m.taskPeriod(rule,Date.parse('2026-12-01T04:00:00Z'))};
      assert.equal(ctx.taskPeriodOfDay_(rule.repeat,day),period,day+JSON.stringify(rule));
      assert.equal(ctx.taskPeriodDue_(rule,period),m.periodDueDate(rule,period),day+JSON.stringify(rule));
      assert.deepEqual(Array.from(ctx.taskOverduePeriods_(task,day,[])),m.overduePeriods(task,[],now),day+JSON.stringify(rule));
    }
  }
  const teachers=[{userId:'a',name:'合成甲'},{userId:'b',name:'合成乙'}];
  const rows={};ctx.fsList_=key=>rows[key]||[];
  const report=iso=>ctx.taskOverdueSummary_(iso,teachers);
  assert.equal(report('2027-01-20'),'','nothing overdue');
  const target=(teacherId,classId)=>({teacherId,classId,className:'合成'+classId,teacherName:'舊名字'});
  rows.tasks=[
    {_id:'m',title:'講義考卷檢查',status:'open',repeat:'monthly',dueDay:10,startPeriod:'2026-12',dueDate:'',minPhotos:2,targets:[target('a','c1'),target('b','c2')]},
    {_id:'once',title:'一次抽查',status:'open',dueDate:'2027-01-15',minPhotos:3,targets:[target('a','c1'),target('b','c2')]},
    {_id:'end',title:'已結束',status:'closed',dueDate:'2027-01-01',assignees:['a']},
    {_id:'r',title:'盤點耗材',status:'open',proof:'text',repeat:'monthly',dueDay:5,startPeriod:'2026-12',dueDate:'',assignees:['a','admin']}
  ];
  const sub=(taskId,teacherId,classId,n,more={})=>({taskId,teacherId,classId,photos:Array(n).fill({}),status:'submitted',...more});
  rows.taskSubs=[sub('m','a','c1',2,{period:'2026-12'}),sub('m','b','c2',2,{period:'2026-12'}),sub('m','a','c1',1,{period:'2027-01'}),
    sub('once','a','c1',1),sub('once','b','c2',3,{status:'rejected'}),sub('r','a','',0,{period:'2026-12'}),sub('r','a','',0,{period:'2027-01',status:'rejected'})];
  rows.learningAssignments=[{title:'逾期文字交辦',teacherId:'b',status:'assigned',dueDate:'2027-01-12'},{title:'等延期',teacherId:'a',status:'returned',dueDate:'2027-01-11',extension:'asked'},
    {title:'已送出',teacherId:'a',status:'submitted',dueDate:'2027-01-01'},{title:'沒期限',teacherId:'a',status:'assigned',dueDate:''},{title:'今天到期',teacherId:'a',status:'assigned',dueDate:'2027-01-20'}];
  const text=report('2027-01-20');
  assert.match(text,/📋 交辦逾期（2 件）\n　「等延期」（截止 2027-01-11）合成甲，已申請延期\n　「逾期文字交辦」（截止 2027-01-12）合成乙/);
  assert.match(text,/有 1 件交辦申請延期/);
  assert.match(text,/「講義考卷檢查」（截止 2027-01-10）未交齊 2 個：合成甲·合成c1、合成乙·合成c2/,'too few photos still counts as missing');
  assert.doesNotMatch(text,/截止 2026-12-10/);
  assert.match(text,/「一次抽查」（截止 2027-01-15）未交齊 2 個/,'short and returned submissions are not complete');
  assert.match(text,/🔁 定期工作逾期（2 件）\n　「盤點耗材」1 月：合成甲、主任\n　「盤點耗材」12 月：主任/);
  assert.doesNotMatch(text,/已結束|已送出|沒期限|今天到期/);
  assert.match(report('2027-02-20'),/截止 2027-02-10[\s\S]*截止 2027-01-10/,'missed months stay in the report');
  // 每位學生各一格：交齊、沒交齊、補查日已過、後來才加入的班
  rows.tasks=[{_id:'s',title:'每月講義檢查',status:'open',proof:'students',repeat:'monthly',dueDay:10,startPeriod:'2026-12',dueDate:'',minPhotos:1,
    targets:[target('a','c1'),target('b','c2'),{...target('b','c3'),since:'2027-01'},target('a','c4')]}];
  const list=(teacherId,classId,period,complete,checks)=>sub('s',teacherId,classId,complete?1:0,{period,complete,checks,roster:checks.map(c=>c.student)});
  const ok={student:'合成生甲',photos:['p']}, late={student:'合成生乙',photos:[],reason:'沒帶',recheck:'2027-01-15'};
  rows.taskSubs=[...['2026-12','2027-01'].flatMap(p=>[list('a','c1',p,true,[ok]),list('b','c2',p,p==='2026-12',[ok])]),list('a','c4','2026-12',true,[ok]),list('a','c4','2027-01',true,[ok,late])];
  assert.match(report('2027-01-20'),/作業抽查逾期未交齊（1 件）\n　「每月講義檢查」（截止 2027-01-10）未交齊 3 個：合成乙·合成c2、合成乙·合成c3、合成甲·合成c4/);
  assert.match(report('2027-01-15'),/未交齊 2 個：合成乙·合成c2、合成乙·合成c3/,'the recheck day itself is not late');
  rows.learningAssignments=Array.from({length:20},(_,i)=>({title:'第'+i,teacherId:'a',status:'assigned',dueDate:'2027-01-01'}));
  assert.match(report('2027-01-20'),/交辦逾期（20 件）[\s\S]*另有 5 件/);
  console.log('• test OK: nightly overdue report matches website periods');
})().catch(e=>{console.error(e);process.exitCode=1;});
