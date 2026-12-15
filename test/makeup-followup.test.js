const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  const t=await launch({viewport:{width:390,height:850}}),{page}=t;
  try{
    await page.clock.setFixedTime(new Date('2026-12-12T10:00:00Z'));
    await t.setupAdmin();await t.addTeacher('合成老師甲','makeup_a');await t.addTeacher('合成老師乙','makeup_b');
    await t.seed(()=>{
      window.__store.classes={
        own:{name:'巫老師',teacherId:'makeup_a',students:['缺席甲','病假乙','事假丙','遲到丁']},
        other:{name:'合成其他班',teacherId:'makeup_b',students:['其他班學生']}
      };
      window.__store.entries={
        past1:{classId:'own',teacherId:'makeup_a',date:'2026-12-11',students:['缺席甲','病假乙','事假丙','遲到丁'],
          attendance:{缺席甲:false,病假乙:'sick',事假丙:'leave',遲到丁:'late'}},
        prelaunch:{classId:'own',teacherId:'makeup_a',date:'2026-12-09',students:['上線前缺席'],attendance:{上線前缺席:'absent'}},
        past2:{classId:'own',teacherId:'makeup_a',date:'2026-12-10',students:['缺席甲'],attendance:{缺席甲:'absent'}},
        future:{classId:'own',teacherId:'makeup_a',date:'2026-12-13',students:['未來學生'],attendance:{未來學生:'absent'}},
        other:{classId:'other',teacherId:'makeup_b',date:'2026-12-11',students:['其他班學生'],attendance:{其他班學生:'absent'}}
      };
    });
    await t.logout();await t.login('makeup_a','teach123');
    await page.locator('#teacherStudentDashboardTab').click();
    const root=page.locator('#teacherStudentDashboard');
    const rows=root.locator('.sd-groups .sd-task');
    const rowAt=(name,date)=>rows.filter({has:page.getByText(name,{exact:true})}).filter({hasText:'原缺課日 '+date});
    const pending=()=>rowAt('缺席甲','2026-12-11');
    const refresh=()=>root.getByRole('button',{name:'重新整理'}).click();
    await root.getByText('補課登記尚未啟用。',{exact:true}).waitFor();
    await t.seed(()=>{window.__store.scheduleConfig={makeupTracking:{startOn:'2026-12-10'}};});
    await refresh();
    await root.getByRole('heading',{name:'缺席補課（4）'}).waitFor();
    for(const name of ['其他班學生','遲到丁','未來學生','上線前缺席'])assert.equal(await root.getByText(name,{exact:true}).count(),0);
    await pending().getByText('登記補課日期',{exact:true}).click();
    assert.deepEqual(await pending().locator('input').evaluateAll(inputs=>inputs.map(x=>x.type)),['date']);
    const save=()=>pending().getByRole('button',{name:'儲存補課日期'});
    assert.equal(await save().isEnabled(),false);
    await pending().getByLabel('補課日期',{exact:true}).fill('2026-12-10');
    assert.equal(await save().isEnabled(),false);
    await pending().getByLabel('補課日期',{exact:true}).fill('2026-12-15');
    await save().click();
    await root.getByRole('heading',{name:'缺席補課（3）'}).waitFor();
    await rowAt('缺席甲','2026-12-10').waitFor();
    const history=root.locator('.sd-makeup-history');
    await history.getByText('補課日期｜2026-12-15',{exact:true}).waitFor();
    let data=await t.store();
    const [id]=Object.keys(data['classes/own/makeupFollowups']);
    assert.equal(data['classes/own/makeupFollowups'][id].status,'registered');
    assert.equal(data['classes/own/makeupFollowups'][id].makeupDate,'2026-12-15');
    assert.equal(Object.hasOwn(data['classes/own/makeupFollowups'][id],'makeupTime'),false);
    assert.equal(data.entries.past1.attendance.缺席甲,false);
    assert.equal(Object.keys(data).some(x=>x.endsWith('/evidence')),false);
    await refresh();
    await root.getByRole('heading',{name:'缺席補課（3）'}).waitFor();
    await root.getByText('已登記補課日期（1）',{exact:true}).click();
    await history.getByText('更改補課日期',{exact:true}).click();
    await history.getByLabel('補課日期',{exact:true}).fill('2026-12-16');
    await history.getByRole('button',{name:'儲存補課日期'}).click();
    await history.getByText('補課日期｜2026-12-16',{exact:true}).waitFor();
    data=await t.store();
    assert.deepEqual(Object.keys(data['classes/own/makeupFollowups']),[id]);
    assert.equal(data['classes/own/makeupFollowups'][id].makeupDate,'2026-12-16');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=390));
    await page.setViewportSize({width:1280,height:900});
    // A concurrent attendance correction must prevent saving the stale task.
    await rowAt('病假乙','2026-12-11').getByText('登記補課日期',{exact:true}).click();
    await rowAt('病假乙','2026-12-11').getByLabel('補課日期',{exact:true}).fill('2026-12-14');
    await t.seed(()=>{window.__store.entries.past1.attendance.病假乙='present';});
    await rowAt('病假乙','2026-12-11').getByRole('button',{name:'儲存補課日期'}).click();
    await rowAt('病假乙','2026-12-11').getByText('出勤或補課日期已變更，請重新整理。',{exact:true}).waitFor();
    assert.deepEqual(Object.keys((await t.store())['classes/own/makeupFollowups']),[id]);
    await refresh();
    await root.getByRole('heading',{name:'缺席補課（2）'}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=1280));
    await page.getByRole('button',{name:/填寫日誌/}).click();
    await page.selectOption('#journalClassSelect','own');
    await page.fill('#fDate','2026-12-12');
    const chip=page.locator('#attendanceGrid .att-chip').filter({hasText:'事假丙'});
    await chip.getByRole('combobox').selectOption('late');await page.locator('#makeupJournalHint').waitFor({state:'hidden'});
    await chip.getByRole('combobox').selectOption('sick');await page.locator('#makeupJournalHint').waitFor();
    await page.getByRole('button',{name:/儲存日誌至雲端/}).click();
    await page.locator('#toast').filter({hasText:'已儲存至雲端'}).waitFor();
    await page.locator('#teacherStudentDashboardTab').click();
    await root.getByRole('heading',{name:'缺席補課（3）'}).waitFor();
    await rowAt('事假丙','2026-12-12').waitFor();
    await page.clock.setFixedTime(new Date('2026-12-13T10:00:00Z'));
    await refresh();
    await root.getByRole('heading',{name:'缺席補課（4）'}).waitFor();
    await rowAt('缺席甲','2026-12-10').waitFor();
    assert.equal(await root.getByText('上線前缺席',{exact:true}).count(),0);
    assert.equal(t.errors.length,0);
    t.log('test OK: fixed launch, missed lessons, date only and editable, stale correction, no source mutation; 390/1280');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exit(1)});
