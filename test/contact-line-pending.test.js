// LINE 待回覆：不算完成、算聯絡嘗試；家長回覆後在同一筆補成完成；舊的 LINE 紀錄照舊算完成；現有 GAS 晚報不改也正確
const { launch } = require('./helpers'); const { eq, ok, includes } = require('./assert');
const fs = require('fs'), path = require('path');
const gas = fs.readFileSync(path.join(__dirname, '../gas/Code.gs'), 'utf8');
const take = (a, b) => { const i = gas.indexOf(a), j = gas.indexOf(b, i + 1); ok(i >= 0 && j > i, a); return gas.slice(i, j); };
const gasDone = new Function(`var CT_COUNT_NOANSWER = false, CT_CYCLE_START_DAY = 11; function pad2_(n){return String(n).padStart(2,'0');}
${take('function ctPeriodOf_', 'function daysBetween_')}
${take('function contactDoneForPeriod_', 'function contactSummary_')}
return contactDoneForPeriod_;`)();
const DEC = { from:'2026-12-11', to:'2027-01-10' };
const reported = (contacts, iso) => { const done = {}; gasDone(Object.values(contacts), DEC, iso, done); return Object.keys(done).sort(); };

(async () => {
  const t = await launch({ viewport:{ width:390, height:844 }, timezoneId:'Asia/Taipei' }); const { page, log, toast } = t;
  await page.clock.setFixedTime(new Date('2026-12-15T04:00:00Z'));
  await t.seed(() => {
    const S = window.__store, st = name => ({ name, phones:['0900000001'], sourceClasses:['X班'], teacherIds:['t1'], classTeachers:{X班:'t1'}, active:true });
    const row = (studentId, date, method, more = {}) => ({ studentId, studentName:S.ctStudents[studentId].name, teacherId:'t1', teacherName:'T', date, method, callee:'母親', content:'合成內容', ...more });
    S.ctStudents = { a:st('甲'), b:st('乙'), c:st('丙'), d:st('丁') };
    // 11 月份除了丙都已完成；乙有一筆改版前登記的 LINE
    S.contacts = { a11:row('a','2026-11-20','phone'), b11:row('b','2026-11-20','phone'), d11:row('d','2026-11-20','phone'),
      old:row('b','2026-12-12','line'), d12:row('d','2026-12-13','noanswer') };
  });
  await t.setupAdmin(); await t.addTeacher('T', 't1'); await t.logout(); await t.login('t1', 'teach123');
  await page.click('#appPage >> text=📞 電訪表'); await page.waitForTimeout(300);
  const card = name => page.locator('#ctTeacherList .card').filter({ has:page.locator('div[style*="font-size:15px"]', { hasText:name }) });
  const summary = () => page.locator('#ctTeacherSummary').textContent();
  const row = async sid => Object.entries((await t.store()).contacts).filter(([, c]) => c.studentId === sid).sort((x, y) => x[1].date < y[1].date ? 1 : -1)[0];
  includes(await summary(), '1 / 4', 'legacy LINE record still counts');
  includes(await card('乙').textContent(), '已填');

  // 登記待回覆
  const addWaiting = async name => {
    await card(name).locator('text=＋ 新增電訪').click(); await page.waitForTimeout(150);
    await page.selectOption('#ctfMethod', { label:'LINE 待回覆' });
    await page.fill('#ctfContent', '傳訊說明段考進步');
    await page.click('#ctModal >> text=☁️ 儲存'); await page.waitForTimeout(300);
  };
  eq(await page.locator('#ctfMethod option').allTextContents(), ['電話','LINE 已回覆','LINE 待回覆','面談','未接通'], 'method choices');
  await addWaiting('甲'); await addWaiting('丙');
  let [aid, a] = await row('a');
  eq([a.method, a.pendingVia, a.date, a.creditPeriod, a.creditPolicy], ['noanswer','line','2026-12-15',undefined,undefined], 'stored as an attempt');
  includes(await summary(), '1 / 4', 'waiting does not complete');
  includes(await card('甲').textContent(), '未填（已嘗試 1 次）'); includes(await card('甲').textContent(), 'LINE 待回覆');
  includes(await card('甲').textContent(), '最近電訪：2026-12-15　LINE 待回覆');
  ok(!(await card('丁').textContent()).includes('LINE'), 'a missed call is not shown as LINE');
  eq(reported((await t.store()).contacts, '2026-12-15'), ['t1|b'], 'deployed GAS report: waiting is unfinished, legacy LINE is finished');

  // 一般編輯保持待回覆
  await card('甲').locator('div[data-journal-click="ctToggleStudent"]').click(); await page.waitForTimeout(300);
  const entry = () => card('甲').locator('div[style*="border-bottom"]', { hasText:'傳訊說明段考進步' });
  includes(await entry().textContent(), 'LINE 待回覆（不計）');
  await entry().locator('button:has-text("✏️")').click(); await page.waitForTimeout(150);
  eq([await page.inputValue('#ctfMethod'), await page.inputValue('#ctfDate')], ['linewait','2026-12-15'], 'edit keeps the state');
  await page.fill('#ctfFollowUp', '週五再聯絡'); await page.click('#ctModal >> text=☁️ 儲存'); await page.waitForTimeout(300);
  [, a] = await row('a'); eq([a.method, a.pendingVia, a.followUp], ['noanswer','line','週五再聯絡'], 'plain edit does not complete');

  // 家長回覆：同一筆補成完成，要寫回覆內容，日期可改成回覆那天
  await page.clock.setFixedTime(new Date('2026-12-19T04:00:00Z'));
  await entry().locator('text=家長已回覆').click(); await page.waitForTimeout(150);
  eq([await page.inputValue('#ctfMethod'), await page.inputValue('#ctfDate')], ['line','2026-12-19'], 'completion defaults to today');
  ok(await page.evaluate(() => { const m = document.querySelector('#ctModal .modal'), s = document.getElementById('ctfMethod').getBoundingClientRect(); return m.scrollWidth <= m.clientWidth && s.right <= innerWidth; }), 'form fits a phone');
  await page.selectOption('#ctfMethod', 'linewait'); eq(await page.inputValue('#ctfDate'), '2026-12-15', 'switching back restores the sent date');
  await page.selectOption('#ctfMethod', 'line');
  await page.click('#ctModal >> text=☁️ 儲存'); await page.waitForTimeout(200);
  includes(await toast(), '家長回覆了什麼'); eq((await row('a'))[1].method, 'noanswer', 'a reply must be written');
  await page.fill('#ctfDate', '2026-12-18');
  await page.fill('#ctfContent', await page.inputValue('#ctfContent') + '會陪孩子訂正');
  await page.click('#ctModal >> text=☁️ 儲存'); await page.waitForTimeout(300);
  const before = Object.keys((await t.store()).contacts).length;
  const [id2, a2] = await row('a');
  eq([id2, before], [aid, 7], 'same record, nothing added');
  eq([a2.method, a2.pendingVia, a2.date, a2.lineSentDate, a2.creditPeriod, a2.creditPolicy], ['line','','2026-12-18','2026-12-15',undefined,1], 'completed on the real contact date');
  includes(a2.content, '傳訊說明段考進步\n家長回覆：會陪孩子訂正');
  includes(await summary(), '2 / 4'); includes(await card('甲').textContent(), '2026-12-15 傳訊');
  eq(await card('甲').locator('text=家長已回覆').count(), 0, 'no button once completed');

  // 欠 11 月份的丙：補成完成時和新登記一樣先補最早欠的一期
  await card('丙').locator('div[data-journal-click="ctToggleStudent"]').click(); await page.waitForTimeout(300);
  await card('丙').locator('text=家長已回覆').click(); await page.waitForTimeout(150);
  await page.locator('#ctfContent').press('End'); await page.fill('#ctfContent', '傳訊說明段考進步\n家長回覆：謝謝老師');
  await page.click('#ctModal >> text=☁️ 儲存'); await page.waitForTimeout(300);
  const [, c] = await row('c'); eq([c.method, c.date, c.creditPeriod], ['line','2026-12-19','2026-11'], 'credited like a new contact');
  includes(await summary(), '2 / 4');
  eq(reported((await t.store()).contacts, '2026-12-19'), ['t1|a','t1|b'], 'GAS agrees with the page');

  // 主管：未填名單、統計、匯出、列印都分得出來
  await addWaiting('丁');
  await t.logout(); await t.login('admin', 'admin123');
  await page.evaluate(() => adminSwitchTab('contacts')); await page.waitForTimeout(300);
  await page.click('#ctSubTabs >> text=🔎 未填回報'); await page.waitForTimeout(300);
  const missing = await page.locator('#ctMissingOut').textContent();
  includes(missing, '其中 LINE 待回覆 1'); includes(missing, '丁（X班）・LINE 待回覆'); ok(!missing.includes('丙（X班）・LINE 待回覆'), 'completed one is not waiting');
  const read = async dl => fs.readFileSync(await dl.path(), 'utf8');
  let [dl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => ctExportMissingCSV())]);
  const status = await read(dl); includes(status, '未填（LINE 待回覆）'); includes(status, '已填');
  await page.click('#ctSubTabs >> text=紀錄'); await page.waitForTimeout(300);
  includes(await page.locator('#ctRecordsOut').textContent(), 'LINE 待回覆');
  [dl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => ctExportAdmin('csv'))]);
  const csv = await read(dl); includes(csv, 'LINE 待回覆'); includes(csv.split('\r\n')[0], '先前傳訊日期'); includes(csv, '2026-12-15'); includes(csv, '未接通');
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => { ctExportAdmin('print'); })]);
  await popup.waitForLoadState(); const printed = await popup.locator('body').textContent();
  includes(printed, 'LINE 待回覆'); includes(printed, '2026-12-15 傳訊'); await popup.close();
  log('contact-line-pending.test OK');
  await t.finish();
})().catch(e => { console.error('FAILED', e); process.exit(1); });
