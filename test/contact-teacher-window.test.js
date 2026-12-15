const assert=require('node:assert/strict');
const fs=require('node:fs');
const {launch}=require('./helpers');

async function run(width,indexMissing=false) {
  const t=await launch({viewport:{width,height:850}}),{page}=t;
  const card=name=>page.locator('#ctTeacherList .card').filter({hasText:name});
  const status=page.locator('#ctTeacherSummary');
  const queryLog=()=>page.evaluate(()=>window.__contactQueries.splice(0));
  const selectMonth=async ym=>{
    await page.locator('#ctTeacherMonth').fill(ym);
    await page.locator('#ctTeacherMonth').dispatchEvent('change');
  };
  try {
    await page.clock.setFixedTime(new Date('2027-06-17T04:00:00Z'));
    await t.setupAdmin();await t.addTeacher('合成老師','contact_owner');await t.addTeacher('另一位合成老師','contact_other');await t.logout();
    await t.seed(()=>{
      window.__contactQueries=[];
      const S=window.__store;
      const student=(name,id)=>({name,phones:[],sourceClasses:['合成班'],active:true,teacherIds:[id],contactPairStarts:{[id]:'2026-11'}});
      S.ctStudents={
        a:student('合成甲','contact_owner'), b:student('合成乙','contact_owner'), c:student('別班丙','contact_other')
      };
      const row=(id,date,method,extra={})=>({studentId:id,teacherId:id==='c'?'contact_other':'contact_owner',
        teacherName:id==='c'?'另一位合成老師':'合成老師',date,method,content:date+'合成內容',...extra});
      S.contacts=Object.fromEntries(Array.from({length:70},(_,i)=>['old'+i,row('a','2026-08-10','noanswer')]));
      Object.assign(S.contacts,{
        nov:row('a','2026-11-15','phone'), dec:row('a','2026-12-15','phone'),
        flag:row('b','2026-08-20','phone',{flag:true}),
        june:row('b','2027-06-13','phone'),
        late:row('b','2027-06-15','phone',{creditPeriod:'2027-03',creditPolicy:1}),
        earlier:row('b','2027-05-15','noanswer'),
        april:row('a','2027-04-14','noanswer'),
        other:row('c','2027-06-14','phone')
      });
    });
    await page.evaluate(missing=>{window.__mockContactIndexMissing=missing;},indexMissing);
    await t.login('contact_owner','teach123');
    await page.locator('#teacherQuickNav').getByRole('button',{name:/電訪表/}).click();
    await card('合成甲').waitFor();
    assert.match(await status.innerText(),/1 \/ 2/);
    const baseline=await queryLog();
    if(indexMissing){
      assert.deepEqual(baseline.map(q=>q.count),[77]);
      assert.match(await card('合成甲').innerText(),/先補.*1 月份/);
      await selectMonth('2027-03');
      assert.match(await status.innerText(),/1 \/ 2/);
      assert.deepEqual(await queryLog(),[]);
      return;
    }
    assert.deepEqual(baseline.map(q=>q.count),[4,1]);
    assert.equal(baseline[0].clauses.find(c=>c.field==='date').value,'2027-04-11');
    assert.match(await card('合成甲').innerText(),/較早期別待核對/);
    assert.match(await card('合成乙').innerText(),/🚩/);
    assert.equal(await card('別班丙').count(),0);
    await page.locator('#ctFilterAll').click();
    assert.deepEqual(await queryLog(),[]);
    await card('合成甲').locator('[data-journal-click="ctToggleStudent"]').click();
    await card('合成甲').getByText('2026-08-10合成內容',{exact:true}).first().waitFor();
    assert.deepEqual((await queryLog()).map(q=>[q.clauses[1].field,q.count]),[['studentId',73]]);
    assert.match(await card('合成甲').innerText(),/先補.*1 月份/);
    await card('合成甲').locator('[data-journal-click="ctToggleStudent"]').click();
    await card('合成甲').getByRole('button',{name:/新增電訪/}).click();
    await page.fill('#ctfContent','合成跨期補登');
    await page.locator('#ctModal').getByRole('button',{name:/儲存/}).click();
    await page.locator('#ctModal').waitFor({state:'hidden'});
    assert.match(await t.toast(),/補做.*1 月份/);
    const saved=Object.values((await t.store()).contacts).find(c=>c.content==='合成跨期補登');
    assert.equal(saved.creditPeriod,'2027-01');
    const writes=await queryLog();
    assert.deepEqual(writes.map(q=>[q.clauses[1].field,q.count]),[['studentId',73]]);
    assert.match(await status.innerText(),/1 \/ 2/);
    await selectMonth('2027-03');
    await status.getByText('1',{exact:true}).waitFor();
    assert.match(await status.innerText(),/1 \/ 2/,'late June credit counted once in March');
    assert.deepEqual((await queryLog())[0]?.clauses.filter(c=>c.field==='date').map(c=>[c.op,c.value]),[['>=','2027-03-11'],['<','2027-04-11']]);
    await page.evaluate(()=>{window.__mockContactOlderUnavailable=true;});
    await page.fill('#ctExpFrom','2026-11-01');await page.fill('#ctExpTo','2026-12-31');
    await page.evaluate(()=>window.ctExportMine('csv'));
    assert.match(await t.toast(),/沒有產生報表/);
    await page.evaluate(()=>{window.__mockContactOlderUnavailable=false;});
    const result=page.waitForEvent('download');
    await page.locator('#tab-contacts').getByRole('button',{name:/CSV/}).click();
    const file=await result;
    const csv=fs.readFileSync(await file.path(),'utf8');
    assert.match(csv,/2026-11-15/);
    assert.match(csv,/2026-12-15/);
    assert.doesNotMatch(csv,/2027-06|別班丙/);
    await t.logout();await t.login('contact_other','teach123');
    await page.locator('#teacherQuickNav').getByRole('button',{name:/電訪表/}).click();
    await card('別班丙').waitFor();
    assert.equal(await card('合成甲').count(),0);
    assert.deepEqual(t.errors,[]);
    t.log('test OK: '+width+'px, same fixture 77→5 contact docs on cold open, scoped old history, credit preserved, no partial CSV, clean switch');
  } finally {await t.finish();}
}
(async()=>{for(const width of [390,1280])await run(width);await run(390,true);})().catch(e=>{console.error(e);process.exitCode=1;});
