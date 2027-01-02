// 老師統計頁的考核彙整、學生待辦的連續未達標提示，以及補課完成確認。全部是合成資料。
const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  const t=await launch({viewport:{width:390,height:850},timezoneId:'Asia/Taipei'}),{page}=t;
  try{
    await page.clock.setFixedTime(new Date('2026-12-22T02:00:00Z'));
    await t.setupAdmin();await t.addTeacher('合成老師甲','review_a');await t.addTeacher('合成老師乙','review_b');
    await t.seed(()=>{
      const s=window.__store;
      s.classes={own:{name:'合成一班',teacherId:'review_a',students:['學生甲','學生乙'],teacherStarts:[{teacherId:'review_a',date:'2026-09-01',count:3}]},
        other:{name:'合成二班',teacherId:'review_b',students:['學生丙']}};
      s.scheduleSets={set:{name:'合成課表',startDate:'',endDate:'',classDays:{own:['一'],other:['二']}}};
      s.entries={e1:{classId:'own',teacherId:'review_a',date:'2026-11-02',students:['學生甲','學生乙'],attendance:{學生甲:'present',學生乙:'present'}},
        e2:{classId:'own',teacherId:'review_a',date:'2026-12-21',students:['學生甲','學生乙'],attendance:{學生甲:'absent',學生乙:'present'}}};
      s.closures={off:{date:'2026-11-09',scope:'all',classIds:[],status:'approved',reason:'合成停課'}};
      s.learningAssignments={a1:{teacherId:'review_a',teacherName:'合成老師甲',kind:'other',title:'合成交辦',status:'assigned',dueDate:'2026-11-20',instructions:'x',createdAt:1}};
      for(const [week,date,score] of [['2026-12-07','2026-12-07',50],['2026-12-14','2026-12-14',60]]){
        const base={quizDate:date,revision:1,updatedBy:'review_a',updatedAt:1,target:80,absent:false,actionDate:'',actionTime:'',done:true};
        (s['classes/own/weeklyQuizzes']??={})[week]={week,date,title:'合成小考',roster:['學生甲','學生乙'],revision:1,updatedBy:'review_a',updatedAt:1};
        s['classes/own/weeklyQuizzes/'+week+'/results']={r0:{...base,position:0,student:'學生甲',score,action:'tutoring'},r1:{...base,position:1,student:'學生乙',score:90,action:'',done:false}};
      }
    });
    const refresh=()=>page.evaluate(()=>window.adminRefresh());
    await refresh();await page.waitForTimeout(600);
    await page.locator('[aria-controls="admin-tab-stats"]').evaluate(b=>b.click());
    const root=page.locator('#adminMonthlyReview');
    assert.equal(await root.getByLabel('彙整月份').inputValue(),'2026-11');
    await root.getByRole('button',{name:'產生彙整'}).click();
    const sheet=root.locator('.mr-sheet').filter({hasText:'合成老師甲'});
    await sheet.waitFor();
    const row=name=>sheet.locator('tbody tr').filter({hasText:name}).locator('td').allTextContents();
    // 11 月有 5 個週一，11/09 停課
    assert.deepEqual((await row('教室日誌')).slice(0,3),['教室日誌','4','1']);
    assert.match((await row('教室日誌'))[3],/11\/16 合成一班/);
    assert.ok(!(await row('教室日誌'))[3].includes('11/09'));
    assert.deepEqual((await row('每週小考')).slice(0,3),['每週小考','3','0']);
    assert.match((await row('交辦'))[3],/還沒完成：合成交辦（截止 11\/20）/);
    await sheet.getByText('合成一班：目前 2 人，接班時 3 人（2026-09-01）').waitFor();
    assert.equal(await root.locator('.mr-sheet').count(),2);
    await root.getByLabel('老師').selectOption('review_b');
    assert.equal(await root.locator('.mr-sheet').count(),1);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=390));
    await root.getByRole('button',{name:'查連續未達標的學生'}).click();
    await root.getByText(/合成一班　學生甲：連續 2 次（2026-12-07 到 2026-12-14），應電訪家長。合成老師甲/).waitFor();

    // 老師端：提示連續未達標，補課日到了可以確認完成
    await t.seed(()=>{window.__store.scheduleConfig={...(window.__store.scheduleConfig||{}),makeupTracking:{startOn:'2026-12-21'}};});
    // 新規則還沒發布時不顯示確認按鈕
    await page.evaluate(()=>{window.__mockDeniedDocs=['ruleFeatures'];});
    await t.logout();await t.login('review_a','teach123');
    const open=()=>page.locator('#teacherStudentDashboardTab').evaluate(b=>b.click());
    await open();
    const dash=page.locator('#teacherStudentDashboard');
    await dash.getByRole('heading',{name:'連續未達標（1）'}).waitFor();
    await dash.getByText('請電訪家長、安排加強輔導，並記在電訪表。').waitFor();
    const card=dash.locator('.sd-task').filter({hasText:'原缺課日 2026-12-21'});
    await card.getByText('登記補課日期',{exact:true}).click();
    await card.getByLabel('補課日期',{exact:true}).fill('2026-12-22');
    await card.getByRole('button',{name:'儲存補課日期'}).click();
    await dash.getByText('補課日期｜2026-12-22',{exact:true}).waitFor();
    await dash.getByRole('button',{name:'重新整理'}).click();
    await dash.getByText('已登記補課日期（1）',{exact:true}).waitFor();
    assert.equal(await dash.getByRole('button',{name:'確認 學生甲 已補課'}).count(),0);
    await page.evaluate(()=>{window.__mockDeniedDocs=[];});
    await dash.getByRole('button',{name:'重新整理'}).click();
    await dash.getByText('已登記補課日期（1）',{exact:true}).click();
    await dash.getByRole('button',{name:'確認 學生甲 已補課'}).click();
    await dash.getByText('學生甲的補課已完成。').waitFor();
    const saved=Object.values((await t.store())['classes/own/makeupFollowups']);
    assert.equal(saved.length,1);assert.equal(saved[0].status,'done');assert.equal(saved[0].makeupDate,'2026-12-22');
    await dash.getByRole('button',{name:'重新整理'}).click();
    await dash.getByRole('heading',{name:'缺席補課（0）'}).waitFor();
    assert.equal(await dash.getByText('已登記補課日期（1）').count(),0);
    assert.deepEqual(t.errors,[]);
    console.log('test OK: monthly review sheet, quiz streak prompts and makeup completion behind published rules');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exitCode=1;});
