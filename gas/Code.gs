/**
 * 百宏文教 · 教室日誌與電訪表（bhcs-system）
 * 每晚 22:00 檢查：
 *   1. 當天有排課但沒填日誌的班級
 *   2. 本月電訪未填（每位老師 × 配對學生）
 *   3. 教師整潔完成、未到期與待打掃
 *   4. 停課、抽查任務逾期
 * 結果推播到 LINE。
 * 每月 9 日 10:00 另推一份「電訪未完成名單」（老師 × 班別 × 學生，完整列出）。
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
  var dueToday = Number(iso.slice(8,10)) === CT_MONTHLY_REPORT_DAY;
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

  var classes = requiredReportList_('classes', '班級').filter(function (c) { return !c.archived; });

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
    lines.push(homeworkFollowupSummary_(iso, classes));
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

  // 4. 抽查任務逾期
  try {
    var overdue = taskOverdueSummary_(iso, teachers);
    if (overdue) { lines.push(''); lines.push(overdue); }
  } catch (e) {
    Logger.log('任務檢查略過：' + e.message);
    lines.push(''); lines.push('📸 抽查任務逾期：無法讀取，請到主管頁核對。');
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

function homeworkFollowupSummary_(iso, classes) {
  var cap = 2000;
  // One indexed field per query; evidence lives below a different document path.
  var pending = fsQuery_('homeworkFollowups', [{field:'status',op:'EQUAL',value:'pending'}], cap);
  var closed = fsQuery_('homeworkFollowups', [{field:'closedDate',op:'EQUAL',value:iso}], cap);
  if (pending.length >= cap || closed.length >= cap) {
    return '📒 未繳交作業：資料超出通報上限，請至主管頁查看完整紀錄。';
  }
  var classNames = Object.create(null);
  (classes || []).forEach(function (cls) { if (cls._id) classNames[cls._id] = cls.name; });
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
      var cls = tidy(classNames[row.classId],36);
      result.total++;
      result[row.action].push(name + (cls ? '（' + cls + '）' : ''));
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
  return '📒 未繳交作業：待補交 ' + p.total + ' 筆（留班罰寫 ' + p.copy.length + '、留班寫考卷 ' + p.test.length +
    '）；今日拍照結案 ' + c.total + ' 筆（留班罰寫 ' + c.copy.length + '、留班寫考卷 ' + c.test.length + '）。' +
    namesLine('待補交','留班罰寫',p.copy) + namesLine('待補交','留班寫考卷',p.test) +
    namesLine('已補交','留班罰寫',c.copy) + namesLine('已補交','留班寫考卷',c.test);
}

function environmentPreviousDay_(iso) {
  return new Date(Date.parse(iso+'T00:00:00Z')-86400000).toISOString().slice(0,10);
}

function environmentWorkday_(iso) {
  var day = new Date(iso+'T00:00:00Z').getUTCDay();
  return day >= 1 && day <= 5;
}

function environmentAfterWorkdays_(iso, count) {
  while (count > 0) {
    iso = new Date(Date.parse(iso+'T00:00:00Z')+86400000).toISOString().slice(0,10);
    if (environmentWorkday_(iso)) count--;
  }
  return iso;
}

function environmentHistoryDays_(iso) {
  var out = [], count = 2;
  while (count > 0) {
    iso = environmentPreviousDay_(iso);
    out.push(iso);
    if (environmentWorkday_(iso)) count--;
  }
  return out;
}

function environmentSameAreas_(left, right) {
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
    left.every(function (x) { return right.indexOf(x) !== -1; }) &&
    right.every(function (x) { return left.indexOf(x) !== -1; });
}

function environmentSummary_(iso, teachers) {
  if (!environmentWorkday_(iso)) return '🧹 教師環境整潔：週六、週日不計入清掃期限，不發逾期提醒。';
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
  var historyDays = environmentHistoryDays_(iso);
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
  var finished = 0, resting = 0, missing = [], changed = [], overdue = [];
  plan.forEach(function (r) {
    var row = now[r._id];
    if (done(row,r.areas)) { finished++; return; }
    if (row && !environmentSameAreas_(row.areas,r.areas)) { changed.push(names[r._id]); return; }
    var anchor = starts[r._id] > baseline ? starts[r._id] : baseline;
    for (var i = 0; i < prior.length; i++) {
      if (done(prior[i][r._id],r.areas)) {
        if (historyDays[i] > anchor) anchor = historyDays[i];
        break;
      }
    }
    var dueOn = environmentAfterWorkdays_(anchor,2);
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
    missing.length + ' 位、逾期 ' + overdue.length + ' 位' +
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

/** 檢查已逾期且仍有人未繳的抽查任務 */
function taskOverdueSummary_(iso, teachers) {
  var tasks = fsList_('tasks').filter(function (t) {
    return t.status !== 'closed' && t.dueDate && t.dueDate < iso;
  });
  if (!tasks.length) return '';

  var subs = fsList_('taskSubs');
  var nameOf = {};
  teachers.forEach(function (t) { nameOf[t.userId] = t.name; });

  var out = ['📸 抽查任務逾期未繳'];
  tasks.forEach(function (task) {
    var target = (task.targets && task.targets.length)
      ? task.targets
      : ((task.assignees && task.assignees.length)
          ? task.assignees
          : teachers.map(function (t) { return t.userId; })
        ).map(function (id) {
          return { classId: '', className: '', teacherId: id, teacherName: nameOf[id] || id };
        });

    var done = {};
    subs.forEach(function (s) {
      if (s.taskId !== task._id) return;
      done[s.classId ? s.classId : 'T:' + s.teacherId] = true;
    });

    var miss = target.filter(function (x) {
      return !done[x.classId ? x.classId : 'T:' + x.teacherId];
    });
    if (miss.length) {
      out.push('　「' + task.title + '」（截止 ' + task.dueDate + '）未繳 ' + miss.length + ' 個班級：');
      out.push('　　' + miss.map(function (x) {
        var n = x.teacherName || nameOf[x.teacherId] || x.teacherId;
        return x.className ? (n + '·' + x.className) : n;
      }).join('、'));
    }
  });
  return out.length > 1 ? out.join('\n') : '';
}

// ── 每月 9 日：電訪未完成名單（老師 × 學生，完整列出）────────────
//   本期截止日是 10 日，9 日上午推一次完整名單，讓老師還有兩天補。
//   名單太長會自動拆成多則 LINE 訊息，不會被截斷。
var CT_MONTHLY_REPORT_DAY  = 9;
var CT_MONTHLY_REPORT_HOUR = 10;

function monthlyContactReport() {
  var iso = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  try {
    var msgs = contactMissingReport_(iso);
    // 已獲核准的原名單只送 LINE；執行記錄不複寫姓名。
    linePushMany_(msgs);
    PropertiesService.getScriptProperties().setProperty('LAST_MONTHLY_SUCCESS', iso);
    Logger.log(iso + ' 每月電訪未完成名單已送出（' + msgs.length + ' 則）');
  } catch (e) {
    Logger.log('monthlyContactReport 失敗：' + e.stack);
    notifyFailure_('每月電訪未完成名單失敗 ' + iso, '錯誤：' + e.message + '\n\n' + (e.stack || ''));
    throw e;
  }
}

/** 回傳要推播的訊息陣列（每則 ≤ 4800 字） */
function contactMissingReport_(iso) {
  var period = ctPeriodOf_(iso);
  var teachers = fsList_('teachers');
  var nameOf = {};
  teachers.forEach(function (t) { nameOf[t.userId] = t.name; });

  var students = fsList_('ctStudents').filter(function (s) { return s.active !== false; });
  var contacts = fsContactsBetween_(period.from, iso < period.to ? iso : period.to);
  var done = {};
  contactDoneForPeriod_(contacts, period, iso, done);

  // 老師 → 班別 → 未填學生
  var byT = {};
  students.forEach(function (s) {
    (s.teacherIds || []).forEach(function (tid) {
      var b = byT[tid] || (byT[tid] = { total: 0, miss: 0, classes: {} });
      b.total++;
      if (done[tid + '|' + s._id]) return;
      b.miss++;
      var ct = s.classTeachers || {}, cls = '';
      Object.keys(ct).forEach(function (k) { if (!cls && ct[k] === tid) cls = k; });
      if (!cls) cls = (s.sourceClasses || [])[0] || '未標示班別';
      (b.classes[cls] = b.classes[cls] || []).push(s.name);
    });
  });

  var mmdd = function (d) { return Number(d.slice(5,7)) + '/' + Number(d.slice(8,10)); };
  var daysLeft = daysBetween_(iso, period.to);
  var tids = Object.keys(byT);
  var totalAll = 0, missAll = 0;
  tids.forEach(function (t) { totalAll += byT[t].total; missAll += byT[t].miss; });
  var missT = tids.filter(function (t) { return byT[t].miss; })
                  .sort(function (a, b) { return byT[b].miss - byT[a].miss; });
  var okT = tids.filter(function (t) { return !byT[t].miss; });

  var head = ['📞 電訪未完成名單 · ' + period.label,
              '期間：' + mmdd(period.from) + '～' + mmdd(period.to) +
                (daysLeft > 0 ? '　距截止 ' + daysLeft + ' 天' : daysLeft === 0 ? '　⏰ 今天截止' : '　已截止'),
              '完成：' + (totalAll - missAll) + '/' + totalAll +
                (totalAll ? '（' + Math.round((totalAll - missAll) / totalAll * 100) + '%）' : '') +
                '　未完成：' + missT.length + ' 位老師、' + missAll + ' 筆'];
  if (!totalAll) return [head[0] + '\n名冊沒有配對資料。'];
  if (!missT.length) head.push('', '✅ 全部老師都已完成！');

  // 每位老師一個區塊；區塊依序塞進訊息，超過長度就開新的一則
  var blocks = missT.map(function (t) {
    var b = byT[t];
    var lines = ['❌ ' + (nameOf[t] || t) + '　未填 ' + b.miss + '/' + b.total];
    Object.keys(b.classes).sort(function (a, c) { return a.localeCompare(c, 'zh-TW'); }).forEach(function (cls) {
      lines.push('　【' + cls + '】' + b.classes[cls].join('、'));
    });
    return lines.join('\n');
  });
  if (okT.length) blocks.push('✅ 已完成：' + okT.map(function (t) { return nameOf[t] || t; }).join('、'));
  blocks.push('🔗 ' + APP_URL);

  var LIMIT = 4800, msgs = [], cur = head.join('\n');
  blocks.forEach(function (blk) {
    while (blk.length > LIMIT) {            // 單一老師就超長（極少見）：硬切
      if (cur) { msgs.push(cur); cur = ''; }
      msgs.push(blk.slice(0, LIMIT)); blk = blk.slice(LIMIT);
    }
    if (cur && (cur + '\n\n' + blk).length > LIMIT) { msgs.push(cur); cur = blk; }
    else cur = cur ? cur + '\n\n' + blk : blk;
  });
  if (cur) msgs.push(cur);
  if (msgs.length > 1) msgs = msgs.map(function (m, i) { return m + '\n（' + (i + 1) + '/' + msgs.length + '）'; });
  return msgs;
}

/** 多則訊息：LINE 一次最多 5 則，超過就分批送 */
function linePushMany_(texts) {
  for (var i = 0; i < texts.length; i += 5) {
    var res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + prop_('LINE_TOKEN') },
      payload: JSON.stringify({
        to: prop_('LINE_TARGET'),
        messages: texts.slice(i, i + 5).map(function (t) { return { type: 'text', text: t.slice(0, 4900) }; })
      }),
      muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200) {
      throw new Error('LINE 推播失敗 (' + res.getResponseCode() + ')：' + res.getContentText());
    }
  }
}

// ── 一鍵安裝／移除觸發器 ─────────────────────────────────────
function installTrigger() {
  removeTriggers();
  ScriptApp.newTrigger('dailyCheck').timeBased().atHour(22).nearMinute(0).everyDays(1).inTimezone(TZ).create();
  ScriptApp.newTrigger('healthCheck').timeBased().atHour(23).nearMinute(30).everyDays(1).inTimezone(TZ).create();
  ScriptApp.newTrigger('monthlyContactReport').timeBased().onMonthDay(CT_MONTHLY_REPORT_DAY)
    .atHour(CT_MONTHLY_REPORT_HOUR).nearMinute(0).inTimezone(TZ).create();
  Logger.log('✅ 已安裝觸發器：dailyCheck 每日 22:00、healthCheck 每日 23:30、monthlyContactReport 每月 ' +
             CT_MONTHLY_REPORT_DAY + ' 日 ' + CT_MONTHLY_REPORT_HOUR + ':00（Asia/Taipei）');
}
function removeTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var f = t.getHandlerFunction();
    if (f === 'dailyCheck' || f === 'healthCheck' || f === 'monthlyContactReport') ScriptApp.deleteTrigger(t);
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

/** 驗證每月名單可以產生：只記錄則數，不寫入姓名、不推 LINE。 */
function testMonthlyContactPreview() {
  var iso = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  var msgs = contactMissingReport_(iso);
  Logger.log(iso + ' 每月電訪預覽（' + msgs.length + ' 則，未送出）');
}
/** 立刻推一次每月電訪未完成名單（會推 LINE） */
function testMonthlyContactReport() { monthlyContactReport(); }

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
