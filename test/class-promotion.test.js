const assert = require('node:assert/strict');
const {launch} = require('./helpers');

(async()=>{
  const width=process.env.MOBILE==='0'?1280:390;
  const t=await launch({viewport:{width,height:850}}), {page}=t;
  try {
    page.setDefaultTimeout(6000);
    await t.setupAdmin();
    await t.addTeacher('合成甲師','teacher_a');
    await t.addTeacher('合成乙師','teacher_b');
    await t.seed(()=>{
      window.__store.classes={old:{name:'合成原班',teacherId:'teacher_a',students:['甲','乙'],createdAt:1,memberIds:['co']}};
      window.__store.entries={past:{classId:'old',notes:'原班的歷史'}};
    });
    const old=(await t.store()).classes.old, history=(await t.store()).entries;
    const tab=page.locator('#adminPage .tab').filter({hasText:'升班管理'});
    const open=async()=>{
      await tab.click();
      await page.locator('#promoteClassList [data-journal-click="openPromotePanel"]').first().click();
      await page.locator('#promoteNewName').fill('合成新班');
      await page.locator('#promoteNewTeacher').selectOption('teacher_b');
    };
    const submit=page.locator('#promoteSubmit');
    await open();
    await page.context().setOffline(true);
    await submit.click();
    assert.match(await t.toast(),/離線/);
    assert.deepEqual((await t.store()).classes,{old});
    await page.context().setOffline(false);
    await t.seed(()=>window.__rejectMockTransaction=true);
    await submit.click();
    await page.locator('#toast').filter({hasText:'無法確認升班結果'}).waitFor();
    assert.deepEqual((await t.store()).classes,{old});
    assert.equal(await submit.isEnabled(),true);
    await t.seed(()=>{
      window.__rejectMockTransaction=false;
      window.__beforeMockTransaction=()=>window.__store.classes.old.students.push('臨時加入');
    });
    await submit.click();
    await page.locator('#toast').filter({hasText:'原班已異動'}).waitFor();
    assert.deepEqual((await t.store()).classes,{old:{...old,students:['甲','乙','臨時加入']}});
    await open();
    await t.seed(()=>window.__store.classes.old.archived=true);
    await submit.click();
    assert.equal(Object.keys((await t.store()).classes).length,1);
    await t.seed(()=>delete window.__store.classes.old.archived);
    await open();
    const fields=page.locator('#promoteStudentList input');
    await fields.first().fill('甲改名');
    await page.locator('#promoteStudentList button').nth(1).click();
    await page.locator('#promotePanel').getByRole('button',{name:'新增學生'}).click();
    await fields.last().fill('丙');
    await page.evaluate(()=>{document.querySelector('#promoteSubmit').click();window.executePromote();});
    await page.locator('#promoteClassList').getByText('已封存',{exact:true}).waitFor();
    const data=await t.store(), all=Object.values(data.classes);
    assert.equal(all.length,2);
    const next=all.find(c=>c.promotedFrom==='old');
    assert.equal(next.name,'合成新班');
    assert.equal(next.teacherId,'teacher_b');assert.equal(next.teacherName,'合成乙師');
    assert.equal(next.promotedFromName,old.name);
    assert.deepEqual(next.students,['甲改名','臨時加入','丙']);
    assert.deepEqual(data.classes.old,{...old,students:['甲','乙','臨時加入'],archived:true,archivedNote:'升班至 合成新班',archivedAt:next.createdAt});
    assert.deepEqual(data.entries,history);
    assert.deepEqual(t.errors,[]);
    t.log('Atomic promotion: offline, rejected, stale, archived, edited roster, double-submit, preserved history at '+width+'px OK');
  }finally{await t.finish();}
})().catch(e=>{console.error(e);process.exitCode=1;});
