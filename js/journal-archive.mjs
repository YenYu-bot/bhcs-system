// 資料封存面板。由 app 傳入既有服務與畫面回呼，避免循環匯入。
export function setupJournalArchive({
  db, collection, getDocs, getDocsFromServer, getDocFromServer, doc, setDoc, updateDoc, deleteDoc, query, where, limit, runTransaction, getCurrentUser,
  todayISO, esc, journalAction, showToast, showLoading, hideLoading, adminLoadAll, renderTeachers
}) {
  // ══════════════════════════════════════════════════════════════
  // ⚠️ 清除資料（重建環境用）
  // ══════════════════════════════════════════════════════════════
  const RESET_TARGETS = {
    entries:      { label:'所有日誌',       cols:['entries'] },
    tasks:        { label:'抽查任務與照片', cols:['tasks','taskSubs','taskPhotos'] },
    closures:     { label:'停課記錄',       cols:['closures'] },
    schedule:     { label:'所有課表',       cols:['scheduleSets','scheduleConfig','schedule'] },
    classes:      { label:'所有班級與學生', cols:['classes'] },
    contacts:     { label:'所有電訪紀錄',   cols:['contacts'] }
  };

  // ══════════════════════════════════════════════════════════════
  // 📦 資料封存（封存並清空 / 檢視 / 還原 / 下載）
  // ══════════════════════════════════════════════════════════════
  // 支援只封存或封存並清空；備份和清空在同一個有限額的交易內完成。
  // 還原前核對索引與每個段落，再整批寫回。
  //
  //   archives/{batchId}       封存批次的索引（名稱、時間、各項筆數）
  //   archiveChunks/{docId}    實際內容，JSON 字串分段存放
  //
  // Firestore 單筆文件上限 1MB，所以內容依大小切成多段。
  // ──────────────────────────────────────────────────────────────

  const ARCHIVE_CHUNK_LIMIT = 800 * 1024;   // 每段的安全上限
  let archives = [];

  async function loadArchives() {
    try {
      const snap = await getDocs(collection(db,'archives'));
      archives = snap.docs.map(d => ({_id:d.id, ...d.data()}))
        .sort((a,b) => (b.createdAt||0)-(a.createdAt||0));
    } catch(e) { console.error('loadArchives:', e); archives = []; }
  }

  // 把一個 collection 的文件切成多段 JSON 字串
  function chunkifyDocs(docs) {
    const chunks = [];
    let cur = [], curSize = 0;
    for (const d of docs) {
      const item = { _id: d.id, ...d.data() };
      const size = JSON.stringify(item).length;
      if (curSize + size > ARCHIVE_CHUNK_LIMIT && cur.length) {
        chunks.push(cur); cur = []; curSize = 0;
      }
      cur.push(item); curSize += size;
    }
    if (cur.length) chunks.push(cur);
    return chunks;
  }

  const renderResetPanel = async function() {
    const el = document.getElementById('resetPanel');
    if (!el) return;
    await loadArchives();

    el.innerHTML = `
      <div style="font-size:12px;color:var(--muted);margin-bottom:12px">
        勾選的資料會先完整複製到封存區，再從系統中清空。之後隨時可以檢視、下載或還原。
      </div>

      <label class="field-label">封存名稱</label>
      <input class="field-input" id="archiveName" placeholder="例：114學年上學期" value="${todayISO()} 封存" style="margin-bottom:12px">

      <div style="margin-bottom:14px">
        ${Object.entries(RESET_TARGETS).map(([k,v]) => `
          <label style="display:flex;align-items:center;gap:8px;padding:8px 10px;background:var(--surface3);border:1px solid var(--border);border-radius:8px;margin-bottom:6px;font-size:13px;cursor:pointer">
            <input type="checkbox" class="resetTarget" value="${k}" style="accent-color:var(--yellow)">
            <span>${esc(v.label)}</span>
            <span style="margin-left:auto;font-size:11px;color:var(--muted)">${esc(v.cols.join(' / '))}</span>
          </label>`).join('')}
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-purple" style="flex:1;min-width:180px;padding:11px" onclick="runArchive(true)">📦 封存並清空</button>
        <button class="btn btn-ghost" style="padding:11px 16px" onclick="runArchive(false)">💾 只封存不清空</button>
      </div>

      <div style="margin-top:20px;padding-top:16px;border-top:1px solid var(--border)">
        <div style="font-size:13px;font-weight:700;margin-bottom:10px">📚 封存記錄（${archives.length}）</div>
        ${archives.length ? archives.map(a => `
          <div style="background:var(--surface3);border:1px solid var(--border);border-radius:10px;padding:12px;margin-bottom:8px">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">
              <div style="flex:1;min-width:180px">
                <div style="font-size:14px;font-weight:700">${esc(a.name)}</div>
                <div style="font-size:12px;color:var(--muted);margin-top:3px">
                  ${new Date(a.createdAt).toLocaleString('zh-TW')}　共 ${esc(a.totalDocs||0)} 筆
                  ${a.cleared ? '' : '　·　未清空'}
                </div>
                <div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:4px">
                  ${Object.entries(a.counts||{}).filter(([,n])=>n>0).map(([col,n]) =>
                    `<span style="font-size:11px;background:rgba(255,255,255,.07);border-radius:20px;padding:2px 9px;color:var(--muted)">${esc(col)} ${esc(n)}</span>`).join('')}
                </div>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button class="btn btn-ghost btn-sm" ${journalAction('click','downloadArchive',a._id)}>⬇️ 下載</button>
                <button class="btn btn-ghost btn-sm" ${journalAction('click','restoreArchive',a._id)}>♻️ 還原</button>
                <button class="btn btn-sm" style="background:rgba(255,107,107,.15);color:var(--red)" ${journalAction('click','deleteArchive',a._id)}>🗑</button>
              </div>
            </div>
          </div>`).join('')
        : '<div style="font-size:13px;color:var(--muted)">尚無封存記錄</div>'}
      </div>`;
  };

  // 清空限定為單一交易；與封存一起寫入，一筆不符就全部不動。
  const CLEAR_LIMIT = 150;
  const CLEAR_BYTES = 2 * 1024 * 1024;
  const byteSize = s => new TextEncoder().encode(s).length;
  function safeValue(v) {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof v === 'number' && Number.isFinite(v) && !Object.is(v,-0)) return v;
    if (Array.isArray(v)) return v.map(safeValue);
    if (v && Object.getPrototypeOf(v) === Object.prototype) {
      return Object.fromEntries(Object.keys(v).sort().map(k=>[k,safeValue(v[k])]));
    }
    throw new Error('資料含無法無損還原的欄位型態。請先使用「只封存不清空」。');
  }
  async function archiveAndClear(name, cols, labels, owner) {
    const rows = [], chunks = [], counts = {};
    let bytes = 0;
    const batchId = 'ar_' + doc(collection(db,'archives')).id;
    const meta = doc(db,'archives',batchId);
    for (const col of cols) {
      const snap = await getDocsFromServer(query(collection(db,col),limit(CLEAR_LIMIT+1)));
      counts[col] = snap.docs.length;
      if (rows.length + snap.docs.length > CLEAR_LIMIT) throw new Error('這次超過 '+CLEAR_LIMIT+' 筆，沒有清空。請改用「只封存不清空」，或縮小勾選範圍。');
      let items = [], size = 2;
      const flush = () => {
        if (!items.length) return;
        const seq = chunks.length;
        chunks.push({ref:doc(db,'archiveChunks',batchId+'_'+String(seq).padStart(4,'0')),
          data:{batchId,col,seq,count:items.length,data:JSON.stringify(items)}});
        items = []; size = 2;
      };
      for (const d of snap.docs) {
        const data = safeValue(d.data());
        if (Object.hasOwn(data,'_id')) throw new Error('資料含原有的 _id 欄位，無法安全還原。沒有清空。');
        const row = {_id:d.id,...data}, part = byteSize(JSON.stringify(row))+1;
        bytes += part;
        if (part+2 > ARCHIVE_CHUNK_LIMIT || bytes > CLEAR_BYTES)
          throw new Error('這次資料量超過安全清空上限，請改用「只封存不清空」，或縮小勾選範圍。');
        if (size+part > ARCHIVE_CHUNK_LIMIT) flush();
        items.push(row); size += part;
        rows.push({ref:doc(db,col,d.id),body:JSON.stringify(data)});
      }
      flush();
    }
    if (getCurrentUser() !== owner) throw new Error('登入已變更，未執行清空。');
    if (!rows.length) { showToast('沒有需要封存並清空的資料。'); return null; }
    const answer = prompt('即將封存並清空已核對的 '+rows.length+' 筆：\n\n'+labels.join('、')+
      '\n\n只會清空這一批；確認後才新增的資料會保留。若這批有任何一筆已變更，會取消整批。\n請輸入「封存」：');
    if (answer !== '封存') { showToast('已取消'); return null; }
    await runTransaction(db,async transaction=>{
      const live = await Promise.all([transaction.get(meta),...rows.map(row=>transaction.get(row.ref))]);
      if (getCurrentUser() !== owner) throw new Error('登入已變更，未執行清空。');
      if (live[0].exists()) throw new Error('封存編號已存在，未執行清空。');
      if (rows.some((row,i)=>!live[i+1].exists() || JSON.stringify(safeValue(live[i+1].data())) !== row.body))
        throw new Error('這批資料在清空前已變更，整批未清空。請重新確認後再操作。');
      for (const chunk of chunks) transaction.set(chunk.ref,chunk.data);
      transaction.set(meta,{name,counts,totalDocs:rows.length,chunkCount:chunks.length,cleared:true,createdAt:Date.now(),createdBy:'admin'});
      for (const row of rows) transaction.delete(row.ref);
    });
    return rows.length;
  }


  let archiveBusy = false;
  const runArchive = async function(alsoClear) {
    const owner = getCurrentUser();
    if (archiveBusy || !owner?.isAdmin) return;
    const keys = [...document.querySelectorAll('.resetTarget:checked')].map(c => c.value);
    if (!keys.length) { showToast('請至少勾選一項','error'); return; }
    const name = document.getElementById('archiveName').value.trim();
    if (!name) { showToast('請填寫封存名稱','error'); return; }

    const labels = keys.map(k => RESET_TARGETS[k].label);
    if (!alsoClear && !confirm(`封存以下項目（不清空）：\n\n${labels.map(l=>'　· '+l).join('\n')}`)) return;

    const cols = [...new Set(keys.flatMap(k => RESET_TARGETS[k].cols))];
    const batchId = 'ar_' + Date.now();
    archiveBusy = true;
    showLoading('封存中...');

    try {
      if (alsoClear) {
        const n = await archiveAndClear(name,cols,labels,owner);
        if (n === null || getCurrentUser() !== owner) return;
        showToast('📦 已封存 '+n+' 筆並清空；確認後才新增的資料不在清空範圍。');
        try { await adminLoadAll(); renderTeachers(); await renderResetPanel(); }
        catch(e) { console.warn('封存已完成，畫面更新失敗',e.code); }
        return;
      }

      const counts = {};
      let total = 0, seq = 0;

      // ① 複製到封存區
      for (const col of cols) {
        const snap = await getDocs(collection(db, col));
        counts[col] = snap.docs.length;
        total += snap.docs.length;
        if (!snap.docs.length) continue;

        const chunks = chunkifyDocs(snap.docs);
        for (const chunk of chunks) {
          document.getElementById('loadingText').textContent = `封存 ${col}（${seq+1} 段）...`;
          await setDoc(doc(db,'archiveChunks', `${batchId}_${String(seq).padStart(4,'0')}`), {
            batchId, col, seq, count: chunk.length, data: JSON.stringify(chunk)
          });
          seq++;
        }
      }

      await setDoc(doc(db,'archives', batchId), {
        name, counts, totalDocs: total, chunkCount: seq,
        cleared: false, createdAt: Date.now(), createdBy: 'admin'
      });

      showToast(`💾 已封存 ${total} 筆（原資料保留）`);

      await renderResetPanel();
    } catch(e) {
      showToast('❌ 封存失敗：'+e.message,'error');
      console.warn('封存未完成',e.code || 'archive-aborted');
    } finally { archiveBusy = false; hideLoading(); }
  };

  // 讀出一個封存批次的完整內容 → { collectionName: [docs] }
  async function readArchive(batchId) {
    const snap = await getDocs(query(collection(db,'archiveChunks'), where('batchId','==',batchId)));
    const out = {};
    snap.docs
      .map(d => d.data())
      .sort((a,b) => (a.seq||0)-(b.seq||0))
      .forEach(c => {
        if (!out[c.col]) out[c.col] = [];
        try { out[c.col].push(...JSON.parse(c.data)); }
        catch(e) { console.error('封存段落解析失敗', c.seq, e); }
      });
    return out;
  }

  const downloadArchive = async function(batchId) {
    const a = archives.find(x => x._id === batchId);
    showLoading('讀取封存...');
    try {
      const data = await readArchive(batchId);
      const payload = {
        archiveName: a?.name || batchId,
        createdAt: a?.createdAt,
        exportedAt: Date.now(),
        collections: data
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type:'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${(a?.name||batchId).replace(/[\/\\:*?"<>|]/g,'_')}.json`;
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('⬇️ 已下載');
    } catch(e) { showToast('❌ 下載失敗：'+e.message,'error'); }
    hideLoading();
  };

  const archiveAllowedCollections = new Set(Object.values(RESET_TARGETS).flatMap(v=>v.cols));
  const integrityError = reason => new Error('封存資料不完整：'+reason+'。沒有還原任何資料。');
  function validateRestore(batchId,meta,chunks) {
    const whole = n=>Number.isSafeInteger(n)&&n>=0;
    if (!meta || !meta.counts || Object.getPrototypeOf(meta.counts)!==Object.prototype || !whole(meta.totalDocs) || !whole(meta.chunkCount))
      throw integrityError('封存索引缺少有效的筆數或段數');
    const counts=Object.entries(meta.counts);
    if (counts.some(([col,n])=>!archiveAllowedCollections.has(col)||!whole(n)) || counts.reduce((sum,[,n])=>sum+n,0)!==meta.totalDocs)
      throw integrityError('索引的資料類別或總筆數不符');
    if (!meta.totalDocs) throw new Error('這份封存沒有可還原的資料。');
    if (meta.totalDocs>CLEAR_LIMIT) throw new Error('這份封存超過 '+CLEAR_LIMIT+' 筆，不能一次安全還原。沒有寫入資料。');
    if (chunks.length!==meta.chunkCount || chunks.length>meta.totalDocs)
      throw integrityError('封存段數和索引不一致');
    const received=new Map(), sequence=new Set(), seen=new Set(), rows=[];
    let bytes=0;
    for(const snap of chunks){
      const c=snap.data();
      if(!c||c.batchId!==batchId||!whole(c.seq)||c.seq>=meta.chunkCount||sequence.has(c.seq)||!Object.hasOwn(meta.counts,c.col)||
         !archiveAllowedCollections.has(c.col)||!whole(c.count)||!c.count||typeof c.data!=='string')
        throw integrityError('段落的順序、資料類別或筆數不符');
      sequence.add(c.seq);
      bytes+=byteSize(c.data);
      if(bytes>CLEAR_BYTES)throw new Error('封存容量超過安全還原上限。沒有寫入資料。');
      let items;
      try {items=JSON.parse(c.data);} catch(e){throw integrityError('有段落無法解析');}
      if(!Array.isArray(items)||items.length!==c.count)throw integrityError('段落筆數和索引不一致');
      if (rows.length+items.length>meta.totalDocs)throw integrityError('實際資料比索引多');
      received.set(c.col,(received.get(c.col)||0)+items.length);
      for (const item of items) {
        if(!item||Object.getPrototypeOf(item)!==Object.prototype||typeof item._id!=='string'||!item._id||item._id==='.'||item._id==='..'||item._id.includes('/'))
          throw integrityError('有資料的編號無效');
        const {_id,...fields}=item, id=c.col+'/'+_id;
        if(seen.has(id))throw integrityError('有重複資料編號');
        if(c.col==='classes')delete fields.homeworkReminder; // 還原班級，不重發舊催繳提醒。
        seen.add(id); rows.push({ref:doc(db,c.col,_id),fields});
      }
    }
    if(rows.length!==meta.totalDocs||counts.some(([col,n])=>(received.get(col)||0)!==n))throw integrityError('資料類別或總筆數和索引不一致');
    return rows;
  }

  const restoreArchive = async function(batchId) {
    const owner=getCurrentUser();
    if(!owner?.isAdmin||archiveBusy)return;
    archiveBusy=true;
    showLoading('核對封存完整性…');
    try {
      const ref=doc(db,'archives',batchId);
      const header=await getDocFromServer(ref);
      if(!header.exists())throw integrityError('找不到封存索引');
      const meta=header.data();
      if(Number.isSafeInteger(meta.totalDocs)&&meta.totalDocs>CLEAR_LIMIT)
        throw new Error('這份封存超過 '+CLEAR_LIMIT+' 筆，不能一次安全還原。沒有寫入資料。');
      const chunks=(await getDocsFromServer(query(collection(db,'archiveChunks'),where('batchId','==',batchId),limit(CLEAR_LIMIT+1)))).docs;
      const rows=validateRestore(batchId,meta,chunks);
      if(getCurrentUser()!==owner) return;
      const cols=Object.entries(meta.counts).filter(([,n])=>n>0).map(([col])=>col);
      const answer=prompt('還原封存「'+(meta.name||batchId)+'」\n\n已核對完整，共 '+rows.length+' 筆（'+cols.join('、')+
        '）。相同編號的現有資料會被覆蓋。確認請輸入「還原」：');
      if(answer!=='還原'){showToast('已取消');return;}
      const fingerprint=doc=>JSON.stringify(safeValue(doc.data()));
      const oldHeader=fingerprint(header), oldChunks=chunks.map(fingerprint);
      await runTransaction(db,async tx=>{
        const found=await Promise.all([tx.get(ref),...chunks.map(c=>tx.get(doc(db,'archiveChunks',c.id)))]);
        if(getCurrentUser()!==owner)throw new Error('登入已變更，沒有還原資料。');
        if(!found[0].exists()||fingerprint(found[0])!==oldHeader||
            found.slice(1).some((c,i)=>!c.exists()||fingerprint(c)!==oldChunks[i]))
          throw integrityError('核對後封存內容有變動');
        for(const row of rows) tx.set(row.ref,row.fields);
        tx.update(ref,{cleared:false,restoredAt:Date.now()});
      });
      if(getCurrentUser()!==owner)return;
      showToast('♻️ 已還原 '+rows.length+' 筆');
      try {await adminLoadAll();renderTeachers();await renderResetPanel();}
      catch(e){console.warn('還原已完成，畫面更新失敗',e.code);}
    }catch(e){
      if(getCurrentUser()===owner)showToast('❌ 還原失敗：'+e.message,'error');
      console.warn('封存還原未完成',e.code||'restore-aborted');
    }finally{archiveBusy=false;hideLoading();}
  };


  const deleteArchive = async function(batchId) {
    const a = archives.find(x => x._id === batchId);
    if (!a) return;
    const answer = prompt(
      `永久刪除封存「${a.name}」（${a.totalDocs} 筆）？\n\n` +
      `這次是真的刪除，無法還原。建議先按「下載」留一份 JSON。\n` +
      `確定的話，請輸入「永久刪除」：`);
    if (answer !== '永久刪除') { showToast('已取消'); return; }

    showLoading('刪除中...');
    try {
      const snap = await getDocs(query(collection(db,'archiveChunks'), where('batchId','==',batchId)));
      for (let i = 0; i < snap.docs.length; i += 50) {
        await Promise.all(snap.docs.slice(i, i+50).map(d => deleteDoc(doc(db,'archiveChunks',d.id))));
      }
      await deleteDoc(doc(db,'archives',batchId));
      showToast('🗑 封存已刪除');
      await renderResetPanel();
    } catch(e) { showToast('❌ 刪除失敗：'+e.message,'error'); }
    hideLoading();
  };

  Object.assign(window, {renderResetPanel, runArchive, downloadArchive, restoreArchive, deleteArchive});
}
