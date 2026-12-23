const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  for(const width of [390,1280]){
    const t=await launch({viewport:{width,height:844}}),{page}=t;
    try{
      await page.clock.setFixedTime(new Date('2026-12-15T08:00:00Z'));
      await t.setupAdmin();await t.addTeacher('合成老師','journal_nav');await t.addTeacher('另一位','journal_other');
      await t.seed(()=>{
        const own=name=>({name,teacherId:'journal_nav',students:['合成生']});
        const s=window.__store;
        s.classes={a:own('合成已填'),b:own('合成未填'),c:own('合成停課'),d:own('不是今天'),z:{name:'其他老師班',teacherId:'journal_other',students:['另一生']}};
        s.scheduleSets={base:{name:'常態',classDays:{a:['二'],b:['二'],c:['二'],d:['三'],z:['二']}}};
        s.entries={aa:{classId:'a',className:'合成已填',date:'2026-12-15',teacherId:'journal_nav',teacherName:'合成老師',savedAt:3,students:['合成生'],notes:'原有內容'}};
        s.closures={cl:{scope:'class',classIds:['c'],date:'2026-12-15',status:'approved'}};
      });
      await t.logout();await t.login('journal_nav','teach123');
      const nav=page.locator('#teacherQuickNav'), more=page.locator('#teacherMoreToggle'), today=page.locator('#teacherTodayClasses');
      await today.getByRole('button',{name:/合成已填.*已填/}).waitFor();
      await today.getByRole('button',{name:/合成未填.*未填/}).waitFor();
      await today.getByRole('button',{name:/合成停課.*已停課/}).waitFor();
      assert.equal(await today.getByText('其他老師班').count(),0);
      assert.equal(await today.getByText('不是今天').count(),0);
      assert.equal(await nav.getByRole('button',{name:/電訪表/}).isVisible(),true);
      if(width===390){
        assert.equal(await nav.getByRole('button',{name:/歷史記錄/}).isHidden(),true);
        await more.click();
        assert.equal(await nav.getByRole('button',{name:/歷史記錄/}).isVisible(),true);
        assert.equal(await page.locator('#staffLeaveEntry').isVisible(),true);
        await more.click();
        assert.equal(await page.locator('#staffLeaveEntry').isHidden(),true);
      }
      await today.getByRole('button',{name:/合成已填/}).click();
      assert.equal(await page.locator('#fNotes').inputValue(),'原有內容');
      // 切班仍比較草稿，當帳號結束不會把班級帶到下一位。
      await today.getByRole('button',{name:/合成未填/}).click();
      assert.equal(await page.locator('#journalClassSelect').inputValue(),'b');
      await t.logout(); assert.equal(await today.getByText('合成已填').count(),0);
      await t.seed(()=>{window.__mockDeniedServerCollection='scheduleSets';});
      await t.login('journal_nav','teach123');
      await today.getByText(/課表暫時無法確認/).waitFor();
      assert.equal(await today.getByText(/今天沒有排/).count(),0);
      await t.seed(()=>{window.__mockDeniedServerCollection='';});
      await today.getByRole('button',{name:'重新核對',exact:true}).click();
      await today.getByRole('button',{name:/合成已填/}).waitFor();
      t.log(width+'px: quick nav and today classes test OK');
    }finally{await t.finish();}
  }
})().catch(e=>{console.error(e);process.exit(1)});
