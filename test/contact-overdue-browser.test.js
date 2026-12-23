const {launch}=require('./helpers');
const a=require('node:assert/strict');
(async()=>{for(const width of [1280,390]){
const t=await launch({viewport:{width,height:844}}); const {page}=t;
try {
await page.clock.setFixedTime(new Date('2026-12-12T04:00:00Z'));
await t.seed(()=>{window.__store.ctStudents={a:{name:'合成學生',phones:[],sourceClasses:['X'],teacherIds:['t1'],classTeachers:{X:'t1'},active:true}};window.__store.contacts={old:{studentId:'a',studentName:'合成學生',teacherId:'t1',date:'2026-12-11',method:'noanswer',content:'合成紀錄'}}});
await t.setupAdmin();await t.addTeacher('合成老師','t1');await t.logout();await t.login('t1','teach123');
await page.click('#appPage >> text=📞 電訪表');
const card=page.locator('#ctTeacherList .card').first();
await card.locator('div[data-journal-click="ctToggleStudent"]').click();
await card.locator('button:has-text("✏️"):not([title])').first().click();
await page.selectOption('#ctfMethod','phone');
await page.click('#ctModal >> text=☁️ 儲存');
await page.locator('#ctModal').waitFor({state:'hidden'});
a.match(await t.toast(),/已存為補做/);
a.deepEqual([(await t.store()).contacts.old.date,(await t.store()).contacts.old.creditPeriod],['2026-12-11','2026-11']);
a.match(await page.locator('#ctTeacherSummary').innerText(),/0 \/ 1/);
await page.fill('#ctTeacherMonth','2026-11');await page.locator('#ctTeacherMonth').dispatchEvent('change');
await page.locator('#ctTeacherSummary').getByText('1',{exact:true}).waitFor();
a.match(await page.locator('#ctTeacherSummary').innerText(),/1 \/ 1/);
await page.fill('#ctTeacherMonth','2026-12');await page.locator('#ctTeacherMonth').dispatchEvent('change');
await card.getByText('＋ 新增電訪').click();await page.fill('#ctfContent','合成第二次聯絡');
await page.click('#ctModal >> text=☁️ 儲存');await page.locator('#ctModal').waitFor({state:'hidden'});
await page.locator('#ctTeacherSummary').getByText('1',{exact:true}).waitFor();
a.match(await page.locator('#ctTeacherSummary').innerText(),/1 \/ 1/);
console.log('contact overdue browser test OK at width',width);
}finally{await t.finish()}
}})().catch(e=>{console.error(e);process.exitCode=1});
