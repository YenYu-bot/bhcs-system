// 抽查照片 Firestore 規則測試：taskPhotos 僅接受 data:image/(jpeg|png|webp);base64；taskSubs.photos 僅接受 {kind:'doc', id} 並拒絕 kind:'url' 與 javascript:
const fs = require('node:fs');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { collection, doc, getDoc, getDocs, query, setDoc, updateDoc, where, writeBatch } = require('firebase/firestore');

(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw Error('Use only the Firestore emulator.');
  const env = await initializeTestEnvironment({
    projectId: 'demo-bhcs-task-photos',
    firestore: { rules: fs.readFileSync('firestore.rules', 'utf8') }
  });
  try {
    await env.withSecurityRulesDisabled(async c => {
      const db = c.firestore();
      await setDoc(doc(db, 'teachers', 't1Uid'), { userId: 't1', name: '合成老師甲' });
      await setDoc(doc(db, 'teachers', 't2Uid'), { userId: 't2', name: '合成老師乙' });
    });

    const t1 = env.authenticatedContext('t1Uid', { email: 't1@bhcs.local' }).firestore();
    const t2 = env.authenticatedContext('t2Uid', { email: 't2@bhcs.local' }).firestore();
    const admin = env.authenticatedContext('adminUid', { email: 'admin@bhcs.local' }).firestore();
    const guest = env.unauthenticatedContext().firestore();

    const validJpeg = 'data:image/jpeg;base64,/9j/2Q==';
    const validPng  = 'data:image/png;base64,iVBORw0KGgo=';
    const validWebp = 'data:image/webp;base64,UklGRh4=';

    // 1. taskPhotos：合法 JPEG / PNG / WebP 應允許
    await assertSucceeds(setDoc(doc(t1, 'taskPhotos', 'ok_jpeg'), { taskId: 'task1', teacherId: 't1', data: validJpeg, createdAt: 1 }));
    await assertSucceeds(setDoc(doc(t1, 'taskPhotos', 'ok_png'),  { taskId: 'task1', teacherId: 't1', data: validPng,  createdAt: 2 }));
    await assertSucceeds(setDoc(doc(t1, 'taskPhotos', 'ok_webp'), { taskId: 'task1', teacherId: 't1', data: validWebp, createdAt: 3 }));

    // 2. taskPhotos：非法協定、外部網址、SVG/HTML、缺欄位、超長、冒用他人與未登入一律拒絕
    await assertFails(setDoc(doc(t1, 'taskPhotos', 'bad_js'),       { taskId: 'task1', teacherId: 't1', data: 'javascript:alert(1)', createdAt: 4 }));
    await assertFails(setDoc(doc(t1, 'taskPhotos', 'bad_cld'),      { taskId: 'task1', teacherId: 't1', data: 'https://res.cloudinary.com/demo/image/upload/x.jpg', createdAt: 5 }));
    await assertFails(setDoc(doc(t1, 'taskPhotos', 'bad_https'),    { taskId: 'task1', teacherId: 't1', data: 'https://example.com/x.jpg', createdAt: 6 }));
    await assertFails(setDoc(doc(t1, 'taskPhotos', 'bad_html'),     { taskId: 'task1', teacherId: 't1', data: 'data:text/html;base64,PHNjcmlwdD4=', createdAt: 7 }));
    await assertFails(setDoc(doc(t1, 'taskPhotos', 'bad_svg'),      { taskId: 'task1', teacherId: 't1', data: 'data:image/svg+xml;base64,PHN2Zz4=', createdAt: 8 }));
    await assertFails(setDoc(doc(t1, 'taskPhotos', 'bad_missing'),  { taskId: 'task1', teacherId: 't1', createdAt: 9 }));
    await assertFails(setDoc(doc(t1, 'taskPhotos', 'bad_oversize'), { taskId: 'task1', teacherId: 't1', data: 'data:image/jpeg;base64,' + 'A'.repeat(950000), createdAt: 10 }));
    await assertFails(setDoc(doc(t2, 'taskPhotos', 'bad_spoof'),    { taskId: 'task1', teacherId: 't1', data: validJpeg, createdAt: 11 }));
    await assertFails(setDoc(doc(guest, 'taskPhotos', 'bad_guest'), { taskId: 'task1', teacherId: 't1', data: validJpeg, createdAt: 12 }));
    await assertFails(setDoc(doc(admin, 'taskPhotos', 'bad_admin'), { taskId: 'task1', teacherId: 't1', data: 'javascript:alert(1)', createdAt: 13 }));

    // 3. taskSubs：合法 Firestore doc 參照建立、累加、與 30 張上限邊界應允許
    const baseSub = {
      taskId: 'task1', teacherId: 't1', teacherName: '合成老師甲', classId: 'c1', className: '合成一班',
      status: 'submitted', photos: [{ kind: 'doc', id: 'ok_jpeg' }]
    };
    await assertSucceeds(setDoc(doc(t1, 'taskSubs', 'sub1'), baseSub));
    await assertSucceeds(updateDoc(doc(t1, 'taskSubs', 'sub1'), {
      photos: [{ kind: 'doc', id: 'ok_jpeg' }, { kind: 'doc', id: 'ok_png' }],
      status: 'submitted', updatedAt: 20
    }));
    const twentyNine = Array.from({ length: 29 }, (_, i) => ({ kind: 'doc', id: 'n_' + i }));
    await assertSucceeds(setDoc(doc(t1, 'taskSubs', 'sub_29'), { ...baseSub, photos: twentyNine }));
    const thirty = Array.from({ length: 30 }, (_, i) => ({ kind: 'doc', id: 'p_' + i }));
    await assertSucceeds(setDoc(doc(t1, 'taskSubs', 'sub_30'), { ...baseSub, photos: thirty }));
    const twenty = Array.from({ length: 20 }, (_, i) => ({ kind: 'doc', id: 'q_' + i }));
    const tenMore = Array.from({ length: 10 }, (_, i) => ({ kind: 'doc', id: 'r_' + i }));
    await assertSucceeds(setDoc(doc(t1, 'taskSubs', 'sub_20_10'), { ...baseSub, photos: twenty }));
    await assertSucceeds(updateDoc(doc(t1, 'taskSubs', 'sub_20_10'), {
      photos: [...twenty, ...tenMore],
      status: 'submitted', updatedAt: 21
    }));

    // 每位學生各一格（講義檢查）：名單和照片同一筆交易寫入；不能替別的老師寫、不能夾帶外部照片
    const list = { ...baseSub, taskId: 'students1', classId: 'c1', period: '2027-01', photos: [], complete: false, dropped: [], roster: ['合成生甲', '合成生乙'],
      checks: [{ student: '合成生甲', photos: ['stu_1'], reason: '', recheck: '', redo: '' }] };
    const save = (db, data, id, photo) => { const b = writeBatch(db); if (photo) b.set(doc(db, 'taskPhotos', photo), { taskId: 'students1', teacherId: 't1', classId: 'c1', period: '2027-01', data: validJpeg, createdAt: 1 }); b.set(doc(db, 'taskSubs', id), data); return b.commit(); };
    await assertSucceeds(save(t1, list, 'students1__2027-01__c1__t1', 'stu_1'));
    await assertSucceeds(save(t1, { ...list, complete: true, photos: [{ kind: 'doc', id: 'stu_1' }, { kind: 'doc', id: 'stu_2' }] }, 'students1__2027-01__c1__t1', 'stu_2'));
    await assertSucceeds(save(admin, { ...list, checks: [{ ...list.checks[0], redo: '看不清楚' }] }, 'students1__2027-01__c1__t1'));
    // 30 人的大班：最後一張和名單一起存、之後再改一次、主管請重拍，都不能超過規則的計算上限
    const full = { ...list, complete: true, photos: Array.from({ length: 30 }, (_, i) => ({ kind: 'doc', id: 'big_' + i })) };
    await assertSucceeds(save(t1, list, 'students1__2027-02__c1__t1'));
    await assertSucceeds(save(t1, full, 'students1__2027-02__c1__t1', 'big_29'));
    await assertSucceeds(save(t1, { ...full, updatedAt: 2 }, 'students1__2027-02__c1__t1', 'big_30'));
    await assertSucceeds(save(admin, { ...full, complete: false, photos: [] }, 'students1__2027-02__c1__t1'));
    await assertSucceeds(save(admin, full, 'students1__2027-02__c1__t1'));
    await assertFails(save(t2, list, 'students1__2027-01__c1__t1'));
    await assertFails(save(t2, list, 'students1__2027-01__c1__t2', 'stu_3'));

    // 讀取：上傳的老師和主管可以，其他老師不行；老師的查詢要限定自己
    const key = 'students1__2027-01__c1__t1';
    for (const db of [t1, admin]) { await assertSucceeds(getDoc(doc(db, 'taskSubs', key))); await assertSucceeds(getDoc(doc(db, 'taskPhotos', 'stu_1'))); }
    for (const db of [t2, guest]) { await assertFails(getDoc(doc(db, 'taskSubs', key))); await assertFails(getDoc(doc(db, 'taskPhotos', 'stu_1'))); }
    await assertSucceeds(getDoc(doc(t2, 'taskSubs', 'not_yet')));
    for (const name of ['taskSubs', 'taskPhotos']) {
      await assertSucceeds(getDocs(query(collection(t1, name), where('taskId', '==', 'students1'), where('teacherId', '==', 't1'))));
      await assertSucceeds(getDocs(collection(admin, name)));
      await assertFails(getDocs(query(collection(t2, name), where('taskId', '==', 'students1'))));
    }

    // 共同授課與換老師：同一班、同一任務的兩位老師各讀各的；接手的老師交自己的，離開的老師仍讀得到自己交過的
    const both = { ...list, taskId: 'shared1', checks: [], roster: [] };
    for (const [db, id] of [[t1, 't1'], [t2, 't2']]) {
      await assertSucceeds(setDoc(doc(db, 'taskPhotos', 'shared_' + id), { taskId: 'shared1', teacherId: id, classId: 'c1', data: validJpeg, createdAt: 1 }));
      await assertSucceeds(setDoc(doc(db, 'taskSubs', 'shared1__2027-01__c1__' + id), { ...both, teacherId: id, photos: [{ kind: 'doc', id: 'shared_' + id }] }));
    }
    await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), 'classes', 'c1'), { name: '合成一班', teacherId: 't2', students: [], members: [], memberIds: [] }));
    for (const [db, id] of [[t1, 't1'], [t2, 't2']]) {
      // 主管交辦頁與登入提醒用的查詢：只帶自己的 teacherId
      const subs = await assertSucceeds(getDocs(query(collection(db, 'taskSubs'), where('teacherId', '==', id))));
      if (subs.docs.some(d => d.data().teacherId !== id) || !subs.docs.some(d => d.id === 'shared1__2027-01__c1__' + id)) throw Error('老師查詢結果不對：' + id);
      const photos = await assertSucceeds(getDocs(query(collection(db, 'taskPhotos'), where('taskId', '==', 'shared1'), where('teacherId', '==', id))));
      if (photos.docs.map(d => d.id).join() !== 'shared_' + id) throw Error('老師照片查詢結果不對：' + id);
      await assertSucceeds(updateDoc(doc(db, 'taskSubs', 'shared1__2027-01__c1__' + id), { note: '合成備註', status: 'submitted', updatedAt: 30 }));
    }
    await assertFails(getDoc(doc(t2, 'taskPhotos', 'shared_t1')));
    await assertFails(getDocs(collection(t1, 'taskSubs')));

    // 4. taskSubs：kind:'url'（含 javascript: 與 https:）、夾帶多餘欄位、非法 id、超過 30 張、深層索引非法項一律拒絕
    await assertFails(setDoc(doc(t1, 'taskSubs', 'bad_url_js'),  { ...baseSub, photos: [{ kind: 'url', url: 'javascript:alert(1)' }] }));
    await assertFails(setDoc(doc(t1, 'taskSubs', 'bad_url_cld'), { ...baseSub, photos: [{ kind: 'url', url: 'https://res.cloudinary.com/demo/image/upload/x.jpg' }] }));
    await assertFails(setDoc(doc(t1, 'taskSubs', 'bad_extra'),   { ...baseSub, photos: [{ kind: 'doc', id: 'ok_jpeg', url: 'javascript:alert(1)' }] }));
    await assertFails(setDoc(doc(t1, 'taskSubs', 'bad_id_fmt'),  { ...baseSub, photos: [{ kind: 'doc', id: 'javascript:alert(1)' }] }));
    await assertFails(setDoc(doc(t1, 'taskSubs', 'bad_type'),    { ...baseSub, photos: 'not-a-list' }));
    const thirtyOne = Array.from({ length: 31 }, (_, i) => ({ kind: 'doc', id: 'p_' + i }));
    await assertFails(setDoc(doc(t1, 'taskSubs', 'bad_31'),      { ...baseSub, photos: thirtyOne }));
    const deepBad = Array.from({ length: 16 }, (_, i) => i === 15 ? { kind: 'url', url: 'https://example.com/x.jpg' } : { kind: 'doc', id: 'p_' + i });
    await assertFails(setDoc(doc(t1, 'taskSubs', 'bad_deep'),    { ...baseSub, photos: deepBad }));
    await assertFails(updateDoc(doc(t1, 'taskSubs', 'sub1'),     { photos: [{ kind: 'url', url: 'javascript:alert(1)' }], status: 'submitted' }));
    await assertFails(updateDoc(doc(t1, 'taskSubs', 'sub1'),     { status: 'approved' }));

    // 5. 主管審核更新（不改 photos）允許，但主管也不得寫入 kind:'url'
    await assertSucceeds(updateDoc(doc(admin, 'taskSubs', 'sub1'), { status: 'approved', reviewNote: 'OK', reviewedAt: 30 }));
    await assertFails(updateDoc(doc(admin, 'taskSubs', 'sub1'),    { photos: [{ kind: 'url', url: 'javascript:alert(1)' }] }));

    console.log('task-photo-rules OK');
  } finally {
    await env.cleanup();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
