const assert=require('node:assert/strict');
const {launch}=require('./helpers');
(async()=>{
  const t=await launch({viewport:{width:390,height:850}}),{page}=t;
  try{
    await t.setupAdmin();await t.addTeacher('合成老師','owner');
    await t.seed(()=>{
      const s=window.__store;
      s.classes={
        c1:{name:'刪除測試班',teacherId:'owner',students:['待補','已補']},
        c2:{name:'其他測試班',teacherId:'owner',students:['待補']}
      };
      const row={teacherId:'owner',teacherName:'合成老師',classId:'c1',className:'刪除測試班',date:'2026-12-01',
        students:['待補','已補'],attendance:{待補:'present',已補:'present'},homework:{待補:'missing',已補:'missing'},savedAt:10};
      s.entries={legacy:row, ambiguous:{...row,date:'2026-12-02',savedAt:11}, second:{...row,date:'2026-12-02',savedAt:12}};
      const follow={classId:'c1',date:'2026-12-01',student:'待補',status:'pending',action:'copy'};
      s.homeworkFollowups={pending:follow,closed:{...follow,status:'closed',student:'已補'},
        otherDate:{...follow,date:'2026-12-02'},otherClass:{...follow,classId:'c2'}};
      s['homeworkFollowups/closed/evidence']={work:{image:'合成補交照片'}};
    });
    await t.logout();await t.login('owner','teach123');await t.revealTeacherMore(); await page.getByRole('button',{name:/歷史記錄/}).click();
    await page.locator('#historyList button[onclick^="delEntry"]').first().waitFor({state:'attached'});
    await page.evaluate(()=>window.delEntry(0));
    await page.getByText('同班同日有多筆日誌，無法判定欠繳歸屬，日誌未刪除。請先請主管核對。',{exact:true}).waitFor();
    assert.equal(Object.keys((await t.store()).entries).length,3);
    await page.evaluate(()=>window.delEntry(2));
    await page.getByText('已刪除日誌，並作廢 1 筆欠繳待辦。',{exact:true}).waitFor();
    const data=await t.store();
    assert.equal(data.entries.legacy,undefined);
    assert.equal(data.homeworkFollowups.pending.status,'voided');
    assert.equal(data.homeworkFollowups.pending.voidReason,'journalDeleted');
    assert.equal(data.homeworkFollowups.pending.voidedJournalId,'legacy');
    assert.equal(data.homeworkFollowups.closed.status,'closed');
    assert.equal(data['homeworkFollowups/closed/evidence'].work.image,'合成補交照片');
    assert.equal(data.homeworkFollowups.otherDate.status,'pending');
    assert.equal(data.homeworkFollowups.otherClass.status,'pending');
    await page.getByRole('button',{name:/學生待辦/}).click();
    await page.locator('#teacherStudentDashboard').getByText('待補',{exact:true}).first().waitFor();
    const tasks=page.locator('#teacherStudentDashboard .sd-task');
    await tasks.filter({hasText:'其他測試班'}).filter({hasText:'2026-12-01'}).waitFor();
    await tasks.filter({hasText:'刪除測試班'}).filter({hasText:'2026-12-02'}).waitFor();
    assert.equal(await tasks.filter({hasText:'刪除測試班'}).filter({hasText:'2026-12-01'}).count(),0);
    assert.equal(t.errors.length,0);
    t.log('test OK: journal deletion voids pending rows only; legacy ID, duplicate journal, other date/class, proof and dashboard');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exitCode=1;});
