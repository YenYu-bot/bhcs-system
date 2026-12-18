const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  const t=await launch({viewport:{width:390,height:850}}), {page}=t;
  try{
    await page.clock.install({time:new Date('2026-12-08T12:00:00Z')}); // Taiwan 20:00, a different week than the quiz.
    await t.setupAdmin();await t.addTeacher('合成負責老師','dashboard_a');await t.addTeacher('合成其他老師','dashboard_b');
    await t.seed(()=>{
      window.__store.classes={
        main:{name:'合成數學班',teacherId:'dashboard_a',students:['作業甲','試卷乙','輔導丙','輔導丁','已完成戊']},
        co:{name:'巫老師',teacherId:'dashboard_b',students:['共同授課學生'],memberIds:['dashboard_a'],members:[{teacherId:'dashboard_a',type:'co'}]},
        other:{name:'其他老師班',teacherId:'dashboard_b',students:['不相干學生']},
        expired:{name:'代理到期班',teacherId:'dashboard_b',students:['到期學生'],memberIds:['dashboard_a'],members:[{teacherId:'dashboard_a',type:'sub',to:'2026-12-07'}]},
      };
      window.__store.homeworkFollowups={
        homework1:{classId:'main',student:'作業甲',date:'2026-11-20',action:'copy',status:'pending'},
        homework2:{classId:'main',student:'已補交己',date:'2026-11-20',action:'copy',status:'closed'},
        homework3:{classId:'other',student:'不相干學生',date:'2026-12-03',action:'copy',status:'pending'},
        homework4:{classId:'expired',student:'到期學生',date:'2026-12-03',action:'copy',status:'pending'},
        homework5:{classId:'co',student:'共同授課學生',date:'2026-12-03',action:'test',status:'pending',actionDate:'2026-12-08',actionTime:'20:01',parentConfirmed:true}
      };
      const seed=(cls,day,week,title,rows,revision=1)=>{
        const roster=rows.map(x=>x.student), updatedBy='dashboard_a',updatedAt=100;
        window.__store['classes/'+cls+'/weeklyQuizzes']??={};
        window.__store['classes/'+cls+'/weeklyQuizzes'][week]={week,date:day,title,roster,revision,updatedBy,updatedAt};
        window.__store['classes/'+cls+'/weeklyQuizzes/'+week+'/results']=Object.fromEntries(rows.map((row,position)=>['r'+position,{
          position,quizDate:day,revision,updatedBy,updatedAt,target:80,score:65,absent:false,actionDate:'',actionTime:'',done:false,...row
        }]));
      };
      seed('main','2026-12-04','2026-11-30','合成四則運算',[
        {student:'試卷乙',action:'worksheet'},
        {student:'輔導丙',action:'tutoring',score:55,actionDate:'2026-12-08',actionTime:'19:00',parentConfirmed:true},
        {student:'輔導丁',action:'tutoring',score:55,actionDate:'2026-12-09',actionTime:'16:00',parentConfirmed:true},
        {student:'已完成戊',action:'worksheet',done:true},
      ]);
      seed('main','2026-11-06','2026-11-02','早期歷史',[{student:'舊試卷庚',action:'worksheet'}]);
      seed('other','2026-12-04','2026-11-30','不可讀',[{student:'不相干小考學生',action:'worksheet'}]);
    });
    await t.logout();await t.login('dashboard_a','teach123');
    await page.locator('#teacherStudentDashboardTab').click();
    const ui=page.locator('#teacherStudentDashboard');
    const task=(name)=>ui.locator('li').filter({has:page.getByText(name,{exact:true})});
    for(const name of ['缺繳作業（2）','加發試卷（2）','需要輔導（2）'])await ui.getByRole('heading',{name,exact:true}).waitFor();
    for(const name of ['不相干學生','不相干小考學生','到期學生','已完成戊','已補交己'])assert.equal(await ui.getByText(name,{exact:true}).count(),0);
    await task('輔導丙').getByText('2026-12-08 19:00 · 已與家長確認',{exact:true}).waitFor();
    assert.equal(await task('輔導丁').getByText('上傳輔導照片結案').count(),0);
    await task('輔導丁').getByText('尚未到輔導時間，不能結案。').waitFor();
    await task('試卷乙').getByRole('button',{name:'標記試卷已完成'}).click();
    await task('試卷乙').waitFor({state:'hidden'});
    const proof=await page.evaluate(()=>{const c=document.createElement('canvas');c.getContext('2d').fillRect(0,0,25,25);return c.toDataURL('image/png').split(',')[1];});
    await task('輔導丙').getByText('上傳輔導照片結案').click();
    const tutorClose=task('輔導丙').getByRole('button',{name:'上傳照片並結案'});
    assert.equal(await tutorClose.isEnabled(),false);
    await task('輔導丙').getByLabel('選擇輔導成果照片').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(proof,'base64')});
    await tutorClose.click();
    await task('輔導丙').waitFor({state:'hidden'});
    const quiz=(await t.store())['classes/main/weeklyQuizzes/2026-11-30/results'];
    assert.equal(quiz.r0.done,true); assert.equal(quiz.r1.done,true); assert.equal(quiz.r1.actionTime,'19:00'); assert.equal(quiz.r2.done,false);
    assert.equal(quiz.r2.revision,3,'Can finish two items in one week without forced refresh');
    const future=task('共同授課學生');
    await future.getByText('2026-12-08 20:01 · 已與家長確認',{exact:true}).waitFor();
    assert.equal(await future.getByLabel('用相機拍攝作業').isEnabled(),true);
    await future.getByLabel('選擇作業照片').setInputFiles({name:'early.png',mimeType:'image/png',buffer:Buffer.from(proof,'base64')});
    await future.getByRole('button',{name:'上傳並結案'}).click();
    await future.waitFor({state:'hidden'});
    const early=(await t.store()).homeworkFollowups.homework5;
    assert.equal(early.status,'closed');
    assert.ok(early.closedAt < Date.parse('2026-12-08T20:01:00+08:00'));
    const hw=task('作業甲');
    const camera=hw.getByLabel('用相機拍攝作業');
    await camera.waitFor({state:'visible'});
    assert.equal(await camera.getAttribute('capture'),'environment');
    assert.equal(await camera.isDisabled(),true);
    assert.equal(await hw.getByLabel('選擇作業照片').isDisabled(),true);
    await hw.getByText('請先登記留班日期與時間。',{exact:true}).waitFor();
    await hw.getByText('安排留班',{exact:true}).click();
    await hw.getByLabel('留班日期',{exact:true}).fill('2026-12-08');
    await hw.getByLabel('留班時間（台灣時間）').fill('16:00');
    await hw.getByRole('checkbox',{name:'已與家長確認'}).check();
    await hw.getByRole('button',{name:'儲存留班安排'}).click();
    await hw.getByText('2026-12-08 16:00 · 已與家長確認',{exact:true}).waitFor();
    assert.equal(await camera.isEnabled(),true);
    const upload=hw.getByLabel('選擇作業照片'),save=hw.getByRole('button',{name:'上傳並結案'});
    assert.equal(await save.isEnabled(),false);
    await upload.setInputFiles({name:'bad.png',mimeType:'image/png',buffer:Buffer.from('not image')});
    await save.click();await hw.getByText(/讀不到照片/).waitFor();
    assert.equal((await t.store()).homeworkFollowups.homework1.status,'pending');
    const fake=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=c.height=30;c.getContext('2d').fillRect(0,0,25,25);return c.toDataURL('image/png').split(',')[1];});
    assert.equal(await camera.getAttribute('accept'),'image/*');
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),camera.click()]);
    await chooser.setFiles({name:'fake.png',mimeType:'image/png',buffer:Buffer.from(fake,'base64')});
    await hw.getByText('已選擇照片，可以上傳。照片：fake.png',{exact:true}).waitFor();
    await camera.dispatchEvent('cancel');
    await hw.getByText('未更換照片，仍保留上次選擇。',{exact:true}).waitFor();
    await hw.getByRole('button',{name:'取消已選照片'}).click();
    assert.equal(await save.isDisabled(),true);
    assert.equal(await camera.inputValue(),'');
    await camera.setInputFiles({name:'fake.png',mimeType:'image/png',buffer:Buffer.from(fake,'base64')});
    await save.click();await task('作業甲').waitFor({state:'hidden'});
    const data=await t.store();
    assert.equal(data.homeworkFollowups.homework1.status,'closed');
    assert.match(data['homeworkFollowups/homework1/evidence'].work.image,/^data:image\/jpeg/);
    await ui.getByRole('button',{name:'重新整理'}).click();
    await ui.getByRole('heading',{name:'缺繳作業（0）',exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=390));
    await page.setViewportSize({width:1280,height:900});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=1280));
    await t.logout();await t.login('dashboard_b','teach123');await page.locator('#teacherStudentDashboardTab').click();
    await ui.getByText('不相干學生',{exact:true}).waitFor();
    assert.equal(await ui.getByText('舊試卷庚',{exact:true}).count(),0);
    assert.equal(t.errors.length,0);
    t.log('test OK: teacher-scoped cross-week dashboard, source history preserved, concurrent same-week completion, photo gate, 390/1280');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exit(1)});
