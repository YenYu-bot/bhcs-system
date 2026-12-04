const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname,'../js/beasts.js'),'utf8');
const shared = src.slice(src.indexOf('function logBase('),src.indexOf('// 通用交易：'));
const undo = src.slice(src.indexOf('window.undoLog ='),src.indexOf('// ── 全班目標 ──'));
const runUndo = new Function('cls','me','rows','denied',`
  const db=Symbol(), window={}, now=Date.now();
  const dayKey = (ts=now) => Math.floor(ts / 86400000);
  const weekKey=()=> 'wk', monthKey=()=> 'mo', realmFor=()=>1;
  const doc=(...p)=>p[0]===db?p.slice(1).join('/'):p[0]+'/reversal';
  const collection=(...p)=>p.join('/');
  const console={error(){}};
  const runTransaction=async (_,cb)=>{
    const pending=[];
    const stage=(k,p)=>{
      if(k===denied) throw Error('permission denied');
      pending.push([k,p]);
    };
    const outcome=await cb({
      get: async k=>{if(pending.length)throw Error('Firestore reads must precede writes'); return {exists:()=>Object.hasOwn(rows,k),data:()=>rows[k]};},
      update:(k,p)=>{if(!Object.hasOwn(rows,k))throw Error('missing update target');stage(k,p);},set:stage,
    });
    for(const [k,p] of pending) rows[k]={...rows[k],...p};
    return outcome;
  };
` + shared + undo + `
  return window.undoLog('synthetic','award',true);
`);
const user = {id:'teacher',name:'合成老師',isAdmin:false};
const classDoc = n => ({
  stats:{mo:{ptsIssued:n,stonesIssued:n,penaltyPts:n,byT:{teacher:{pts:n,awards:1,kids:{pupil:1},reasons:{'合成':1}}}}},
  formation:{weekKey:'wk',pts:n}, awarded:{weekKey:'wk',n:{pupil:1}}, issued:{weekKey:'wk',total:n},
});
function fixtures(change={}) {
  return {
    'beasts/synthetic':{pts:17,weekPts:7,stones:8,weekStones:5,nameKey:'pupil'},
    'beasts/synthetic/log/award':{classId:'A', className:'原班', type:'pts', delta:5, by:'teacher', byName:'合成老師',reason:'合成',ts:Date.now(),...change},
    'classes/A':{name:'原班',teacherId:'teacher'},'classes/B':{name:'目前班',teacherId:'teacher'},
    'beastClass/A':classDoc(5),'beastClass/B':classDoc(2),
  };
}
const rlog='beasts/synthetic/log/reversal';
(async()=>{
  for(const cls of [{_id:'B',name:'目前班'},{_id:'A',name:'改名後'},null]){
    const rows=fixtures(), other=structuredClone(rows['beastClass/B']);
    assert.equal(await runUndo(cls,user,rows),true);
    assert.equal(rows['beasts/synthetic'].pts,12);
    assert.equal(rows['beasts/synthetic'].weekPts,2);
    assert.equal(rows['beasts/synthetic/log/award'].undone,true);
    assert.deepEqual([rows[rlog].classId,rows[rlog].className,rows[rlog].delta],['A','原班',-5]);
    const a=rows['beastClass/A'];
    assert.equal(a.stats.mo.ptsIssued,0);
    assert.equal(a.formation.pts,0);
    assert.equal(a.awarded.n.pupil,0);
    assert.equal(a.stats.mo.byT.teacher.kids.pupil,0);
    assert.deepEqual(rows['beastClass/B'],other);
    const after=structuredClone(rows);
    await assert.rejects(runUndo(cls,user,rows),/已撤銷/);
    assert.deepEqual(rows,after);
  }
  for(const [event,stat,value] of [
    [{type:'stones',delta:0,stones:5},'stonesIssued',3],
    [{type:'penalty',delta:-5},'penaltyPts',22],
    [{type:'goal'},'ptsIssued',12],
  ]){
    const rows=fixtures(event), other=structuredClone(rows['beastClass/B']);
    assert(await runUndo({_id:'B'},user,rows));
    assert.equal(rows[rlog].classId,'A');
    assert.equal(rows['beastClass/A'].stats.mo[stat],0);
    assert.equal(rows['beasts/synthetic'][event.stones?'stones':'pts'],value);
    if(event.stones) assert.equal(rows['beastClass/A'].issued.total,0);
    assert.deepEqual(rows['beastClass/B'],other);
  }
  for(const [change,denied,expected] of [
    [{classId:''},null,/原紀錄沒有班級/],
    [{by:'other'},null,/只能撤銷自己的紀錄/],
    [{ts:Date.now()-86400000},null,/只能撤銷當天/],
    [{},'beastClass/A',/permission denied/],
  ]){
    const rows=fixtures(change), old=structuredClone(rows);
    await assert.rejects(runUndo({_id:'B'},user,rows,denied),expected);
    assert.deepEqual(rows,old);
  }
  // 缺失主文件或狀態文件：拒絕整筆交易，不得重建或更動任何紀錄。
  for(const [missing,isAdmin,event,expected] of [
    [['beastClass/A'],false,{},/原班級靈獸狀態不存在/],
    [['beastClass/A'],true,{},/原班級靈獸狀態不存在/],
    [['classes/A'],true,{},/原班級已不存在/],
    [['classes/A','beastClass/A'],true,{},/原班級已不存在/],
    [['beastClass/A'],false,{type:'stones',delta:0,stones:5},/原班級靈獸狀態不存在/],
    [['beastClass/A'],true,{type:'penalty',delta:-5},/原班級靈獸狀態不存在/],
    [['beastClass/A'],false,{type:'goal'},/原班級靈獸狀態不存在/],
  ]){
    const rows=fixtures(event);
    for(const k of missing) delete rows[k];
    const old=structuredClone(rows);
    await assert.rejects(runUndo({_id:'B'},{...user,isAdmin},rows),expected);
    assert.deepEqual(rows,old);
    for(const k of missing) assert.equal(Object.hasOwn(rows,k),false);
    assert.equal(Object.hasOwn(rows,rlog),false);
    assert.notEqual(rows['beasts/synthetic/log/award'].undone,true);
  }
  console.log('beasts-undo-class test OK');
})().catch(e=>{console.error(e);process.exitCode=1;});
