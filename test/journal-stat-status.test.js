const assert = require('node:assert/strict');
const {launch} = require('./helpers');

(async()=>{
  const t=await launch({viewport:{width:Number(process.env.WIDTH||390),height:850}}), {page}=t;
  try {
    await page.clock.setFixedTime(new Date('2026-12-15T08:00:00Z'));
    await t.setupAdmin();
    await t.addTeacher('合成老師現名','stats_teacher_a');
    await t.addTeacher('另一位合成老師','stats_teacher_b');
    await t.seed(()=>{
      const A='stats_teacher_a', B='stats_teacher_b';
      window.__store.classes={
        mainClass:{teacherId:A,name:'國一社會',students:['甲','乙','丙','丁','戊']},
        otherClass:{teacherId:B,name:'國一社',students:['他班生']}
      };
      window.__store.entries={
        modern:{date:'2026-12-14',classId:'mainClass',className:'國一社',teacherId:A,teacherName:'合成老師舊名',students:['甲','乙','丙','丁','戊'],
          attendance:{甲:'leave',乙:'absent',丙:'late',丁:'sick',戊:'present'},homework:{甲:'missing',乙:'missing',丙:'partial',丁:'missing'}},
        old:{date:'2026-12-13',classId:'mainClass',className:'國一社會',teacherId:A,teacherName:'合成老師現名',students:['甲','乙'],attendance:{甲:false,乙:true},homework:{甲:false,乙:true}},
        other:{date:'2026-12-13',classId:'otherClass',className:'國一社',teacherId:B,teacherName:'另一位合成老師',students:['他班生'],attendance:{他班生:true},homework:{他班生:'good'}},
        noId:{date:'2026-12-12',className:'國一社',teacherId:A,teacherName:'合成老師現名',students:['舊資料生'],attendance:{舊資料生:true}}
      };
    });
    await t.logout();
    await t.login('admin','admin123');
    const num=(root,cls,label)=>page.locator(root+' .'+cls).filter({has:page.getByText(label,{exact:true})}).locator('.summary-num, .mini-stat-num').textContent();
    assert.equal(await num('#summaryGrid','summary-card','缺席（曠課）'),'2');
    assert.equal(await num('#summaryGrid','summary-card','未繳作業'),'2');
    assert.equal(await num('#summaryGrid','summary-card','請假（事假／病假）'),'2');
    const card=page.locator('#recentList .entry-card').filter({hasText:'2026-12-14'});
    for (const badge of ['曠課 1','事假 1','病假 1','遲到 1','未繳 1','作業部分未完成 1'])
      assert.equal(await card.getByText(badge,{exact:true}).count(),1,badge);
    await page.locator('[aria-controls="admin-tab-stats"]').click();
    assert.equal(await page.locator('#statsList .teacher-stat').count(),2);
    const stat=page.locator('#statsList .teacher-stat').filter({hasText:'合成老師現名'});
    assert.deepEqual(await stat.locator('.mini-stat-num').allTextContents(),['3','2','2','2']);
    await page.locator('[aria-controls="admin-tab-classreport"]').click();
    const select=page.locator('#classReportSelect');
    await select.selectOption('id:mainClass');
    await page.locator('#classReportStart').fill('2026-12-12');
    await page.locator('#classReportEnd').fill('2026-12-15');
    await page.locator('button[onclick="generateClassReport()"]').click();
    const report=page.locator('#classReportOutput');
    await report.getByText(/共 2 筆記錄/).waitFor();
    assert.match(await report.innerText(),/國一社會/);
    assert.doesNotMatch(await report.innerText(),/他班生|舊資料生/);
    await select.selectOption('id:otherClass');
    await page.locator('button[onclick="generateClassReport()"]').click();
    await report.getByText(/共 1 筆記錄/).waitFor();
    assert.match(await report.innerText(),/他班生/);
    assert.equal(await select.locator('option').filter({hasText:'舊紀錄未標班級'}).count(),1);
    assert.deepEqual(t.errors,[]);
    t.log('test OK: mixed boolean/status counts, leave and partial not mislabeled, class/teacher IDs and separate legacy report');
  } finally {await t.finish();}
})().catch(e=>{console.error(e);process.exitCode=1;});
