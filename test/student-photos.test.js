// 每位學生各一格照片（每月講義檢查）：派任務、逐位拍照、沒檢查到寫原因、缺交名單、重拍、換月、換老師
const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  const t=await launch({viewport:{width:390,height:850},timezoneId:'Asia/Taipei'}),{page}=t;
  const noon=d=>new Date(d+'T04:00:00Z');
  const adminTab=()=>page.locator('#adminPage').getByRole('button',{name:/主管交辦/}).click();
  const teacher=page.locator('#teacherStudentPhotos'), admin=page.locator('#adminTaskList > .card').filter({hasText:'每月講義檢查'});
  const openTeacher=async()=>{await t.revealTeacherMore();await page.locator('#teacherAssignmentsTab').click();await teacher.locator('.sp-card').first().waitFor();};
  // 有雜訊的大圖，確認真的有壓縮
  const big=async()=>Buffer.from(await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=3000;c.height=4000;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,3000,4000);
    x.fillStyle='#223';x.font='60px sans-serif';for(let y=80;y<3960;y+=70)x.fillText('SYNTHETIC HANDOUT '+y+' 1234567890 abcdefghijklmnopqrstuvwxyz',40+y%50,y);
    return c.toDataURL('image/jpeg',.9).split(',')[1];
  }),'base64');
  const row=(cls,name)=>teacher.locator('.sp-class').filter({hasText:cls}).locator('.sp-row').filter({hasText:name});
  const shoot=async(cls,name,label='拍照',file)=>{await row(cls,name).getByLabel(name+' '+label,{exact:true}).and(page.locator('input')).setInputFiles(file||{name:'synthetic.jpg',mimeType:'image/jpeg',buffer:photo});};
  const openClass=async cls=>{const d=teacher.locator('.sp-class').filter({hasText:cls}).first();if(!await d.evaluate(n=>n.open))await d.locator('summary').first().click();};
  const subs=async()=>Object.entries((await t.store()).taskSubs||{}).map(([id,d])=>({id,...d}));
  let photo;
  try{
    await page.clock.setFixedTime(noon('2027-01-04'));
    await t.setupAdmin();await t.addTeacher('合成甲','sp_a');await t.addTeacher('合成乙','sp_b');
    photo=await big();
    await t.seed(()=>{window.__store.classes={
      care:{teacherId:'sp_a',name:'合成安親班',students:['合成生一','合成生二','合成生三']},
      math:{teacherId:'sp_b',name:'合成數學班',students:['合成生四','合成生一'],memberIds:['sp_a'],members:[{teacherId:'sp_a',type:'co'}]},
      old:{teacherId:'sp_a',name:'合成舊班',students:['合成生五'],archived:true}
    };
      // 既有的每班幾張任務不受影響
      window.__store.tasks={legacy:{title:'舊的抽查',desc:'',dueDate:'',minPhotos:2,targets:[{classId:'care',className:'合成安親班',teacherId:'sp_a',teacherName:'合成甲'}],assignees:['sp_a'],status:'open',createdAt:1}};
    });
    await adminTab();
    await page.locator('#newTaskTitle').fill('每月講義檢查');
    await page.locator('#newTaskMode').selectOption('students');
    assert.equal(await page.locator('#newTaskMin').isVisible(),false,'no per-class photo count in this mode');
    await page.locator('#newTaskRepeat').selectOption('monthly');await page.locator('#newTaskDueDay').selectOption('25');
    await page.locator('#taskAssigneePicker .taskAssignee').first().waitFor({state:'attached'});
    const form=page.locator('#adminHomeworkAssignments');
    await form.getByRole('button',{name:'全選'}).click();await form.getByRole('button',{name:/派遣任務/}).click();
    await admin.getByText('本月 0/2 班已交齊').waitFor();
    let store=await t.store();
    const [taskId,task]=Object.entries(store.tasks).find(([,x])=>x.title==='每月講義檢查');
    assert.equal(task.proof,'students');assert.equal(task.minPhotos,1);
    assert.deepEqual(task.targets.map(x=>x.classId+':'+x.teacherId).sort(),['care:sp_a','math:sp_b'],'one teacher per class, main teacher wins');

    // 老師：每位學生一列
    await t.logout();await t.login('sp_a','teach123');
    await page.locator('#teacherAssignmentNoticeText').getByText('2 件待你處理').waitFor();
    await openTeacher();
    await teacher.getByText('每月講義檢查（2027 年 1 月）').waitFor();
    assert.equal(await teacher.locator('.sp-class').count(),1,'only classes assigned to this teacher');
    assert.equal(await teacher.locator('.sp-row').count(),3);
    await teacher.getByText('已收 0／應收 3').waitFor();
    await page.locator('#teacherTaskList > .card').filter({hasText:'舊的抽查'}).waitFor();   // 既有任務照舊
    assert.equal(await row('合成安親班','合成生一').locator('input[capture="environment"]').count(),1);
    // 連續拍兩位，不必等第一張傳完
    await shoot('合成安親班','合成生一');await shoot('合成安親班','合成生二','選照片');
    await teacher.getByText('已收 2／應收 3').waitFor();
    store=await t.store();
    const photos=Object.values(store.taskPhotos);
    assert.equal(photos.length,2);
    assert.ok(photos.every(p=>p.data.length<=160000&&p.data.startsWith('data:image/jpeg;base64,/9j/')),'compressed: '+photos.map(p=>p.data.length));
    assert.ok(photos.every(p=>p.teacherId==='sp_a'&&p.taskId===taskId&&p.period==='2027-01'&&p.classId==='care'));
    assert.doesNotMatch(JSON.stringify(photos.map(({data,...p})=>p)),/合成生/,'no student name next to the photo');
    let rows=await subs();
    assert.equal(rows.length,1,'one record per class per month');
    assert.equal(rows[0].id,taskId+'__2027-01__care__sp_a');assert.equal(rows[0].complete,false);assert.deepEqual(rows[0].photos,[]);
    // 第三位沒檢查到：原因和補查日期都要填
    const third=row('合成安親班','合成生三');
    await third.getByText('這次沒檢查到').click();
    await third.getByRole('button',{name:'儲存原因'}).click();await third.getByText('請寫原因。').waitFor();
    await third.getByLabel('合成生三 沒檢查到的原因').fill('沒帶講義');
    await third.getByRole('button',{name:'儲存原因'}).click();await third.getByText('請選今天或之後的補查日期。').waitFor();
    await third.getByLabel('合成生三 補查日期').fill('2027-01-08');
    await third.getByRole('button',{name:'儲存原因'}).click();
    await teacher.getByText('✅ 已收 2／應收 3，待補查 1').waitFor();
    await third.getByText('原因：沒帶講義；補查日 1/8').waitFor();
    [rows]=[await subs()];assert.equal(rows[0].complete,true);assert.equal(rows[0].photos.length,2);
    await page.locator('#teacherAssignmentNoticeText').getByText('1 件待你處理').waitFor();
    // 橫向不溢出
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no horizontal overflow on a phone');
    if(process.env.SHOT_DIR)await teacher.screenshot({path:process.env.SHOT_DIR+'/teacher.png'});

    // 補查日過了還沒補照片，又變成要處理；傳失敗可以再傳一次
    await page.clock.setFixedTime(noon('2027-01-09'));
    await openTeacher();await openClass('合成安親班');
    await third.getByText('補查日已過').waitFor();
    await page.evaluate(()=>{window.__rejectMockTransaction=true;});
    await shoot('合成安親班','合成生三');
    await third.getByText('沒傳成功').waitFor();
    assert.equal((await subs())[0].checks.find(x=>x.student==='合成生三').photos.length,0);
    await page.evaluate(()=>{window.__rejectMockTransaction=false;});
    await third.getByRole('button',{name:'再傳一次'}).click();
    await teacher.getByText('✅ 已收 3／應收 3').waitFor();
    // 不是照片的檔案要講清楚
    await shoot('合成安親班','合成生三','再拍一張',{name:'x.pdf',mimeType:'application/pdf',buffer:Buffer.from('x')});
    await third.getByText('請使用 JPG、PNG 或 WebP 檢查照片。').waitFor();
    await third.getByRole('button',{name:'不要這張'}).click();await third.getByText('已收',{exact:true}).waitFor();
    // 看、移除照片
    await third.getByRole('button',{name:'看照片'}).click();await third.locator('.sp-thumb img').waitFor();
    await third.getByRole('button',{name:'移除這張'}).click();await third.getByText('還沒交').waitFor();
    rows=await subs();assert.equal(rows[0].complete,false);assert.equal(rows[0].dropped.length,1,'removed photo is remembered for clean-up');
    await shoot('合成安親班','合成生三');await teacher.getByText('✅ 已收 3／應收 3').waitFor();
    // 另一位老師看不到這一班
    await t.logout();await t.login('sp_b','teach123');await openTeacher();
    assert.equal(await teacher.locator('.sp-class').count(),1);await teacher.getByText('合成數學班').waitFor();
    await openClass('合成數學班');await shoot('合成數學班','合成生四');await teacher.getByText('已收 1／應收 2').waitFor();

    // 主管：先看名單，點開才讀照片
    await t.logout();await t.login('admin','admin123');
    assert.equal(await page.locator('#adminTodo').getByText('每月講義檢查').count(),0,'not overdue yet and nothing to approve one by one');
    await adminTab();await admin.getByText('本月 1/2 班已交齊').waitFor();await admin.getByText(/每位學生各一格/).waitFor();
    await page.evaluate(()=>{window.__photoReads=0;const c=window.__store.taskPhotos;window.__store.taskPhotos=new Proxy(c,{get(o,k){if(typeof k==='string'&&k.startsWith('id'))window.__photoReads++;return o[k];}});});
    await admin.getByRole('button',{name:/檢視/}).click();
    await admin.getByText('已收 4／應收 5。1 個班還沒交齊。').waitFor();
    assert.equal(await page.evaluate(()=>window.__photoReads),0,'opening the list reads no photo');
    const math=admin.locator('.sp-class').filter({hasText:'合成數學班'}), care=admin.locator('.sp-class').filter({hasText:'合成安親班'});
    assert.match(await admin.locator('.sp-class').first().textContent(),/合成數學班/,'incomplete classes first');
    await math.locator('summary').first().click();await math.getByText('還沒交：合成生一').waitFor();
    await care.locator('summary').first().click();await care.getByRole('button',{name:'看這班的照片（3 人）'}).click();
    await care.locator('.sp-thumb img').nth(2).waitFor();
    assert.equal(await page.evaluate(()=>window.__photoReads),3,'only the photos of the opened class');
    if(process.env.SHOT_DIR)await admin.screenshot({path:process.env.SHOT_DIR+'/admin.png'});
    await care.locator('.sp-thumb').first().click();await page.locator('#photoLightbox img').waitFor();await page.keyboard.press('Escape');
    // 請老師重拍
    t.setPrompts(['看不到訂正']);
    await care.locator('.sp-row').filter({hasText:'合成生一'}).getByRole('button',{name:'請老師重拍'}).click();
    await admin.getByText('本月 0/2 班已交齊').waitFor();
    rows=(await subs()).find(x=>x.classId==='care');assert.equal(rows.checks[0].redo,'看不到訂正');assert.equal(rows.complete,false);assert.equal(rows.teacherId,'sp_a');
    // 轉出一位、轉入一位學生：名單跟著班級走
    await t.seed(()=>{window.__store.classes.care.students=['合成生一','合成生三','合成生新'];});
    await t.logout();await t.login('sp_a','teach123');await openTeacher();await openClass('合成安親班');
    await teacher.getByText('已收 1／應收 3').waitFor();
    assert.equal(await teacher.getByText('合成生二').count(),0);await row('合成安親班','合成生新').getByText('還沒交').waitFor();
    await teacher.getByText('主管請你重拍：看不到訂正').waitFor();
    await shoot('合成安親班','合成生一','重拍');await shoot('合成安親班','合成生新');
    await teacher.getByText('✅ 已收 3／應收 3').waitFor();

    // 換月：重新從 0 開始；上個月沒交齊的留著補
    await t.logout();await page.clock.setFixedTime(noon('2027-02-02'));await t.login('sp_b','teach123');
    await page.locator('#teacherAssignmentNoticeHint').getByText(/已逾期/).waitFor();await openTeacher();
    await teacher.getByText('每月講義檢查（2027 年 2 月）').waitFor();
    const jan=teacher.locator('.sp-card').filter({hasText:'2027 年 1 月'});
    await jan.getByText('已過截止日，請先補完。').waitFor();
    if(!await jan.locator('.sp-class').evaluate(n=>n.open))await jan.locator('.sp-class summary').first().click();
    await jan.getByLabel('合成生一 拍照',{exact:true}).and(page.locator('input')).setInputFiles({name:'s.jpg',mimeType:'image/jpeg',buffer:photo});
    await jan.getByText('✅ 已收 2／應收 2').waitFor();
    rows=(await subs()).filter(x=>x.classId==='math');assert.deepEqual(rows.map(x=>x.period),['2027-01']);

    // 主管：換老師後更新班級，一月紀錄留著；封存的班不再追
    await t.seed(()=>{const c=window.__store.classes;c.math.teacherId='sp_a';c.math.memberIds=[];c.math.members=[];c.fresh={teacherId:'sp_b',name:'合成新班',students:['合成生六']};c.care.archived=true;});
    await t.logout();await t.login('admin','admin123');
    await adminTab();await admin.getByRole('button',{name:/檢視/}).click();
    await admin.getByText(/已換老師，請到下面.*合成數學班/).waitFor();
    await admin.getByText('更改要交的班級（有 1 個班沒有列入）').click();
    await admin.getByLabel(/合成新班（合成乙，1 人）/).check();
    await admin.getByRole('button',{name:'儲存班級'}).click();
    await admin.getByText('本月 0/2 班已交齊').waitFor();
    store=await t.store();
    assert.deepEqual(store.tasks[taskId].targets.map(x=>x.classId+':'+x.teacherId+':'+x.since).sort(),['fresh:sp_b:2027-02','math:sp_a:2027-02']);
    await admin.getByLabel('檢視月份').selectOption('2027-01');
    await admin.getByText('之前收的 2 人').waitFor();await admin.getByText('之前收的 4 人').waitFor();

    // 刪除任務：名單和照片（含換掉的）一起刪，其他任務不動
    await admin.getByRole('button',{name:'🗑'}).click();await admin.waitFor({state:'detached'});
    store=await t.store();assert.deepEqual(Object.keys(store.taskPhotos||{}),[]);assert.equal(Object.keys(store.taskSubs).length,0);assert.ok(store.tasks.legacy);
    assert.deepEqual(t.errors,[]);
    t.log('test OK: per-student handout photos, reasons, missing list, retake, month change and class changes');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exitCode=1;});
