// 新假單通知與請假同步：只通知一次、不含假別與原因、群組不傳、內容沒變不重寫（不連網路）
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../gas/Code.gs'),'utf8');
const enc=v=>typeof v==='string'?{stringValue:v}:{integerValue:String(v)};
const row=(id,owner,name,date,status,more={})=>({document:{name:'projects/x/databases/(default)/documents/leaveRequests/'+id,
  fields:Object.fromEntries(Object.entries({owner,employeeLabel:name,date,status,scope:'production',type:'menstrual',reason:'不應外傳的原因',start:'',end:'',createdAt:'t1',...more}).map(([k,v])=>[k,enc(v)]))}});
const values=new Map(),pushes=[],writes=[],notices=[];
let rows=[],target='U'+'a'.repeat(32),fail=false;
const ctx=vm.createContext({Logger:{log(){}},LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
  Utilities:{formatDate:()=>'2027-01-07',base64Encode:x=>x,computeDigest:(_,s)=>s,DigestAlgorithm:{},Charset:{}},
  PropertiesService:{getScriptProperties:()=>({getProperty:k=>values.get(k)??null,setProperty:(k,v)=>values.set(k,v),deleteProperty:k=>values.delete(k)})}});
vm.runInContext(source,ctx);
ctx.prop_=()=>target;ctx.linePush_=text=>pushes.push(text);ctx.notifyFailure_=(s,b)=>{notices.push(s+b);return true;};
ctx.fsFetch_=(url,opt)=>{
  if(fail)throw Error('synthetic outage');
  if(url.includes('bhcs-leave')&&url.endsWith(':runQuery')){
    const q=JSON.parse(opt.payload).structuredQuery;
    assert.equal(q.where.compositeFilter.filters[0].fieldFilter.value.stringValue,'production');
    return rows;
  }
  if(url.includes('bhcs-leave/')&&url.includes('leaveMembers'))return {documents:[{name:'a/leave_1',fields:{journalUserId:enc('t_a')}},{name:'a/mgr',fields:{role:enc('manager')}}]};
  assert.match(url,/projects\/bhcs-system\/.*scheduleConfig\/staffLeave$/,'writes only the journal project');
  assert.equal(opt.method,'patch');writes.push(ctx.decodeFields_(JSON.parse(opt.payload).fields));return {};
};
rows=[{},row('p1','leave_1','合成甲','2027-01-12','pending',{deputy:'合成乙'}),row('p2','leave_1','合成甲','2027-01-11','pending',{deputy:'合成乙'}),
  row('ok','leave_1','合成甲','2027-01-08','applied'),row('part','leave_2','合成丙','2027-01-08','approved',{start:'13:00',end:'15:00'}),
  row('no','leave_2','合成丙','2027-01-09','rejected'),row('gone','leave_2','合成丙','2027-01-10','withdrawn')];
ctx.leaveSync();
assert.deepEqual(pushes,['📝 有新的請假申請\n　合成甲：1/11 整天、1/12 整天（代理：合成乙）\n點開審核（用主管的 Google 帳號登入）：\nhttps://yenyu-bot.github.io/bhcs-payroll/leave-review.html?openExternalBrowser=1']);
assert.deepEqual(JSON.parse(JSON.stringify(writes[0].items)),[{date:'2027-01-08',teacherId:'',name:'合成丙',start:'13:00',end:'15:00',deputy:''},{date:'2027-01-08',teacherId:'t_a',name:'合成甲',start:'',end:'',deputy:''}]);
assert.doesNotMatch(JSON.stringify(writes)+pushes,/menstrual|不應外傳/);
ctx.leaveSync();
assert.equal(pushes.length,1,'the same request is announced once');assert.equal(writes.length,1,'unchanged data is not rewritten');
// 核准後同步，不再通知；新的一張才通知
rows=[row('p1','leave_1','合成甲','2027-01-12','approved'),row('p3','leave_2','合成丙','2027-01-20','pending')];
ctx.leaveSync();
assert.equal(pushes.length,2);assert.match(pushes[1],/合成丙：1\/20 整天/);assert.doesNotMatch(pushes[1],/合成甲/);
assert.equal(writes.length,2);assert.equal(writes[1].items[0].date,'2027-01-12');
// 對象是群組：不傳，當成失敗通知，下次仍會再試
target='C'+'b'.repeat(32);rows.push(row('p4','leave_1','合成甲','2027-01-25','pending'));
assert.throws(()=>ctx.leaveSync(),/不是一對一/);assert.equal(pushes.length,2);assert.equal(notices.length,1);
assert.throws(()=>ctx.leaveSync());assert.equal(notices.length,1,'one alert a day');
target='U'+'a'.repeat(32);ctx.leaveSync();assert.match(pushes[2],/合成甲：1\/25/);
// 讀取失敗不會清掉已同步的資料
fail=true;const before=writes.length;assert.throws(()=>ctx.leaveSync(),/synthetic outage/);assert.equal(writes.length,before);
// 打掃：整天假不計入，部分時段照算
ctx.fsList_=()=>[{_id:'staffLeave',items:[{date:'2027-01-08',teacherId:'t_a',start:''},{date:'2027-01-08',teacherId:'t_b',start:'13:00'}]}];
assert.equal(ctx.environmentWorkday_('2027-01-08',ctx.environmentOffDays_(),'t_a'),false);
assert.equal(ctx.environmentWorkday_('2027-01-08',ctx.environmentOffDays_(),'t_b'),true);
console.log('• test OK: new leave requests are announced once and approved leave syncs without type or reason');
