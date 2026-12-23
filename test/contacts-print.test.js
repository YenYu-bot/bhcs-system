const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

(async () => {
  const read = name => fs.readFileSync(path.join(__dirname, '..', 'js', name), 'utf8');
  const source = read('contacts.js').replace(/^import .*;$/gm, '');
  const esc = read('app.js').match(/^function esc\(v\) \{[\s\S]*?^\}/m)[0];
  const filters = Object.fromEntries(['ctExpFrom','ctExpTo','ctRecFrom','ctRecTo','ctRecTeacher','ctRecSearch','ctRecFlagOnly']
    .map(id => [id, {value:id.endsWith('From')?'2026-11-01':id.endsWith('To')?'2026-11-30':'', checked:false}]));
  const blobs = [];
  let csv;
  const window = {open: () => true};
  const ctx = vm.createContext({
    window, todayISO:()=>'2026-11-30', document:{getElementById:id => filters[id]},
    currentUser:{id:'t1',name:'同名老師'},
    teachers:[{userId:'t1',name:'同名老師'},{userId:'t2',name:'同名老師'}],
    Blob, URL:{createObjectURL:blob => (blobs.push(blob),'blob:synthetic'),revokeObjectURL(){}},
    setTimeout(){}, downloadCSV:(_,rows) => {csv=rows;},
  });
  const run = code => vm.runInContext(code,ctx);
  run(esc+'\n'+source);
  run(`
    ctMineState().from=''; // Isolate the printable output against a complete warm teacher cache.
    ctStudents = [
      {_id:'s1',name:'同名學生',sourceClasses:['甲班'],phones:['0001']},
      {_id:'s2',name:'同名學生',sourceClasses:['乙班'],phones:['0002']},
    ];
    const entry = (studentId, date, content, rest={}) =>
      ({studentId,studentName:'同名學生', teacherId:'t1',teacherName:'同名老師',date,content,...rest});
    ctContacts = [
      entry('s1','2026-11-24','甲較晚'),
      entry('s2','2026-11-21','乙已處理<script>',{flag:true,flagResolvedAt:123}),
      entry('s1','2026-11-20','甲需關注',{flag:true}),
      entry('s1','2026-11-19','另一老師',{teacherId:'t2'}),
      entry('s1','2026-10-31','範圍之外'),
    ];
  `);
  async function verify(exportButton) {
    await window[exportButton]('print');
    const html = await blobs.at(-1).text();
    const groups = [...html.matchAll(/<h3>(.*?)<\/h3>\s*<table>(.*?)<\/table>/gs)];
    const groupA = groups.find(g => g[1].includes('甲班　0001') && g[2].includes('甲需關注'));
    const groupB = groups.find(g => g[1].includes('乙班　0002'));
    assert(groupA && groupB, '同名學生應保留個別班級、電話與表格');
    assert(groupA[2].includes('🚩 需主管關注：甲需關注'));
    assert(groupA[2].indexOf('甲需關注') < groupA[2].indexOf('甲較晚'));
    assert(!groupA[2].includes('乙已處理'));
    assert(groupB[2].includes('✓ 已處理：乙已處理&lt;script&gt;'));
    assert(!groupB[2].includes('🚩'));
    assert(!html.includes('範圍之外'));
    await window[exportButton]('csv');
    assert(csv.some(r => r[3]==='乙班' && r[4]==='0002' && r[10]==='已處理'));
    assert(!csv.some(r => r[7]==='範圍之外'));
    return html;
  }
  const admin = await verify('ctExportAdmin');
  assert.equal([...admin.matchAll(/<h2>👩‍🏫 同名老師<\/h2>/g)].length, 2, '同名老師的報表也要分開');
  run("ctContacts=ctContacts.filter(c=>c.teacherId==='t1')");
  await verify('ctExportMine');
  run("ctContacts=[entry('', '2026-11-20', '未知甲'), entry('', '2026-11-21', '未知乙')]");
  await window.ctExportMine('print');
  const missing = await blobs.at(-1).text();
  assert.equal([...missing.matchAll(/<h3>/g)].length,2,'沒有學生 ID 時不要以姓名合併');
  console.log('contacts-print test OK');
})().catch(e => {console.error(e);process.exitCode=1;});
