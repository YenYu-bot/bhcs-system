/**
 * 百宏文教 · 教室日誌與電訪表（bhcs-system）
 * 每晚 22:00 檢查：
 *   1. 當天有排課但沒填日誌的班級
 *   2. 本月電訪未填（每位老師 × 配對學生）
 *   3. 教師整潔完成、未到期與待打掃
 *   4. 停課
 *   5. 交辦、作業抽查與定期工作逾期
 * 結果推播到 LINE。
 * 另外每 10 分鐘執行 leaveSync：有新假單就用 LINE 通知主任，並把已核准的請假同步到教室日誌（不含假別與原因）。
 * ────────────────────────────────────────────────────────────
 * 授權方式：本腳本綁定 Firebase 專案 bhcs-system 的 GCP 專案，
 * 以執行者（專案擁有者）的 Google 帳號呼叫 Firestore REST；
 * IAM 權限不受 firestore.rules 限制，所以規則鎖住也讀得到。
 * 不再需要 FIREBASE_KEY。
 *
 * 指令碼屬性（專案設定 → 指令碼屬性）：
 *   LINE_TOKEN   : LINE Messaging API 的 Channel access token (long-lived)
 *   LINE_TARGET  : 推播對象 ID（userId 或 groupId，用 doPost 取得）
 *   ALERT_EMAIL  :（選填）失敗通知要寄到的信箱；沒設就寄給執行者本人
 *
 * 失敗通知：dailyCheck 出錯會先試著推一則錯誤到 LINE，LINE 也失敗就寄 Email。
 * 另有 healthCheck（每晚 23:30）：當天 22:00 的檢查若沒成功，寄 Email + LINE 提醒。
 * ────────────────────────────────────────────────────────────
 */

var PROJECT_ID = 'bhcs-system';
var APP_URL    = 'https://yenyu-bot.github.io/bhcs-system/';
var TZ         = 'Asia/Taipei';
var WEEKDAYS   = ['一','二','三','四','五','六','日'];   // index 0 = 週一

// 電訪週期：每月 CT_CYCLE_START_DAY 日開始新一期，到次月 (CT_CYCLE_START_DAY-1) 日截止。
//   例：10 月份 = 10/11 ～ 11/10；12 月份 = 12/11 ～ 隔年 1/10。
//   期間內每天報「該期」各老師的已填/應填數；下列星期幾、以及截止前 CT_DETAIL_LAST_DAYS 天列出未填學生姓名。
//   ※ 網站 index.html 有同一個常數，兩邊要一致。
var CT_CYCLE_START_DAY  = 11;
var CT_DETAIL_WEEKDAYS  = ['一','四'];
var CT_DETAIL_LAST_DAYS = 5;
// 「未接通」算不算完成一次電訪（與網站 CT_COUNT_NOANSWER 一致）
var CT_COUNT_NOANSWER   = false;

function pad2_(n) { return (n < 10 ? '0' : '') + n; }
/** 指定日期落在哪一期：{ label:'10月份', from:'2026-10-11', to:'2026-11-10' } */
function ctPeriodOf_(iso) {
  var y = Number(iso.slice(0,4)), m = Number(iso.slice(5,7)), d = Number(iso.slice(8,10));
  var pm = d >= CT_CYCLE_START_DAY ? m : m - 1, py = y;
  if (pm < 1) { pm = 12; py--; }
  var nm = pm + 1, ny = py; if (nm > 12) { nm = 1; ny++; }
  return {
    label: pm + '月份',
    from:  py + '-' + pad2_(pm) + '-' + pad2_(CT_CYCLE_START_DAY),
    to:    ny + '-' + pad2_(nm) + '-' + pad2_(CT_CYCLE_START_DAY - 1)
  };
}
function daysBetween_(a, b) { return Math.round((new Date(b) - new Date(a)) / 86400000); }

function prop_(k) {
  var v = PropertiesService.getScriptProperties().getProperty(k);
  if (!v) throw new Error('缺少指令碼屬性：' + k);
  return v;
}

// ── Firestore REST helpers ────────────────────────────────────
function fsBase_() {
  return 'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID + '/databases/(default)/documents';
}
function fsFetch_(url, opt) {
  opt = opt || {};
  opt.headers = opt.headers || {};
  opt.headers.Authorization = 'Bearer ' + ScriptApp.getOAuthToken();
  opt.muteHttpExceptions = true;
  var res = UrlFetchApp.fetch(url, opt);
  if (res.getResponseCode() !== 200) {
    throw new Error('Firestore ' + res.getResponseCode() + '：' + res.getContentText().slice(0, 300));
  }
  return JSON.parse(res.getContentText());
}

/** 讀取整個 collection，回傳 [{_id, ...fields}] */
function fsList_(collectionName) {
  var out = [], pageToken = '';
  do {
    var body = fsFetch_(fsBase_() + '/' + collectionName + '?pageSize=300' + (pageToken ? '&pageToken=' + pageToken : ''));
    (body.documents || []).forEach(function (d) {
      var o = decodeFields_(d.fields || {});
      o._id = d.name.split('/').pop();
      out.push(o);
    });
    pageToken = body.nextPageToken || '';
  } while (pageToken);
  return out;
}

/** structured query：單一欄位條件（op: EQUAL / GREATER_THAN_OR_EQUAL …）或多條件 AND */
function fsQuery_(collectionId, filters, limit) {
  var fieldFilters = filters.map(function (f) {
    var v = Array.isArray(f.value) ? { arrayValue: { values: f.value.map(function (v) { return { stringValue: v }; }) } }
          : typeof f.value === 'boolean' ? { booleanValue: f.value } : { stringValue: f.value };
    return { fieldFilter: { field: { fieldPath: f.field }, op: f.op, value: v } };
  });
  var where = fieldFilters.length === 1 ? fieldFilters[0]
            : { compositeFilter: { op: 'AND', filters: fieldFilters } };
  var body = fsFetch_(
    'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID + '/databases/(default)/documents:runQuery',
    { method: 'post', contentType: 'application/json',
      payload: JSON.stringify({ structuredQuery: { from: [{ collectionId: collectionId }], where: where, limit: limit || 2000 } }) }
  );
  return (body || []).filter(function (r) { return r.document; })
    .map(function (r) { var o = decodeFields_(r.document.fields || {}); o._id = r.document.name.split('/').pop(); return o; });
}
function journalDateKeys_(iso) {
  var parts = iso.slice(5).split('-'), m = parts[0], d = parts[1];
  var keys = [iso, m + '/' + d, Number(m) + '/' + d, m + '/' + Number(d),
              Number(m) + '/' + Number(d), m + d, String(Number(m + d))];
  return keys.filter(function (key, i) { return keys.indexOf(key) === i; });
}
function fsEntriesByDate_(iso) {
  // Fetch yearless entries only to report uncertainty, never count them as completed.
  return fsQuery_('entries', [{ field: 'date', op: 'IN', value: journalDateKeys_(iso) }], 500);
}
function journalFilingForDate_(scheduled, records, iso) {
  var classFiled = Object.create(null), legacy = Object.create(null);
  var keys = journalDateKeys_(iso);
  records.forEach(function (e) {
    if (!e.classId) return;
    if (e.date === iso) classFiled[e.classId] = true;
    else if (keys.indexOf(e.date) !== -1) legacy[e.classId] = true;
  });
  return {
    filed: scheduled.filter(function (c) { return classFiled[c._id]; }),
    missing: scheduled.filter(function (c) { return !classFiled[c._id] && !legacy[c._id]; }),
    uncertain: scheduled.filter(function (c) { return !classFiled[c._id] && legacy[c._id]; })
  };
}
function fsContactsBetween_(from, to) {
  return fsQuery_('contacts', [
    { field: 'date', op: 'GREATER_THAN_OR_EQUAL', value: from },
    { field: 'date', op: 'LESS_THAN_OR_EQUAL',    value: to }
  ], 5000);
}

/** Firestore 的 typed value 轉成一般 JS 值 */
function decodeFields_(fields) {
  var o = {};
  Object.keys(fields).forEach(function (k) { o[k] = decodeValue_(fields[k]); });
  return o;
}
function decodeValue_(v) {
  if (v.stringValue  !== undefined) return v.stringValue;
  if (v.integerValue !== undefined) return Number(v.integerValue);
  if (v.doubleValue  !== undefined) return v.doubleValue;
  if (v.booleanValue !== undefined) return v.booleanValue;
  if (v.nullValue    !== undefined) return null;
  if (v.timestampValue !== undefined) return v.timestampValue;
  if (v.arrayValue   !== undefined) return (v.arrayValue.values || []).map(decodeValue_);
  if (v.mapValue     !== undefined) return decodeFields_(v.mapValue.fields || {});
  return null;
}

// ── LINE push ────────────────────────────────────────────────
function linePush_(text, dailyReport) {
  var messages = [];
  if (dailyReport) {
    // 同一次推播最多五則文字；一般日報只需一則，長名單才分段。
    while (text.length > 4900 && messages.length < 4) {
      var cut = text.lastIndexOf('\n', 4900);
      if (cut < 3500) {
        cut = 4900;
        if (/[\uD800-\uDBFF]/.test(text.charAt(cut - 1))) cut--;
      }
      messages.push({type:'text', text:text.slice(0, cut)});
      text = text.slice(cut).replace(/^\n/, '');
    }
    if (text.length > 4900) {
      var end = 4800;
      if (/[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--;
      text = text.slice(0, end) + '\n（通報超過長度上限，請到教室日誌確認完整資料。）';
    }
  }
  messages.push({type:'text', text:text.slice(0, 4900)});
  var res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + prop_('LINE_TOKEN') },
    payload: JSON.stringify({
      to: prop_('LINE_TARGET'),
      messages: messages
    }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) {
    throw new Error('LINE 推播失敗 (' + res.getResponseCode() + ')：' + res.getContentText());
  }
}

// ── 失敗通知 ─────────────────────────────────────────────────
function alertEmail_() {
  return PropertiesService.getScriptProperties().getProperty('ALERT_EMAIL') || Session.getEffectiveUser().getEmail();
}
function notifyFailure_(subject, body) {
  var sentLine = false, sentEmail = false;
  try { linePush_('❌ ' + subject + '\n' + String(body).slice(0, 800)); sentLine = true; } catch (e) { Logger.log('LINE 通知失敗：' + e.message); }
  try {
    MailApp.sendEmail({ to: alertEmail_(), subject: '[百宏教室日誌通知] ' + subject,
      body: body + '\n\n（LINE 通知' + (sentLine ? '已送出' : '也失敗') + '）\n腳本：' + ScriptApp.getScriptId() });
    sentEmail = true;
  } catch (e) { Logger.log('Email 通知失敗：' + e.message); }
  return sentLine || sentEmail;
}
function markSuccess_(iso) { PropertiesService.getScriptProperties().setProperty('LAST_SUCCESS', iso); }

// ── 主流程：每晚 22:00 由觸發器呼叫 ──────────────────────────
function dailyCheck() {
  var iso = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  try {
    dailyCheckCore_();
    markSuccess_(iso);
  } catch (e) {
    Logger.log('dailyCheck 失敗：' + e.stack);
    notifyFailure_('每日檢查失敗 ' + iso, '錯誤：' + e.message + '\n\n' + (e.stack || ''));
    throw e;   // 讓 GAS 執行記錄也顯示失敗
  }
}

/** 每晚檢查每日回報及每月電訪。只提醒，不自行重送名單或安裝觸發器。 */
function healthCheck() {
  var iso = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  var props = PropertiesService.getScriptProperties();
  var last = props.getProperty('LAST_SUCCESS');
  var handlers = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
  var dailyInstalled = handlers.indexOf('dailyCheck') !== -1;
  var monthlyInstalled = handlers.indexOf('monthlyContactReport') !== -1;
  if (last !== iso || !dailyInstalled) {
    notifyFailure_(last !== iso ? '今天 ' + iso + ' 的每日檢查沒有成功' : '每日檢查觸發器未安裝',
      '最後一次成功：' + (last || '（從未）') + '\n每日 22:00 觸發器：' + (dailyInstalled ? '已安裝' : '未安裝') +
      '\n請到 Apps Script 的「執行記錄」查看原因。');
  }

  var monthlyLast = props.getProperty('LAST_MONTHLY_SUCCESS');
  // 避免上線當天補報已過去的 9 日。9 日晚間確認當日是否完成。
  var dueToday = iso.slice(-2) === '09';
  var issue = !monthlyInstalled ? 'trigger' : dueToday && monthlyLast !== iso ? 'delivery' : '';
  var alertKey = iso.slice(0,7) + ':' + issue;
  if (!issue) {
    props.deleteProperty('LAST_MONTHLY_HEALTH_ALERT');
  } else if (props.getProperty('LAST_MONTHLY_HEALTH_ALERT') !== alertKey) {
    var subject = issue === 'trigger' ? '每月電訪回報觸發器未安裝' : '今天 ' + iso + ' 的每月電訪未完成名單沒有成功';
    if (notifyFailure_(subject,
      '最後一次成功：' + (monthlyLast || '（尚無新版本紀錄）') + '\n每月 9 日 10:00 觸發器：' +
      (monthlyInstalled ? '已安裝' : '未安裝') + '\n請到 Apps Script 檢查觸發器及執行記錄；若曾部分送達，先確認再補送。')) {
      props.setProperty('LAST_MONTHLY_HEALTH_ALERT', alertKey);
    }
  }
}

function requiredReportList_(collection, label) {
  try { return fsList_(collection); }
  catch (e) { throw new Error(label + '讀取失敗：' + (e.message || e)); }
}

function dailyCheckCore_() {
  var now     = new Date();
  var iso     = Utilities.formatDate(now, TZ, 'yyyy-MM-dd');
  var jsDay   = Number(Utilities.formatDate(now, TZ, 'u'));  // 1=Mon ... 7=Sun
  var weekday = WEEKDAYS[jsDay - 1];

  var teachers = fsList_('teachers');
  var nameOf = {};
  teachers.forEach(function (t) { nameOf[t.userId] = t.name; });

  var allClasses = requiredReportList_('classes', '班級');
  var classes = allClasses.filter(function (c) { return !c.archived; });

  var resolved = resolveScheduleSet_(iso, classes);
  var schedMap = resolved.classDays;

  var closures = requiredReportList_('closures', '停課資料');
  function closureFor(classId) {
    for (var i = 0; i < closures.length; i++) {
      var c = closures[i];
      if (c.status === 'rejected' || !c.date) continue;
      if (!(c.date <= iso && iso <= (c.dateEnd || c.date))) continue;
      if (c.scope === 'all') return c;
      if ((c.classIds || []).indexOf(classId) >= 0) return c;
    }
    return null;
  }

  var allScheduled = classes.filter(function (c) {
    return (schedMap[c._id] || []).indexOf(weekday) >= 0;
  });
  var closedToday = [], scheduled = [];
  allScheduled.forEach(function (c) {
    var cl = closureFor(c._id);
    if (cl) closedToday.push({ c: c, cl: cl }); else scheduled.push(c);
  });

  var lines = ['📚 百宏文教 · 每日檢查',
               iso + '（週' + weekday + '） 22:00',
               '課表：' + resolved.name, ''];

  // 與日誌填寫檢查共用一次查詢；即使沒排課，仍納入當天實際登記的補班／加課。
  var todayEntries = [];
  try {
    todayEntries = fsEntriesByDate_(iso);
    lines.push(studentAbsenceSummary_(iso, todayEntries), '');
    if (scheduled.length && todayEntries.length >= 500) throw new Error('日誌查詢達筆數上限，不能判定哪些班級尚未填寫。');
  } catch (e) {
    // 有排課時保留原本的失敗告警，不把查詢錯誤誤報成日誌未填。
    if (scheduled.length) throw e;
    Logger.log('今日學生缺課查詢失敗：' + e.message);
    lines.push('📋 今日學生缺課：無法讀取，請到教室日誌核對。', '');
  }

  // 教師環境整潔獨立讀取；若失敗不阻斷日誌、電訪或停課回報。
  try {
    lines.push(environmentSummary_(iso, teachers));
  } catch (e) {
    Logger.log('教師環境整潔讀取失敗：' + e.message);
    lines.push('🧹 教師環境整潔：無法讀取，請至主管首頁核對。');
  }

  // 未繳交作業通報至原 LINE 對象：學生姓名、班級與處理方式，不讀或傳送照片。
  try {
    lines.push(homeworkFollowupSummary_(iso, allClasses, nameOf));
  } catch (e) {
    Logger.log('未繳交作業讀取失敗：' + e.message);
    lines.push('📒 未繳交作業：無法讀取，請至主管頁核對。');
  }

  lines.push('🔗 ' + APP_URL, '');

  // 1. 教室日誌
  if (!scheduled.length) {
    lines.push(closedToday.length
      ? '今天排課的班級全部停課，日誌無需填寫。'
      : '今天沒有班級排課，日誌無需填寫。');
  } else {
    var filing = journalFilingForDate_(scheduled, todayEntries, iso);
    var missing = filing.missing, filed = filing.filed, uncertain = filing.uncertain;

    if (missing.length) {
      lines.push('⚠️ 尚未填寫日誌（' + missing.length + '/' + scheduled.length + ' 個班級）');
      missing.forEach(function (c) {
        var who = [nameOf[c.teacherId] || c.teacherId];
        (c.members || []).forEach(function (m) { who.push(m.teacherName); });
        lines.push('　❌ ' + c.name + '（' + who.join('、') + '）');
      });
    } else if (!uncertain.length) {
      lines.push('✅ 今日排課的 ' + scheduled.length + ' 個班級都已完成日誌。');
    }
    if (uncertain.length) {
      lines.push('⚠️ 同月同日有舊日誌，但年份未確認：' + uncertain.map(function (c) { return c.name; }).join('、'));
    }
    if (filed.length && (missing.length || uncertain.length)) {
      lines.push('');
      lines.push('已完成：' + filed.map(function (c) { return c.name; }).join('、'));
    }
  }

  // 2. 電訪未填
  try {
    var ct = contactSummary_(iso, weekday, nameOf);
    if (ct) { lines.push(''); lines.push(ct); }
  } catch (e) {
    Logger.log('電訪檢查略過：' + e.message);
    lines.push(''); lines.push('📞 電訪檢查：無法讀取，請到電訪表核對。');
  }

  // 3. 停課
  if (closedToday.length) {
    lines.push('');
    lines.push('🚫 今日停課（' + closedToday.length + ' 班）');
    closedToday.forEach(function (x) {
      lines.push('　· ' + x.c.name + '（' + (x.cl.reason || '停課') +
                 (x.cl.status === 'pending' ? ' · 待確認' : '') + '）');
    });
  }
  var pending = closures.filter(function (c) { return c.status === 'pending'; });
  if (pending.length) {
    lines.push('');
    lines.push('⏳ 有 ' + pending.length + ' 筆停課申請待確認');
  }

  // 4. 交辦、作業抽查與定期工作逾期
  try {
    var overdue = taskOverdueSummary_(iso, teachers);
    if (overdue) { lines.push(''); lines.push(overdue); }
  } catch (e) {
    Logger.log('任務檢查略過：' + e.message);
    lines.push(''); lines.push('📋 交辦與抽查任務逾期：無法讀取，請到主管頁核對。');
  }

  var msg = lines.join('\n');
  Logger.log(iso + ' 每日檢查完成，準備推播（' + msg.length + ' 字元）');
  linePush_(msg, true);
}

function studentAbsenceSummary_(iso, entries) {
  var header = '📋 今日學生缺課';
  if (entries.length >= 500) return header + '：讀取已達上限，請到教室日誌核對完整名單。';
  // 日期無年份的舊日誌不採計；同班同日多筆時，用最新保存的版本，不累加舊紀錄。
  var latest = Object.create(null);
  var absentStates = ['sick', 'leave', 'absent'];
  function tidy(value) {
    return String(value || '').replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g,' ').replace(/\s+/g,' ').trim();
  }
  entries.forEach(function (e) {
    if (e.date !== iso || !e.classId) return;
    var old = latest[e.classId], canonical = 'daily_' + iso + '_' + e.classId;
    var at = Number(e.savedAt) || 0, prev = old && (Number(old.savedAt) || 0);
    if (!old || at > prev || (at === prev && e._id === canonical)) latest[e.classId] = e;
  });
  var ids = Object.keys(latest);
  if (!ids.length) return header + '：沒有可核對的當日日誌。';
  var rows = [], active = 0, incomplete = false;
  ids.sort().forEach(function (id) {
    var e = latest[id], att = e.attendance;
    if (!att || typeof att !== 'object' || Array.isArray(att)) { incomplete = true; return; }
    active++;
    // 新版日誌有保存當堂名冊，避免把已不在該筆名冊的舊出勤欄位當成缺課。
    var roster = Array.isArray(e.students) && e.students.length ? e.students : Object.keys(att);
    var seen = Object.create(null);
    roster.forEach(function (name) {
      if (typeof name !== 'string' || seen[name]) return;
      seen[name] = true;
      if (!Object.prototype.hasOwnProperty.call(att,name)) { incomplete = true; return; }
      var status = att[name] === false ? 'absent' : att[name];
      if (absentStates.indexOf(status) < 0) return;
      rows.push('　· ' + (tidy(e.className) || '未記錄班名') + '｜' +
                (tidy(name) || '未記錄姓名'));
    });
  });
  if (!active) return header + '：當日日誌未記錄可核對的出勤。';
  var suffix = incomplete ? '\n部分日誌沒有完整出勤，請到教室日誌核對。' : '';
  if (!rows.length) return header + '：已登記的出勤中未列缺課。' + suffix;
  return header + '（' + rows.length + ' 筆）\n' + rows.join('\n') + suffix;
}

function homeworkFollowupSummary_(iso, classes, teacherNames) {
  var cap = 2000;
  // One indexed field per query; evidence lives below a different document path.
  var pending = fsQuery_('homeworkFollowups', [{field:'status',op:'EQUAL',value:'pending'}], cap);
  var closed = fsQuery_('homeworkFollowups', [{field:'closedDate',op:'EQUAL',value:iso}], cap);
  if (pending.length >= cap || closed.length >= cap) {
    return '📒 未繳交作業：資料超出通報上限，請至主管頁查看完整紀錄。';
  }
  var classById = Object.create(null);
  var groups = Object.create(null);
  (classes || []).forEach(function (cls) { if (cls._id) classById[cls._id] = cls; });
  function tidy(value, max) {
    return Array.from(String(value || '').replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g,' ').replace(/\s+/g,' ').trim())
      .slice(0,max).join('');
  }
  function tally(rows, status) {
    var result = {total:0,copy:[],test:[]};
    rows.forEach(function (row) {
      if (row.status !== status) return;
      if (row.action !== 'copy' && row.action !== 'test') throw new Error('作業處理方式不符');
      var name = tidy(row.student,100) || '（姓名未記錄）';
      var record = classById[row.classId];
      var cls = tidy(record && record.name,36);
      var label = name + (cls ? '（' + cls + (record.archived ? '・已封存' : '') + '）' : '（班級待核對）');
      result.total++;
      result[row.action].push(label);
      if (status !== 'pending') return;
      // 用目前班級負責人，不把登記人或代課老師誤認為應處理的人。
      var id = (record && record.teacherId) || '';
      var group = groups[id] || (groups[id] = {
        name: tidy(teacherNames && Object.prototype.hasOwnProperty.call(teacherNames, id) ? teacherNames[id] : id,36) || '負責老師待核對',
        rows: []
      });
      group.rows.push(label + '・' + (row.action === 'copy' ? '留班罰寫' : '留班寫考卷'));
    });
    return result;
  }
  function namesLine(stage, action, labels) {
    if (!labels.length) return '';
    var list = labels.slice().sort(function (a,b) { return a.localeCompare(b,'zh-TW'); });
    var shown = [], used = 0;
    for (var i = 0; i < list.length; i++) {
      var length = list[i].length + (shown.length ? 1 : 0);
      if (used + length > 550) break;
      shown.push(list[i]); used += length;
    }
    var extra = list.length - shown.length;
    return '\n' + stage + '｜' + action + '：' + shown.join('、') +
      (extra ? '；另有 ' + extra + ' 筆，請至主管頁查看完整名單' : '');
  }
  var p = tally(pending,'pending'), c = tally(closed,'closed');
  var out = ['📒 未繳交作業：待補交 ' + p.total + ' 筆（留班罰寫 ' + p.copy.length + '、留班寫考卷 ' + p.test.length +
    '）；今日拍照結案 ' + c.total + ' 筆（留班罰寫 ' + c.copy.length + '、留班寫考卷 ' + c.test.length + '）。'];
  var ids = Object.keys(groups).sort(function (a,b) {
    if (!a || !b) return a ? -1 : (b ? 1 : 0);
    return groups[b].rows.length - groups[a].rows.length || groups[a].name.localeCompare(groups[b].name,'zh-TW') || a.localeCompare(b);
  });
  if (ids.length) out.push('\n待補交｜按負責老師');
  var used = 0, remaining = p.total;
  ids.forEach(function (id) {
    var g = groups[id], title = '\n　' + g.name + '｜' + g.rows.length + ' 筆：';
    g.rows.sort(function (a,b) { return a.localeCompare(b,'zh-TW'); });
    var shown = [];
    for (var i = 0, length = title.length; i < g.rows.length; i++) {
      var next = g.rows[i].length + (shown.length ? 1 : 0);
      if (used + length + next > 1100) break;
      shown.push(g.rows[i]); length += next;
    }
    if (shown.length) { out.push(title + shown.join('、')); used += length; remaining -= shown.length; }
  });
  if (remaining) out.push('\n另有 ' + remaining + ' 筆，請至主管頁查看完整名單');
  return out.join('') + namesLine('已補交','留班罰寫',c.copy) + namesLine('已補交','留班寫考卷',c.test);
}

function environmentPreviousDay_(iso) {
  return new Date(Date.parse(iso+'T00:00:00Z')-86400000).toISOString().slice(0,10);
}

// 打掃期限不計入的國定假日；和網站 js/off-days.mjs 的 HOLIDAYS 要一致。補假日由主任在網站標示。
var ENVIRONMENT_HOLIDAYS = ['2026-12-25','2027-01-01','2027-02-04','2027-02-05','2027-02-06','2027-02-07','2027-02-08','2027-02-28',
  '2027-04-04','2027-04-05','2027-05-01','2027-06-09','2027-09-15','2027-09-28','2027-10-10','2027-10-25','2027-12-25'];
var ENVIRONMENT_MAX_LOOKBACK = 21;
/** 主任在網站標示的不計入日期：{ off:[{date, teacherId}]（teacherId 空白＝全部）, work:[date] } */
function environmentOffDays_() {
  var row = fsList_('scheduleConfig').filter(function (c) { return c._id === 'cleaningDays'; })[0] || {};
  var off = Array.isArray(row.off) ? row.off.slice() : [];
  // 請假系統核准的整天假，也不計入本人的期限
  var leave = fsList_('scheduleConfig').filter(function (c) { return c._id === 'staffLeave'; })[0] || {};
  (Array.isArray(leave.items) ? leave.items : []).forEach(function (x) { if (x && x.teacherId && !x.start) off.push({ date: x.date, teacherId: x.teacherId }); });
  return { off: off, work: Array.isArray(row.work) ? row.work : [] };
}
function environmentWorkday_(iso, config, teacherId) {
  var day = new Date(iso+'T00:00:00Z').getUTCDay();
  if (day < 1 || day > 5) return false;
  config = config || { off: [], work: [] };
  if (config.off.some(function (x) { return x && x.date === iso && (!x.teacherId || x.teacherId === teacherId); })) return false;
  return ENVIRONMENT_HOLIDAYS.indexOf(iso) === -1 || config.work.indexOf(iso) !== -1;
}
function environmentAfterWorkdays_(iso, count, config, teacherId) {
  while (count > 0) {
    iso = new Date(Date.parse(iso+'T00:00:00Z')+86400000).toISOString().slice(0,10);
    if (environmentWorkday_(iso, config, teacherId)) count--;
  }
  return iso;
}
function environmentHistoryDays_(iso, config, teacherId) {
  var out = [], count = 2;
  while (count > 0 && out.length < ENVIRONMENT_MAX_LOOKBACK) {
    iso = environmentPreviousDay_(iso);
    out.push(iso);
    if (environmentWorkday_(iso, config, teacherId)) count--;
  }
  return out;
}
function environmentSameAreas_(left, right) {
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
    left.every(function (x) { return right.indexOf(x) !== -1; }) &&
    right.every(function (x) { return left.indexOf(x) !== -1; });
}

function environmentSummary_(iso, teachers) {
  var weekday = new Date(iso+'T00:00:00Z').getUTCDay();
  if (weekday < 1 || weekday > 5) return '🧹 教師環境整潔：週六、週日不計入清掃期限，不發逾期提醒。';
  var config = environmentOffDays_();
  if (!environmentWorkday_(iso, config)) return '🧹 教師環境整潔：今天是國定假日或不計入的日期，不發逾期提醒。';
  var baseline = '2026-12-04'; // Same start date as the teacher home page; no retroactive overdue flags.
  var names = Object.create(null), starts = Object.create(null);
  var exempt = ['admin','bhcst0001','bhcst0011','bhcst0012','bhcst0013'];
  teachers.forEach(function (t) {
    var id = t.userId;
    if (typeof id === 'string' && /^[a-z0-9._-]{2,30}$/.test(id) && exempt.indexOf(id) === -1) {
      names[id] = t.name || id;
      if (typeof t.createdAt === 'number' && isFinite(t.createdAt) && t.createdAt > 0) {
        starts[id] = environmentPreviousDay_(new Date(t.createdAt+8*3600000).toISOString().slice(0,10));
      }
    }
  });
  if (!Object.keys(names).length) return '🧹 教師環境整潔：沒有需登記的教師帳號。';
  var areasById = Object.create(null);
  fsList_('environmentAssignments').forEach(function (r) {
    if (names[r._id] && r.teacherId === r._id && Array.isArray(r.areas)) areasById[r._id] = r.areas;
  });
  var plan = Object.keys(names).map(function (id) { return {_id:id, areas:areasById[id] || []}; });
  // 每個人請假的日子不同，往回看的天數取最長的
  var historyDays = environmentHistoryDays_(iso, config);
  plan.forEach(function (r) {
    var own = environmentHistoryDays_(iso, config, r._id);
    if (own.length > historyDays.length) historyDays = own;
  });
  function byDay(day) {
    var out = Object.create(null);
    fsList_('environmentDays/' + day + '/teachers').forEach(function (r) {
      if (r.teacherId === r._id && r.date === day) out[r._id] = r;
    });
    return out;
  }
  function done(row, areas) {
    return row && environmentSameAreas_(row.areas,areas) && environmentSameAreas_(row.completed,areas);
  }
  var now = byDay(iso), prior = historyDays.map(byDay);
  var finished = 0, resting = 0, leave = 0, missing = [], changed = [], overdue = [];
  plan.forEach(function (r) {
    var row = now[r._id];
    if (done(row,r.areas)) { finished++; return; }
    if (!environmentWorkday_(iso, config, r._id)) { leave++; return; }
    if (row && !environmentSameAreas_(row.areas,r.areas)) { changed.push(names[r._id]); return; }
    var anchor = starts[r._id] > baseline ? starts[r._id] : baseline;
    // 長假或長期請假時，往回看的範圍內不滿兩個計入日，就從範圍的第一天起算
    var own = environmentHistoryDays_(iso, config, r._id);
    if (own.filter(function (d) { return environmentWorkday_(d, config, r._id); }).length < 2 && own[own.length-1] > anchor) anchor = own[own.length-1];
    for (var i = 0; i < prior.length; i++) {
      if (done(prior[i][r._id],r.areas)) {
        if (historyDays[i] > anchor) anchor = historyDays[i];
        break;
      }
    }
    var dueOn = environmentAfterWorkdays_(anchor,2,config,r._id);
    if (iso < dueOn) resting++;
    else if (iso === dueOn) missing.push(names[r._id]);
    else overdue.push(names[r._id]);
  });
  function nameLine(label, list) {
    if (!list.length) return '';
    var prefix = list.slice(0,8).map(function (n) { return String(n).slice(0,20); }).join('、');
    return '\n' + label + '：' + prefix + (list.length > 8 ? ' 等 ' + list.length + ' 位' : '');
  }
  function overdueLine(list) {
    if (!list.length) return '';
    var room = 800, shown = [];
    for (var i = 0; i < list.length; i++) {
      var label = String(list[i]).replace(/\s+/g,' ').trim().slice(0,30);
      if (label.length+1 > room) break;
      room -= label.length+1;
      shown.push(label);
    }
    var extra = list.length - shown.length;
    return '\n⚠️ 超過 2 個工作日未清掃，今天務必完成：' + shown.join('、') +
      (extra ? '；另有 ' + extra + ' 位，請至主管頁看完整名單' : '');
  }
  return '🧹 教師環境整潔：今日完成 ' + finished + ' 位、未到期 ' + resting + ' 位、待打掃 ' +
    missing.length + ' 位、逾期 ' + overdue.length + ' 位' + (leave ? '、請假 ' + leave + ' 位' : '') +
    (changed.length ? '、分工調整待確認 ' + changed.length + ' 位' : '') + '。' +
    overdueLine(overdue) + nameLine('待打掃',missing) + nameLine('分工調整待確認',changed);
}

/**
 * 電訪：本期（上月 11 日～本月 10 日，或本月 11 日～次月 10 日）每個「老師 × 學生」配對至少要有一筆紀錄。
 * 每天報各老師的完成數；指定星期幾與截止前幾天列出未填學生姓名。
 */
function contactDoneForPeriod_(contacts, period, iso, done) {
  var byDay = {};
  contacts.forEach(function(c) {
    if (!c.date || c.date > iso || (!CT_COUNT_NOANSWER && c.method === 'noanswer')) return;
    var natural = ctPeriodOf_(c.date).from.slice(0,7);
    var target = c.creditPeriod;
    var ym = /^\d{4}-(0[1-9]|1[0-2])$/.test(target || '') && target >= '2026-11' && target < natural ? target : natural;
    var key = JSON.stringify([c.teacherId,c.studentId,c.date]);
    if (!byDay[key] || ym < byDay[key].ym) byDay[key] = {c:c,ym:ym};
  });
  Object.keys(byDay).forEach(function(key) {
    var row = byDay[key];
    if (row.ym === period.from.slice(0,7)) done[row.c.teacherId + '|' + row.c.studentId] = true;
  });
}

function contactSummary_(iso, weekday, nameOf) {
  var period = ctPeriodOf_(iso);
  var from = period.from;
  var students = fsList_('ctStudents').filter(function (s) { return s.active !== false; });
  if (!students.length) return '';

  var contacts = fsContactsBetween_(from, iso);
  var done = {};
  contactDoneForPeriod_(contacts, period, iso, done);

  var byT = {};
  students.forEach(function (s) {
    (s.teacherIds || []).forEach(function (tid) {
      var b = byT[tid] || (byT[tid] = { total: 0, missing: [] });
      b.total++;
      if (!done[tid + '|' + s._id]) b.missing.push(s.name);
    });
  });
  var tids = Object.keys(byT);
  if (!tids.length) return '';

  var daysLeft = daysBetween_(iso, period.to);          // 距截止日還有幾天（截止當天 = 0）
  var urgent   = daysLeft < CT_DETAIL_LAST_DAYS;
  var detail   = CT_DETAIL_WEEKDAYS.indexOf(weekday) >= 0 || urgent;

  var totalAll = 0, missAll = 0;
  tids.forEach(function (t) { totalAll += byT[t].total; missAll += byT[t].missing.length; });

  var mmdd = function (d) { return Number(d.slice(5,7)) + '/' + Number(d.slice(8,10)); };
  var out = ['📞 ' + period.label + '電訪進度（' + mmdd(from) + '～' + mmdd(period.to) + '）　' +
             (totalAll - missAll) + '/' + totalAll + '（' + Math.round((totalAll - missAll) / totalAll * 100) + '%）' +
             (daysLeft === 0 ? '　⏰ 今天截止' : daysLeft > 0 ? '　距截止 ' + daysLeft + ' 天' : '')];
  tids.sort(function (a, b) { return byT[b].missing.length - byT[a].missing.length; });
  tids.forEach(function (t) {
    var b = byT[t], n = nameOf[t] || t;
    if (!b.missing.length) { out.push('　✅ ' + n + '　' + b.total + '/' + b.total); return; }
    out.push('　' + (urgent ? '❌' : '⚠️') + ' ' + n + '　' +
             (b.total - b.missing.length) + '/' + b.total + '　未填 ' + b.missing.length);
    if (detail) out.push('　　' + b.missing.join('、'));
  });
  if (!detail) out.push('　（週' + CT_DETAIL_WEEKDAYS.join('、') + '與截止前 ' + CT_DETAIL_LAST_DAYS + ' 天會列出未填學生）');

  // 需主管關注且尚未處理的紀錄（不限期間）
  try {
    var flagged = fsQuery_('contacts', [{ field: 'flag', op: 'EQUAL', value: true }], 200)
      .filter(function (c) { return !c.flagResolvedAt; })
      .sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
    if (flagged.length) {
      var nameOfS = {};
      students.forEach(function (s) { nameOfS[s._id] = s.name; });
      out.push('');
      out.push('🚩 需主管關注（未處理 ' + flagged.length + ' 筆）');
      flagged.slice(0, 10).forEach(function (c) {
        out.push('　' + c.date + ' ' + (nameOfS[c.studentId] || c.studentName || '') + '（' + (nameOf[c.teacherId] || c.teacherName || '') + '）' +
                 (c.content ? '：' + String(c.content).replace(/\s+/g, ' ').slice(0, 40) : ''));
      });
      if (flagged.length > 10) out.push('　…另有 ' + (flagged.length - 10) + ' 筆，請到網站「紀錄」頁查看');
    }
  } catch (e) {
    Logger.log('旗標查詢略過：' + e.message);
    out.push('🚩 需主管關注：無法讀取，請到電訪表核對。');
  }
  return out.join('\n');
}

/**
 * 挑出指定日期適用的課表。
 * 規則與前端一致：手動指定優先 → 日期區間涵蓋該日者（多份取開始日最晚的）
 *                → 常態課表（沒設起訖日的那份）→ 舊版 schedule collection
 */
function effectiveClassDays_(set, classes) {
  if (set && set.classDays) return set.classDays;
  var out = {};
  var days = (set && set.days) || {};
  classes.forEach(function (c) {
    var d = days[c.teacherId] || [];
    if (d.length) out[c._id] = d;
  });
  return out;
}

function resolveScheduleSet_(iso, classes) {
  var sets = requiredReportList_('scheduleSets', '課表清單');
  var configs = requiredReportList_('scheduleConfig', '課表設定');
  var cfg = configs.filter(function (item) { return item._id === 'current'; })[0];
  if (cfg && cfg.mode === 'manual') {
    for (var j = 0; j < sets.length; j++) {
      if (sets[j]._id === cfg.activeSetId) {
        return { name: sets[j].name + '（手動指定）', classDays: effectiveClassDays_(sets[j], classes) };
      }
    }
    throw new Error('手動指定的課表不存在，無法確認今日排課。');
  }

  if (sets.length) {
    var dated = sets.filter(function (x) {
      if (!x.startDate && !x.endDate) return false;
      return (!x.startDate || x.startDate <= iso) && (!x.endDate || iso <= x.endDate);
    }).sort(function (a, b) {
      return String(b.startDate || '').localeCompare(String(a.startDate || ''));
    });
    if (dated.length) return { name: dated[0].name, classDays: effectiveClassDays_(dated[0], classes) };

    for (var k = 0; k < sets.length; k++) {
      if (!sets[k].startDate && !sets[k].endDate) {
        return { name: sets[k].name, classDays: effectiveClassDays_(sets[k], classes) };
      }
    }
  }

  var legacy = {};
  requiredReportList_('schedule', '舊版課表').forEach(function (d) { legacy[d._id] = d.days || []; });
  return { name: '常態課表', classDays: effectiveClassDays_({ days: legacy }, classes) };
}

// ── 交辦、作業抽查與定期工作 ───────────────────────────────────
// 期別與截止日的算法和網站 js/task-repeat.mjs 一致（test/task-overdue-report.test.js 會逐日比對）。
var REPEATS = ['weekly','monthly','quarterly','semester','yearly'];
var TASK_REPORT_LINES = 15;   // 每一類最多列幾項，其餘只寫件數
function dayAdd_(iso, n) { return new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10); }
function monthEnd_(month) {
  return month + '-' + pad2_(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate());
}
function taskPeriodOfDay_(repeat, iso) {
  var y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7));
  if (repeat === 'weekly') return dayAdd_(iso, -((new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7));
  if (repeat === 'monthly') return iso.slice(0, 7);
  if (repeat === 'quarterly') return y + '-Q' + Math.ceil(m / 3);
  if (repeat === 'semester') return m >= 8 ? y + '-S1' : (y - 1) + (m === 1 ? '-S1' : '-S2');
  if (repeat === 'yearly') return String(y);
  return '';
}
function taskPeriodRange_(repeat, period) {
  var y = Number(period.slice(0, 4));
  if (repeat === 'weekly') return { from: period, to: dayAdd_(period, 6) };
  if (repeat === 'monthly') return { from: period + '-01', to: monthEnd_(period) };
  if (repeat === 'quarterly') {
    var first = (Number(period.slice(-1)) - 1) * 3 + 1;
    return { from: y + '-' + pad2_(first) + '-01', to: monthEnd_(y + '-' + pad2_(first + 2)) };
  }
  if (repeat === 'semester') return period.slice(-2) === 'S1'
    ? { from: y + '-08-01', to: (y + 1) + '-01-31' } : { from: (y + 1) + '-02-01', to: (y + 1) + '-07-31' };
  return { from: y + '-01-01', to: y + '-12-31' };
}
function taskPeriodDue_(task, period) {
  var range = taskPeriodRange_(task.repeat, period);
  if (task.repeat === 'monthly') {
    return task.dueDay >= 1 && task.dueDay <= 28 && Math.floor(task.dueDay) === task.dueDay ? period + '-' + pad2_(task.dueDay) : range.to;
  }
  if (task.repeat === 'weekly') return dayAdd_(range.from, (task.dueDay >= 1 && task.dueDay <= 7 ? task.dueDay : 5) - 1);
  var md = (task.dueDates || {})[task.repeat === 'semester' ? period.slice(-2) : 'Y'] || '';
  if (/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(md)) {
    var years = [range.from.slice(0, 4), range.to.slice(0, 4)];
    for (var i = 0; i < 2; i++) {
      var day = years[i] + '-' + md;
      if (day <= monthEnd_(day.slice(0, 7)) && day >= range.from && day <= range.to) return day;
    }
  }
  return range.to;
}
function taskPeriodLabel_(repeat, period) {
  var y = Number(period.slice(0, 4));
  if (repeat === 'weekly') return period.slice(5).replace('-', '/') + ' 那週';
  if (repeat === 'monthly') return Number(period.slice(5)) + ' 月';
  if (repeat === 'quarterly') return y + ' 年第 ' + period.slice(-1) + ' 季';
  if (repeat === 'semester') return (y - 1911) + ' 學年' + (period.slice(-2) === 'S1' ? '上' : '下') + '學期';
  return y + ' 年';
}
/** 已過截止日的期別，新到舊；最多往回 60 期，不早於派出的那一期 */
function taskOverduePeriods_(task, iso, subs) {
  var period = taskPeriodOfDay_(task.repeat, iso), start = task.startPeriod || '', out = [];
  if (!start) {   // 早期的每月任務沒有記開始月份：從有繳交的最早一期算起
    subs.forEach(function (s) { if (s.period && (!start || s.period < start)) start = s.period; });
    if (!start) start = period;
  }
  for (var n = 0; n <= 60 && period >= start; n++) {
    if (taskPeriodDue_(task, period) < iso) out.push(period);
    period = taskPeriodOfDay_(task.repeat, dayAdd_(taskPeriodRange_(task.repeat, period).from, -1));
  }
  return out;
}
/** 交辦逾期、延期申請、作業抽查未交齊（含每月任務、張數不足與退件）、定期工作逾期 */
function taskOverdueSummary_(iso, teachers) {
  var nameOf = { admin: '主任' };
  teachers.forEach(function (t) { nameOf[t.userId] = t.name; });
  var tasks = fsList_('tasks').filter(function (t) { return t.status !== 'closed'; });
  var bySub = Object.create(null);
  if (tasks.length) fsList_('taskSubs').forEach(function (s) { (bySub[s.taskId] = bySub[s.taskId] || []).push(s); });
  var photo = [], routine = [], text = [], asked = 0, blocks = [];

  tasks.forEach(function (task) {
    var subs = bySub[task._id] || [], repeat = REPEATS.indexOf(task.repeat) >= 0;
    var periods = repeat ? taskOverduePeriods_(task, iso, subs) : task.dueDate && task.dueDate < iso ? [''] : [];
    if (task.proof === 'text') {
      periods.forEach(function (p) {
        var miss = (task.assignees || []).filter(function (id) {
          return !subs.some(function (s) { return s.teacherId === id && s.period === p && s.status !== 'rejected'; });
        });
        if (miss.length) routine.push('　「' + task.title + '」' + taskPeriodLabel_(task.repeat, p) + '：' + miss.map(function (id) { return nameOf[id] || id; }).join('、'));
      });
      return;
    }
    var target = (task.targets && task.targets.length) ? task.targets
      : ((task.assignees && task.assignees.length) ? task.assignees : teachers.map(function (t) { return t.userId; }))
        .map(function (id) { return { classId: '', className: '', teacherId: id, teacherName: nameOf[id] || id }; });
    var need = task.minPhotos || 1;
    periods.forEach(function (p) {
      var miss = target.filter(function (x) {
        var own = subs.filter(function (s) { return s.teacherId === x.teacherId && (!p || s.period === p) && (!x.classId || s.classId === x.classId); });
        if (p && x.since && x.since > p) return false;   // 後來才加入的班級
        // 每位學生各一格：全班都有照片或原因才算交齊；補查日過了還沒補照片的也要列出
        if (task.proof === 'students') return !own.some(function (s) {
          return s.complete === true && !(s.checks || []).some(function (c) { return !(c.photos || []).length && c.recheck && c.recheck < iso && (s.roster || []).indexOf(c.student) >= 0; });
        });
        var photos = own.reduce(function (n, s) { return n + (s.photos || []).length; }, 0);
        return photos < need || own.some(function (s) { return s.status === 'rejected'; });
      });
      if (miss.length) photo.push('　「' + task.title + '」（截止 ' + (p ? taskPeriodDue_(task, p) : task.dueDate) + '）未交齊 ' + miss.length + ' 個：' +
        miss.map(function (x) { var n = nameOf[x.teacherId] || x.teacherName || x.teacherId; return x.className ? n + '·' + x.className : n; }).join('、'));
    });
  });
  fsList_('learningAssignments').filter(function (x) { return x.status === 'assigned' || x.status === 'returned'; })
    .sort(function (a, b) { return String(a.dueDate || '').localeCompare(String(b.dueDate || '')); })
    .forEach(function (x) {
      if (x.extension === 'asked') asked++;
      if (x.dueDate && x.dueDate < iso) text.push('　「' + x.title + '」（截止 ' + x.dueDate + '）' + (nameOf[x.teacherId] || x.teacherName || x.teacherId) + (x.extension === 'asked' ? '，已申請延期' : ''));
    });
  function block(title, list) {
    if (!list.length) return;
    blocks.push(title + '（' + list.length + ' 件）\n' + list.slice(0, TASK_REPORT_LINES).join('\n') +
      (list.length > TASK_REPORT_LINES ? '\n　另有 ' + (list.length - TASK_REPORT_LINES) + ' 件，請到主管交辦查看' : ''));
  }
  block('📋 交辦逾期', text);
  if (asked) blocks.push('⏳ 有 ' + asked + ' 件交辦申請延期，等你決定');
  block('📸 作業抽查逾期未交齊', photo);
  block('🔁 定期工作逾期', routine);
  return blocks.join('\n');
}

// ── 請假系統：新假單通知與同步 ─────────────────────────────────
// 請假系統是另一個 Firebase 專案；執行者要同時是兩個專案的擁有者。這裡只讀請假專案，不寫入。
var LEAVE_PROJECT_ID = 'bhcs-leave';
// 固定網址，不帶姓名或假單編號；openExternalBrowser=1 讓 LINE 改用手機的瀏覽器開，Google 才肯登入
var LEAVE_REVIEW_URL = 'https://yenyu-bot.github.io/bhcs-payroll/leave-review.html?openExternalBrowser=1';
var LEAVE_KEEP_DAYS = 21, LEAVE_AHEAD_DAYS = 90;
function leaveBase_() { return 'https://firestore.googleapis.com/v1/projects/' + LEAVE_PROJECT_ID + '/databases/(default)/documents'; }
/** 這段期間的正式假單；讀取失敗會丟出錯誤，不當成沒有假單 */
function leaveRequests_(from, to) {
  var field = function (path, op, value) { return { fieldFilter: { field: { fieldPath: path }, op: op, value: { stringValue: value } } }; };
  var body = fsFetch_(leaveBase_() + ':runQuery', { method: 'post', contentType: 'application/json', payload: JSON.stringify({ structuredQuery: {
    from: [{ collectionId: 'leaveRequests' }],
    where: { compositeFilter: { op: 'AND', filters: [field('scope', 'EQUAL', 'production'), field('date', 'GREATER_THAN_OR_EQUAL', from), field('date', 'LESS_THAN_OR_EQUAL', to)] } },
    orderBy: [{ field: { fieldPath: 'date' }, direction: 'DESCENDING' }], limit: 1000
  } }) });
  var rows = (body || []).filter(function (r) { return r.document; }).map(function (r) {
    var o = decodeFields_(r.document.fields || {}); o._id = r.document.name.split('/').pop(); return o;
  });
  if (rows.length >= 1000) throw new Error('假單筆數達查詢上限，這次不同步。');
  return rows;
}
/** 請假帳號 → 教室日誌帳號 */
function leaveAccounts_() {
  var out = Object.create(null), token = '';
  do {
    var body = fsFetch_(leaveBase_() + '/leaveMembers?pageSize=300' + (token ? '&pageToken=' + token : ''));
    (body.documents || []).forEach(function (d) {
      var o = decodeFields_(d.fields || {});
      if (o.journalUserId) out[d.name.split('/').pop()] = o.journalUserId;
    });
    token = body.nextPageToken || '';
  } while (token);
  return out;
}
function leaveDates_(list) {
  return list.map(function (x) { return Number(x.date.slice(5, 7)) + '/' + Number(x.date.slice(8)) + (x.start ? ' ' + x.start + '–' + x.end : ' 整天'); }).join('、');
}
/** 新假單的通知文字：只有姓名、日期、時段和代理人 */
function leaveNoticeText_(rows) {
  var groups = [], byKey = Object.create(null);
  rows.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }).forEach(function (x) {
    var key = x.owner + '|' + (x.createdAt || '');
    if (!byKey[key]) { byKey[key] = { name: x.employeeLabel || '（未知姓名）', deputy: x.deputy || '', rows: [] }; groups.push(byKey[key]); }
    byKey[key].rows.push(x);
  });
  return '📝 有新的請假申請\n' + groups.map(function (g) {
    return '　' + g.name + '：' + leaveDates_(g.rows) + (g.deputy ? '（代理：' + String(g.deputy).slice(0, 40) + '）' : '');
  }).join('\n') + '\n點開審核（用主管的 Google 帳號登入）：\n' + LEAVE_REVIEW_URL;
}
function fsEncode_(v) {
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'number') return { integerValue: String(v) };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(fsEncode_) } };
  var fields = {}; Object.keys(v).forEach(function (k) { fields[k] = fsEncode_(v[k]); });
  return { mapValue: { fields: fields } };
}
function leaveSync() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  var props = PropertiesService.getScriptProperties(), iso = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  try {
    leaveSyncCore_(iso, Date.now(), props);
    props.deleteProperty('LEAVE_ALERT');
  } catch (e) {
    Logger.log('leaveSync 失敗：' + e.stack);
    // 每天最多通知一次，避免每 10 分鐘重複寄信
    if (props.getProperty('LEAVE_ALERT') !== iso && notifyFailure_('請假同步失敗 ' + iso, '錯誤：' + e.message + '\n新假單可能沒有通知，請先到薪資系統的「請假登記」查看。')) props.setProperty('LEAVE_ALERT', iso);
    throw e;
  } finally { lock.releaseLock(); }
}
function leaveSyncCore_(iso, now, props) {
  var rows = leaveRequests_(dayAdd_(iso, -LEAVE_KEEP_DAYS), dayAdd_(iso, LEAVE_AHEAD_DAYS));
  // 1. 已核准的請假寫到教室日誌；內容沒變就不寫，但至少每 6 小時更新一次同步時間
  var account = leaveAccounts_();
  var items = rows.filter(function (x) { return ['approved', 'applied', 'manual'].indexOf(x.status) >= 0; }).map(function (x) {
    return { date: x.date, teacherId: account[x.owner] || '', name: String(x.employeeLabel || ''), start: x.start || '', end: x.end || '', deputy: String(x.deputy || '').slice(0, 40) };
  }).sort(function (a, b) { return (a.date + a.name + a.start) < (b.date + b.name + b.start) ? -1 : 1; });
  var digest = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(items), Utilities.Charset.UTF_8));
  if (props.getProperty('LEAVE_DIGEST') !== digest || now - Number(props.getProperty('LEAVE_WRITTEN') || 0) > 6 * 3600000) {
    fsFetch_(fsBase_() + '/scheduleConfig/staffLeave', { method: 'patch', contentType: 'application/json', payload: JSON.stringify(fsEncode_({ items: items, syncedAt: now }).mapValue) });
    props.setProperty('LEAVE_DIGEST', digest); props.setProperty('LEAVE_WRITTEN', String(now));
  }
  // 2. 還沒通知過的待審假單；只傳給一對一的主任，不傳到群組
  var pending = rows.filter(function (x) { return x.status === 'pending' && x.date >= dayAdd_(iso, -LEAVE_KEEP_DAYS); });
  var told = JSON.parse(props.getProperty('LEAVE_NOTIFIED') || '[]');
  var fresh = pending.filter(function (x) { return told.indexOf(x._id) < 0; });
  if (fresh.length) {
    if (!monthlyContactPrivateTarget_()) throw new Error('LINE_TARGET 不是一對一對象，新假單沒有通知。');
    linePush_(leaveNoticeText_(fresh));
  }
  var ids = pending.map(function (x) { return x._id; }).slice(0, 350);   // 單一屬性上限 9 KB
  if (JSON.stringify(ids) !== JSON.stringify(told)) props.setProperty('LEAVE_NOTIFIED', JSON.stringify(ids));
  return { approved: items.length, pending: pending.length, notified: fresh.length };
}
/** 手動測試：確認讀得到請假專案，不推播、不寫入，也不把姓名寫進記錄 */
function testLeaveAccess() {
  var iso = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  var rows = leaveRequests_(dayAdd_(iso, -LEAVE_KEEP_DAYS), dayAdd_(iso, LEAVE_AHEAD_DAYS));
  Logger.log('✅ 讀得到請假系統：' + rows.length + ' 張假單，' + Object.keys(leaveAccounts_()).length + ' 個帳號對應');
}

// ── 一鍵安裝／移除觸發器 ─────────────────────────────────────
function installTrigger() {
  removeTriggers();
  ScriptApp.newTrigger('dailyCheck').timeBased().atHour(22).nearMinute(0).everyDays(1).inTimezone(TZ).create();
  ScriptApp.newTrigger('healthCheck').timeBased().atHour(23).nearMinute(30).everyDays(1).inTimezone(TZ).create();
  ScriptApp.newTrigger('leaveSync').timeBased().everyMinutes(10).create();
  Logger.log('✅ 已安裝觸發器：dailyCheck 每日 22:00、healthCheck 每日 23:30、leaveSync 每 10 分鐘（Asia/Taipei）');
}
function removeTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var f = t.getHandlerFunction();
    if (f === 'dailyCheck' || f === 'healthCheck' || f === 'leaveSync') ScriptApp.deleteTrigger(t);
  });
}
/** 測試失敗通知（會真的寄一封 Email、推一則 LINE） */
function testFailureNotice() {
  notifyFailure_('測試通知', '這是手動測試，可忽略。收到代表失敗通知管道正常。');
}

/** 只測 Firestore 連線（不推 LINE）：第一次執行會跳授權視窗 */
// Smoke test: verify the production query shape without reading real journals or sending LINE.
function testJournalDateQuery() {
  var result = fsQuery_('entries', [{ field: 'date', op: 'IN', value: ['0000-00-00', '00/00'] }], 1);
  if (result.length) throw new Error('Unexpected match for a synthetic date');
  console.log('Journal date IN query OK (0 matches, no notification)');
}

function testFirestore() {
  var t = fsList_('teachers');
  Logger.log('✅ 讀到 ' + t.length + ' 位老師：' + t.map(function (x) { return x.name; }).join('、'));
  var s = fsList_('ctStudents');
  Logger.log('✅ 電訪名冊 ' + s.length + ' 位學生');
}

/** 手動測試：不用等到十點，直接跑一次（會推 LINE） */
function testRun() { dailyCheck(); }

// ── Webhook：用來取得 LINE_TARGET（userId / groupId）─────────
function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    (body.events || []).forEach(function (ev) {
      if (ev.type !== 'message' || !ev.replyToken) return;
      var src = ev.source || {};
      var id  = src.groupId || src.roomId || src.userId || '(取不到 ID)';
      UrlFetchApp.fetch('https://api.line.me/v2/bot/message/reply', {
        method: 'post',
        contentType: 'application/json',
        headers: { Authorization: 'Bearer ' + prop_('LINE_TOKEN') },
        payload: JSON.stringify({
          replyToken: ev.replyToken,
          messages: [{ type: 'text', text: '請把這串填入 LINE_TARGET：\n' + id }]
        }),
        muteHttpExceptions: true
      });
    });
  } catch (err) {
    Logger.log(err);
  }
  return ContentService.createTextOutput('OK');
}

// ── 每月 9 日：主管一對一電訪未完成回報 ──
function monthlyContactPrivateTarget_() {
  return /^U[0-9a-f]{32}$/i.test(String(prop_('LINE_TARGET') || ''));
}

function monthlyContactReport() {
  var iso = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  if (iso.slice(-2) !== '09') throw new Error('電訪月報僅在台灣時間每月 9 日執行');
  if (!monthlyContactPrivateTarget_()) throw new Error('電訪月報限既有 LINE 一對一收件人，不推播至群組');
  var report = monthlyContactBuild_(iso);
  report.messages.forEach(function (msg) { linePush_(msg); });
  PropertiesService.getScriptProperties().setProperty('LAST_MONTHLY_SUCCESS', iso);
  Logger.log('電訪月報 LINE API 已接受；未完成老師 ' + report.teachers + ' 位、配對 ' + report.missing + ' 筆，共 ' + report.messages.length + ' 則');
}

// 只讀驗收，不推播，也不把老師、學生姓名寫進測試紀錄。
function testMonthlyContactSetup() {
  var report = monthlyContactBuild_(Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'));
  Logger.log('電訪月報唯讀預覽成功；既有 LINE 一對一：' + monthlyContactPrivateTarget_() +
    '；有效配對：' + report.total + '；未完成配對：' + report.missing + '；訊息則數：' + report.messages.length);
}

function monthlyContactBuild_(iso) {
  var period = ctPeriodOf_(iso);
  var names = new Map(fsList_('teachers').map(function (t) { return [t.userId, t.name]; }));
  var done = {};
  contactDoneForPeriod_(fsContactsBetween_(period.from, iso < period.to ? iso : period.to), period, iso, done);
  var missingByTeacher = new Map(), total = 0, missing = 0;
  fsList_('ctStudents').filter(function (s) { return s.active !== false; }).forEach(function (s) {
    new Set(s.teacherIds || []).forEach(function (tid) {
      total++;
      if (done[tid + '|' + s._id]) return;
      missing++;
      var pairs = s.classTeachers || {};
      var cls = Object.keys(pairs).find(function (k) { return pairs[k] === tid; });
      if (!missingByTeacher.has(tid)) missingByTeacher.set(tid, []);
      missingByTeacher.get(tid).push({ name: s.name, cls: cls || (s.sourceClasses || [])[0] || '未標示班別' });
    });
  });
  function short(value, limit) {
    var chars = Array.from(String(value || '未標示').replace(/[\r\n]+/g, ' '));
    return chars.length > limit ? chars.slice(0, limit).join('') + '…' : chars.join('');
  }
  var head = '📞 電訪未完成名單｜' + period.from + '～' + period.to;
  var first = head + '\n完成 ' + (total - missing) + '/' + total + ' 筆；未完成 ' + missingByTeacher.size + ' 位老師、' + missing + ' 筆';
  var messages = [], cur = first;
  if (!total) cur += '\n本期沒有有效師生配對，請核對電訪名冊。';
  else if (!missing) cur += '\n✅ 本期全部完成。';
  Array.from(missingByTeacher).sort(function (a, b) { return b[1].length - a[1].length; }).forEach(function (entry) {
    var label = '❌ ' + short(names.get(entry[0]) || entry[0], 100) + '（' + entry[1].length + ' 筆）';
    var rows = entry[1].sort(function (a, b) { return a.cls.localeCompare(b.cls, 'zh-TW') || String(a.name).localeCompare(String(b.name), 'zh-TW'); });
    rows.forEach(function (row, i) {
      var line = '　【' + short(row.cls, 100) + '】' + short(row.name, 100);
      var extra = (i === 0 ? '\n\n' + label : '') + '\n' + line;
      if (cur.length + extra.length > 4400) {
        messages.push(cur);
        cur = head + '\n\n' + label + (i ? '（續）' : '') + '\n' + line;
      } else cur += extra;
    });
  });
  if (cur.length + APP_URL.length + 4 > 4400) { messages.push(cur); cur = head; }
  messages.push(cur + '\n\n' + APP_URL);
  return { total: total, missing: missing, teachers: missingByTeacher.size, messages: messages };
}
