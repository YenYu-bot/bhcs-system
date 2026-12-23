// 百宏靈獸安全回歸：單引號／HTML 特殊字元學生名、加分原因、分組、以及 beast.html 學生頁無內聯事件與 XSS 防護
const { launch } = require('./helpers');
const { eq, ok, includes } = require('./assert');

(async () => {
  const t = await launch({ path: 'beasts.html' });
  const { page, log } = t;
  const wait = (ms = 250) => page.waitForTimeout(ms);

  const trickyName = `O'Brien"<img src=x onerror="window.__xss='name'">`;
  const trickyReason = `Teacher's "A+" <img src=x onerror="window.__xss='reason'">`;

  await page.evaluate(([sName, rLabel]) => {
    window.__users['t1@bhcs.local'] = { uid: 'uidT', password: 'teach123' };
    window.__store.teachers = { uidT: { userId: 't1', name: '老師甲', authEmail: 't1@bhcs.local' } };
    window.__store.logins = { t1: { authEmail: 't1@bhcs.local', uid: 'uidT' } };
    window.__store.classes = { c1: { teacherId: 't1', name: '合成安全班', students: [sName] } };
    window.__store.beastConfig = {
      main: {
        reasons: [{ label: rLabel, pts: 2 }]
      }
    };
  }, [trickyName, trickyReason]);

  await page.fill('#loginUser', 't1');
  await page.fill('#loginPass', 'teach123');
  await page.click('#loginPage button:has-text("登入")');
  await wait(500);
  await page.selectOption('#classSelect', 'c1');
  await wait(300);

  // 1. 選獸（學生姓名含單引號與 HTML 標籤）
  eq(await page.locator('#beastGrid [onclick], #beastGrid [onerror]').count(), 0, 'no inline handlers in beastGrid');
  await page.locator('#beastGrid .beast-card.unassigned').first().click();
  await wait(200);
  await page.click('#pickGrid .pick-card:has-text("青龍")');
  await wait(400);
  const storeAfterPick = await t.store();
  const bid = Object.keys(storeAfterPick.beasts)[0];
  ok(!!bid, 'beast created for tricky student name');
  eq(storeAfterPick.beasts[bid].name, trickyName, 'student name preserved verbatim');

  // 2. 分組（過去 setGroup 會因單引號在 onclick 內逸出斷裂）
  await page.click('button:has-text("分組")');
  await wait(200);
  eq(await page.locator('#grpList [onclick]').count(), 0, 'no inline onclick in grpList');
  await page.locator('#grpList .grp-pick.g2').first().click();
  await wait(300);
  const groups = (await t.store()).beastClass.c1.groups;
  eq(Object.values(groups), [2], 'group assigned safely for apostrophe student name');
  await page.click('#grpOv button.tool-x');
  await wait(150);

  // 3. 學生面板：含單引號與 HTML 的加分原因按鈕
  await page.locator('#beastGrid .beast-card[data-id]').first().click();
  await wait(200);
  await page.click('#actBar button:has-text("詳細")');
  await wait(300);
  eq(await page.locator('#st-award [onclick]').count(), 0, 'no inline onclick in st-award');
  await page.locator('#st-award .reason-btn').first().click();
  await wait(300);
  eq((await t.store()).beasts[bid].pts, 2, 'tricky reason awarded +2 without breaking JS');

  // 確認 beasts.html 未觸發任何 XSS 或腳本錯誤
  eq(await page.evaluate(() => window.__xss), undefined, 'no XSS on beasts.html');
  eq(t.errors.length, 0, 'no page errors on beasts.html');

  // 4. beast.html 學生頁：驗證惡意 beast key 與 items key 皆安全轉義，且衣櫃事件委派正常
  const dump = await t.store();
  dump.beasts[bid].beast = `qinglong' onerror='window.__xss="beast"`;
  dump.beasts[bid].items = { [`<img src=x onerror="window.__xss='item'">`]: 3 };
  dump.beasts[bid].decoOwned = ['frame-bronze'];
  dump.beasts[bid].equip = {};

  await page.addInitScript(s => { window.__store = s; }, dump);
  await page.goto(page.url().replace(/beasts\.html.*$/, '') + 'beast.html?t=' + bid);
  await wait(500);

  eq(await page.locator('#view [onclick], #view [onerror]').count(), 0, 'no inline handlers in beast-view');
  includes(await page.locator('#view').textContent(), trickyName, 'escaped tricky name rendered as text');
  includes(await page.locator('#view .sv-items').textContent(), '<img src=x onerror="window.__xss=\'item\'"> ×3', 'escaped item key rendered as text');

  // 衣櫃換裝透過 data-wear-cat / data-wear-id 委派運作
  await page.click('#view .deco-chip:has-text("青銅")');
  await wait(300);
  eq((await t.store()).beasts[bid].equip.frame, 'frame-bronze', 'wardrobe equip via delegation works');
  await page.click('#view .deco-chip:has-text("青銅")');
  await wait(300);
  eq((await t.store()).beasts[bid].equip.frame, undefined, 'wardrobe unequip via delegation works');

  eq(await page.evaluate(() => window.__xss), undefined, 'no XSS on beast.html');
  eq(t.errors.length, 0, 'no page errors on beast.html');

  log('beasts-safety.test OK');
  await t.finish();
})().catch(e => { console.error('FAILED', e); process.exit(1); });
