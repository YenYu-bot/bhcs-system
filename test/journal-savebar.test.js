const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  for(const width of [390,1280]){
    const t=await launch({viewport:{width,height:844}}),{page}=t;
    try{
      await page.clock.setFixedTime(new Date('2026-12-15T08:00:00Z'));
      await t.setupAdmin();await t.addTeacher('合成老師','journal_save');
      await t.seed(()=>{
        const students=Array.from({length:20},(_,i)=>'合成生'+(i+1));
        window.__store.classes={a:{name:'合成班',teacherId:'journal_save',students},b:{name:'巫老師',teacherId:'journal_save',students:['免排生']}};
      });
      await t.logout();await t.login('journal_save','teach123');
      const select=page.locator('#journalClassSelect'), status=page.locator('#journalSaveStatus'), jump=page.locator('#journalSaveJump');
      await select.selectOption('a');
      await status.getByText('還差：至少一位值日生',{exact:true}).waitFor();
      await page.evaluate(()=>{window.scrollTo(0,window.scrollY+document.getElementById('attendanceGrid').getBoundingClientRect().top-150);});
      const top=await page.locator('#journalSaveButton').evaluate(b=>{const r=b.getBoundingClientRect();return r.top>=0 && r.bottom<=innerHeight+1;});
      assert.equal(top,true,'save button visible while scrolling attendance');
      assert.equal(await page.evaluate(()=>!!(document.getElementById('teacherClassroomDuty').compareDocumentPosition(document.getElementById('homeworkGrid'))&Node.DOCUMENT_POSITION_FOLLOWING)),true);
      await jump.click();
      assert.equal(await page.evaluate(()=>document.activeElement.closest('#teacherClassroomDuty')!==null),true);
      await page.getByRole('checkbox',{name:'合成生1',exact:true}).check();
      await status.getByText('必填項目已齊，可儲存',{exact:true}).waitFor();
      assert.equal(await jump.isHidden(),true);
      const rating=page.locator('#journalRatingSection');
      assert.equal(await rating.getAttribute('open'),null);
      await rating.locator('summary').click();
      await page.locator('#ratingGrid .rating-row').first().locator('button').nth(2).click();
      await rating.locator('summary').click();
      await page.getByRole('button',{name:'儲存日誌至雲端'}).click();
      await page.locator('#toast').filter({hasText:'已儲存至雲端'}).waitFor();
      assert.equal((await t.store()).entries['daily_2026-12-15_a'].classRating['合成生1'],3);
      await select.selectOption('b');
      await status.getByText('必填項目已齊，可儲存',{exact:true}).waitFor();
      assert.equal(await jump.isHidden(),true);
      t.log(width+'px: journal savebar test OK');
    } finally { await t.finish(); }
  }
})().catch(e=>{console.error(e);process.exit(1);});
