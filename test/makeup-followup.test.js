const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  const t=await launch({viewport:{width:390,height:850}}),{page}=t;
  try{
    await page.clock.setFixedTime(new Date('2026-12-08T10:00:00Z'));
    await t.setupAdmin();await t.addTeacher('合成老師甲','makeup_a');await t.addTeacher('合成老師乙','makeup_b');
    await t.seed(()=>{
      window.__store.classes={
        own:{name:'巫老師',teacherId:'makeup_a',students:['缺席甲','病假乙','事假丙','遲到丁']},
        other:{name:'合成其他班',teacherId:'makeup_b',students:['其他班學生']}
      };
      window.__store.entries={
        past1:{classId:'own',teacherId:'makeup_a',date:'2026-12-07',students:['缺席甲','病假乙','事假丙','遲到丁'],
          attendance:{缺席甲:false,病假乙:'sick',事假丙:'leave',遲到丁:'late'}},
        prelaunch:{classId:'own',teacherId:'makeup_a',date:'2026-12-05',students:['上線前缺席'],attendance:{上線前缺席:'absent'}},
        past2:{classId:'own',teacherId:'makeup_a',date:'2026-12-06',students:['缺席甲'],attendance:{缺席甲:'absent'}},
        future:{classId:'own',teacherId:'makeup_a',date:'2026-12-09',students:['未來學生'],attendance:{未來學生:'absent'}},
        other:{classId:'other',teacherId:'makeup_b',date:'2026-12-07',students:['其他班學生'],attendance:{其他班學生:'absent'}}
      };
    });
    await t.logout();await t.login('makeup_a','teach123');
    await page.locator('#teacherStudentDashboardTab').click();
    const root=page.locator('#teacherStudentDashboard');
    const open=root.locator('.sd-groups .sd-task');
    const rowAt=(name,date)=>open.filter({has:page.getByText(name,{exact:true})}).filter({hasText:date});
    const to=()=>rowAt('缺席甲','2026-12-07');
    const refresh=()=>root.getByRole('button',{name:'重新整理'}).click();
    await root.getByRole('heading',{name:'缺席補課（0）'}).waitFor(); // staged, no official launch yet
    await t.seed(()=>{window.__store.scheduleConfig={makeupTracking:{startOn:'2026-12-06'}};});
    await refresh();
    await root.getByRole('heading',{name:'缺席補課（4）'}).waitFor();
    for(const name of ['其他班學生','遲到丁','未來學生','上線前缺席'])assert.equal(await root.getByText(name,{exact:true}).count(),0);
    await to().getByText('登記補課時間',{exact:true}).click();
    assert.equal(await to().getByRole('button',{name:'儲存補課時間'}).isEnabled(),false);
    async function schedule(day,time){
      await to().getByLabel('補課日期').fill(day);
      await to().getByLabel('補課時間',{exact:true}).fill(time);
      await to().getByRole('button',{name:'儲存補課時間'}).click();
    }
    await schedule('2026-12-08','19:00');
    await to().getByText(/補課時間尚未到/).waitFor();
    assert.equal(await to().getByLabel('補課證明照片').count(),0);
    await schedule('2026-12-08','16:30');
    await to().getByLabel('證明類型').selectOption('handout');
    const complete=to().getByRole('button',{name:'上傳並完成補課'});
    assert.equal(await complete.isEnabled(),false);
    await to().getByLabel('補課證明照片').setInputFiles({name:'bad.png',mimeType:'image/png',buffer:Buffer.from('not an image')});
    await complete.click();
    await to().getByText(/讀不到照片/).waitFor();
    const image=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=c.height=30;c.getContext('2d').fillRect(0,0,25,25);return c.toDataURL('image/png').split(',')[1]});
    await to().getByLabel('補課證明照片').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')});
    await complete.click();
    await root.getByRole('heading',{name:'缺席補課（3）'}).waitFor();
    await rowAt('缺席甲','2026-12-06').waitFor();
    let data=await t.store();
    const [id]=Object.keys(data['classes/own/makeupFollowups']);
    assert.equal(data['classes/own/makeupFollowups'][id].status,'closed');
    assert.equal(data['classes/own/makeupFollowups'][id].proofKind,'handout');
    assert.equal(data.entries.past1.attendance.缺席甲,false);
    assert.match(data['classes/own/makeupFollowups/'+id+'/evidence'].work.image,/^data:image\/jpeg/);
    await refresh();
    await root.getByRole('heading',{name:'缺席補課（3）'}).waitFor();
    await root.getByText('已完成補課紀錄（1）',{exact:true}).click();
    const history=root.locator('.sd-makeup-history');
    await history.getByText('查看補課證明',{exact:true}).click();
    await history.getByRole('button',{name:'載入證明照片'}).click();
    await history.getByRole('img',{name:'補課講義'}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=390));
    await page.setViewportSize({width:1280,height:900});
    await t.seed(()=>{window.__store.entries.past1.attendance.病假乙='present';});
    await refresh();
    await root.getByRole('heading',{name:'缺席補課（2）'}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=1280));
    // The real teacher journal saves attendance first; no separate student selection.
    await page.getByRole('button',{name:/填寫日誌/}).click();
    await page.selectOption('#journalClassSelect','own');
    await page.fill('#fDate','2026-12-08');
    const chip=page.locator('#attendanceGrid .att-chip').filter({hasText:'事假丙'});
    await chip.click();await page.locator('#makeupJournalHint').waitFor({state:'hidden'});
    await chip.click();await page.locator('#makeupJournalHint').waitFor();
    await page.getByRole('button',{name:/儲存日誌至雲端/}).click();
    await page.locator('#toast').filter({hasText:'已儲存至雲端'}).waitFor();
    await page.locator('#teacherStudentDashboardTab').click();
    await root.getByRole('heading',{name:'缺席補課（3）'}).waitFor();
    await rowAt('事假丙','2026-12-08').waitFor();
    await page.clock.setFixedTime(new Date('2026-12-09T10:00:00Z'));
    await refresh();
    await root.getByRole('heading',{name:'缺席補課（4）'}).waitFor();
    await rowAt('缺席甲','2026-12-06').waitFor(); // launch day remains in scope tomorrow
    assert.equal(await root.getByText('上線前缺席',{exact:true}).count(),0);
    assert.equal(t.errors.length,0);
    t.log('test OK: missed days are separate; schedule, future guard, photo required, proof history, attendance unchanged, 390/1280');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exit(1)});
