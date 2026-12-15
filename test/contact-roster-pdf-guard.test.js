const assert = require('node:assert/strict');
const {launch} = require('./helpers');
(async () => {
  const t=await launch(); const {page}=t;
  try {
    await page.route(/pdf\.min\.mjs$/, route => route.fulfill({
      contentType:'text/javascript',
      body:`
        export const GlobalWorkerOptions = {};
        const item = (str,x,y) => ({str,width:15,transform:[1,0,0,1,x,y]});
        export const getDocument = () => ({promise:Promise.resolve({
          numPages:2,getPage:async i=>({getTextContent:async()=>({items:i===1?[
            item('班別：測試班',50,900),item('教師姓名：合成甲',50,880),
            item('中文',100,800),item('英文',180,800),item('聯絡電話',250,800),
            item('1',30,700),item('合成生',105,700),item('0900000001',255,700)
          ]:[]})})})});
      `
    }));
    await t.setupAdmin(); await t.addTeacher('合成甲教師','bhcst0031');
    await page.click('text=📞 電訪管理'); await page.click('#ctSubTabs >> text=📥 匯入名冊');
    await page.setInputFiles('#ctImportFile',{name:'合成雙頁.pdf',mimeType:'application/pdf',buffer:Buffer.from('fake PDF fixture')});
    await page.waitForSelector('#ctImportPreview tbody tr');
    assert.equal(await page.locator('#ctImportPreview .ct-import-teacher').inputValue(),'');
    assert.match(await page.locator('#ctImportPreview').textContent(),/有頁面未解析/);
    await page.click('text=✅ 匯入勾選的學生');
    await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('老師尚未對應'));
    await page.locator('#ctImportPreview .ct-import-teacher').selectOption('bhcst0031');
    await page.check('#ctImportReplace');
    await page.click('text=✅ 匯入勾選的學生');
    await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('有頁面未解析'));
    assert.equal(Object.keys((await t.store()).ctStudents||{}).length,0);
    assert.equal(Object.keys((await t.store()).ctSnapshots||{}).length,0);
    await page.uncheck('#ctImportReplace');
    await page.click('text=✅ 匯入勾選的學生');
    await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('匯入完成'));
    assert.deepEqual(Object.values((await t.store()).ctStudents)[0].teacherIds,['bhcst0031']);
    console.log('Synthetic PDF: incomplete page blocks replacement; teacher substring requires an explicit choice.');
  } finally { await t.finish(); }
})().catch(e=>{ console.error(e);process.exitCode=1; });
