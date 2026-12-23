// 抽查照片白名單與燈箱 DOM 安全測試：僅允許 Firestore doc 的 data:image/(jpeg|png|webp);base64,...；拒絕 kind:'url'、javascript: 與非法 data URI
const assert = require('node:assert/strict');
const { launch } = require('./helpers');

(async () => {
  const t = await launch({ viewport: { width: 1280, height: 900 } }), { page } = t;
  const adminTab = () => page.locator('#adminPage').getByRole('button', { name: /主管交辦/ }).click();
  try {
    const validJpeg = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 40; c.height = 30;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 40, 30);
      return c.toDataURL('image/jpeg', 0.8);
    });
    const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
    const validWebp = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';

    await t.setupAdmin();
    await t.addTeacher('合成老師甲', 'photo_t1');
    await page.evaluate(([jpeg, png, webp]) => {
      window.__store.tasks = {
        t1: { title: '抽查照片安全測試', desc: '合成任務', status: 'open', minPhotos: 1, assignees: ['photo_t1'], createdAt: 1000 }
      };
      window.__store.taskPhotos = {
        p_jpeg: { taskId: 't1', teacherId: 'photo_t1', data: jpeg, createdAt: 1001 },
        p_png:  { taskId: 't1', teacherId: 'photo_t1', data: png, createdAt: 1002 },
        p_webp: { taskId: 't1', teacherId: 'photo_t1', data: webp, createdAt: 1003 },
        p_js:   { taskId: 't1', teacherId: 'photo_t1', data: 'javascript:window.__xss=1', createdAt: 1004 },
        p_html: { taskId: 't1', teacherId: 'photo_t1', data: 'data:text/html;base64,PHNjcmlwdD53aW5kb3cuX194c3M9MTwvc2NyaXB0Pg==', createdAt: 1005 },
        p_ext:  { taskId: 't1', teacherId: 'photo_t1', data: 'https://res.cloudinary.com/demo/image/upload/sample.jpg', createdAt: 1006 }
      };
      window.__store.taskSubs = {
        s1: {
          taskId: 't1', teacherId: 'photo_t1', teacherName: '合成老師甲', className: '合成甲班', status: 'submitted',
          photos: [
            { kind: 'doc', id: 'p_jpeg' },
            { kind: 'doc', id: 'p_png' },
            { kind: 'doc', id: 'p_webp' },
            { kind: 'doc', id: 'p_js' },
            { kind: 'doc', id: 'p_html' },
            { kind: 'doc', id: 'p_ext' },
            { kind: 'url', url: 'javascript:window.__xss=2' },
            { kind: 'url', url: 'https://res.cloudinary.com/demo/image/upload/sample.jpg' }
          ]
        }
      };
    }, [validJpeg, validPng, validWebp]);

    await adminTab();
    const card = page.locator('#adminTaskList > .card').filter({ hasText: '抽查照片安全測試' });
    await card.getByRole('button', { name: /檢視/ }).click();
    await card.locator('img').first().waitFor();

    // 只有 3 張合法的 data:image/(jpeg|png|webp) 應渲染為 <img>；其餘 5 筆非法／url 皆不可渲染為 <img>
    const imgs = card.locator('img');
    assert.equal(await imgs.count(), 3, 'only valid jpeg/png/webp doc photos render as img');
    const srcs = await imgs.evaluateAll(els => els.map(el => el.getAttribute('src')));
    assert.deepEqual(srcs, [validJpeg, validPng, validWebp], 'exact allowlisted srcs');

    // 點擊合法照片開啟燈箱，驗證 DOM 結構與下載屬性（無 inline onclick）
    await imgs.nth(0).click();
    const lb = page.locator('#photoLightbox');
    await lb.waitFor({ state: 'visible' });
    assert.equal(await lb.locator('img').getAttribute('src'), validJpeg, 'lightbox img src');
    assert.equal(await lb.locator('a').getAttribute('href'), validJpeg, 'lightbox download href');
    assert.equal(await lb.locator('a').getAttribute('download'), '作業抽查.jpg', 'jpeg download filename');
    assert.equal(await lb.locator('button[aria-label="關閉"]').getAttribute('onclick'), null, 'no inline onclick on close button');
    await lb.locator('button[aria-label="關閉"]').click();
    await lb.waitFor({ state: 'hidden' });

    // PNG 與 WebP 副檔名正確且可關閉
    await imgs.nth(1).click();
    await lb.waitFor({ state: 'visible' });
    assert.equal(await lb.locator('a').getAttribute('download'), '作業抽查.png', 'png download filename');
    await page.keyboard.press('Escape');
    await lb.waitFor({ state: 'hidden' });

    await imgs.nth(2).click();
    await lb.waitFor({ state: 'visible' });
    assert.equal(await lb.locator('a').getAttribute('download'), '作業抽查.webp', 'webp download filename');
    await lb.locator('button[aria-label="關閉"]').click();
    await lb.waitFor({ state: 'hidden' });

    // 直接呼叫 openPhotoView 測試各種非法來源，均必須被阻擋且燈箱不可開啟
    for (const [kind, key] of [
      ['url', 'javascript:window.__xss=3'],
      ['url', 'https://res.cloudinary.com/demo/image/upload/sample.jpg'],
      ['url', validJpeg],
      ['doc', 'p_js'],
      ['doc', 'p_html'],
      ['doc', 'p_ext']
    ]) {
      await page.evaluate(([k, v]) => window.openPhotoView(k, v), [kind, key]);
      assert.equal(await lb.isVisible(), false, `blocked openPhotoView(${kind}, ${key})`);
    }
    assert.equal(await page.evaluate(() => window.__xss || 0), 0, 'no script execution');

    // 老師端畫面同樣只渲染 3 張合法圖片，且單筆超過 30 張時上傳前即阻擋不寫入 taskPhotos
    await t.logout();
    await t.login('photo_t1', 'teach123');
    await t.revealTeacherMore();
    await page.locator('#teacherAssignmentsTab').click();
    const tCard = page.locator('#teacherTaskList > .card').filter({ hasText: '抽查照片安全測試' });
    await tCard.locator('img').first().waitFor();
    assert.equal(await tCard.locator('img').count(), 3, 'teacher view also renders only 3 valid photos');

    await page.evaluate(() => {
      window.__store.classes = { c_cap: { teacherId: 'photo_t1', name: '合成甲班', students: [] } };
      window.__store.tasks.t_cap = { title: '上限測試任務', desc: '合成', status: 'open', minPhotos: 1, assignees: ['photo_t1'], createdAt: 2000 };
      window.__store.taskSubs.s_cap = {
        taskId: 't_cap', teacherId: 'photo_t1', teacherName: '合成老師甲', classId: 'c_cap', className: '合成甲班', studentName: '',
        status: 'submitted', photos: Array.from({ length: 29 }, (_, i) => ({ kind: 'doc', id: 'exist_' + i }))
      };
    });
    await t.logout();
    await t.login('photo_t1', 'teach123');
    await t.revealTeacherMore();
    await page.locator('#teacherAssignmentsTab').click();
    const capCard = page.locator('#teacherTaskList > .card').filter({ hasText: '上限測試任務' });
    await capCard.getByRole('button', { name: /上傳作業/ }).click();
    await page.locator('#taskClassSel').selectOption({ label: '合成甲班' });
    const pngBuf = Buffer.from(validPng.split(',')[1], 'base64');
    await page.locator('#taskPhotoInput').setInputFiles([
      { name: 'a.png', mimeType: 'image/png', buffer: pngBuf },
      { name: 'b.png', mimeType: 'image/png', buffer: pngBuf }
    ]);
    await page.waitForFunction(() => document.querySelectorAll('#taskPhotoPreview img').length === 2);
    const beforePhotos = Object.keys((await t.store()).taskPhotos).length;
    await page.locator('#taskUploadPanel').getByRole('button', { name: /送出/ }).click();
    await page.getByText('每筆繳交最多 30 張，請分批或刪減', { exact: true }).waitFor();
    const afterPhotos = Object.keys((await t.store()).taskPhotos).length;
    assert.equal(afterPhotos, beforePhotos, 'must block before uploading any taskPhotos');

    assert.equal(t.errors.length, 0, 'no uncaught page errors');
    t.log('test OK: task photo allowlist, DOM lightbox, and 30-photo pre-upload cap');
  } finally {
    await t.finish();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
