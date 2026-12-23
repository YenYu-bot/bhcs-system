// 帳號：建立主管、新增老師、改密碼提醒、備援主管、忘記密碼、重設密碼、刪除老師清配對
const { launch } = require('./helpers'); const { eq, ok, includes } = require('./assert');
(async () => {
  const t = await launch(); const { page, log, toast, visible } = t;
  ok(!(await visible('#staffLeaveEntry')), 'staff leave link not shown before sign-in');
  await t.setupAdmin();
  ok(await visible('#adminPage'), 'admin page after setup');
  ok(!(await visible('#staffLeaveEntry')), 'staff leave link not shown in journal manager view');
  await t.addTeacher('合成老師甲', 'bhcst0091', '123456');
  const teachers = Object.values(await t.store().then(s => s.teachers));
  eq(teachers.map(x => [x.userId, x.mustChangePassword]), [['bhcst0091', true]], 'teacher doc');
  eq(await page.locator('.teacher-card .tag-yellow').count(), 1, '登入會提醒改密碼 tag');

  // 備援主管
  t.setPrompts(['boss@example.com', 'bosspass1']);
  await page.click('text=＋ 新增備援帳號'); await page.waitForTimeout(400);
  includes(await toast(), '備援主管帳號已建立');
  eq(Object.values((await t.store()).admins).map(a => a.email), ['boss@example.com'], 'admins doc');

  // 舊系統搬遷 UI 與函式已移除
  eq(await page.locator('#migLog').count(), 0, 'legacy migration log removed');
  eq(await page.evaluate(() => typeof window.runMigration), 'undefined', 'runMigration removed');

  // 老師登入 → 提醒（不強迫，保留稍後再說、無不再提醒）
  await t.logout();
  await page.fill('#loginUser', 'bhcst0091'); await page.fill('#loginPass', '123456');
  await page.click('#loginPage button:has-text("登入")'); await page.waitForTimeout(400);
  ok(await visible('#forcePassModal'), 'reminder shown');
  eq(await page.locator('#forcePassModal button:has-text("不再提醒")').count(), 0, 'no permanent dismiss button');
  eq(await page.locator('#forcePassModal button:has-text("稍後再說")').count(), 1, 'later button kept');
  await page.click('text=稍後再說'); await page.waitForTimeout(200);
  ok(!(await visible('#forcePassModal')) && await visible('#appPage'), 'dismissed, page usable');
  eq(Object.values((await t.store()).teachers)[0].mustChangePassword, true, 'mustChangePassword remains true after later');
  await page.evaluate(() => window.dismissPasswordReminder(true)); await page.waitForTimeout(100);
  eq(Object.values((await t.store()).teachers)[0].mustChangePassword, true, 'dismissPasswordReminder never clears flag');
  ok(await visible('#staffLeaveEntry'), 'staff leave link shown in teacher view');
  const leaveLink=page.locator('#staffLeaveEntry');
  eq(await leaveLink.getAttribute('href'), 'https://bhcs-leave.web.app/', 'fixed destination without credentials or query');
  eq(await leaveLink.getAttribute('target'), '_blank', 'journal stays open');
  eq(await leaveLink.getAttribute('rel'), 'noopener noreferrer', 'no opener or referral data');
  await page.context().route('https://bhcs-leave.web.app/', route => route.fulfill({
    contentType: 'text/html', body: '<title>員工請假測試替身</title>'
  }));
  const [leavePage] = await Promise.all([page.waitForEvent('popup'), leaveLink.click()]);
  await leavePage.waitForLoadState('domcontentloaded');
  eq(leavePage.url(), 'https://bhcs-leave.web.app/', 'teacher link opens the staff portal');
  eq(await leavePage.evaluate(() => [window.opener, document.referrer]), [null, ''], 'no opener or referrer reaches staff portal');
  await leavePage.close();
  ok(await visible('#appPage'), 'journal remains open after using staff leave link');
  await page.click('#appPage >> text=🔑 改密碼').catch(() => {});
  // 改密碼走 prompt
  await t.logout();
  await page.fill('#loginUser', 'bhcst0091'); await page.fill('#loginPass', '123456');
  await page.click('#loginPage button:has-text("登入")'); await page.waitForTimeout(400);
  ok(await visible('#forcePassModal'), 'reminder shown again on next login');
  await page.fill('#forcePass1', 'mynewpass9'); await page.fill('#forcePass2', 'mynewpass9'); await page.click('text=設定新密碼'); await page.waitForTimeout(400);
  includes(await toast(), '密碼已更新');
  eq(Object.values((await t.store()).teachers)[0].mustChangePassword, false, 'flag cleared');

  // 備援主管用 Email 登入
  await t.logout();
  await t.login('boss@example.com', 'bosspass1');
  ok(await visible('#adminPage'), 'backup admin → admin page');

  // 重設密碼 → 新 auth user、舊 teachers 文件刪除
  await page.click('text=⚙️ 帳號管理'); await page.waitForTimeout(200);
  t.setPrompts(['resetpw123']);
  await page.locator('.teacher-card', { hasText: '合成老師甲' }).locator('text=🔑 重設密碼').click(); await page.waitForTimeout(400);
  includes(await toast(), '密碼已重設');
  const s1 = await t.store();
  eq(Object.keys(s1.teachers).length, 1, 'one teacher doc after reset');
  ok(s1.logins.bhcst0091.authEmail.startsWith('bhcst0091-r'), 'new auth email');

  // 忘記密碼：空白和老師帳號均明確指出找主管，不寄信
  await t.logout();
  ok(!(await visible('#setupPass')), 'supervisor setup collapsed');
  await page.click('text=忘記密碼？');
  includes(await page.locator('#loginResetHelp').textContent(), '老師請聯絡主管');
  await page.fill('#loginUser','bhcst0091');
  await page.click('text=忘記密碼？');
  includes(await page.locator('#loginResetHelp').textContent(), '老師帳號不會收到重設信');
  eq(await page.evaluate(() => (window.__resetSent || []).length), 0, 'no mail for blank or teacher');
  await page.fill('#loginUser','admin');
  await page.click('text=忘記密碼？');
  includes(await page.locator('#loginResetHelp').textContent(), 'admin 無法收重設信');
  await page.fill('#loginUser','boss@example.com');
  await page.click('text=忘記密碼？');
  await page.getByText('我是備援主管，要寄重設信').click();
  eq(await page.locator('#loginResetEmail').inputValue(), 'boss@example.com', 'prefills actual Email');
  await page.locator('#loginResetEmail').fill('bhcst0091@BHCS.LOCAL');
  await page.getByRole('button',{name:'寄送重設信'}).click();
  includes(await page.locator('#loginResetResult').textContent(), '真實 Email');
  eq(await page.evaluate(() => (window.__resetSent || []).length), 0, 'no mail for synthetic domain');
  await page.locator('#loginResetEmail').fill('boss@example.com');
  await page.getByRole('button',{name:'寄送重設信'}).click();
  await page.locator('#loginResetResult').getByText(/若這個 Email 已綁定/).waitFor();
  eq(await page.evaluate(() => window.__resetSent), ['boss@example.com'], 'reset mail sent');

  // 刪除老師 → 配對清掉
  await t.login('admin', 'admin123');
  await t.seed(() => { window.__store.ctStudents = { s1: { name:'甲', phones:[], sourceClasses:['X'], teacherIds:['bhcst0091'], classTeachers:{X:'bhcst0091'}, active:true } }; });
  await page.click('text=⚙️ 帳號管理'); await page.waitForTimeout(200);
  await page.locator('.teacher-card', { hasText: '合成老師甲' }).locator('text=🗑 刪除').click(); await page.waitForTimeout(200);
  await page.click('#deleteModal button:has-text("確認刪除")'); await page.waitForTimeout(400);
  includes(await toast(), '已取消 1 位學生的配對');
  eq((await t.store()).ctStudents.s1.teacherIds, [], 'pairing cleared');
  log('auth.test OK');
  await t.finish();
})().catch(e => { console.error('FAILED', e); process.exit(1); });
