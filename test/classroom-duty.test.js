// Synthetic browser test: daily duty travels with the journal; old per-period documents remain untouched.
const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
 const {classroomDutyKey,dailyJournalId}=await import('../js/classroom-duty.mjs');
 assert.equal(classroomDutyKey('2028-02-29','09:30'),'2028-02-29_09:30');
 assert.equal(classroomDutyKey('2026-02-29','09:30'),'');
 assert.equal(classroomDutyKey('2026-12-05','24:00'),'');
 const t=await launch({viewport:{width:390,height:850}}), {page}=t;
 await t.setupAdmin();
 await t.addTeacher('合成老師甲','teacher_a');
 await t.addTeacher('合成協作老師','teacher_b');
 await t.addTeacher('合成其他老師','teacher_c');
 await t.addTeacher('合成代理老師','teacher_sub');
 await t.seed(()=>{
   window.__store.classes={
     duty_class:{teacherId:'teacher_a',name:'合成英文班',students:['合成生甲','合成生乙'],memberIds:['teacher_b','teacher_sub'],members:[{teacherId:'teacher_b',type:'co'},{teacherId:'teacher_sub',type:'sub',from:'2026-12-04',to:'2026-12-04'}]},
     other_class:{teacherId:'teacher_a',name:'合成數學班',students:['合成生丙']},
     unrelated:{teacherId:'teacher_c',name:'合成別班',students:['合成生丁']},
     skip_wu:{teacherId:'teacher_a',name:'巫老師',students:['合成生']},
     skip_liu:{teacherId:'teacher_a',name:'劉老師',students:['合成生']},
     skip_hsueh:{teacherId:'teacher_a',name:'薛老師',students:['合成生']},
     closed_class:{teacherId:'teacher_a',name:'合成停課班',students:[]},
     no_duty_yet:{teacherId:'teacher_a',name:'合成尚未排班',students:[]}
   };
   window.__store.scheduleSets={
     normal:{name:'合成常態',classDays:{other_class:['一']}},
     matching:{name:'合成指定課表',startDate:'2026-12-01',endDate:'2026-12-10',classDays:{
       duty_class:['五'],skip_wu:['五'],skip_liu:['五'],skip_hsueh:['五'],closed_class:['五'],no_duty_yet:['五']
     }}
   };
   window.__store.closures={closed:{scope:'classes',classIds:['closed_class'],date:'2026-12-04',status:'approved'}};
   window.__store.entries={old_journal:{classId:'duty_class',className:'合成英文班',teacherId:'teacher_a',teacherName:'合成老師甲',
     date:'12/04',weekday:'五',students:['合成生甲'],savedAt:1,todayProgress:'舊日誌'}};
   window.__store['classes/duty_class/classroomDuty']={'2026-12-04_17:00':{date:'2026-12-04',slot:'17:00',students:['合成生乙'],withdrawn:true}};
 });
 const day1='2026-12-04', day2='2027-12-04';
 const a1=dailyJournalId('duty_class',day1), a2=dailyJournalId('duty_class',day2), b1=dailyJournalId('other_class',day1);
 const daily=async id=>(await t.store()).entries[id];
 await t.logout();await t.login('teacher_a','teach123');
 const view=page.locator('#teacherClassroomDuty'), cls=page.locator('#journalClassSelect'), day=page.locator('#fDate');
 const save=page.getByRole('button',{name:'儲存日誌至雲端'});
 const student=name=>view.getByRole('group',{name:'班級學生'}).getByRole('checkbox',{name});
 const teacher=name=>view.getByRole('group',{name:'本班老師'}).getByRole('checkbox',{name});
 async function open(classId,date,existing=false){
   await cls.selectOption(classId);await day.fill(date);
   await view.getByText(new RegExp('｜'+date+'$')).waitFor();
   if(existing) await view.getByRole('button',{name:'編輯當日日誌'}).click();
   await view.getByRole('group',{name:'本班老師'}).waitFor();
 }
 async function submit(){
   await save.click();
   await page.locator('#journalForm').waitFor({state:'hidden'});
 }
 await open('duty_class',day1);
 assert.equal(await view.locator('input[type=time]').count(),0);
 assert.equal(await page.locator('#appPage .tab').getByText('教室值日生').count(),0);
 assert.equal(await view.getByRole('button',{name:/儲存/}).count(),0);
 assert.equal(await student('合成生丙').count(),0);
 await save.click();await page.getByText('請至少選一位本班學生或老師當值日生。').waitFor();
 assert.equal(await daily(a1),undefined);
 assert.equal(await teacher('合成其他老師').count(),0);
 await student('合成生甲').check();await teacher('合成代理老師').check();
 await page.locator('#fProgress').fill('同一筆日誌一併儲存');
 await submit();
 assert.deepEqual((await daily(a1)).classroomDuty,{students:['合成生甲'],teachers:['teacher_sub'],teacherPositions:[1]});
 assert.equal((await daily(a1)).todayProgress,'同一筆日誌一併儲存');
 // A student has transferred and a teacher is no longer assigned. A notes-only edit
 // must leave the exact original duty data intact, without re-exposing either option.
 const former={students:['合成生甲','已轉班學生'],teachers:['teacher_c']};
 await page.evaluate(({key,former})=>{window.__store.entries[key].classroomDuty=former;},{key:a1,former});
 await open('duty_class',day1,true);
 assert.equal(await student('已轉班學生').count(),0);
 assert.equal(await teacher('合成其他老師').count(),0);
 await view.getByText('舊名單含目前不可選的人員。只修改日誌內容時，原值日生不會變動。',{exact:true}).waitFor();
 await page.locator('#fNotes').fill('只新增備註');
 await submit();
 assert.deepEqual((await daily(a1)).classroomDuty,former);
 assert.equal((await daily(a1)).notes,'只新增備註');
 await open('duty_class',day1,true);
 await view.getByRole('button',{name:'改用目前勾選的名單'}).click();
 await submit();
 assert.deepEqual((await daily(a1)).classroomDuty,{students:['合成生甲'],teachers:[]});
 await open('duty_class',day1,true);
 assert.equal(await page.locator('#fProgress').inputValue(),'同一筆日誌一併儲存');
 assert.equal(await student('合成生甲').isChecked(),true);
 assert.equal(await teacher('合成代理老師').isChecked(),false);
 await student('合成生甲').uncheck();await student('合成生乙').check();
 await submit();
 assert.deepEqual((await daily(a1)).classroomDuty,{students:['合成生乙'],teachers:[]});
 await open('duty_class',day2);
 assert.equal(await student('合成生乙').isChecked(),false,'same month/day next year is not prior selection');
 assert.equal(await teacher('合成代理老師').count(),0,'one-day substitute does not carry into another date');
 await teacher('合成協作老師').check();await submit();
 assert.deepEqual((await daily(a2)).classroomDuty,{students:[],teachers:['teacher_b'],teacherPositions:[0]});
 await open('duty_class',day1,true);
 await teacher('合成老師甲').check();
 await open('other_class',day1);
 assert.equal(await teacher('合成老師甲').isChecked(),false);
 assert.equal(await teacher('合成協作老師').count(),0,'class switch does not retain the prior class co-teacher');
 await student('合成生丙').check();await submit();
 assert.deepEqual((await daily(b1)).classroomDuty,{students:['合成生丙'],teachers:[]});
 // The class/day query and the transaction may decode the same Firestore map
 // with a different key order. Both editing entry points must save the original.
 await open('duty_class',day1,true);
 await page.evaluate(id=>{
   const {students,teachers}=window.__store.entries[id].classroomDuty;
   window.__store.entries[id].classroomDuty={teachers,students};
 },a1);
 await page.locator('#fProgress').fill('同內容不同欄位順序');
 await save.click();
 await page.locator('#journalForm').waitFor({state:'hidden',timeout:5000});
 assert.equal((await daily(a1)).todayProgress,'同內容不同欄位順序');
 assert.deepEqual((await daily(a1)).classroomDuty,{students:['合成生乙'],teachers:[]});

 await page.setViewportSize({width:1280,height:900});
 await t.revealTeacherMore();
 await page.locator('#appPage .tab').getByText('歷史').click();
 const sameDayCard=page.locator('#historyList .entry-card').filter({hasText:day1}).filter({hasText:'合成英文班'});
 await sameDayCard.locator('.entry-header').click();
 await sameDayCard.getByRole('button',{name:/編輯/}).click();
 await view.getByRole('group',{name:'本班老師'}).waitFor();
 await page.evaluate(id=>{
   const {students,teachers}=window.__store.entries[id].classroomDuty;
   window.__store.entries[id].classroomDuty={students,teachers};
 },a1);
 await page.locator('#fNotes').fill('從歷史記錄儲存');
 await submit();
 assert.equal((await daily(a1)).notes,'從歷史記錄儲存');

 // A real duty change must still block the save even if its timestamps
 // have not changed. Keep the unsaved draft and leave the other edit intact.
 await open('duty_class',day1,true);
 await page.evaluate(id=>{window.__store.entries[id].classroomDuty.students=['合成生甲'];},a1);
 await page.locator('#fNotes').fill('尚未儲存的備註');
 await save.click();
 await page.getByText(/日誌已被更新/).waitFor();
 assert.equal(await page.locator('#fNotes').inputValue(),'尚未儲存的備註');
 assert.equal((await daily(a1)).notes,'從歷史記錄儲存');
 assert.deepEqual((await daily(a1)).classroomDuty,{students:['合成生甲'],teachers:[]});
 // Restore the fixture before the independent version-conflict case.
 await page.evaluate(id=>{window.__store.entries[id].classroomDuty.students=['合成生乙'];},a1);
 await page.getByRole('button',{name:'取消編輯'}).click();
 await page.setViewportSize({width:390,height:850});
 await open('duty_class',day1,true);
 await page.evaluate(id=>{ window.__store.entries[id].savedAt+=5; },a1);
 await teacher('合成老師甲').check();
 await save.click();
 await page.getByText(/日誌已被更新/).waitFor();
 assert.deepEqual((await daily(a1)).classroomDuty,{students:['合成生乙'],teachers:[]});
 const stored=await t.store();
 assert.equal(Object.keys(stored.entries).length,4,'one record per class and full date; one old date remains');
 assert.equal(stored.entries.old_journal.date,'12/04');
 assert.equal(stored.entries.old_journal.classroomDuty,undefined);
 assert.equal(stored['classes/duty_class/classroomDuty']['2026-12-04_17:00'].withdrawn,true);
 assert.equal(await view.evaluate(el=>el.getBoundingClientRect().right<=window.innerWidth),true);
 await t.revealTeacherMore();
 await page.locator('#appPage .tab').getByText('歷史').click();
 const oldCard=page.locator('#historyList .entry-card').filter({hasText:'12/04（年份未記錄）'});
 await oldCard.locator('.entry-header').click();
 await oldCard.getByRole('button',{name:/編輯/}).click();
 await view.getByText('這是未記錄完整年份的舊日誌，不補登值日生。').waitFor();
 await page.locator('#fProgress').fill('保留未記錄年份，只修改進度');
 await submit();
 assert.equal((await daily('old_journal')).date,'12/04');
 assert.equal((await daily('old_journal')).todayProgress,'保留未記錄年份，只修改進度');
 assert.equal((await daily('old_journal')).classroomDuty,undefined);

 // Only the named classes bypass the duty prompt, not the teacher account on other classes.
 await cls.selectOption('skip_wu');
 await day.fill(day1);
 await view.getByText('本班免排值日生，既有登記保留。',{exact:true}).waitFor();
 assert.equal(await view.getByRole('checkbox').count(),0);
 await page.locator('#fNotes').fill('免排仍可儲存');
 await submit();
 const skipRecord=await daily(dailyJournalId('skip_wu',day1));
 assert.equal(skipRecord.notes,'免排仍可儲存');
 assert.equal(skipRecord.classroomDuty,undefined);
 await t.logout();await t.login('admin','admin123');
 await page.setViewportSize({width:1280,height:900});
 await page.locator('#adminPage .tab').getByText('教室值日生').click();
 const admin=page.locator('#adminClassroomDuty');
 await admin.getByLabel('上課日期',{exact:true}).fill(day1);
 await admin.getByText('當日課表：合成指定課表。有課 6 班：已排 2、未排 1、免排 3。',{exact:true}).waitFor();
 assert.equal(await admin.getByRole('combobox',{name:'班級',exact:true}).inputValue(),'');
 const board=admin.locator('.duty-overview-grid');
 await board.getByRole('heading',{name:'合成尚未排班',exact:true}).waitFor();
 await board.getByText('已排值日生 · 有當日日誌（未列入當日課表）',{exact:true}).waitFor();
 assert.equal(await board.getByRole('heading',{name:'合成停課班',exact:true}).count(),0);
 await admin.getByText('當日停課（不列入未排）：合成停課班。',{exact:true}).waitFor();
 await admin.getByRole('combobox',{name:'班級',exact:true}).selectOption('duty_class');
 await admin.getByLabel('上課日期',{exact:true}).fill(day1);
 await admin.getByText('學生：合成生乙',{exact:true}).waitFor();
 await admin.getByText('查閱舊版按節次登記').click();
 await admin.getByLabel('原上課開始時間').fill('17:00');
 await admin.getByRole('button',{name:'查閱舊節次'}).click();
 await admin.getByText('已撤回 · 原登記名單：合成生乙').waitFor();
 t.log('classroom-duty.test OK');await t.finish();
})().catch(e=>{console.error('FAILED',e);process.exit(1);});
