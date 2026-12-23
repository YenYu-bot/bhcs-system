const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  for(const width of [390,1280]){
    const h=await launch({viewport:{width,height:844}}),{page}=h;
    try {
      await page.clock.setFixedTime(new Date('2026-12-15T08:00:00Z'));
      await h.setupAdmin();
      const admin=page.getByRole('navigation',{name:'主管功能'});
      await admin.getByRole('button',{name:'所有日誌'}).click();
      assert.ok(await page.locator('#admin-tab-entries').isVisible());
      const nav=await admin.boundingBox(), active=await page.locator('#admin-tab-entries').boundingBox();
      if(width>=1000)assert.ok(nav.x+nav.width<active.x,'desktop supervisor sidebar');
      else assert.ok(nav.y+nav.height<=active.y,'mobile supervisor navigation above content');
      await h.addTeacher('合成教師','workspace_teacher');
      await h.seed(()=>{
        const s=window.__store;
        s.classes={a:{name:'合成班級',teacherId:'workspace_teacher',students:['合成學生']}};
        s.scheduleSets={base:{name:'常態',classDays:{a:['二']}}};
        s.entries={e:{classId:'a',className:'合成班級',date:'2026-12-15',teacherId:'workspace_teacher',teacherName:'合成教師',savedAt:3,students:['合成學生'],notes:'合成日誌原稿'}};
      });
      await h.logout();await h.login('workspace_teacher','teach123');
      const today=page.getByRole('region',{name:'今日待辦'});
      const teacherNav=page.getByRole('navigation',{name:'教師功能'});
      const entry=today.getByRole('button',{name:/合成班級.*已填/});
      await entry.waitFor();
      const widths=await page.evaluate(()=>({doc:document.documentElement.scrollWidth,w:innerWidth}));
      assert.ok(widths.doc<=widths.w+1,'no page horizontal overflow');
      const side=await teacherNav.boundingBox(), work=await today.boundingBox();
      assert.ok(work.y<420,'today work visible on first screen');
      if(width>=1000)assert.ok(side.x+side.width<work.x,'desktop teacher sidebar');
      else assert.ok(side.y+side.height<=work.y,'mobile teacher navigation above content');
      await entry.click();
      assert.equal(await page.locator('#fNotes').inputValue(),'合成日誌原稿');
      for(const [button,tab] of [['學生待辦','student-dashboard'],['主管交辦','tasks'],['電訪表','contacts']]){
        await today.getByRole('button',{name:new RegExp(button)}).click();
        assert.ok(await page.locator('#tab-'+tab).isVisible());
        assert.equal(await today.isVisible(),false);
        await teacherNav.getByRole('button',{name:/填寫日誌/}).click();
        await entry.waitFor();
      }
      const todayLeave=today.getByRole('link',{name:/請假：送假單/});
      assert.ok(await todayLeave.isVisible(),'leave tile visible on the first screen without opening more');
      assert.equal(await todayLeave.getAttribute('href'),'https://bhcs-leave.web.app/');
      assert.equal(await todayLeave.getAttribute('target'),'_blank');
      const tileTop=(await todayLeave.boundingBox()).y;
      assert.ok(tileTop<844,'leave tile above the fold');
      if(width===390)await h.revealTeacherMore();
      const leave=page.getByRole('link',{name:'員工請假（另開分頁）'});
      assert.ok(await leave.isVisible());
      assert.equal(await leave.getAttribute('href'),'https://bhcs-leave.web.app/');
      assert.deepEqual(h.errors,[]);
      h.log(width+'px: workspace shell geometry, supervisor navigation, today shortcuts, opening saved journal, and compact leave entry passed');
    }finally{await h.finish();}
  }
})().catch(e=>{console.error(e);process.exitCode=1});
