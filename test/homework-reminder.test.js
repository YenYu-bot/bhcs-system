const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  const t=await launch({viewport:{width:390,height:844}}),{page}=t;
  try{
    await t.setupAdmin();await t.addTeacher('合成甲老師','rem_a');await t.addTeacher('合成乙老師','rem_b');
    await t.seed(()=>{
      const d='2026-12-10', now=Date.now(),S=window.__store;
      S.classes={
        classA:{name:'甲班',teacherId:'rem_a',members:[{teacherId:'rem_b',type:'co'}],memberIds:['rem_b'],students:['甲']},
        classB:{name:'乙班',teacherId:'rem_a',students:['乙']},
        classC:{name:'丙班',teacherId:'rem_b',students:['丙']},
        archived:{name:'已封存班',teacherId:'rem_b',students:['封存生'],archived:true}
      };
      S.homeworkFollowups={a:{classId:'classA',student:'甲',status:'pending',date:d,action:'copy',createdAt:now-100},
        b:{classId:'classB',student:'乙',status:'pending',date:d,action:'test',createdAt:now-100},
        c:{classId:'classC',student:'丙',status:'closed',date:d,action:'test',createdAt:now-100},
        hidden:{classId:'archived',student:'封存生',status:'pending',date:d,action:'copy',createdAt:now-100}};
    });
    await page.locator('#adminPage').getByRole('button',{name:'🔄 更新'}).click();
    await page.locator('#adminTab0').click();
    await page.locator('#adminTodo').getByRole('button',{name:'重新整理',exact:true}).click();
    const tile=page.locator('#adminTodo details[data-key=homework]');
    const send=tile.getByRole('button',{name:'合成甲老師｜提醒 2 筆'});
    await send.click();await tile.getByRole('button',{name:'取消',exact:true}).click();
    assert.equal((await t.store()).classes.classA.homeworkReminder,undefined);
    await send.click();await page.evaluate(()=>{window.__rejectMockTransaction=true;});
    await tile.getByRole('button',{name:'確認提醒 合成甲老師'}).click();
    await tile.getByText(/2 班無法確認/).waitFor();
    assert.equal((await t.store()).classes.classA.homeworkReminder,undefined);
    await page.evaluate(()=>{window.__rejectMockTransaction=false;});
    await send.click();await tile.getByRole('button',{name:'確認提醒 合成甲老師'}).click();
    await tile.getByText('已提醒 合成甲老師（2 班）。').waitFor();
    assert.ok(await tile.getByRole('button',{name:'合成甲老師｜剛提醒過'}).isDisabled());
    const data=await t.store();
    for(const id of ['classA','classB']){
      assert.equal(data.classes[id].homeworkReminder.teacherId,'rem_a');
      assert.deepEqual(Object.keys(data.classes[id].homeworkReminder).sort(),['at','teacherId']);
    }
    for(const id of ['classC','archived'])assert.equal(data.classes[id].homeworkReminder,undefined);
    assert.equal(data.homeworkFollowups.a.status,'pending');
    await t.seed(()=>{const S=window.__store;
      S.homeworkFollowups.later={classId:'classA',student:'新加入的待辦',status:'pending',date:'2026-12-11',action:'copy',createdAt:S.classes.classA.homeworkReminder.at+10};
    });
    await t.logout();await t.login('rem_b','teach123');
    const notice=page.locator('#teacherHomeworkNotice');
    await notice.waitFor({state:'hidden'});
    await page.locator('#teacherStudentDashboardTab').click();
    await page.locator('#teacherStudentDashboard').getByText('甲',{exact:true}).waitFor();
    assert.equal(await page.locator('#teacherStudentDashboard').getByText('主管提醒',{exact:true}).count(),0);
    await t.logout();await t.login('rem_a','teach123');
    await notice.getByText(/還有 2 筆/).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=390));
    await notice.getByRole('button',{name:'查看學生待辦'}).click();
    const list=page.locator('#teacherStudentDashboard');
    await list.getByText('新加入的待辦',{exact:true}).waitFor();
    assert.equal(await list.getByText('主管提醒',{exact:true}).count(),2);
    await t.seed(()=>{window.__store.homeworkFollowups.a.status='closed';window.__store.homeworkFollowups.b.status='voided';});
    await list.getByRole('button',{name:'重新整理'}).click();
    await notice.waitFor({state:'hidden'});
    await list.getByRole('heading',{name:'缺繳作業（1）',exact:true}).waitFor();
    assert.equal(await list.getByText('主管提醒',{exact:true}).count(),0);
    await page.setViewportSize({width:1280,height:900});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=1280));
    assert.equal(t.errors.length,0);
    console.log('homework-reminder.test OK');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exit(1);});
