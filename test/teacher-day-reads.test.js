const assert=require('node:assert/strict');
const {launch}=require('./helpers');

async function run(width) {
  const t=await launch({viewport:{width,height:844}}),{page}=t;
  try {
    page.setDefaultTimeout(6000);
    await page.clock.setFixedTime(new Date('2026-12-15T04:00:00Z'));
    await t.setupAdmin();
    await t.addTeacher('合成老師','owner');
    await t.addTeacher('未分班老師','nobody');
    await t.logout();
    await t.seed(()=>{
      window.__journalQueries=[];
      const S=window.__store;
      const own=name=>({name,students:['合成甲'],teacherId:'owner'});
      S.classes={
        a:own('本人班'), b:{...own('共授班'),teacherId:'other',members:[{teacherId:'owner',type:'co'}],memberIds:['owner']},
        c:own('舊日期班'), d:own('重複班'), e:own('非當日班'), f:{...own('外班'),teacherId:'other'}
      };
      S.scheduleSets={base:{name:'常態',classDays:{a:['二'],b:['二'],c:['二'],d:['二'],e:['三'],f:['二']}}};
      const row=classId=>({classId,className:S.classes[classId].name,teacherId:S.classes[classId].teacherId,teacherName:'合成教師',
        date:'2026-12-15',students:['合成甲'],attendance:{合成甲:'present'},savedAt:500});
      S.entries=Object.fromEntries(Array.from({length:120},(_,i)=>['old'+i,{...row('a'),date:'2026-01-15',savedAt:i}]));
      S.entries.old0.todayProgress='年初的完整紀錄';
      Object.assign(S.entries,{
        own:row('a'),shared:{...row('b'),notes:'共授原稿'},alsoMine:{...row('b'),date:'2026-11-08',teacherId:'owner'},
        legacy:{...row('c'),date:'12/15'},dup1:row('d'),dup2:row('d'),external:row('f')
      });
    });
    const today=page.locator('#teacherTodayClasses');
    const status=(name,label)=>today.locator('.teacher-today-class',{hasText:name}).getByText(label,{exact:true}).waitFor();
    const todayReady=async()=>{
      await status('本人班','已填');await status('共授班','已填');
      await status('舊日期班','待確認');await status('重複班','待確認');
      assert.equal(await today.locator('.teacher-today-class').count(),4);
    };
    const queries=async(label,n,docs)=>{
      const log=await page.evaluate(()=>window.__journalQueries.splice(0));
      const count=log.reduce((sum,item)=>sum+item.count,0);
      assert.deepEqual([log.length,count],[n,docs],label+' '+JSON.stringify(log));
      t.log(width+' '+label+' entries queries/docs: '+n+'/'+docs);
      return log;
    };
    const nav=page.locator('#teacherQuickNav');
    const open=async name=>{await t.revealTeacherMore();await nav.getByRole('button',{name}).click();};
    await t.login('owner','teach123');
    await todayReady();
    const first=await queries('login',4,5);
    assert.deepEqual(first.map(q=>q.clauses[0].value).sort(),['a','b','c','d']);
    for(const q of first){
      assert.deepEqual(q.clauses.map(c=>[c.field,c.op]),[['classId','=='],['date','in']]);
      assert.deepEqual(q.clauses[1].value,['2026-12-15','12/15','1215']);
    }
    await page.evaluate(()=>window.teacherRefresh());
    await todayReady();await queries('refresh',4,5);
    await today.getByRole('button',{name:/共授班/}).click();
    assert.equal(await page.locator('#fNotes').inputValue(),'共授原稿');
    await page.locator('#teacherClassroomDuty').getByRole('checkbox',{name:'合成甲',exact:true}).check();
    await page.locator('#fNotes').fill('共授已修改');
    await page.locator('#journalSaveButton').click();
    await page.getByText(/已儲存至雲端/).waitFor();
    await todayReady();await queries('save',1,1);
    assert.equal((await t.store()).entries.shared.teacherId,'other');
    await today.getByRole('button',{name:/重複班/}).click();
    const cards=page.locator('#historyList .entry-card');
    await cards.first().waitFor();
    assert.equal(await cards.count(),126,'combined history de-duplicated by document ID');
    await queries('history',2,127);
    await open(/填寫日誌/);
    await today.getByRole('button',{name:/舊日期班/}).click();
    await cards.filter({hasText:'年份未記錄'}).waitFor();
    await open(/報表/);
    await page.locator('#modeStudentBtn').click();
    await page.locator('#studentQuickPick').getByText('合成甲').click();
    await page.locator('#studentReportOutput').getByText('年初的完整紀錄',{exact:true}).waitFor();
    await queries('repeat and report',0,0);
    await page.locator('#modeClassBtn').click();
    await page.locator('#reportClassList input[value=a]').check();
    await page.locator('#reportStart').fill('2026-01-01');
    await page.locator('#reportEnd').fill('2026-01-31');
    await page.evaluate(()=>window.generateReport());
    await page.locator('#reportOutput.show').waitFor();
    await page.locator('#modeStudentBtn').click();
    await page.locator('#studentReportStart').fill('2026-01-01');
    await page.locator('#studentReportEnd').fill('2026-01-31');
    await t.seed(()=>{window.__store.entries.old0.todayProgress='更新後的年初紀錄';});
    await page.evaluate(()=>window.teacherRefresh());
    await page.locator('#studentReportOutput').getByText('更新後的年初紀錄',{exact:true}).waitFor();
    assert.equal(await page.locator('#studentReportStart').inputValue(),'2026-01-01');
    assert.equal(await page.locator('#studentReportEnd').inputValue(),'2026-01-31');
    assert.ok(await page.locator('#reportClassList input[value=a]').isChecked());
    assert.equal(await page.locator('#reportStart').inputValue(),'2026-01-01');
    assert.equal(await page.locator('#reportEnd').inputValue(),'2026-01-31');
    assert.equal(await page.locator('#reportOutput.show').count(),1);
    await queries('report refresh',2,127);
    await open(/歷史記錄/);await cards.first().waitFor();
    await page.evaluate(()=>window.teacherRefresh());
    await cards.first().waitFor();assert.equal(await cards.count(),126);
    await queries('history refresh',2,127);
    await open(/填寫日誌/);await todayReady();
    await queries('today after history refresh',4,5);
    await page.clock.setFixedTime(new Date('2026-12-15T04:01:01Z'));
    await open(/填寫日誌/);await todayReady();
    await queries('today expired',4,5);
    await open(/報表/);await page.locator('#modeStudentBtn').waitFor();
    await queries('history expired',2,127);
    await open(/填寫日誌/);
    await t.seed(()=>{window.__mockDeniedServerCollection='entries';});
    await page.evaluate(()=>window.teacherRefresh());
    await status('本人班','待確認');
    assert.equal(await today.getByText('未填',{exact:true}).count(),0);
    assert.ok(await today.getByRole('button',{name:/本人班/}).isDisabled());
    await open(/歷史記錄/);
    await page.locator('#historyReadStatus').getByText(/無法取得完整日誌/).waitFor();
    assert.equal(await cards.count(),0);
    await open(/報表/);
    await page.locator('#reportReadStatus').getByText(/無法取得完整日誌/).waitFor();
    assert.ok(await page.locator('#teacherReportControls').isHidden());
    await t.seed(()=>{window.__mockDeniedServerCollection=null;});
    await page.getByRole('button',{name:'重新讀取日誌'}).click();
    await page.locator('#modeStudentBtn').waitFor();await queries('history retry',2,127);
    await open(/填寫日誌/);
    await today.getByRole('button',{name:'重新核對日誌'}).click();
    await todayReady();await queries('today retry',4,5);
    await page.clock.setFixedTime(new Date('2026-12-15T16:00:30Z'));
    await nav.getByRole('button',{name:/填寫日誌/}).click();
    await status('非當日班','未填');
    await queries('Taipei Wednesday',1,0);
    await t.logout();await t.login('nobody','teach123');
    await page.locator('#journalRosterNote').getByText(/尚未分配班級/).waitFor();
    assert.ok(await today.isHidden());
    await queries('no roster',0,0);
    assert.equal(await cards.count(),0);
    assert.equal(await page.locator('#studentReportOutput').textContent(),'');
    t.log(width+' teacher-day-reads.test OK (synthetic document reads, not billing)');
  } finally {await t.finish();}
}
(async()=>{await run(390);await run(1280);})().catch(e=>{console.error(e);process.exitCode=1;});
