// 主管待辦清單：停課審核、電訪旗標、缺繳作業、抽查待審、本期電訪未完成；就地處理、跳轉、讀取失敗不當 0 筆
const { launch } = require('./helpers'); const { eq, ok, includes } = require('./assert');
(async () => {
  // 避免 UTC CI 在台灣午夜後以昨天視為 todayISO()；合成資料與台灣同仁瀏覽器一致。
  const t = await launch({timezoneId:'Asia/Taipei'}); const { page, log, visible } = t;
  await t.setupAdmin(); await t.addTeacher('王老師', 't1'); await t.addTeacher('李老師', 't2');
  const todo = page.locator('#adminTodo');
  const chip = name => todo.locator('.at-chip', { hasText: name }).locator('.at-chip-num').textContent();
  const section = key => todo.locator(`details[data-key="${key}"]`);
  const refresh = async () => { await todo.getByRole('button', { name: '重新整理', exact: true }).click(); await page.waitForTimeout(400); };

  // 沒有資料：全部 0、顯示沒有待辦
  await page.click('#adminTab0'); await page.waitForTimeout(400);
  eq(await todo.locator('.at-chip-num').allTextContents(), ['0', '0', '0', '0', '0', '0'], 'empty counts');
  includes(await todo.textContent(), '目前沒有待辦事項');

  // 塞合成資料
  const dates = await page.evaluate(() => {
    const iso = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(d);
    const today = iso(new Date()), old = iso(new Date(Date.now() - 9 * 86400000));
    const S = window.__store;
    S.classes = { c1: { name: '國一英文', teacherId: 't1', students: ['甲', '乙'] }, c2: { name: '國二數學', teacherId: 't2', students: ['丙'] } };
    S.closures = {
      k1: { date: today, dateEnd: '', scope: 'class', classIds: ['c1'], reason: '颱風', status: 'pending', createdBy: 't1', createdByName: '王老師' },
      k2: { date: today, dateEnd: '', scope: 'class', classIds: ['c2'], reason: '校外教學', status: 'pending', createdBy: 't2', createdByName: '李老師' },
      k3: { date: old, dateEnd: '', scope: 'all', classIds: [], reason: '國定假日', status: 'approved', createdBy: 'admin' }
    };
    S.ctStudents = {
      s1: { name: '小明', phones: [], sourceClasses: ['國一英文'], teacherIds: ['t1', 't2'], active: true },
      s2: { name: '小華', phones: [], sourceClasses: ['國一英文'], teacherIds: ['t1'], active: true },
      s3: { name: '停用生', phones: [], sourceClasses: [], teacherIds: ['t1'], active: false }
    };
    S.contacts = {
      f1: { studentId: 's1', studentName: '舊名', teacherId: 't1', teacherName: '王老師', date: today, method: 'phone', content: '家長想談轉班', followUp: '請主管回電', flag: true, flagResolvedAt: null },
      f2: { studentId: 's2', studentName: '小華', teacherId: 't1', teacherName: '王老師', date: '2026-01-05', method: 'line', content: '舊旗標', flag: true, flagResolvedAt: 123 },
      n1: { studentId: 's1', studentName: '小明', teacherId: 't2', teacherName: '李老師', date: today, method: 'noanswer', content: '未接', flag: false }
    };
    S.homeworkFollowups = {
      h1: { classId: 'c1', student: '甲', date: old, action: 'copy', status: 'pending' },
      h2: { classId: 'c1', student: '乙', date: today, action: 'test', status: 'pending' },
      h3: { classId: 'c2', student: '丙', date: today, action: 'copy', status: 'closed' }
    };
    S.tasks = { k1: { title: '聯絡簿抽查', status: 'open' } };
    S.taskSubs = {
      u1: { taskId: 'k1', teacherId: 't2', teacherName: '李老師', classId: 'c2', className: '國二數學', photos: [{}, {}], status: 'submitted', updatedAt: 1 },
      u2: { taskId: 'k1', teacherId: 't1', classId: 'c1', className: '國一英文', photos: [{}], status: 'approved', updatedAt: 2 },
      u3: { taskId: 'gone', teacherId: 't1', classId: 'c1', className: '國一英文', photos: [{}], status: 'submitted', updatedAt: 3 }
    };
    return { today, old };
  });
  await page.click('#adminPage >> text=🔄 更新'); await page.waitForTimeout(600);
  eq([await chip('停課申請'), await chip('需主管關注'), await chip('缺繳作業'), await chip('抽查照片'), await chip('電訪未完成')], ['2', '1', '2', '1', '2'], 'counts');
  eq(await page.locator('#ctFlagBadge').textContent(), '🚩 1', 'tab badge follows');

  // 有待辦的區自動展開；電訪進度預設收合
  eq(await Promise.all(['closures', 'flags', 'homework', 'tasks', 'contacts'].map(k => section(k).evaluate(d => d.open))), [true, true, true, true, false], 'open state');
  includes(await section('flags').textContent(), '小明', 'flag uses roster name');
  ok(!(await section('flags').textContent()).includes('舊旗標'), 'resolved flag hidden');
  const hw = await section('homework').textContent();
  includes(hw, '國一英文｜2 筆'); includes(hw, '王老師'); includes(hw, '已 9 天'); includes(hw, '今天登記');
  ok(hw.indexOf('甲') < hw.indexOf('乙'), 'oldest first');
  includes(await section('tasks').textContent(), '聯絡簿抽查');
  ok(!(await section('tasks').textContent()).includes('國一英文'), 'only submitted subs of existing tasks');
  await section('contacts').locator('summary').click();
  const ct = await section('contacts').textContent();
  includes(ct, '王老師'); includes(ct, '已完成 1 / 2'); includes(ct, '李老師'); includes(ct, '已完成 0 / 1');

  // 交辦：逾期排最前面，延期申請、待驗收、今天到期依序；沒到期的不列
  await page.evaluate(({ today, old }) => {
    const base = { kind: 'other', teacherId: 't1', teacherName: '王老師', instructions: 'x', createdAt: 1 };
    window.__store.learningAssignments = {
      a1: { ...base, title: '今天的交辦', status: 'assigned', dueDate: today }, a2: { ...base, title: '待驗收的交辦', status: 'submitted', dueDate: old },
      a3: { ...base, title: '逾期的交辦', status: 'assigned', dueDate: old }, a4: { ...base, title: '未到期的交辦', status: 'assigned', dueDate: '2099-01-01' },
      a5: { ...base, title: '要延期的交辦', status: 'assigned', dueDate: old, extension: 'asked', progress: { note: 'n', expected: '2099-01-02' } }
    };
    window.__store.tasks.k2 = { title: '逾期的抽查', status: 'open', dueDate: old, targets: [{ classId: 'c1', className: '國一英文', teacherId: 't1', teacherName: '王老師' }] };
  }, dates);
  await refresh();
  eq(await section('assign').locator('.at-name').allTextContents(), ['逾期的交辦', '逾期的抽查', '要延期的交辦', '待驗收的交辦', '今天的交辦'], 'assignment order');
  includes(await section('assign').textContent(), '王老師·國一英文');
  await section('assign').locator('summary').click();
  await section('assign').getByRole('button', { name: '處理 逾期的交辦' }).click(); await page.waitForTimeout(400);
  eq(await page.locator('#adminAssignmentType').inputValue(), 'other', 'opens the matching list');
  await page.evaluate(() => { window.__store.learningAssignments = {}; delete window.__store.tasks.k2; });
  await page.click('#adminTab0'); await page.waitForTimeout(500);
  eq(await chip('交辦'), '0', 'assignments cleared');

  // 就地處理：電訪旗標
  await section('flags').getByRole('button', { name: '✓ 標記已處理' }).click(); await page.waitForTimeout(300);
  ok((await t.store()).contacts.f1.flagResolvedAt > 0, 'flag resolved in store');
  eq((await t.store()).contacts.f1.flagResolvedBy, 'admin', 'resolved by admin');
  eq(await chip('需主管關注'), '0', 'flag count drops');
  ok(!(await visible('#ctFlagBadge')), 'tab badge cleared');

  // 就地處理：停課確認、駁回（要填原因）
  await section('closures').locator('.at-item', { hasText: '國一英文' }).getByRole('button', { name: '✅ 確認' }).click(); await page.waitForTimeout(400);
  eq((await t.store()).closures.k1.status, 'approved', 'closure approved');
  eq(await chip('停課申請'), '1', 'closure count drops');
  t.setPrompts(['日期填錯']);
  await section('closures').getByRole('button', { name: '❌ 駁回' }).click(); await page.waitForTimeout(400);
  const k2 = (await t.store()).closures.k2;
  eq([k2.status, k2.reviewNote], ['rejected', '日期填錯'], 'closure rejected with note');
  eq(await chip('停課申請'), '0', 'no closures left');
  includes(await section('closures').textContent(), '沒有待審核的停課申請');

  // 跳轉
  await section('homework').getByRole('button', { name: '到未繳交作業 →' }).click(); await page.waitForTimeout(400);
  ok(await visible('#admin-tab-homework'), 'jump to homework tab');
  includes(await page.locator('#adminHomeworkFollowup').textContent(), '尚未補交（2 筆）');
  // 回總覽會重讀
  await page.evaluate(() => { window.__store.homeworkFollowups.h2.status = 'closed'; });
  await page.click('#adminTab0'); await page.waitForTimeout(500);
  eq(await chip('缺繳作業'), '1', 'reloads when returning to overview');

  // 讀取失敗不當成 0 筆
  await page.evaluate(() => { window.__store.homeworkFollowups.bad = null; });
  await refresh();
  eq(await chip('缺繳作業'), '！', 'error chip');
  includes(await section('homework').textContent(), '不代表沒有待辦');
  includes(await todo.textContent(), '有 1 區讀取失敗');
  eq(await chip('抽查照片'), '1', 'other sections still load');
  await page.evaluate(() => { delete window.__store.homeworkFollowups.bad; });
  await section('homework').getByRole('button', { name: '重新讀取這一區' }).click(); await page.waitForTimeout(400);
  eq(await chip('缺繳作業'), '1', 'section retry');

  // 登出清空
  await t.logout();
  eq(await todo.evaluate(n => n.childElementCount), 0, 'cleared on logout');
  t.errors.splice(0, t.errors.length, ...t.errors.filter(e => !/admin todo homework/.test(e)));
  log('admin-todo.test OK');
  await t.finish();
})().catch(e => { console.error('FAILED', e); process.exit(1); });
