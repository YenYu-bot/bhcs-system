// 老師端報表列印快照：班級/學生共用 printArea 不得印到另一份；改條件/無資料不得印舊的。
const assert = require('node:assert/strict');
const {launch} = require('./helpers');

(async()=>{
  const width = Number(process.env.WIDTH||1280);
  const t = await launch({viewport:{width,height:900}}), {page} = t;
  try {
    await t.setupAdmin();
    await t.addTeacher('合成老師','print_teacher');
    await t.seed(()=>{
      window.__store.classes = {
        classA:{teacherId:'print_teacher',name:'合成班級A',students:['學生甲']},
        classB:{teacherId:'print_teacher',name:'合成班級B',students:['學生乙']}
      };
      window.__store.entries = {
        eA:{date:'2026-12-14',classId:'classA',className:'合成班級A',teacherId:'print_teacher',teacherName:'合成老師',students:['學生甲'],attendance:{學生甲:'present'},homework:{學生甲:'good'}},
        eB:{date:'2026-12-14',classId:'classB',className:'合成班級B',teacherId:'print_teacher',teacherName:'合成老師',students:['學生乙'],attendance:{學生乙:'present'},homework:{學生乙:'good'}}
      };
      window.__printed = [];
      window.print = () => {
        const pa = document.getElementById('printArea');
        window.__printed.push(pa ? pa.innerText : '');
      };
    });
    await t.logout();
    await t.login('print_teacher','teach123');
    await t.revealTeacherMore();
    await page.locator('button[onclick*="report"]').first().click().catch(()=>{});
    await page.evaluate(()=>{ document.querySelectorAll('[id^="tab-"]').forEach(el=>el.style.display='none'); document.getElementById('tab-report').style.display='block'; });

    const printed = () => page.evaluate(()=>window.__printed);
    // 班級 A 報表
    await page.evaluate(()=>{ window.switchReportMode('class'); window.renderReportClassList?.(); });
    await page.waitForTimeout(200);
    await page.locator('#reportClassList input[value="classA"]').check();
    await page.locator('button[onclick="generateReport()"]').click();
    await page.waitForTimeout(200);
    assert.match(await page.locator('#reportOutput').innerText(), /合成班級A/);
    // 學生乙報表（覆寫共用 printArea 的舊行為）
    await page.evaluate(()=>window.switchReportMode('student'));
    await page.fill('#studentSearchInput','學生乙');
    await page.locator('button[onclick="generateStudentReport()"]').first().click();
    await page.waitForTimeout(200);
    assert.match(await page.locator('#studentReportOutput').innerText(), /學生乙/);
    // 切回班級列印：只能印 A
    await page.evaluate(()=>window.switchReportMode('class'));
    await page.locator('button[onclick="printReport(\'reportOutput\')"]').click();
    await page.waitForTimeout(200);
    let p = await printed();
    assert.equal(p.length,1,'class print should print once');
    assert.match(p[0],/合成班級A/,'class print must contain class A');
    assert.doesNotMatch(p[0],/學生個人報表/,'class print must not be student report');
    // 切到學生列印：只能印學生乙
    await page.evaluate(()=>window.switchReportMode('student'));
    await page.locator('button[onclick="printReport(\'studentReportOutput\')"]').click();
    await page.waitForTimeout(200);
    p = await printed();
    assert.equal(p.length,2);
    assert.match(p[1],/學生乙/);
    // 改日期後舊預覽不可印
    await page.locator('#studentReportStart').fill('2026-12-01');
    await page.locator('button[onclick="printReport(\'studentReportOutput\')"]').click();
    await page.waitForTimeout(200);
    p = await printed();
    assert.equal(p.length,2,'stale student report must not print after date change');
    // 無資料後不可印舊的
    await page.fill('#studentSearchInput','不存在的學生');
    await page.locator('button[onclick="generateStudentReport()"]').first().click();
    await page.waitForTimeout(200);
    await page.locator('button[onclick="printReport(\'studentReportOutput\')"]').click();
    await page.waitForTimeout(200);
    p = await printed();
    assert.equal(p.length,2,'no-data report must not print old snapshot');
    // 班級改勾選後不可印舊的
    await page.evaluate(()=>window.switchReportMode('class'));
    await page.locator('#reportClassList input[value="classB"]').check();
    await page.locator('button[onclick="printReport(\'reportOutput\')"]').click();
    await page.waitForTimeout(200);
    p = await printed();
    assert.equal(p.length,2,'stale class report must not print after class change');
    assert.deepEqual(t.errors,[]);
    t.log(`test OK width=${width}: class/student print snapshots isolated, stale/no-data blocked`);
  } finally { await t.finish(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
