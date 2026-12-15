const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  const {quizActions,quizWeek,quizProgress,quizRowError,quizExemption}=await import('../js/weekly-quiz.mjs');
  assert.deepEqual(quizActions(75,60),['worksheet','tutoring']);
  assert.deepEqual(quizActions(76,60),['tutoring']);
  assert.deepEqual(quizActions(74,59.99),['tutoring']);
  assert.deepEqual(quizActions(60,60),['']);
  assert.deepEqual(quizActions(60,0),['tutoring']);
  assert.deepEqual(quizActions(59,62),[]);
  assert.equal(quizWeek('2027-01-03'),'2026-12-28');
  assert.equal(quizWeek('2027-01-04'),'2027-01-04');
  assert.equal(quizWeek('2027-02-29'),'');
  assert.equal(quizExemption({name:'巫老師英文'}),'');
  assert.ok(quizExemption({name:' 劉老師 '}));
  assert.ok(quizExemption({name:'合成甲',subject:'社　會'}));
  assert.equal(quizProgress({header:{roster:['a']},rows:[{score:0}]}).state,'recorded');
  assert.equal(quizProgress({header:{roster:['a']},rows:[{score:null,absent:true}]}).state,'planned');
  assert.match(quizRowError({target:80,score:0,action:'tutoring',actionDate:'',done:false},'2099-01-01','2026-12-05'),/只能/);
  // A mismatch instantiates app.js twice and splits signed-in state with contacts / payroll bridge.
  const fs=require('node:fs'), root=require('node:path').join(__dirname,'..');
  const source=(p)=>fs.readFileSync(require('node:path').join(root,p),'utf8');
  const appVersion=/src="js\/app\.js\?v=([^"]+)"/.exec(source('index.html'))[1];
  for(const entry of ['js/contacts.js','js/payroll-roster.mjs']){
    assert.ok(source(entry).includes('app.js?v='+appVersion));
    assert.ok(source('index.html').includes(entry+'?v='+appVersion));
  }
  const t=await launch({viewport:{width:390,height:850}}),{page}=t;
  try {
    await page.clock.setFixedTime(new Date('2026-12-12T12:00:00Z'));
    await t.setupAdmin();await t.addTeacher('合成老師','quiz_teacher');await t.addTeacher('僅免排班老師','quiz_exempt_teacher');
    await t.seed(()=>{
      const teacherId='quiz_teacher';
      window.__store.classes={
        math:{teacherId,name:'合成數學班',students:['合成生甲','合成生乙','合成生丙','合成生丁']},
        other:{teacherId,name:'應安排班',students:['合成生甲']},
        closed:{teacherId,name:'停課班',students:['合成生甲']},
        wu:{teacherId,name:'巫老師',students:['合成生甲']},
        liu:{teacherId,name:'劉老師',students:['合成生甲']},
        hs:{teacherId:'quiz_exempt_teacher',name:'薛老師',students:['合成生甲']},
        named:{teacherId,name:'巫老師英文',students:['合成生甲']},
        cn:{teacherId,name:'合成國文班',students:['合成生甲']},
        ss:{teacherId,name:'合成社會班',students:['合成生甲']}
      };
      window.__store.scheduleSets={main:{name:'合成課表',classDays:{math:['五'],other:['五'],closed:['五']}}};
      window.__store.closures={one:{scope:'classes',classIds:['closed'],date:'2026-12-04',status:'approved'}};
    });
    await t.logout();await t.login('quiz_teacher','teach123');
    await page.locator('#journalClassSelect').selectOption('math');
    await page.locator('#fDate').fill('2026-12-04');
    await page.locator('#journalExamSection summary').click();
    await page.locator('#exmax_0').fill('50');
    await page.locator('#ex_0_0').fill('30');
    await page.locator('#openWeeklyQuiz').click();
    const teacher=page.locator('#teacherWeeklyQuiz');
    await teacher.getByRole('button',{name:'帶入日誌成績'}).click();
    const group=n=>teacher.getByRole('group',{name:'合成生'+n});
    const target=n=>group(n).getByRole('spinbutton',{name:'個人目標'});
    const score=n=>group(n).getByRole('spinbutton',{name:'小考得分'});
    const action=n=>group(n).getByRole('combobox',{name:'未達標處理'});
    assert.equal(await score('甲').inputValue(),'60');
    await teacher.getByRole('spinbutton',{name:'共用目標（可再逐人調整）'}).fill('75');
    await teacher.getByRole('button',{name:'帶入未設定的目標'}).click();
    await target('乙').fill('76');await score('乙').fill('60');
    await score('丙').fill('59');
    await group('丁').getByRole('checkbox',{name:/缺考/}).check();
    for(const n of ['乙','丙']) assert.equal(await action(n).getByRole('option',{name:'加發試卷練習'}).count(),0);
    assert.equal(await action('甲').getByRole('option',{name:'加發試卷練習'}).count(),1);
    const save=teacher.getByRole('button',{name:'儲存這一週'});
    await save.click();
    await teacher.getByText('合成生甲：請選擇輔導或加發試卷').waitFor();
    await action('甲').selectOption('worksheet');
    await action('乙').selectOption('tutoring');
    await action('丙').selectOption('tutoring');
    assert.equal(await group('甲').getByLabel(/輔導時間/).isVisible(),false);
    await group('乙').getByText('請先與家長確認輔導日期與時間，再安排學生到班。').waitFor();
    await save.click();
    await teacher.getByText('合成生乙：請填寫輔導日期與時間，並記得與家長確認').waitFor();
    await group('乙').getByLabel('輔導日期（必填）').fill('2026-12-04');
    await save.click();
    await teacher.getByText('合成生乙：請填寫輔導日期與時間，並記得與家長確認').waitFor();
    for (const [name,time] of [['乙','18:30'],['丙','19:00']]) {
      await group(name).getByLabel('輔導日期（必填）').fill('2026-12-04');
      await group(name).getByLabel('輔導時間（必填，台灣時間）').fill(time);
    }
    await save.click();
    await teacher.getByText('已完成小考登記',{exact:true}).waitFor();
    const results=(await t.store())['classes/math/weeklyQuizzes/2026-11-30/results'];
    assert.equal(results.r0.action,'worksheet');assert.equal(results.r1.action,'tutoring');assert.equal(results.r1.actionTime,'18:30');assert.equal(results.r3.score,null);
    await group('甲').getByRole('checkbox',{name:'輔導／練習已完成'}).check();
    await save.click();
    await page.waitForFunction(()=>window.__store['classes/math/weeklyQuizzes/2026-11-30/results'].r0.done);
    const confirm=n=>group(n).getByRole('checkbox',{name:'已與家長確認'});
    assert.equal(await group('乙').getByText('上傳輔導照片結案').count(),0);
    await confirm('乙').check();await save.click();
    await group('乙').getByText('上傳輔導照片結案').waitFor();
    await group('乙').getByLabel('輔導時間（必填，台灣時間）').fill('18:35');
    assert.equal(await confirm('乙').isChecked(),false);
    assert.equal(await confirm('乙').isEnabled(),false);
    await save.click();
    await group('乙').getByText('2026-12-04 18:35 · 待家長確認',{exact:true}).waitFor();
    await confirm('乙').check();await save.click();
    await group('乙').getByText('上傳輔導照片結案').click();
    const finish=group('乙').getByRole('button',{name:'上傳照片並結案'}), upload=group('乙').getByLabel('選擇輔導成果照片');
    assert.equal(await finish.isEnabled(),false);
    await upload.setInputFiles({name:'bad.png',mimeType:'image/png',buffer:Buffer.from('not an image')});
    await finish.click();await group('乙').getByText(/讀不到照片/).waitFor();
    assert.equal((await t.store())['classes/math/weeklyQuizzes/2026-11-30/results'].r1.done,false);
    const photo=await page.evaluate(()=>{const c=document.createElement('canvas');c.getContext('2d').fillRect(0,0,20,20);return c.toDataURL('image/png').split(',')[1];});
    await upload.setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(photo,'base64')});
    await finish.click();await group('乙').getByText('已完成輔導 · 已有照片').waitFor();
    const data=await t.store(), completed=data['classes/math/weeklyQuizzes/2026-11-30/results'].r1;
    assert.equal(completed.done,true);
    assert.equal(completed.image,undefined);
    assert.match(data['classes/math/weeklyQuizzes/2026-11-30/results/r1/evidence']['v'+completed.proofRevision].image,/^data:image\/jpeg/);
    await group('乙').getByRole('button',{name:'查看輔導照片'}).click();
    await group('乙').getByRole('img',{name:'輔導成果照片'}).waitFor();
    const weekDay=teacher.getByLabel('選擇週內任一天');
    await weekDay.fill('2026-12-08');
    await teacher.getByText(/已沿用前次個人目標/).waitFor();
    assert.equal(await target('乙').inputValue(),'76');
    assert.equal(await score('乙').inputValue(),'');
    await save.click();
    await teacher.getByText('已排日期，尚未登記成績',{exact:true}).waitFor();
    const listed=await teacher.getByLabel('班級',{exact:true}).locator('option').evaluateAll(nodes=>nodes.map(n=>n.value));
    assert.deepEqual([...listed].sort(),['','closed','math','named','other']);
    assert.equal(await teacher.getByText(/免排/).count(),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=390));
    await t.logout();await t.login('quiz_exempt_teacher','teach123');
    await t.revealTeacherMore(); await page.locator('#teacherQuizTab').click();
    await teacher.getByText('目前沒有需要安排每週小考的班級。').waitFor();
    assert.equal(await teacher.locator('select').count(),0);
    await t.logout();await t.login('admin','admin123');
    await page.locator('#adminPage .tab').getByText('每週小考').click();
    const admin=page.locator('#adminWeeklyQuiz');
    await admin.getByLabel('選擇週內任一天').fill('2026-12-04');
    await admin.getByText('應安排班｜尚未安排',{exact:true}).waitFor();
    await admin.getByText('停課班｜課表無上課（含停課）',{exact:true}).waitFor();
    await admin.getByText(/^巫老師英文｜/).waitFor();
    for(const name of ['巫老師','劉老師','薛老師','合成國文班','合成社會班'])
      assert.equal(await admin.getByText(new RegExp('^'+name+'｜')).count(),0);
    assert.equal(await admin.getByText(/免排/).count(),0);
    await admin.getByText(/合成數學班｜已完成小考登記.*待跟進 1 人/).click();
    await admin.getByText(/合成生甲.*加發試卷練習（已完成）/).waitFor();
    await admin.getByText(/合成生乙.*安排輔導 2026-12-04 18:35/).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=390));
    await page.setViewportSize({width:1280,height:800});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=1280));
    assert.equal(t.errors.length,0);
    t.log('test OK: 390/1280, weekly planning/results, thresholds, follow-up, dated class schedule and hidden exemptions');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exit(1)});
