import { stageClassPromotion } from './class-promotion.mjs?v=202701020040';
import {setupJournalArchive} from './journal-archive.mjs?v=20261215-homework-reminder-r1';
import { planOf, sameFollowupTime, followupCloseBlock } from './followup-plan.mjs?v=202612150815';
import { prepareFollowupPhoto, validProof } from './followup-photo.mjs?v=20270102-student-photos';
// 百宏文教 · 教室日誌與電訪表 — 核心＋教室日誌模組
// 載入順序：index.html → js/app.js（本檔）→ js/contacts.js（電訪表，從本檔 import 共用物件）
// 靜態按鈕保留既有介面；動態事件的文字與 ID 以資料傳入，不拼接事件程式碼。
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-app.js";
import { serverTimestamp, getFirestore, collection, addDoc, getDocs, getDocsFromServer, getDoc, getDocFromServer, doc, updateDoc, deleteDoc, setDoc, query, where, orderBy, limit, runTransaction } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, updatePassword, onAuthStateChanged, sendPasswordResetEmail } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";

import { renderClassroomDuty, renderDailyClassroomDuty, resetClassroomDuty, getDailyClassroomDuty, dailyJournalId } from './classroom-duty.mjs?v=202612150815';
import {classroomDutyExemption, classWeeklyQuizExemption, quizSubjectExemption} from './class-exemptions.mjs?v=202612150815';
import { quizExemption, quizProgress, validQuizScore } from './weekly-quiz.mjs?v=202612150815';
import { renderTeacherQuiz, renderAdminQuiz, canLeaveQuiz, resetWeeklyQuiz } from './weekly-quiz-ui.mjs?v=202612150815';
import { renderHomeworkFollowup, resetHomeworkFollowup, closeHomeworkWithPhoto, deleteJournalAndVoidHomework, saveHomeworkPlan } from './homework-followup.mjs?v=20270102-student-photos';
import { renderStudentDashboard, clearStudentDashboard } from './student-dashboard.mjs?v=20270102-student-photos';
import { needsMakeup, loadMakeupTasks, getMakeupLaunchDate, saveMakeupDate, finishMakeup } from './makeup-followup.mjs?v=202701020230';
import { renderTeacherEnvironment, renderAdminEnvironment, resetEnvironmentCleaning, readCleaningMonth } from './environment-cleaning.js?v=202701020230';
import {addAssignmentEditor,assignmentEditPatch,assignmentStampLabel,canRemind,sameAssignmentDetails,reminderLog} from './assignment-controls.mjs?v=202701020040';
import { renderLearningAssignments, clearLearningAssignments, readTeacherAssignments, assignmentOverdue } from './learning-assignments.mjs?v=20270102-student-photos';
import { renderRoutineAdmin, renderRoutineTeacher, clearRoutineTasks, isRoutine, openRoutinePeriods, DIRECTOR } from './routine-tasks.mjs?v=20270102-student-photos';
import { renderMonthlyReview, clearMonthlyReview, reviewRange, daysOf, journalFacts, reviewWeeks, quizFacts, cleaningFacts, assignmentFacts, textAssignmentItem, routineItem, taipeiOf } from './monthly-review.mjs?v=20270102-student-photos';
import { classStreaks } from './quiz-streak.mjs?v=202701020230';
import { ruleReady } from './rule-features.mjs?v=202701020040';
import { renderStaffLeave } from './staff-leave.mjs?v=202701020230';
import { renderAdminTodo, clearAdminTodo } from './admin-todo.mjs?v=202701020040';
import { renderStudentPhotosAdmin, renderStudentPhotosTeacher, clearStudentPhotos, studentUploadsPending, dueStudentTargets, openStudentPeriods, studentClassDone, studentPhotoIds } from './student-photos.mjs?v=20270102-student-photos';
import { isMonthlyTask, isStudentTask, taskPeriod, subsInPeriod, effectiveDueDate, monthlyDueDate, periodDueDate, periodLabel, dueRuleLabel, taskPeriods, activePeriods, overduePeriods, isTextTask, reminderActive, sameSubmissionSlot } from './task-repeat.mjs?v=20270102-student-photos';
import { renderTeacherRules, renderAdminRules, clearWorkRules, pendingRead } from './work-rules.mjs?v=20270102-work-rules-6';

// ── Firebase（bhcs-system）──
// 這組 config 不是祕密；資料安全靠 Firebase Authentication + firestore.rules。
const firebaseConfig = {
  apiKey: "AIzaSyA4l5zcyEVzbLfpeCbDvDjQsw2Rfkfizao",
  authDomain: "bhcs-system.firebaseapp.com",
  projectId: "bhcs-system",
  storageBucket: "bhcs-system.firebasestorage.app",
  messagingSenderId: "920353312937",
  appId: "1:920353312937:web:7517cabddd3aacd83659b8"
};
const app  = initializeApp(firebaseConfig);
const db   = getFirestore(app);
const auth = getAuth(app);

// ── 帳號制度 ──
// 老師帳號 userId（例 bhcst0001）對應一個合成信箱 {userId}@bhcs.local 的 Auth 使用者。
//   teachers/{uid}   : { userId, name, authEmail, createdAt }   ← uid 為 Auth 使用者 id
//   logins/{userId}  : { authEmail, uid }                       ← 登入前查 userId → email 用（規則只開 get）
// 主管固定使用 admin@bhcs.local，規則以 request.auth.token.email 判斷主管身分。
const AUTH_DOMAIN_SUFFIX = '@bhcs.local';
const ADMIN_USER  = 'admin';
const ADMIN_EMAIL = ADMIN_USER + AUTH_DOMAIN_SUFFIX;
const PASS_MIN    = 6;   // Firebase Auth 最少 6 碼

// 建立其他使用者時用的第二個 app（避免把目前登入的主管踢掉）
function secondaryAuth() {
  const name = 'secondary';
  const sApp = getApps().some(a => a.name === name) ? getApp(name) : initializeApp(firebaseConfig, name);
  return getAuth(sApp);
}
// 用第二個 app 建立 Auth 使用者，回傳 uid；建完立刻登出第二個 app
async function createAuthUser(email, pass) {
  const sAuth = secondaryAuth();
  const cred  = await createUserWithEmailAndPassword(sAuth, email, pass);
  const uid   = cred.user.uid;
  await signOut(sAuth);
  return uid;
}
function authErrMsg(e) {
  const c = e?.code || '';
  if (/wrong-password|invalid-credential|invalid-login-credentials|user-not-found/.test(c)) return '帳號或密碼錯誤';
  if (/email-already-in-use/.test(c)) return '此帳號已存在';
  if (/weak-password/.test(c)) return `密碼至少 ${PASS_MIN} 碼`;
  if (/too-many-requests/.test(c)) return '嘗試次數過多，請稍後再試';
  if (/network-request-failed/.test(c)) return '連線失敗，請檢查網路';
  if (/requires-recent-login/.test(c)) return '請重新登入後再試';
  if (/operation-not-allowed/.test(c)) return 'Firebase 尚未啟用「電子郵件/密碼」登入';
  if (/permission-denied/.test(c)) return '沒有權限（請確認 firestore.rules 已更新）';
  return e?.message || String(e);
}

// ── Constants ──
const ATT_STATES = ['present','late','sick','leave','absent'];
const ATT_LABELS = {present:'出勤', late:'遲到', sick:'病假', leave:'事假', absent:'曠課'};
const ATT_EMOJI  = {present:'✅',   late:'🕐',   sick:'🤒',   leave:'📋',   absent:'❌'};
const ATT_BG     = {present:'rgba(86,204,178,.2)', late:'rgba(255,159,67,.2)', sick:'rgba(86,130,204,.2)', leave:'rgba(192,132,252,.2)', absent:'rgba(255,107,107,.2)'};
const ATT_CLASSES= {present:'att-present', late:'att-late', sick:'att-sick', leave:'att-leave', absent:'att-absent'};
const ATT_TAG    = {present:'tag-green',   late:'tag-orange', sick:'tag-blue', leave:'tag-purple', absent:'tag-red'};
const RATING_COLORS = ['','#ff6b6b','#ff9f43','#ffd166','#a8e063','#56ccb2'];
const RATING_LABELS = ['','極差','較差','普通','良好','優秀'];
const GRADES = ['A++','A+','A','B++','B+','B','C'];
const GRADE_COLORS = {'A++':'#56ccb2','A+':'#56ccb2','A':'#a8e063','B++':'#ffd166','B+':'#ffd166','B':'#ff9f43','C':'#ff6b6b'};
const HW_STATES  = ['good','partial','missing'];
const HW_CLASSES = {good:'hw-good', partial:'hw-partial', missing:'hw-missing'};
const HW_LABELS  = {good:'優良', partial:'部分未完成', missing:'未完成/沒帶'};
const HW_EMOJI   = {good:'✅', partial:'⚠️', missing:'❌'};

const JOURNAL_LEAVE_NA = '請假，不適用';
// 病假與事假都不適用作業繳交及課堂評分；曠課維持原本的追蹤政策。
function journalParticipationAppliesToStatus(status) {
  return !['leave','sick'].includes(normAtt(status));
}
function journalParticipationApplies(attendance, student) {
  return journalParticipationAppliesToStatus(attendance?.[student]);
}
function journalHomework(entry, student) {
  return journalParticipationApplies(entry.attendance, student) ? hwVal(entry.homework?.[student]) : null;
}
function journalRating(entry, student) {
  return journalParticipationApplies(entry.attendance, student) ? (entry.classRating?.[student] || 0) : null;
}
function applicableJournalMap(values, marks) {
  return Object.fromEntries(Object.entries(values || {}).filter(([student]) => journalParticipationApplies(marks, student)));
}
function renderJournalHomeworkTag(entry, student) {
  const hw = journalHomework(entry, student);
  const cls = hw === null ? '' : hw === 'good' ? 'tag-green' : hw === 'partial' ? 'tag-yellow' : 'tag-red';
  return `<span class="tag ${cls}">${esc(student)}：${hw === null ? JOURNAL_LEAVE_NA : HW_LABELS[hw]}</span>`;
}
function hwVal(v) {
  if (v===true  || v==='good')    return 'good';
  if (v===false || v==='missing') return 'missing';
  return HW_STATES.includes(v) ? v : 'good';
}

let scoreMode = 'score'; // kept for compat
let exams = []; // [{id,range,mode,maxScore,scores:{name:val}}]

function normAtt(v) {
  if (v === true  || v === 'present') return 'present';
  if (v === false || v === 'absent')  return 'absent';
  return ATT_STATES.includes(v) ? v : 'present';
}

// Keep report counts compatible with boolean records, without treating leave,
// late, blank, or partial homework as absence or missing homework.
function journalStatusTotals(records) {
  const counts={absent:0, sick:0, leave:0, late:0, missing:0, partial:0};
  for (const e of records) {
    const marks=e.attendance||{};
    for (const raw of Object.values(marks)) {
      const state=normAtt(raw);
      if (state!=='present') counts[state]++;
    }
    for (const [student,raw] of Object.entries(e.homework||{})) {
      if (!journalParticipationApplies(marks,student)) continue;
      const state=hwVal(raw);
      if(state!=='good')counts[state]++;
    }
  }
  return counts;
}

function journalClassReportKey(e) {
  if (e.classId) return 'id:'+e.classId;
  if (!e.className) return '';
  // Without a class ID we cannot prove an old record belongs to a current class.
  return 'legacy:'+JSON.stringify([e.className,e.teacherId || e.teacherName || '']);
}

// Get all exam scores for a student from an entry (handles both old e.scores and new e.exams)
function getStudentScores(e, name) {
  // New format: e.exams array
  if (e.exams && e.exams.length) {
    return e.exams
      .filter(ex => ex.scores?.[name]!==''&&ex.scores?.[name]!=null)
      .map(ex => ({
        range: ex.range||'',
        mode:  ex.mode||'score',
        score: ex.scores[name],
        max:   ex.maxScore||100
      }));
  }
  // Old format: e.scores + e.maxScore
  const v = e.scores?.[name];
  if (v!==''&&v!=null) {
    return [{ range:'', mode:'score', score:v, max:e.maxScore||100 }];
  }
  return [];
}

// Render a compact score cell for student report tables
function renderScoreCell(e, name) {
  const scores = getStudentScores(e, name);
  if (!scores.length) return '—';
  return scores.map(s => {
    if (s.mode==='grade') {
      return `<span style="color:${GRADE_COLORS[s.score]||'var(--text)'};font-weight:700">${esc(s.score)}</span>`;
    }
    const pct = Math.round(parseFloat(s.score)/s.max*100);
    const col = pct>=90?'var(--teal)':pct>=60?'var(--yellow)':'var(--red)';
    return `<span style="color:${esc(col)};font-weight:700">${esc(s.score)}/${esc(s.max)}<br><span style="font-size:10px">${pct}%</span></span>`;
  }).join('<br>');
}

// ── State ──
let currentUser     = null;   // { id, name }
let myClasses       = [];     // teacher's classes
let entries         = [];     // teacher's entries
let currentStudents = [];
let attendance      = {};
let homework        = {}; // 'good'|'partial'|'missing'
let classRating     = {};
let _lastSelectedClassId = null;
let editingJournal = null;
let cleanJournal = null;
let enteredDay = '';
let rosterLoadState = 'loading';
const journalFields = ['fProgress','fHomework','fNextExam','fNotes'];
function journalSnapshot() {
  const form=document.getElementById('journalForm');
  return JSON.stringify([attendance,homework,classRating,exams,journalFields.map(id=>document.getElementById(id).value),
    [...form.querySelectorAll('#examsContainer input, #examsContainer select')].map(e=>e.value)]);
}
function journalHasDraft() {
  if(cleanJournal===null)return false;
  const dutyRoot=document.getElementById('teacherClassroomDuty');
  const changedDuty=dutyRoot.querySelector('[aria-pressed="true"]')||[...dutyRoot.querySelectorAll('input[type="checkbox"]')].some(x=>x.checked!==x.defaultChecked);
  return Boolean(changedDuty)||cleanJournal!==journalSnapshot();
}
function journalCanDiscard() {
  return !journalHasDraft()||window.confirm('這份教室日誌尚未儲存。確定捨棄未儲存的內容？');
}
window.addEventListener('beforeunload', event=>{
  if(journalHasDraft()){event.preventDefault();event.returnValue='';}
});

// admin state
let allEntries      = [];
let adminJournalHistory = null;
let adminFilingCheck = 0;
let filingRangeTicket = 0;
const ADMIN_JOURNAL_WINDOW_DAYS = 90;
let dutyOverviewState = "loading";
let teachers        = [];
let deleteTargetId  = null;

// ── UI Helpers ──
function showLoading(msg) {
  document.getElementById('loadingText').textContent = msg || '處理中...';
  document.getElementById('loadingOverlay').classList.add('show');
}
function hideLoading() {
  document.getElementById('loadingOverlay').classList.remove('show');
}
function showToast(msg, type = 'success') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'toast show ' + type;
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 3000);
}
window.showToast = showToast;

// ── LOGIN / LOGOUT（Firebase Auth）──
function showLoginError(msg) {
  const el = document.getElementById('loginError');
  el.textContent = msg || '帳號或密碼錯誤';
  el.style.display = 'block';
}

window.login = async function() {
  const userId = document.getElementById('loginUser').value.trim().toLowerCase();
  const pass   = document.getElementById('loginPass').value;
  document.getElementById('loginError').style.display = 'none';
  if (!userId || !pass) { showLoginError('請輸入帳號與密碼'); return; }

  showLoading('驗證中...');
  try {
    let email = ADMIN_EMAIL;
    if (userId.includes('@')) {
      email = userId;                    // 備援主管帳號：直接用真實 Email 登入
    } else if (userId !== ADMIN_USER) {
      // 老師：先查 userId → 合成信箱（logins 集合只允許單筆 get，無法列舉）
      const ls = await getDoc(doc(db,'logins',userId));
      if (!ls.exists()) { hideLoading(); showLoginError(); return; }
      email = ls.data().authEmail;
    }
    const cred = await signInWithEmailAndPassword(auth, email, pass);
    await enterApp(cred.user);
  } catch(e) {
    hideLoading();
    console.error(e);
    showLoginError(authErrMsg(e));
  }
};

// 登入成功（或重新整理後自動恢復登入）→ 依身分進入對應頁面
async function enterApp(user) {
  showLoading('載入中...');
  try {
    let isAdmin = user.email === ADMIN_EMAIL;
    if (!isAdmin && user.email && user.email.includes('@') && !user.email.endsWith(AUTH_DOMAIN_SUFFIX)) {
      // 真實 Email：檢查是否為備援主管帳號
      const ad = await getDoc(doc(db,'admins',user.uid)).catch(() => null);
      isAdmin = !!(ad && ad.exists());
      if (!isAdmin) { await signOut(auth); hideLoading(); showLoginError('此帳號不是主管帳號'); showPage('login'); return; }
    }
    if (isAdmin) {
      currentUser = { id: ADMIN_USER, name: '主管', uid: user.uid, email: user.email, isAdmin: true };
      hideLoading();
      showPage('admin');
      const cleaningPanel = document.getElementById('adminEnvironmentPanel');
      if (cleaningPanel) {
        cleaningPanel.ontoggle = () => { if (cleaningPanel.open) renderEnvironmentHome(true); };
        if (cleaningPanel.open) renderEnvironmentHome(true);
      }
      adminLoadAll();
      return;
    }
    const ts = await getDoc(doc(db,'teachers',user.uid));
    if (!ts.exists()) {
      // Auth 有帳號但 teachers 沒有對應文件（例如已被主管刪除／重設過密碼的舊登入）
      await signOut(auth);
      hideLoading();
      showLoginError('此帳號已停用，請聯絡主管');
      showPage('login');
      return;
    }
    const t = ts.data();
    currentUser = { id: t.userId, name: t.name, uid: user.uid, createdAt:t.createdAt };
    hideLoading();
    showPage('teacher');
    void refreshAssignmentNotice(currentUser);
    void checkRulesNotice(currentUser);
    renderEnvironmentHome(false);
    document.getElementById('teacherBadge').textContent = t.name;
    if (t.mustChangePassword) { showForcePasswordModal(); }
    const owner=currentUser;
    teacherRosterPending=loadClasses();
    teacherRosterPending.then(()=>{if(currentUser===owner){void loadTeacherToday().then(()=>checkFilingNotice(owner));void checkHomeworkNotice(owner);}});
  } catch(e) {
    hideLoading();
    console.error(e);
    showLoginError(authErrMsg(e));
    showPage('login');
  }
}

// 重新整理頁面時自動恢復登入狀態（只在第一次 auth 事件時處理）
let _authInit = false;
onAuthStateChanged(auth, user => {
  if (_authInit) return;
  _authInit = true;
  if (user) enterApp(user);
});

window.logout = async function() {
  if(!journalCanDiscard())return;
  if(studentUploadsPending()&&!confirm('還有檢查照片沒傳完，登出後要重拍。確定登出？'))return;
  try { await signOut(auth); } catch(e) { console.error(e); }
  cleanJournal=null;enteredDay='';rosterLoadState='loading';
  document.getElementById('journalForm').style.display='none';
  document.getElementById('journalClassSelect').replaceChildren(new Option('-- 請選擇班級 --',''));
  document.getElementById('selectedClassInfo').textContent='';
  document.getElementById('selectedClassInfo').style.display='none';
  for(const id of ['attendanceGrid','homeworkGrid','ratingGrid','examsContainer'])document.getElementById(id).replaceChildren();
  journalFields.forEach(id=>{document.getElementById(id).value='';});
  currentStudents=[];attendance={};homework={};classRating={};exams=[];
  showJournalRosterState();
  currentUser = null; myClasses = []; entries = []; allEntries = []; teachers = [];
  promoteSource = null; promoteStudents = [];
  teacherTodaySchedule=null;teacherClosureConfidence=null;teacherRosterPending=null;
  resetTeacherHistory();
  document.getElementById('studentSearchInput').value='';
  setTeacherMore(false);renderTeacherToday();
  adminJournalHistory = null; adminFilingCheck++; filingRangeTicket++;
  for(const id of ['filingFrom','filingTo'])document.getElementById(id).value='';
  document.getElementById('adminFilingResults').replaceChildren();
  resetAssignmentNotice();
  resetHomeworkNotice();
  resetFilingNotice();
  filingRound.clear();
  document.getElementById('teacherTaskList').replaceChildren();
  closures = []; editingJournal = null; _lastSelectedClassId = null; invalidateCache();
  if (window.ctResetState) window.ctResetState();
  resetClassroomDuty();
  dutyOverviewState="loading";
  resetEnvironmentCleaning();
  resetHomeworkFollowup();
  clearStudentDashboard(document.getElementById('teacherStudentDashboard'));
  resetWeeklyQuiz(document.getElementById('teacherWeeklyQuiz'));
  resetWeeklyQuiz(document.getElementById('adminWeeklyQuiz'));
  clearAdminTodo(document.getElementById('adminTodo'));
  clearMonthlyReview(document.getElementById('adminMonthlyReview'));
  document.getElementById('teacherRulesNotice').hidden=true;
  for(const id of ['teacherWorkRules','adminWorkRules'])clearWorkRules(document.getElementById(id));
  for(const id of ['teacherLearningAssignments','adminLearningAssignments'])clearLearningAssignments(document.getElementById(id));
  for(const id of ['teacherStaffLeave','adminStaffLeave'])document.getElementById(id).replaceChildren();
  clearStudentPhotos(document.getElementById('teacherStudentPhotos'));
  taskPhotoCache = {};   // 下一個登入的人不沿用上一個人看過的照片
  for(const id of ['teacherRoutineTasks','adminRoutineTasks'])clearRoutineTasks(document.getElementById(id));
  document.getElementById('adminAssignmentType').value='homework';
  quizFromJournal=null;
  if (['tab-quiz','tab-student-dashboard','tab-tasks','tab-report','tab-history','tab-rules'].some(id=>document.getElementById(id).style.display==='block')) {
    document.getElementById('journalForm').style.display='none';
    document.getElementById('journalClassSelect').value='';
    window.switchTab('journal',document.querySelector('#appPage .tabs .tab'));
  }
  const environmentPanel = document.getElementById('adminEnvironmentPanel');
  if (environmentPanel) environmentPanel.open = false;
  // Reset only the view, without starting any admin reads on logout.
  selectAdminPage('overview');
  setFlagBadge(0);
  showPage('login');
  document.getElementById('loginUser').value = '';
  document.getElementById('loginPass').value = '';
};

// 老師／主管自行更改密碼
window.changeMyPassword = async function() {
  const p1 = prompt(`請輸入新密碼（至少 ${PASS_MIN} 碼）：`);
  if (p1 === null) return;
  if (p1.length < PASS_MIN) { showToast(`密碼至少 ${PASS_MIN} 碼`,'error'); return; }
  const p2 = prompt('再輸入一次新密碼：');
  if (p2 !== p1) { showToast('兩次密碼不一致','error'); return; }
  showLoading('更新密碼...');
  try { await updatePassword(auth.currentUser, p1); showToast('🔑 密碼已更新'); }
  catch(e) { showToast('❌ '+authErrMsg(e),'error'); }
  hideLoading();
};

// 改密碼提醒（不強迫）：主管建立／重設的帳號登入時提醒改掉初始密碼；
// 「稍後再說」下次登入再提醒，改完密碼後就不再出現
function showForcePasswordModal() {
  document.getElementById('forcePass1').value = document.getElementById('forcePass2').value = '';
  document.getElementById('forcePassModal').classList.add('show');
  setTimeout(() => document.getElementById('forcePass1').focus(), 50);
}
window.dismissPasswordReminder = function() {
  document.getElementById('forcePassModal').classList.remove('show');
};
window.submitForcePassword = async function() {
  const p1 = document.getElementById('forcePass1').value, p2 = document.getElementById('forcePass2').value;
  if (p1.length < PASS_MIN) { showToast(`密碼至少 ${PASS_MIN} 碼`,'error'); return; }
  if (p1 !== p2) { showToast('兩次密碼不一致','error'); return; }
  if (p1 === '123456' || /^(\d)\1+$/.test(p1)) { showToast('請不要用太簡單的密碼','error'); return; }
  showLoading('更新密碼...');
  try {
    await updatePassword(auth.currentUser, p1);
    await updateDoc(doc(db,'teachers',currentUser.uid), { mustChangePassword:false, updatedAt:Date.now() });
    document.getElementById('forcePassModal').classList.remove('show');
    showToast('🔑 密碼已更新，之後請用新密碼登入');
  } catch(e) { showToast('❌ '+authErrMsg(e),'error'); }
  hideLoading();
};
// 忘記密碼：只有真實 Email（備援主管帳號）收得到重設信；老師帳號是合成信箱，由主管重設
window.forgotPassword = function() {
  const account = document.getElementById('loginUser').value.trim();
  const panel = document.getElementById('loginResetBox');
  const emailInput = document.getElementById('loginResetEmail');
  panel.hidden = false;
  document.getElementById('loginResetToggle').setAttribute('aria-expanded', 'true');
  document.getElementById('loginResetHelp').textContent = !account
    ? '忘了登入帳號或密碼？老師請聯絡主管。只有綁定真實 Email 的備援主管帳號可以收重設信。'
    : account.toLowerCase() === ADMIN_USER
      ? '主要主管帳號 admin 無法收重設信。請改用已綁定的備援主管帳號。'
      : isSupervisorResetEmail(account)
        ? '如果你使用的是備援主管帳號，請展開下方選項寄送重設信。'
        : '老師帳號不會收到重設信，請聯絡主管重設密碼。';
  emailInput.value = isSupervisorResetEmail(account) ? account : '';
  document.getElementById('loginResetResult').textContent = '';
};
function isSupervisorResetEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !email.toLowerCase().endsWith(AUTH_DOMAIN_SUFFIX);
}
window.sendSupervisorReset = async function() {
  const button = document.getElementById('loginResetSend');
  if (button.disabled) return;
  const notice = document.getElementById('loginResetResult');
  const email = document.getElementById('loginResetEmail').value.trim();
  if (!isSupervisorResetEmail(email)) {
    notice.textContent = '請輸入備援主管帳號的真實 Email。老師請聯絡主管。';
    return;
  }
  const sent = '若這個 Email 已綁定備援主管帳號，請到信箱查看重設信（含垃圾郵件）。';
  button.disabled = true;
  notice.textContent = '正在處理，請稍候…';
  try { await sendPasswordResetEmail(auth, email); notice.textContent = sent; }
  catch (e) {
    notice.textContent = e.code === 'auth/user-not-found'
      ? sent : '暫時無法寄出重設信，請稍後再試。';
  } finally { button.disabled = false; }
};

// 首次使用：建立主管帳號（admin@bhcs.local）。帳號已存在時 Firebase 會拒絕，之後無法再被搶註冊。
window.toggleAdminSetup = function(show) {
  document.getElementById('adminSetupBox').open = show;
};
window.setupAdmin = async function() {
  const p1 = document.getElementById('setupPass').value;
  const p2 = document.getElementById('setupPass2').value;
  if (p1.length < PASS_MIN) { showToast(`密碼至少 ${PASS_MIN} 碼`,'error'); return; }
  if (p1 !== p2) { showToast('兩次密碼不一致','error'); return; }
  showLoading('建立主管帳號...');
  try {
    const cred = await createUserWithEmailAndPassword(auth, ADMIN_EMAIL, p1);
    showToast('✅ 主管帳號已建立');
    document.getElementById('setupPass').value = document.getElementById('setupPass2').value = '';
    toggleAdminSetup(false);
    await enterApp(cred.user);
  } catch(e) { hideLoading(); showToast('❌ '+authErrMsg(e),'error'); }
};

function showPage(page) {
  document.getElementById('loginPage').style.display = page === 'login'   ? 'block' : 'none';
  document.getElementById('appPage').style.display   = page === 'teacher' ? 'block' : 'none';
  document.getElementById('adminPage').style.display = page === 'admin'   ? 'block' : 'none';
}

let teacherTodaySchedule=null;
let teacherRosterPending=null;
function scheduledClassesFor({user,day,set}) {
  const weekday=journalWeekday(day);
  return myClasses.filter(c=>!c.archived&&hasClassAccess(c,user.id,day)&&((set.classDays
    ? set.classDays[c._id] : set.days?.[c.teacherId])||[]).includes(weekday));
}

// Only a scheduled class's own documents, never all teachers' entries for a day.
// A single "in" contains the ISO day plus at most six legacy date aliases.
async function readScheduledJournal(data, classId) {
  const request={};
  data.byClass.set(classId,request);
  try {
    const snap=await getDocsFromServer(query(collection(db,'entries'),
      where('classId','==',classId),where('date','in',journalDayKeys(data.day))));
    if(snap.metadata?.fromCache || snap.metadata?.hasPendingWrites) throw Error('not confirmed');
    request.rows=journalRecords(snap);
  } catch(e) {
    request.error=true;
    console.warn('今日班級日誌無法核對',e.code||e.message);
  }
}

let teacherClosureConfidence=null;

function setTeacherMore(open) {
  const nav=document.getElementById('teacherQuickNav'), btn=document.getElementById('teacherMoreToggle');
  nav.dataset.moreOpen=String(open); btn.setAttribute('aria-expanded',String(open));
}
document.getElementById('teacherMoreToggle').addEventListener('click',()=>setTeacherMore(document.getElementById('teacherQuickNav').dataset.moreOpen!=='true'));

function renderTeacherToday() {
  const root=document.getElementById('teacherTodayClasses');
  if(!root)return;
  root.replaceChildren();
  const user=currentUser, day=journalTaipeiDate(), data=teacherTodaySchedule;
  if(!user||user.isAdmin||rosterLoadState!=='ready'||!myClasses.length){root.hidden=true;return;}
  root.hidden=false;
  const heading=document.createElement('h3'); heading.textContent='今日班級'; root.append(heading);
  const note=document.createElement('p'); note.className='teacher-today-note'; note.setAttribute('role','status'); root.append(note);
  if(!data||data.user!==user||data.day!==day||data.state==='loading'){note.textContent='正在核對課表…';return;}
  if(data.state==='error'||!data.set){
    note.textContent=data.state==='error'?'課表暫時無法確認。你仍可從下方選班。':'尚無適用課表。你仍可從下方選班。';
    const btn=document.createElement('button');btn.type='button';btn.className='btn btn-ghost btn-sm';
    btn.textContent='重新核對';btn.onclick=()=>void loadTeacherToday(true);root.append(btn);return;
  }
  const classes=scheduledClassesFor(data);
  if(!classes.length){note.textContent='課表上今天沒有排你的班。';return;}
  note.textContent='點班級即可填寫或開啟當日日誌。';
  let failed=false;
  const closureOK=teacherClosureConfidence?.user===user&&teacherClosureConfidence.ok;
  const list=document.createElement('div');list.className='teacher-today-list';root.append(list);
  for(const cls of classes) {
    const result=data.byClass.get(cls._id);
    if(result?.error)failed=true;
    const same=(result?.rows||[]).filter(e=>e.date===day);
    const legacy=result?.rows?.some(e=>e.date!==day);
    const closed=closureOK&&closureFor(cls._id,day);
    const record=same.length===1?same[0]:null;
    const status=closed?(closed.status==='pending'?'停課待確認':'已停課')
      : !closureOK||result?.error||same.length>1||legacy&&!record?'待確認'
      : !result?.rows?'核對中':record?'已填':'未填';
    const btn=document.createElement('button');btn.type='button';btn.className='btn btn-ghost teacher-today-class';
    const name=document.createElement('span'), badge=document.createElement('span');
    name.textContent=cls.name;badge.textContent=status;badge.className='tag '+(status==='已填'?'tag-green':status==='未填'?'tag-yellow':'');
    btn.append(name,badge);list.append(btn);
    btn.disabled=!result?.rows;
    btn.onclick=()=>{
      if(currentUser!==user)return;
      if(day!==journalTaipeiDate()){void loadTeacherToday(true);return;}
      if(record){openJournalEntry(record);return;}
      if(same.length>1||legacy){window.switchTab('history',document.getElementById('teacherHistoryTab'));return;}
      const select=document.getElementById('journalClassSelect');
      if(select.value===cls._id){
        if(editingJournal||document.getElementById('fDate').value!==day){
          if(!journalCanDiscard())return;
          onClassSelect(true,day);
        }
      }else{select.value=cls._id;onClassSelect(false,day);}
    };
  }
  if (failed||!closureOK) {
    note.textContent='部分日誌或停課資訊無法確認，請重新核對。';
    const retry=document.createElement('button');retry.type='button';retry.className='btn btn-ghost btn-sm';
    retry.textContent='重新核對日誌';retry.onclick=()=>void loadTeacherToday(true);root.append(retry);
  }
}
async function loadTeacherToday(force=false) {
  const user=currentUser, day=journalTaipeiDate();
  if(!user||user.isAdmin||rosterLoadState!=='ready'||!myClasses.length){renderTeacherToday();return;}
  const current=teacherTodaySchedule;
  if(!force&&current?.user===user&&current.day===day&&(current.state==='loading'||cacheFresh('teacherToday'))){
    renderTeacherToday(); return;
  }
  invalidateCache('teacherToday');
  const data={user,day,state:'loading',set:null,byClass:new Map()};
  teacherTodaySchedule=data;renderTeacherToday();
  const closure=loadClosures(force);
  try{
    const [sets,cfg]=await Promise.all([getDocsFromServer(collection(db,'scheduleSets')),getDocFromServer(doc(db,'scheduleConfig','current'))]);
    const rows=sets.docs.map(d=>({_id:d.id,...d.data()}));
    if(!rows.length){
      const old=await getDocsFromServer(collection(db,'schedule'));
      if(old.docs.length)rows.push({_id:'legacy',days:Object.fromEntries(old.docs.map(d=>[d.id,d.data().days||[]]))});
    }
    if(currentUser!==user||teacherTodaySchedule!==data)return;
    const config=cfg.exists()?cfg.data():{};
    if(config.mode==='manual'&&config.activeSetId&&!rows.some(x=>x._id===config.activeSetId))throw new Error('schedule manual version missing');
    rows.sort((a,b)=>(a.startDate||'').localeCompare(b.startDate||'')||(a.createdAt||0)-(b.createdAt||0));
    data.set=resolveScheduleSet(day,rows,config);
    if(data.set)await Promise.all(scheduledClassesFor(data).map(cls=>readScheduledJournal(data,cls._id)));
    data.state='ready';
  }catch(e){data.state='error';}
  await closure;
  if(currentUser!==user||teacherTodaySchedule!==data)return;
  if(day!==journalTaipeiDate())return loadTeacherToday(true);
  if(data.state==='ready')cacheMark('teacherToday');
  renderTeacherToday();
}

// Invalidate full history on a write, but only re-check today's affected class.
async function journalChanged(classId,date) {
  resetTeacherHistory();
  const data=teacherTodaySchedule;
  if(filingNoticeItems.some(row=>row.classId===classId&&row.day===date))void checkFilingNotice(currentUser);
  if(!data||data.day!==journalTaipeiDate()||data.state==='loading')return loadTeacherToday(true);
  if(!journalDayKeys(data.day).includes(date)||!data.byClass.has(classId))return;
  const ongoing=readScheduledJournal(data,classId);
  renderTeacherToday();
  await ongoing;
  if(teacherTodaySchedule===data)renderTeacherToday();
}



// ── TEACHER TABS ──
window.switchTab = function(name, el) {
  if(name==='student-dashboard'&&document.getElementById('tab-student-dashboard').style.display==='block')return;
  const quizTab=document.getElementById('tab-quiz');
  if (quizTab.style.display==='block') {
    if (name==='quiz' || !canLeaveQuiz(document.getElementById('teacherWeeklyQuiz'))) return;
    resetWeeklyQuiz(document.getElementById('teacherWeeklyQuiz'));
  }
  if(name!=='student-dashboard')clearStudentDashboard(document.getElementById('teacherStudentDashboard'));
  ['journal','classes','history','report','tasks','contacts','quiz','student-dashboard','rules'].forEach(t => document.getElementById('tab-'+t).style.display = 'none');
  document.querySelectorAll('#appPage .tab').forEach(t => t.classList.remove('active'));
  document.getElementById('tab-'+name).style.display = 'block';
  el.classList.add('active');
  const nav=document.getElementById('teacherQuickNav');
  nav.dataset.secondaryActive=String(el.classList.contains('teacher-nav-secondary'));
  if(el.classList.contains('teacher-nav-primary'))setTeacherMore(false);
  if (name === 'journal') void loadTeacherToday();
  if (name === 'classes') renderClassList();
  if (name === 'history' || name === 'report') void showTeacherHistory(name);
  if (name === 'tasks')   renderTeacherTasks();
  if (name === 'contacts') renderTeacherContacts();
  if (name === 'quiz') showTeacherQuiz();
  if (name === 'student-dashboard') showStudentDashboard();
  if (name === 'rules') showWorkRules(false);
};

function showWorkRules(admin) {
  const user=currentUser;
  if(!user||!!user.isAdmin!==admin)return;
  const root=document.getElementById(admin?'adminWorkRules':'teacherWorkRules');
  (admin?renderAdminRules:renderTeacherRules)(root,{db,user,active:()=>currentUser===user,onRead:()=>{document.getElementById('teacherRulesNotice').hidden=true;}});
}
async function checkRulesNotice(user) {
  const box=document.getElementById('teacherRulesNotice');
  const wait=await pendingRead(db,user);
  if(currentUser!==user)return;
  box.hidden=!wait;if(!wait)return;
  document.getElementById('teacherRulesNoticeText').textContent=wait.renewed?`工作規則已換成「${wait.label}」，看過後請再確認一次`:`工作規則「${wait.label}」開放了，看過後請按確認`;
  document.getElementById('teacherRulesNoticeOpen').onclick=()=>{setTeacherMore(true);window.switchTab('rules',document.getElementById('teacherRulesTab'));};
}

function quizRef(classId,week) {
  return doc(db,'classes',classId,'weeklyQuizzes',week);
}
async function readQuiz(classId,week,known) {
  const h=known||await getDocFromServer(quizRef(classId,week));
  if(!h.exists())return null;
  const header=h.data();
  const results=await getDocsFromServer(collection(quizRef(classId,week),'results'));
  const rows=header.roster.map((student,i)=>{
    const value=results.docs.find(r=>r.id==='r'+i)?.data();
    return value?.student===student&&value.quizDate===header.date&&value.revision===header.revision?value:null;
  });
  return {header,rows};
}
// 這個班連續未達標的學生；只讀最近幾週，沒有人還在連續中就不再往前讀
async function streaksOf(cls,headers,today,alive) {
  const known=new Map(headers.map(h=>[h.id,h]));
  const rows=await classStreaks(headers.map(h=>({id:h.id,date:h.data().date||''})),today,id=>readQuiz(cls._id,id,known.get(id)),alive);
  return rows.map(x=>({...x,classId:cls._id,className:cls.name||'未命名班級'}));
}
async function previousQuiz(classId,week) {
  const q=query(collection(db,'classes',classId,'weeklyQuizzes'),where('week','<',week),orderBy('week','desc'),limit(1));
  const first=(await getDocsFromServer(q)).docs[0];
  return first?readQuiz(classId,first.id,first):null;
}
function tutoringProofRef(classId,week,position,revision){
  return doc(db,'classes',classId,'weeklyQuizzes',week,'results','r'+position,'evidence','v'+revision);
}
async function readTutoringProof(classId,week,position,revision){
  const snap=await getDocFromServer(tutoringProofRef(classId,week,position,revision));
  if(!snap.exists()||!validProof(snap.data().image))throw Error('PHOTO');
  return snap.data().image;
}
async function writeQuiz(classId,header,rows,revision,user,alive=()=>true,proof=null) {
  const ref=quizRef(classId,header.week);
  await runTransaction(db,async tx=>{
    const snap=await tx.get(ref);
    if(!alive()||currentUser!==user||(snap.exists()?snap.data().revision:0)!==revision)throw Error('WQ_CONFLICT');
    tx.set(ref,{...header,revision:revision+1,updatedBy:user.id,updatedAt:serverTimestamp()});
    for(const row of rows)tx.set(doc(db,'classes',classId,'weeklyQuizzes',header.week,'results','r'+row.position),{...row,quizDate:header.date,revision:revision+1,updatedBy:user.id,updatedAt:serverTimestamp()});
    if(proof)tx.set(tutoringProofRef(classId,header.week,proof.position,revision+1),{image:proof.image});
  });
}
const homeworkNoticeCooldown=15*60*1000;
const homeworkNoticeLifetime=7*86400000;
let homeworkNoticeTicket=0;
function homeworkStamp(value){
  const n=typeof value==='number'?value:value?.toMillis?.();
  return Number.isFinite(n)&&n>0?n:0;
}
function pendingHomeworkQuery(id){
  return query(collection(db,'homeworkFollowups'),where('classId','==',id),where('status','==','pending'));
}
function resetHomeworkNotice(){
  homeworkNoticeTicket++;
  document.getElementById('teacherHomeworkNotice').hidden=true;
  document.getElementById('teacherHomeworkNoticeText').textContent='';
}
function showHomeworkNotice(count,failures){
  const root=document.getElementById('teacherHomeworkNotice');
  root.hidden=!count&&!failures;
  document.getElementById('teacherHomeworkNoticeText').textContent=count
    ? '主管提醒：還有 '+count+' 筆缺繳作業待處理。'+(failures?' 部分班級暫時無法核對。':'')
    : failures?'主管的作業提醒暫時無法核對。':'';
}
function isRemindedHomework(cls,row,user){
  const at=homeworkStamp(cls.homeworkReminder?.at);
  const created=homeworkStamp(row.createdAt);
  return cls.teacherId===user.id&&cls.homeworkReminder?.teacherId===user.id&&at>0
    &&Date.now()-at<homeworkNoticeLifetime&&row.classId===cls._id&&row.status==='pending'&&(!created||created<=at);
}
async function checkHomeworkNotice(user){
  resetHomeworkNotice();
  const ticket=homeworkNoticeTicket;
  const active=()=>currentUser===user&&ticket===homeworkNoticeTicket;
  if(!active()||user.isAdmin||rosterLoadState!=='ready')return;
  const classes=myClasses.filter(c=>!c.archived&&c.teacherId===user.id&&c.homeworkReminder?.teacherId===user.id&&Date.now()-homeworkStamp(c.homeworkReminder.at)<homeworkNoticeLifetime);
  let count=0,failures=0;
  await forDashboardReads(classes,active,async cls=>{
    try {
      const snap=await getDocsFromServer(pendingHomeworkQuery(cls._id));
      if(snap.metadata?.fromCache||snap.metadata?.hasPendingWrites)throw Error('unconfirmed');
      count+=snap.docs.filter(d=>isRemindedHomework(cls,d.data(),user)).length;
    } catch {failures++;}
  });
  if(active())showHomeworkNotice(count,failures);
}
document.getElementById('teacherHomeworkNoticeOpen').onclick=()=>document.getElementById('teacherStudentDashboardTab').click();
async function remindHomeworkTeacher(user,teacherId,ids,active){
  const result={sent:0,skipped:0,failed:0,sentIds:[]};
  for(const classId of new Set(ids)){
    if(currentUser!==user||!active())break;
    try{
      const source=await getDocsFromServer(pendingHomeworkQuery(classId));
      if(source.metadata?.fromCache||source.metadata?.hasPendingWrites)throw Error('unconfirmed');
      if(source.empty){result.skipped++;continue;}
      const sent=await runTransaction(db,async tx=>{
        const ref=doc(db,'classes',classId);
        const snap=await tx.get(ref), cls=snap.exists()?snap.data():null;
        if(currentUser!==user||!active()||!cls||cls.archived||cls.teacherId!==teacherId)return false;
        if(cls.homeworkReminder?.teacherId===teacherId&&Date.now()-homeworkStamp(cls.homeworkReminder.at)<homeworkNoticeCooldown)return false;
        for(const d of source.docs){
          const fresh=await tx.get(doc(db,'homeworkFollowups',d.id));
          if(fresh.exists()&&fresh.data().status==='pending'&&fresh.data().classId===classId){
            if(currentUser!==user||!active())return false;
            tx.update(ref,{homeworkReminder:{teacherId,at:serverTimestamp()}});
            return true;
          }
        }
        return false;
      });
      if(sent){
        result.sent++;result.sentIds.push(classId);
        if(currentUser===user){
          const cls=allClasses.find(c=>c._id===classId&&c.teacherId===teacherId);
          if(cls)cls.homeworkReminder={teacherId,at:Date.now()};
        }
      }else result.skipped++;
    }catch{result.failed++;}
  }
  return result;
}

async function visibleDashboardClasses(user,today) {
  const c=collection(db,'classes');
  const snapshots=await Promise.all([
    getDocsFromServer(query(c,where('teacherId','==',user.id))),
    getDocsFromServer(query(c,where('memberIds','array-contains',user.id)))
  ]);
  const visible=new Map();
  for (const snap of snapshots)for(const d of snap.docs){
    const cls={...d.data(),_id:d.id};
    if(!cls.archived&&hasClassAccess(cls,user.id,today))visible.set(cls._id,cls);
  }
  return [...visible.values()];
}
async function forDashboardReads(values,alive,run) {
  let next=0;
  await Promise.all(Array.from({length:Math.min(4,values.length)},async()=>{
    while(alive()&&next<values.length)await run(values[next++]);
  }));
}
async function loadStudentTasks(user,today,alive) {
  const classes=await visibleDashboardClasses(user,today);
  const items=[], weeks=[], streaks=[];let failures=0,homeworkFailures=0,makeupStart=null,makeupStatus='inactive';
  if(classes.length&&alive()){
    try{
      makeupStart=await getMakeupLaunchDate(db);
      makeupStatus=makeupStart?'active':'inactive';
    }catch{failures++;makeupStatus='unavailable';}
  }
  await forDashboardReads(classes,alive,async cls=>{
    try{
      for(const d of (await getDocsFromServer(pendingHomeworkQuery(cls._id))).docs){
        const row=d.data();
        if(row.classId!==cls._id||row.status!=='pending')continue;
        items.push({key:'hw:'+d.id,id:d.id,classId:cls._id,className:cls.name||'未命名班級',student:row.student,
          type:'homework',date:row.date,reminded:isRemindedHomework(cls,row,user),detail:row.action==='test'?'留班寫考卷':'留班罰寫',...planOf(row)});
      }
    }catch{failures++;homeworkFailures++;}
    if(!alive())return;
    if(makeupStart){
      try{items.push(...await loadMakeupTasks(db,cls,alive,makeupStart));}
      catch{failures++;makeupStatus='incomplete';}
    }
    if(!alive())return;
    try{
      const headers=await getDocsFromServer(collection(db,'classes',cls._id,'weeklyQuizzes'));
      for(const header of headers.docs)weeks.push({cls,header});
      streaks.push(...await streaksOf(cls,headers.docs,today,alive));
    }catch{failures++;}
  });
  await forDashboardReads(weeks,alive,async({cls,header})=>{
    try{
      const data=header.data();
      const q=query(collection(quizRef(cls._id,header.id),'results'),where('action','in',['worksheet','tutoring']));
      for(const d of (await getDocsFromServer(q)).docs){
        const row=d.data();
        if (row.done!==false||row.revision!==data.revision||row.quizDate!==data.date||row.student!==data.roster?.[row.position]
          ||d.id!=='r'+row.position||!['worksheet','tutoring'].includes(row.action))continue;
        items.push({key:'quiz:'+cls._id+':'+header.id+':'+d.id,classId:cls._id,className:cls.name||'未命名班級',
          type:row.action,week:header.id,position:row.position,revision:data.revision,student:row.student,date:data.date,
          detail:data.title||'',...planOf(row)});
      }
    }catch{failures++;}
  });
  if(alive()&&!homeworkFailures){homeworkNoticeTicket++;showHomeworkNotice(items.filter(item=>item.reminded).length,0);}
  const canFinishMakeup=items.some(x=>x.type==='makeup')&&await ruleReady(db,'makeup-done');
  return {items,failures,classCount:classes.length,makeupStatus,streaks,canFinishMakeup};
}
function dashboardStale(){
  const e=new Error('STALE');e.code='STALE';return e;
}
async function finishDashboardQuiz(task,user,alive,file=null){
  const record=await readQuiz(task.classId,task.week);
  const row=record?.rows[task.position];
  if(!alive()||!row||record.header.revision!==task.revision||row.student!==task.student||row.action!==task.type
    ||row.actionDate>journalTaipeiDate()||record.rows.some(r=>!r))throw dashboardStale();
  if(row.done)return record.header.revision;
  const {week,date,title,roster}=record.header;
  let proof=null;
  if(row.action==='tutoring'){
    if(!sameFollowupTime(row,task)||row.parentConfirmed!==task.parentConfirmed)throw dashboardStale();
    const block=followupCloseBlock(row,'輔導');
    if(block)throw Object.assign(new Error(block),{code:'PLAN'});
    try{proof={position:task.position,image:await prepareFollowupPhoto(file,'輔導成果')};}
    catch(e){throw Object.assign(new Error(e.message),{code:'PHOTO'});}
  }
  const rows=record.rows.map((value,i)=>i===task.position?{...value,done:true,...(proof?{proofRevision:task.revision+1}:{})}:value);
  try {await writeQuiz(task.classId,{week,date,title,roster},rows,task.revision,user,alive,proof);}
  catch(e){if(e?.message==='WQ_CONFLICT')throw dashboardStale();throw e;}
  return task.revision+1;
}
function showStudentDashboard(){
  const user=currentUser;
  if(!user||user.isAdmin)return;
  const today=journalTaipeiDate();
  renderStudentDashboard(document.getElementById('teacherStudentDashboard'),{
    today,active:()=>currentUser===user&&document.getElementById('tab-student-dashboard').style.display==='block',
    load:alive=>loadStudentTasks(user,journalTaipeiDate(),alive),
    closeHomework:(task,file,alive)=>closeHomeworkWithPhoto({db,id:task.id,classId:task.classId,user,file,alive,expectedPlan:planOf(task)}),
    planHomework:(task,plan,alive)=>saveHomeworkPlan({db,id:task.id,classId:task.classId,user,plan,expectedPlan:planOf(task),alive}),
    finishQuiz:(task,alive,file)=>finishDashboardQuiz(task,user,alive,file),
    openQuiz:task=>{quizFromJournal={classId:task.classId,day:task.date};window.switchTab('quiz',document.getElementById('teacherQuizTab'));},
    saveMakeup:(task,day,alive)=>saveMakeupDate({db,user,task,day,alive}),
    finishMakeup:(task,alive)=>finishMakeup({db,user,task,alive})
  });
}
let quizFromJournal=null;
window.openQuizFromJournal=function() {
  const classId=document.getElementById('journalClassSelect').value;
  const day=document.getElementById('fDate').value;
  quizFromJournal={classId,day};
  window.switchTab('quiz',document.getElementById('teacherQuizTab'));
};
function showTeacherQuiz() {
  const user=currentUser, initial=quizFromJournal;
  quizFromJournal=null;
  renderTeacherQuiz(document.getElementById('teacherWeeklyQuiz'),{
    classes:myClasses,today:journalTaipeiDate(),active:()=>currentUser===user,read:readQuiz,previous:previousQuiz,initial,
    write:(id,header,rows,revision)=>writeQuiz(id,header,rows,revision,user),
    closeTutoring:(task,alive,file)=>finishDashboardQuiz(task,user,alive,file),readProof:readTutoringProof,
    pullExam:(classId,day)=>{
      if(!initial||initial.classId!==classId||initial.day!==day)return null;
      for(const exam of exams) {
        if(exam.mode!=='score'||!Number.isFinite(+exam.maxScore)||+exam.maxScore<=0)continue;
        const scores=Object.fromEntries(Object.entries(exam.scores||{}).flatMap(([student,value])=>{
          const pct=value===''||value==null?NaN:+value/+exam.maxScore*100;
          return validQuizScore(pct)?[[student,Math.round(pct*100)/100]]:[];
        }));
        if(Object.keys(scores).length) return {range:exam.range,scores};
      }
      return null;
    }
  });
}
function showAdminQuiz() {
  const user=currentUser, root=document.getElementById('adminWeeklyQuiz');
  if(!user?.isAdmin)return;
  renderAdminQuiz(root,{
    today:journalTaipeiDate(),classes:allClasses,read:readQuiz,readProof:readTutoringProof,active:()=>currentUser===user,
    schedule:(cls,days)=>{
      if(dutyOverviewState!=='ready')return null;
      let complete=true;
      for(const day of days) {
        const set=resolveScheduleSet(day);
        if(!set){complete=false;continue;}
        if((effectiveClassDays(set)[cls._id]||[]).includes(journalWeekday(day))&&!closureFor(cls._id,day))return true;
      }
      return complete?false:null;
    }
  });
}

let updateDiaryHomework=()=>{};
function renderHomeworkDiary(){
  if(!currentUser||currentUser.isAdmin)return;
  const classId=document.getElementById('journalClassSelect')?.value;
  const day=document.getElementById('fDate')?.value;
  document.querySelectorAll('#homeworkGrid .hw-inline').forEach(target=>target.replaceChildren());
  updateDiaryHomework=renderHomeworkFollowup(document.getElementById('teacherHomeworkFollowup'),{
    db,user:currentUser,classData:myClasses.find(cls=>cls._id===classId),day,getUser:()=>currentUser,
    journalRows:()=>{
      if(document.getElementById('journalClassSelect')?.value!==classId||document.getElementById('fDate')?.value!==day)return [];
      return [...document.querySelectorAll('#homeworkGrid .hw-inline')].map((target,index)=>{
        const student=currentStudents[index];
        return {target,student,missing:hwVal(homework[student])!=='good'};
      }).filter(({student})=>journalParticipationApplies(attendance,student));
    }
  })||(()=>{});
}
function renderHomeworkAdmin(){
  if(!currentUser?.isAdmin)return;
  const select=document.getElementById('adminHomeworkClass');
  const date=document.getElementById('adminHomeworkDate');
  if(!select||!date)return;
  date.max=journalTaipeiDate();
  if(!date.value||date.value>date.max)date.value=date.max;
  const previous=select.value;
  const first=new Option('所有班級｜未結案','');
  select.replaceChildren(first,...allClasses.map(cls=>new Option((cls.name||cls._id)+(cls.archived?'（已封存）':''),cls._id)));
  if(allClasses.some(cls=>cls._id===previous))select.value=previous;
  const show=()=>{
    document.getElementById('adminHomeworkHistoryFilter').hidden=!select.value;
    renderHomeworkFollowup(document.getElementById('adminHomeworkFollowup'),{
      db,user:currentUser,classes:allClasses,classData:allClasses.find(cls=>cls._id===select.value),day:date.value,getUser:()=>currentUser
    });
  };
  select.onchange=date.onchange=show;
  show();
}

function renderEnvironmentHome(admin) {
  const root = document.getElementById(admin?'adminEnvironment':'teacherEnvironment');
  if (!root || !currentUser || !!currentUser.isAdmin !== admin) return;
  (admin ? renderAdminEnvironment : renderTeacherEnvironment)(root,{db,user:currentUser,getUser:()=>currentUser});
  const user=currentUser;
  if(!admin)void renderStaffLeave(document.getElementById('teacherStaffLeave'),{db,today:journalTaipeiDate(),active:()=>currentUser===user});
}

// 僅讀畫面狀態，不加 Firestore 查詢。檢查不搶正在編輯的欄位焦點。
function updateJournalSaveBar() {
  const label=document.getElementById('journalSaveStatus'), jump=document.getElementById('journalSaveJump');
  if(!label||!jump)return;
  const clsId=document.getElementById('journalClassSelect').value;
  const dateNode=document.getElementById('fDate');
  const editing=editingJournal?.classId===clsId ? editingJournal : null;
  const date=editing?.date ?? dateNode.value;
  const root=document.getElementById('teacherClassroomDuty');
  const duty=validJournalISO(date)?getDailyClassroomDuty(root,clsId,date,{focus:false}):null;
  let reason='', target=null;
  if(!clsId) reason='請先選擇班級。';
  else if(!editing&&!validJournalISO(date)) { reason='還差：上課日期'; target=dateNode; }
  else if(duty?.error) {
    if(duty.reason==='missing') {reason='還差：至少一位值日生';target=root;}
    else if(duty.reason==='loading') reason='正在確認值日生與當日日誌…';
    else {reason=duty.error;target=root;}
  }
  label.textContent=reason || '必填項目已齊，可儲存';
  label.dataset.blocked=String(Boolean(reason));
  jump.hidden=!target;
  jump.onclick=target?()=>{
    target.scrollIntoView({block:'center'});
    const focus=target===root?(root.querySelector('input:not(:disabled),button:not([hidden]):not(:disabled)')||root):target;
    focus.focus({preventScroll:true});
  }:null;
}

function renderDutyTab(admin) {
  if (!currentUser || !!currentUser.isAdmin !== admin) return;
  if (admin) {
    renderClassroomDuty(document.getElementById('adminClassroomDuty'), {
      user:currentUser, getUser:()=>currentUser, classes:allClasses, allEntries, teachers,
      readLegacy:(classId,key)=>getDocFromServer(doc(db,'classes',classId,'classroomDuty',key)),
      today:journalTaipeiDate(), dataState:dutyOverviewState,
      scheduleFor:day=>{
        const set=resolveScheduleSet(day), days=effectiveClassDays(set), weekday=journalWeekday(day);
        const scheduled=allClasses.filter(c=>!c.archived&&(days[c._id]||[]).includes(weekday));
        return {configured:Boolean(set),name:set?.name||'',open:scheduled.filter(c=>!closureFor(c._id,day)),
          closed:scheduled.filter(c=>closureFor(c._id,day)),isClosed:id=>Boolean(closureFor(id,day))};
      }
    });
    return;
  }
  renderHomeworkDiary();
  const classId=document.getElementById('journalClassSelect').value;
  const cls=myClasses.find(c=>c._id===classId);
  const date=document.getElementById('fDate').value;
  document.getElementById('openWeeklyQuiz').hidden=!cls||Boolean(quizExemption(cls));
  renderDailyClassroomDuty(document.getElementById('teacherClassroomDuty'), {
    user:currentUser, getUser:()=>currentUser, cls, date, explicitEdit:editingJournal, openExisting:openJournalEntry, onStatus:updateJournalSaveBar,
    readEntries:async (id,day)=>(await getDocsFromServer(query(collection(db,'entries'),where('classId','==',id),where('date','==',day))))
      .docs.map(d=>({_id:d.id,...d.data()})),
    readTeachers:async ()=>(await getDocsFromServer(collection(db,'teachers'))).docs.map(d=>{
      const {userId,name}=d.data(); return {userId,name};
    })
  });
  updateJournalSaveBar();
}

// ── CLASS MANAGEMENT ──
// 某位老師今天對這個班級是否有存取權
// 主導老師永遠有；共同授課無期限；職務代理只在起訖日之間有效
function hasClassAccess(cls, userId, iso) {
  if (cls.teacherId === userId) return true;
  const m = (cls.members || []).find(x => x.teacherId === userId);
  if (!m) return false;
  if (m.type !== 'sub') return true;
  const d = iso || todayISO();
  return (!m.from || m.from <= d) && (!m.to || d <= m.to);
}

function showJournalRosterState() {
  const note=document.getElementById('journalRosterNote');
  if(!note)return;
  note.textContent=rosterLoadState==='error'?'目前讀不到班級，請用上方的重新整理再試。':
    rosterLoadState==='loading'?'正在讀取班級…':!myClasses.length?'尚未分配班級，請聯絡主管。':'';
  note.hidden=!note.textContent;
}
async function loadClasses() {
  const user=currentUser;
  if(!user||user.isAdmin)return;
  rosterLoadState='loading';showJournalRosterState();
  try {
    // 兩個查詢：我主導的 + 我是成員的（Firestore 沒有 OR，只能分開撈再合併）
    const [ownSnap, memberSnap] = await Promise.all([
      getDocsFromServer(query(collection(db,'classes'), where('teacherId','==',user.id))),
      getDocsFromServer(query(collection(db,'classes'), where('memberIds','array-contains',user.id)))
    ]);
    if(currentUser!==user)return;
    const byId = {};
    [...ownSnap.docs, ...memberSnap.docs].forEach(d => { byId[d.id] = {_id:d.id, ...d.data()}; });

    myClasses = Object.values(byId)
      .filter(c => !c.archived)
      .filter(c => hasClassAccess(c, currentUser.id))
      .sort((a,b) => (a.createdAt||0)-(b.createdAt||0));
    rosterLoadState='ready';showJournalRosterState();
    refreshClassSelect();
    if(document.getElementById('tab-classes').style.display==='block')renderClassList();
  } catch(e) {
    if(currentUser===user){rosterLoadState='error';showJournalRosterState();if(document.getElementById('tab-classes').style.display==='block')renderClassList();}
    console.error('loadClasses:', e);
  }
}

function refreshClassSelect() {
  const sel = document.getElementById('journalClassSelect');
  if (!sel) return;
  const previousId = sel.value;
  sel.innerHTML = '<option value="">-- 請選擇班級 --</option>' +
    myClasses.map(c => `<option value="${esc(c._id)}">${esc(c.name)}（${c.students.length}人）</option>`).join('');
  if (previousId && myClasses.some(c => c._id === previousId)) {
    sel.value = previousId;
    if (_lastSelectedClassId !== previousId) onClassSelect();
    else if(!journalHasDraft())renderDutyTab(false);
    return;
  }
  if (previousId) {
    const lost=journalHasDraft();
    cleanJournal=null;onClassSelect();
    if(lost)showToast('這個班級已無法編輯，未儲存內容不能寫入。','error');
  }
  // Auto-select one class without a delayed callback that could reset an entered date.
  if (myClasses.length === 1) {
    sel.value = myClasses[0]._id;
    onClassSelect();
  }
}

function renderClassList() {
  const el = document.getElementById('classList');
  if (!myClasses.length) {
    el.textContent=rosterLoadState==='error'?'目前讀不到班級，請重新整理。':rosterLoadState==='loading'?'正在讀取班級…':'尚未分配班級，請聯絡主管。';
    return;
  }
  el.innerHTML = myClasses.map(c => `
    <div class="class-card">
      <div style="flex:1">
        <div class="class-name">${esc(c.name)}</div>
        <div class="class-meta">${c.students.length}人：${esc(c.students.slice(0,5).join('、'))}${c.students.length>5?'…':''}</div>
        ${c.teacherId !== currentUser.id ? '<div style="font-size:11px;color:var(--purple);margin-top:3px">👥 協作班級</div>' : ''}
      </div>
      <div style="display:flex;gap:6px">
        <button class="btn btn-ghost btn-sm" ${journalAction('click','openClassModal',c._id)}>✏️ 編輯</button>
        <span style="align-self:center;font-size:12px;color:var(--muted)">停用請洽主管封存</span>
      </div>
    </div>`).join('');
}

window.openClassModal = function(classId) {
  const cls = classId ? myClasses.find(c => c._id === classId) : null;
  document.getElementById('classModalTitle').textContent = cls ? '編輯班級' : '新增班級';
  document.getElementById('editClassId').value = classId || '';
  document.getElementById('className').value = cls?.name || '';
  const list = document.getElementById('classStudentList');
  list.innerHTML = '';
  (cls?.students || ['','']).forEach(s => addClassStudentRow(s));
  document.getElementById('classModal').classList.add('show');
};
window.closeClassModal = function() { document.getElementById('classModal').classList.remove('show'); };
window.addClassStudent = function() { addClassStudentRow(''); };

function addClassStudentRow(val='') {
  const row = document.createElement('div');
  row.className = 'student-build-row';
  row.innerHTML = `<input class="student-build-input" placeholder="學生姓名" value="${esc(val)}" onkeydown="if(event.key==='Enter'){event.preventDefault();addClassStudent();}">
    <button class="btn-del" onclick="this.parentElement.remove()">✕</button>`;
  document.getElementById('classStudentList').appendChild(row);
  if (!val) row.querySelector('input').focus();
}

window.saveClass = async function() {
  const name = document.getElementById('className').value.trim();
  if (!name) { showToast('請輸入班級名稱','error'); return; }
  const students = [...document.querySelectorAll('.student-build-input')].map(i=>i.value.trim()).filter(Boolean);
  if (!students.length) { showToast('請至少新增一位學生','error'); return; }
  const classId = document.getElementById('editClassId').value;
  const prior = myClasses.find(c=>c._id===classId);
  if(prior) {
    const next={...prior,name};
    if(classroomDutyExemption(prior)!==classroomDutyExemption(next)
       || Boolean(quizExemption(prior))!==Boolean(quizExemption(next))) {
      showToast('這次改名會影響值日生或小考免排，請由主管修改。','error');return;
    }
  }
  showLoading('儲存班級...');
  try {
    if (classId) {
      await updateDoc(doc(db,'classes',classId), {name, students});
      const idx = myClasses.findIndex(c => c._id === classId);
      if (idx >= 0) myClasses[idx] = {...myClasses[idx], name, students};
    } else {
      const ref = await addDoc(collection(db,'classes'), {teacherId:currentUser.id, name, students, teacherStarts:[teacherStart(currentUser.id,students)], createdAt:Date.now()});
      myClasses.push({_id:ref.id, teacherId:currentUser.id, name, students, createdAt:Date.now()});
    }
    invalidateCache('teacherToday');
    closeClassModal(); refreshClassSelect(); renderClassList();
    showToast('✅ 班級已儲存');
  } catch(e) { showToast('❌ '+e.message,'error'); }
  hideLoading();
};

// ── JOURNAL FORM ──
window.onClassSelect = function(force=false, day=null) {
  const select=document.getElementById('journalClassSelect');
  const id=select.value;
  if(!force&&id===_lastSelectedClassId)return;
  if(!force&&!journalCanDiscard()){select.value=_lastSelectedClassId||'';return;}
  cleanJournal=null;
  if(!id){
    document.getElementById('journalForm').style.display='none';
    document.getElementById('selectedClassInfo').style.display='none';
    _lastSelectedClassId=null;editingJournal=null;enteredDay='';renderDutyTab(false);return;
  }
  _lastSelectedClassId = id;
  editingJournal = null;
  const cls = myClasses.find(c => c._id === id);
  if (!cls) { document.getElementById('journalForm').style.display='none'; return; }

  currentStudents = [...cls.students];
  attendance  = {}; homework = {}; classRating = {};
  currentStudents.forEach(s => { attendance[s]='present'; homework[s]='good'; classRating[s]=0; });
  exams=[{id:0,range:'',mode:'score',maxScore:100,scores:{}}];
  examIdCounter=1;

  document.getElementById('fDate').disabled = false;
  enteredDay=day??journalTaipeiDate();
  document.getElementById('fDate').value = enteredDay;
  document.getElementById('journalDateNote').textContent = '';
  document.getElementById('cancelJournalEdit').hidden = true;
  updateJournalWeekday();
  ['fProgress','fHomework','fNextExam','fNotes'].forEach(fid => {
    const el = document.getElementById(fid);
    if (el) el.value = '';
  });

  const selInfo = document.getElementById('selectedClassInfo');
  const journalForm = document.getElementById('journalForm');
  if (selInfo) { selInfo.style.display='block'; selInfo.textContent=`班級：${cls.name}　學生：${cls.students.join('、')}`; }
  if (journalForm) journalForm.style.display = 'block';
  document.getElementById('journalRatingSection').open=false;
  document.getElementById('journalExamSection').open=false;

  renderAttendance(); renderHomework(); renderRatingGrid(); renderExams();
  cleanJournal=journalSnapshot();
};

// ── MULTI-EXAM SYSTEM ──
let examIdCounter = 1;

function makeJournalChoice(student,title,states,labels,onChange,unavailable=false) {
  const label=document.createElement('label');
  const name=document.createElement('span'), choice=document.createElement('select');
  name.className='chip-name'; name.textContent=student;
  choice.className='att-status journal-status-select';
  choice.setAttribute('aria-label',student+'：'+title);
  if (unavailable) {
    const option=new Option(JOURNAL_LEAVE_NA,'');
    option.hidden=true; option.disabled=true; choice.append(option);
  }
  for (const key of states) choice.append(new Option(labels[key],key));
  choice.addEventListener('change',()=>onChange(choice.value));
  label.append(name,choice);
  return label;
}
function renderAttendance() {
  const el = document.getElementById('attendanceGrid');
  if (!el) return;
  const hint=document.getElementById('makeupJournalHint');
  if(hint)hint.hidden=!currentStudents.some(s=>needsMakeup(attendance[s]));
  const names=JSON.stringify(currentStudents);
  if(el.dataset.roster!==names||el.children.length!==currentStudents.length){
    el.dataset.roster=names;
    el.replaceChildren(...currentStudents.map(student=>makeJournalChoice(student,'出勤',ATT_STATES,ATT_LABELS,state=>{
      if(!currentStudents.includes(student)||!ATT_STATES.includes(state))return;
      const wasApplicable=journalParticipationApplies(attendance,student);
      attendance[student]=state;
      renderAttendance();
      if (wasApplicable!==journalParticipationApplies(attendance,student)) {
        renderHomework();
        renderRatingGrid();
      }
    })));
  }
  currentStudents.forEach((student,i)=>{
    const st=normAtt(attendance[student]), row=el.children[i];
    row.className='att-chip journal-status-card '+ATT_CLASSES[st];
    row.lastElementChild.value=st;
  });
}

function renderHomework() {
  const el = document.getElementById('homeworkGrid');
  if (!el) return;
  const names=JSON.stringify(currentStudents);
  if(el.dataset.roster!==names||el.children.length!==currentStudents.length){
    el.dataset.roster=names;
    el.replaceChildren(...currentStudents.map(student=>{
      const row=document.createElement('div');
      const chip=makeJournalChoice(student,'作業繳交',HW_STATES,HW_LABELS,state=>{
        if(!currentStudents.includes(student)||!journalParticipationApplies(attendance,student)||!HW_STATES.includes(state))return;
        homework[student]=state;
        renderHomework();
      },true);
      const followup=document.createElement('div');followup.className='hw-inline';
      row.append(chip,followup);
      return row;
    }));
  }
  currentStudents.forEach((student,index)=>{
    const st=hwVal(homework[student]),chip=el.children[index].firstElementChild;
    chip.className='att-chip journal-status-card '+HW_CLASSES[st];
    const applies=journalParticipationApplies(attendance,student), choice=chip.lastElementChild;
    choice.disabled=!applies;
    choice.value=applies?st:'';
    el.children[index].lastElementChild.hidden=!applies;
  });
  updateDiaryHomework();
}


function renderRatingGrid() {
  const el = document.getElementById('ratingGrid');
  if (!el) return;
  el.innerHTML = currentStudents.map(s => {
    if (!journalParticipationApplies(attendance,s)) {
      return `<div class="rating-row"><span class="rating-name">${esc(s)}</span><span class="rating-label">${JOURNAL_LEAVE_NA}</span></div>`;
    }
    const r = classRating[s] || 0;
    return `<div class="rating-row">
      <span class="rating-name">${esc(s)}</span>
      <div class="rating-stars">
        ${[1,2,3,4,5].map(i=>`<button class="star-btn ${i<=r?'active':''}" ${journalAction('click','setRating',s,i)} title="${RATING_LABELS[i]}">⭐</button>`).join('')}
      </div>
      <span class="rating-label" style="color:${r?RATING_COLORS[r]:'var(--muted)'}">${r?r+'分':'-'}</span>
    </div>`;
  }).join('');
}
window.setRating = function(s, val) {
  if (!journalParticipationApplies(attendance,s)) return;
  classRating[s] = classRating[s] === val ? 0 : val;
  renderRatingGrid();
};

window.addExam = function() {
  exams.push({id:examIdCounter++, range:'', mode:'score', maxScore:100, scores:{}});
  renderExams();
};
window.removeExam = function(id) {
  if (exams.length<=1){showToast('至少保留一筆考試記錄','error');return;}
  exams = exams.filter(e=>e.id!=id);
  renderExams();
};
window.toggleExamMode = function(id, mode) {
  const ex=exams.find(e=>e.id==id);
  if(ex){ex.mode=mode;renderExams();}
};

function renderExams() {
  const container=document.getElementById('examsContainer');
  if(!container)return;
  container.innerHTML=exams.map((ex,ei)=>{
    const isGrade=ex.mode==='grade';
    const rows=currentStudents.map((s,si)=>{
      const val=ex.scores[s]||'';
      const input=isGrade
        ? `<select id="ex_${esc(ex.id)}_${si}" style="width:90px;background:var(--surface3);border:1px solid rgba(255,255,255,.12);border-radius:8px;padding:5px 8px;color:var(--text);font-family:inherit;font-size:14px;cursor:pointer;outline:none" ${journalAction('change','updateExamScore',ex.id,si)}><option value="">—</option>${GRADES.map(g=>`<option value="${g}"${g===val?' selected':''}>${g}</option>`).join('')}</select>`
        : `<input type="number" id="ex_${esc(ex.id)}_${si}" value="${esc(val)}" placeholder="—" min="0" style="width:72px;background:var(--surface3);border:1px solid rgba(255,255,255,.12);border-radius:8px;padding:5px 8px;color:var(--text);font-family:inherit;font-size:14px;text-align:center;outline:none" ${journalAction('input','updateExamScore',ex.id,si)}>`;
      const d=getExamDisplay(val,ex.mode,ex.maxScore);
      return `<tr><td style="font-weight:700;padding:8px 10px;border:1px solid var(--border)">${esc(s)}</td><td style="padding:6px 10px;border:1px solid var(--border)">${input}</td><td id="ex_disp_${esc(ex.id)}_${si}" style="padding:8px 10px;border:1px solid var(--border);font-size:12px;font-weight:700;color:${d.color}">${esc(d.text)}</td></tr>`;
    }).join('');
    return `<div class="exam-block">
      <div class="exam-header">
        <span class="exam-label">📋 考試 ${ei+1}</span>
        <input value="${esc(ex.range||'')}" placeholder="考試範圍（例：Unit 3 單字）"
          style="flex:1;min-width:140px;background:var(--surface3);border:1px solid rgba(255,255,255,.12);border-radius:8px;padding:7px 10px;color:var(--text);font-family:inherit;font-size:13px;outline:none"
          ${journalAction('focusout','updateExamRange',ex.id)} onkeydown="if(event.key==='Enter')this.blur()">
        <div style="display:flex;gap:0;background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:2px">
          <button ${journalAction('click','toggleExamMode',ex.id,'score')} style="${!isGrade?'background:linear-gradient(135deg,var(--teal),#2ecc71);color:#0d1117;':'background:none;color:var(--muted);'}padding:5px 10px;border:none;border-radius:6px;font-family:inherit;font-size:11px;font-weight:700;cursor:pointer">🔢 分數</button>
          <button ${journalAction('click','toggleExamMode',ex.id,'grade')} style="${isGrade?'background:linear-gradient(135deg,#8b5cf6,#6d28d9);color:#fff;':'background:none;color:var(--muted);'}padding:5px 10px;border:none;border-radius:6px;font-family:inherit;font-size:11px;font-weight:700;cursor:pointer">🅰 等第</button>
        </div>
        ${!isGrade?`<div style="display:flex;align-items:center;gap:4px"><span style="font-size:11px;color:var(--muted)">滿分</span><input type="number" id="exmax_${esc(ex.id)}" value="${esc(ex.maxScore)}" min="1" max="9999" style="width:72px;background:var(--surface3);border:1px solid rgba(255,255,255,.12);border-radius:8px;padding:5px 8px;color:var(--text);font-family:inherit;font-size:13px;text-align:center;outline:none" ${journalAction('input','onExMaxChange',ex.id)}><span style="font-size:11px;color:var(--muted)">分</span></div>`:''}
        ${exams.length>1?`<button ${journalAction('click','removeExam',ex.id)} style="background:rgba(255,107,107,.15);border:1px solid rgba(255,107,107,.3);border-radius:8px;padding:5px 10px;color:var(--red);font-family:inherit;font-size:11px;font-weight:700;cursor:pointer">✕</button>`:''}
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:13px">
        <thead><tr style="background:rgba(255,255,255,.05)">
          <th style="padding:8px 10px;text-align:left;border:1px solid var(--border)">學生</th>
          <th style="padding:8px;border:1px solid var(--border)">${isGrade?'等第':`<span id="exhdr_${esc(ex.id)}">成績（/${esc(ex.maxScore)}）</span>`}</th>
          <th style="padding:8px;border:1px solid var(--border)">結果</th>
        </tr></thead><tbody>${rows}</tbody>
      </table>
    </div>`;
  }).join('');
}

window.onExMaxChange = function(examId) {
  const maxEl = document.getElementById('exmax_'+examId);
  const ex = exams.find(e=>e.id==examId); // == not === to handle string/number
  if (!maxEl || !ex) return;
  const newMax = parseFloat(maxEl.value) || 100;
  ex.maxScore = newMax;
  // Update header text
  const hdr = document.getElementById('exhdr_'+examId);
  if (hdr) hdr.textContent = '成績（/'+newMax+'）';
  // Update all score percentages without re-render
  currentStudents.forEach((s,si) => {
    const el  = document.getElementById(`ex_${examId}_${si}`);
    const out = document.getElementById(`ex_disp_${examId}_${si}`);
    if (!el || !out || !el.value) return;
    const pct = Math.round(parseFloat(el.value)/newMax*100);
    if (isNaN(pct)) return;
    out.textContent = pct+'%';
    out.style.color = pct>=90?'var(--teal)':pct>=60?'var(--yellow)':'var(--red)';
  });
};

window.updateExamScore = function(examId, si) {
  const ex=exams.find(e=>e.id==examId);
  const el=document.getElementById(`ex_${examId}_${si}`);
  const out=document.getElementById(`ex_disp_${examId}_${si}`);
  if(!ex||!el||!out)return;
  const val=el.value;
  ex.scores[currentStudents[si]]=val;
  const d=getExamDisplay(val,ex.mode,ex.maxScore);
  out.textContent=d.text; out.style.color=d.color;
};

window.updateExamRange = function(id, value) {
  const exam = exams.find(e=>e.id===id);
  if (exam) exam.range = value;
};

function renderExamRows(examList, sts) {
  return (examList||[]).map((ex,ei) => {
    const scored = sts.filter(s => ex.scores?.[s]!==''&&ex.scores?.[s]!=null);
    if (!scored.length) return '';
    const label = ex.range||('考試'+(ei+1));
    const tags  = scored.map(s => {
      const v       = ex.scores[s];
      const isGrade = GRADES.includes(String(v));
      if (isGrade) {
        const col = GRADE_COLORS[v]||'var(--text)';
        return '<span class="tag" style="background:rgba(255,255,255,.07);color:'+col+'">'+esc(s)+'：'+esc(v)+'</span>';
      }
      const pct = Math.round(parseFloat(v)/(ex.maxScore||100)*100);
      const tc  = pct>=90?'tag-green':pct>=60?'tag-yellow':'tag-red';
      return '<span class="tag '+tc+'">'+esc(s)+'：'+esc(v)+'/'+esc(ex.maxScore||100)+'（'+pct+'%）</span>';
    }).join('');
    return '<div class="detail-row"><div class="detail-label">'+esc(label)+'</div><div class="detail-value">'+tags+'</div></div>';
  }).join('');
}

function getExamDisplay(val, mode, maxScore) {
  if (!val) return {text:'—', color:'var(--muted)'};
  if (mode==='grade') return {text:val, color:GRADE_COLORS[val]||'var(--text)'};
  const pct = Math.round(parseFloat(val)/(maxScore||100)*100);
  if (isNaN(pct)) return {text:'—', color:'var(--muted)'};
  return {text:pct+'%', color:pct>=90?'var(--teal)':pct>=60?'var(--yellow)':'var(--red)'};
}

// legacy stubs
function getScores(){return {};}
function setScores(){}
window.updateScoreHeader=function(){};
window.toggleScoreMode=function(){};
function updateScoreModeUI(){}
window.updateScorePct=window.updateScoreDisplay=function(){};

// ── SAVE ENTRY ──
function journalDutyVersion(value) {
  // Query and transaction reads can decode an identical Firestore map in a
  // different key order. Keep the arrays intact (teacher IDs pair with slots).
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    value = Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  }
  return JSON.stringify(value);
}
window.saveEntry = async function() {
  const author=currentUser;
  const clsId = document.getElementById('journalClassSelect').value;
  const cls   = myClasses.find(c => c._id === clsId);
  const selectedDate = document.getElementById('fDate')?.value.trim();
  const explicitEdit = editingJournal?.classId === clsId ? editingJournal : null;
  const date = explicitEdit ? explicitEdit.date : selectedDate;
  if (!cls)  { showToast('請選擇班級','error'); return; }
  if (!explicitEdit && !validJournalISO(date)) { showToast('請選擇完整上課日期','error'); return; }
  const duty = validJournalISO(date) ? getDailyClassroomDuty(document.getElementById('teacherClassroomDuty'), clsId, date) : null;
  if (duty?.error) {
    showToast(duty.error,'error');
    const root=document.getElementById('teacherClassroomDuty');
    root.scrollIntoView({block:'center'});
    (root.querySelector('input:not(:disabled),button:not([hidden]):not(:disabled)')||root).focus({preventScroll:true});
    return;
  }

  const entry = {
    teacherId:currentUser.id, teacherName:currentUser.name,
    classId:clsId, className:cls.name,
    date,
    weekday: validJournalISO(date) ? journalWeekday(date) : (explicitEdit?.weekday || ''),
    students:[...currentStudents],
    attendance:{...attendance}, homework:applicableJournalMap(homework,attendance),
    exams:exams.map(ex=>({...ex, scores:{...ex.scores}})),
    classRating:applicableJournalMap(classRating,attendance),
    todayProgress: document.getElementById('fProgress')?.value||'',
    todayHomework: document.getElementById('fHomework')?.value||'',
    nextExam:      document.getElementById('fNextExam')?.value||'',
    notes:         document.getElementById('fNotes')?.value||'',
    ...(duty?.value ? {classroomDuty:duty.value} : {}),
    savedAt:Date.now()
  };

  const saveButton=document.getElementById('journalSaveButton');
  if(saveButton.disabled) return;
  saveButton.disabled=true;
  showLoading('儲存至雲端...');
  try {
    const existing = explicitEdit || duty?.existing;
    const id = existing?._id || dailyJournalId(clsId,date);
    const ref = doc(db,'entries',id);
    await runTransaction(db,async tx=>{
      const snap=await tx.get(ref);
      const previous=snap.exists()?snap.data():null;
      // New entries use the class/date key so two teachers cannot create duplicate journals.
      // Existing random IDs remain untouched; reject a concurrent edit instead of overwriting it.
      if ((!existing && previous) || (existing && (!previous || previous.classId!==clsId || previous.date!==date ||
          previous.savedAt!==existing.savedAt || previous.editedAt!==existing.editedAt || previous.teacherId!==existing.teacherId ||
          journalDutyVersion(previous.classroomDuty)!==journalDutyVersion(existing.classroomDuty)))) {
        const conflict=new Error('日誌已被更新，請重新載入後再儲存。');
        conflict.code='daily-journal-conflict';
        throw conflict;
      }
      if (previous) {
        const patch={...entry};
        if (previous.teacherId && previous.teacherId!==currentUser.id) {
          patch.teacherId=previous.teacherId;
          patch.teacherName=previous.teacherName;
          patch.lastEditedBy=currentUser.id;
          patch.lastEditedName=currentUser.name;
        }
        tx.update(ref,patch);
      } else tx.set(ref,entry);
    });
    if(currentUser!==author)return;
    cleanJournal=null;enteredDay='';
    showToast('☁️ 已儲存至雲端！');
    document.getElementById('journalClassSelect').value = '';
    _lastSelectedClassId = null;
    editingJournal = null;
    document.getElementById('journalForm').style.display = 'none';
    document.getElementById('selectedClassInfo').style.display = 'none';
    renderDutyTab(false);
    await journalChanged(clsId,date);
  } catch(e) {
    let message=e.message;
    if(e.code==='permission-denied' && author && !author.isAdmin && currentUser===author) {
      try {
        const fresh=await getDocFromServer(doc(db,'classes',clsId));
        if(fresh.data()?.archived===true)message='這個班級已由主管封存，這份日誌尚未儲存。請聯絡主管確認。';
      } catch (_) { /* 不猜原因、不清除草稿。 */ }
    }
    if(currentUser===author)showToast('❌ '+message,'error');
  }
  finally { saveButton.disabled=false; hideLoading(); }
};

// ── TEACHER JOURNAL READS ──
// Keep the complete history separate: a successful Today lookup must never
// make History/Reports believe that an incomplete roster is a full dataset.
const CACHE_TTL = 60 * 1000;
const _cacheAt = {};
function cacheFresh(key) { return (Date.now() - (_cacheAt[key] || 0)) < CACHE_TTL; }
function cacheMark(key) { _cacheAt[key] = Date.now(); }
window.invalidateCache = function(...keys) { (keys.length ? keys : Object.keys(_cacheAt)).forEach(k => delete _cacheAt[k]); };
let historyRead=null;
let historyView=0;

function resetTeacherHistory() {
  historyRead=null; historyView++;
  invalidateCache('entries');
  entries=[];
  document.getElementById('teacherReportControls').hidden=true;
  for(const id of ['historyList','historyClosures','reportClassList','studentQuickPick','reportOutput','studentReportOutput']){
    const panel=document.getElementById(id);
    panel.replaceChildren();
    panel.classList.remove('show');
  }
}

function reportSelection() {
  return {
    classes:new Set([...document.querySelectorAll('#reportClassList input:checked')].map(box=>box.value)),
    byClass:document.getElementById('reportOutput').classList.contains('show'),
    byStudent:document.getElementById('studentReportOutput').classList.contains('show')
  };
}

function restoreReport(selection) {
  renderReportClassList();renderStudentQuickPick();
  for(const id of ['reportOutput','studentReportOutput']){
    const panel=document.getElementById(id);
    panel.replaceChildren();panel.classList.remove('show');
  }
  const selected=[...document.querySelectorAll('#reportClassList input')].filter(box=>selection.classes.has(box.value));
  for(const box of selected){box.checked=true;toggleClassCheck(box.value);}
  if(selection.byClass&&selected.length)generateReport();
  if(selection.byStudent&&document.getElementById('studentSearchInput').value.trim())generateStudentReport();
  document.getElementById('teacherReportControls').hidden=false;
}

window.teacherRefresh = async function() {
  const user=currentUser;
  if(!user||user.isAdmin)return;
  const selection=reportSelection();
  invalidateCache();
  resetTeacherHistory();
  showLoading('重新載入...');
  try {
    teacherRosterPending=loadClasses();
    await teacherRosterPending;
    if(currentUser!==user)return;
    void checkHomeworkNotice(user);
    const full=['history','report'].find(name=>document.getElementById('tab-'+name).style.display==='block');
    // A visible full-history view refreshes only that dataset. The journal tab
    // must re-check today's schedule and classes next time it is opened.
    if(full)teacherTodaySchedule=null;
    else await loadTeacherToday(true);
    if(currentUser!==user)return;
    void checkFilingNotice(user);
    if(document.getElementById('tab-tasks').style.display==='none')void refreshAssignmentNotice(user);
    renderEnvironmentHome(false);
    const prior=document.querySelector('#appPage .tab.active');
    const ready=full?await showTeacherHistory(full,selection):true;
    if(!full&&prior&&document.getElementById('tab-journal').style.display!=='block')prior.click();
    if(currentUser!==user)return;
    const data=teacherTodaySchedule;
    const failed=rosterLoadState!=='ready'||!ready||!full&&myClasses.length&&(
      data?.state!=='ready'||!teacherClosureConfidence?.ok||[...data.byClass.values()].some(x=>x.error));
    if(failed)showToast('部分資料無法核對，請重試。','error');
    else showToast('🔄 已更新');
  } catch(e) { if(currentUser===user)showToast('❌ '+authErrMsg(e),'error'); }
  finally { if(currentUser===user)hideLoading(); }
};

function loadEntries() {
  const user=currentUser;
  if(!user||user.isAdmin||rosterLoadState!=='ready')return false;
  if(cacheFresh('entries'))return true;
  if(historyRead?.user===user)return historyRead.pending;
  const request={user};
  historyRead=request;
  const active=()=>currentUser===user&&historyRead===request;
  request.pending=(async()=>{
    try {
      const byId=new Map();
      const collect=async filter=>{
        const snap=await getDocsFromServer(query(collection(db,'entries'),filter));
        if(snap.metadata?.fromCache || snap.metadata?.hasPendingWrites)throw Error('not confirmed');
        for(const row of journalRecords(snap))byId.set(row._id,row);
      };
      await collect(where('teacherId','==',user.id));
      const sharedIds=myClasses.filter(c=>c.teacherId!==user.id||(c.memberIds||[]).length).map(c=>c._id);
      for(let i=0;i<sharedIds.length;i+=30){
        if(!active())return false;
        await collect(where('classId','in',sharedIds.slice(i,i+30)));
      }
      if(!active())return false;
      entries=[...byId.values()].sort((a,b)=>(b.savedAt||0)-(a.savedAt||0));
      cacheMark('entries');
      return true;
    }catch(e){
      console.warn('歷史日誌讀取失敗',e.code||e.message);
      return false;
    }finally{
      if(active())historyRead=null;
    }
  })();
  return request.pending;
}

async function showTeacherHistory(name,selection=reportSelection()) {
  const user=currentUser,view=++historyView;
  const status=document.getElementById(name+'ReadStatus');
  const active=()=>currentUser===user&&view===historyView&&document.getElementById('tab-'+name).style.display==='block';
  status.hidden=false;
  status.textContent='正在核對歷史日誌…';
  if(name==='history'){
    document.getElementById('historyClosures').replaceChildren();
    document.getElementById('historyList').replaceChildren();
  }else document.getElementById('teacherReportControls').hidden=true;
  await teacherRosterPending;
  if(!active())return false;
  const [ready,closuresOK]=await Promise.all([loadEntries(),name==='history'?loadClosures():true]);
  if(!active())return false;
  if(!ready){
    status.textContent=rosterLoadState==='ready'?'無法取得完整日誌，請稍後重試。':'班級名單尚未載入，請按上方重新整理。';
    if(rosterLoadState==='ready'){
      const retry=document.createElement('button');
      retry.type='button';retry.className='btn btn-ghost btn-sm';retry.textContent='重新讀取日誌';
      retry.onclick=()=>void showTeacherHistory(name,selection);
      status.append(retry);
    }
    return false;
  }
  const complete=closuresOK&&(name!=='history'||teacherClosureConfidence?.ok);
  status.hidden=!!complete;
  status.textContent=complete?'':'停課資訊無法確認，請按上方重新整理。';
  if(name==='history')renderHistory();
  else restoreReport(selection);
  return !!complete;
}

// ── HISTORY ──
// 歷史紀錄上方列出與我有關的停課記錄（供查詢用，不混進日誌統計）
function renderClosureCards() {
  const box = document.getElementById('historyClosures');
  if (!box) return;
  const myIds = myClasses.map(c => c._id);
  const mine = closures
    .filter(c => c.status !== 'rejected')
    .filter(c => c.scope === 'all' || (c.classIds||[]).some(id => myIds.includes(id)));
  if (!mine.length) { box.innerHTML = ''; return; }
  box.innerHTML = `
    <div style="font-size:12px;color:var(--muted);margin-bottom:8px">🚫 停課記錄</div>
    ${mine.slice(0,10).map(c => `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:9px 12px;background:rgba(255,255,255,.04);border:1px dashed var(--border);border-radius:10px;margin-bottom:6px;flex-wrap:wrap">
        <div>
          <span style="font-size:13px;font-weight:700">${esc(closureRangeText(c))}</span>
          <span style="font-size:12px;color:var(--muted);margin-left:8px">${esc(closureScopeText(c))}　${esc(c.reason||'')}</span>
        </div>
        ${c.status==='pending' ? '<span style="background:rgba(255,209,102,.15);color:var(--yellow);border-radius:20px;padding:2px 10px;font-size:11px;font-weight:700">待確認</span>' : ''}
      </div>`).join('')}
    <div style="height:14px"></div>`;
}

function renderHistory() {
  const el = document.getElementById('historyList');
  if (!entries.length) { el.innerHTML='<div class="empty"><div class="empty-icon">📭</div><div>還沒有日誌記錄</div></div>'; return; }
  renderClosureCards();
  el.innerHTML = entries.map((e,i) => {
    const sts = e.students||[];
    const attMap = e.attendance||{};
    const hwMiss    = sts.filter(s => journalHomework(e,s)!==null && journalHomework(e,s)!=='good');
    const absentCount = sts.filter(s => normAtt(attMap[s])==='absent').length;
    const lateCount   = sts.filter(s => attMap[s]==='late').length;
    const entryExams  = e.exams?.length ? e.exams : (Object.keys(e.scores||{}).some(k=>e.scores[k]!==''&&e.scores[k]!=null) ? [{id:0,range:'',mode:'score',maxScore:e.maxScore||100,scores:e.scores||{}}] : []);
    const hasScores   = entryExams.some(ex=>sts.some(s=>ex.scores?.[s]!==''&&ex.scores?.[s]!=null));
    const ratingMap   = e.classRating||{};
    const ratedStudents = sts.filter(s => journalRating(e,s)>0);
    const avgRating   = ratedStudents.length ? (ratedStudents.reduce((a,s)=>a+(ratingMap[s]||0),0)/ratedStudents.length).toFixed(1) : null;
    return `<div class="entry-card">
      <div class="entry-header" onclick="toggleE(${i})">
        <div>
          <span class="entry-date">${esc(journalDateLabel(e))}</span>
          <span style="font-size:12px;color:var(--muted);margin-left:8px">星期${esc(e.weekday)}</span><br>
          <span style="font-size:13px;color:var(--purple);font-weight:700">${esc(e.className||'')}</span>
          ${e.teacherId && e.teacherId !== currentUser.id
            ? `<span style="font-size:11px;color:var(--muted);margin-left:6px">· ${esc(e.teacherName||'')} 填寫</span>` : ''}
          ${e.lastEditedBy && e.lastEditedBy !== e.teacherId
            ? `<span style="font-size:11px;color:var(--muted);margin-left:4px">（${esc(e.lastEditedName||'')} 修改）</span>` : ''}
        </div>
        <div class="entry-badges">
          ${absentCount?`<span class="ebadge ebadge-red">曠課${absentCount}</span>`:''}
          ${lateCount?`<span class="ebadge ebadge-orange">遲到${lateCount}</span>`:''}
          ${hwMiss.length?`<span class="ebadge ebadge-yellow">作業${hwMiss.length}人</span>`:''}
          ${hasScores?`<span class="ebadge ebadge-teal">考試${entryExams.filter(ex=>sts.some(s=>ex.scores?.[s])).length}次</span>`:''}
          ${avgRating?`<span class="ebadge" style="background:rgba(255,209,102,.2);color:var(--yellow)">⭐${avgRating}</span>`:''}
          <span class="chevron" id="chev-${i}">▼</span>
        </div>
      </div>
      <div class="entry-body" id="body-${i}">
        <div class="detail-row"><div class="detail-label">出勤</div><div class="detail-value">${sts.map(s=>`<span class="tag ${ATT_TAG[normAtt(attMap[s])]}">${esc(s)}：${ATT_LABELS[normAtt(attMap[s])]}</span>`).join('')}</div></div>
        <div class="detail-row"><div class="detail-label">作業</div><div class="detail-value">${sts.map(s=>renderJournalHomeworkTag(e,s)).join('')}</div></div>
        ${ratedStudents.length?`<div class="detail-row"><div class="detail-label">上課評分</div><div class="detail-value">${ratedStudents.map(s=>{const r=ratingMap[s];return `<span class="tag" style="background:rgba(255,255,255,.07);color:${RATING_COLORS[r]}">${esc(s)}：${'⭐'.repeat(r)}（${r}分）</span>`;}).join('')}</div></div>`:''}
        ${hasScores?renderExamRows(entryExams,sts):''}
        ${e.todayProgress?`<div class="detail-row"><div class="detail-label">進度</div><div class="detail-value">${esc(e.todayProgress)}</div></div>`:''}
        ${e.todayHomework?`<div class="detail-row"><div class="detail-label">作業</div><div class="detail-value">${esc(e.todayHomework)}</div></div>`:''}
        ${e.nextExam?`<div class="detail-row"><div class="detail-label">考試</div><div class="detail-value" style="color:var(--red);font-weight:700">${esc(e.nextExam)}</div></div>`:''}
        ${e.notes?`<div class="detail-row"><div class="detail-label">備註</div><div class="detail-value" style="color:var(--muted)">${esc(e.notes)}</div></div>`:''}
        <div style="margin-top:10px;display:flex;gap:8px">
          <button class="btn btn-ghost btn-sm" onclick="editEntry(${i})">✏️ 編輯</button>
          <button class="btn btn-sm" style="background:rgba(255,107,107,.15);color:var(--red)" onclick="delEntry(${i})">🗑 刪除</button>
        </div>
      </div>
    </div>`;
  }).join('');
}
window.toggleE = i => {
  document.getElementById('body-'+i).classList.toggle('open');
  document.getElementById('chev-'+i).classList.toggle('open');
};
window.editEntry = i => openJournalEntry(entries[i]);
function openJournalEntry(e) {
  if (!e) return;
  const cls = myClasses.find(c => c._id === e.classId);
  if (!cls || !e._id) { showToast('目前無法編輯這筆班級日誌','error'); return; }
  if(!journalCanDiscard())return;
  editingJournal = e;
  document.getElementById('journalClassSelect').value = e.classId||'';
  _lastSelectedClassId = e.classId;
  if (cls) {
    currentStudents = [...cls.students];
    attendance  = {...(e.attendance||{})};
    homework    = {...(e.homework||{})};
    classRating = {...(e.classRating||{})};
    document.getElementById('selectedClassInfo').style.display = 'block';
    document.getElementById('selectedClassInfo').textContent = `班級：${cls.name}　學生：${cls.students.join('、')}`;
    document.getElementById('journalForm').style.display = 'block';
    renderAttendance(); renderHomework(); renderRatingGrid();
    exams=(e.exams||[{id:0,range:'',mode:'score',maxScore:e.maxScore||100,scores:e.scores||{}}]).map((ex,i)=>({...ex,id:i}));
    examIdCounter=exams.length;
    document.getElementById('journalRatingSection').open=Object.values(classRating).some(n=>Number(n)>0);
    document.getElementById('journalExamSection').open=exams.some(ex=>ex.range || Object.values(ex.scores||{}).some(v=>v!==''&&v!=null));
    renderExams();
  }
  const setVal = (id, val) => { const el=document.getElementById(id); if(el) el.value=val||''; };
  setVal('fDate', validJournalISO(e.date) ? e.date : '');
  document.getElementById('fDate').disabled = true;
  document.getElementById('cancelJournalEdit').hidden = false;
  document.getElementById('journalDateNote').textContent = '編輯原日誌：' + journalDateLabel(e) + '（日期不變）';
  setVal('fWeekday', validJournalISO(e.date) ? journalWeekday(e.date) : e.weekday);
  setVal('fProgress',   e.todayProgress);
  setVal('fHomework',   e.todayHomework);
  setVal('fNextExam',   e.nextExam);
  setVal('fNotes',      e.notes);
  enteredDay=document.getElementById('fDate').value;
  cleanJournal=journalSnapshot();
  renderDutyTab(false);
  document.querySelectorAll('#appPage .tab')[0].click();
  window.scrollTo(0,0);
}
window.cancelJournalEdit = function() {
  if(journalCanDiscard())onClassSelect(true);
};
let deletingJournal=false;
window.delEntry = async function(i) {
  const entry=entries[i], user=currentUser;
  if(!entry||!user||deletingJournal)return;
  if(!confirm('確定刪除此日誌？同班同日尚未補交的作業會一併作廢，不再列入待辦或每日通報。已補交紀錄與照片保留。'))return;
  deletingJournal=true;
  showLoading('刪除日誌並核對欠繳作業…');
  try {
    const n=await deleteJournalAndVoidHomework({db,user,entry,canonicalId:dailyJournalId(entry.classId,entry.date),alive:()=>currentUser===user});
    if(currentUser===user){
      showToast(n?'已刪除日誌，並作廢 '+n+' 筆欠繳待辦。':'已刪除日誌。');
      await journalChanged(entry.classId,entry.date);
      if(currentUser===user&&document.getElementById('tab-history').style.display==='block')await showTeacherHistory('history');
    }
  } catch(e) {
    if(currentUser===user)showToast(e.code==='AMBIGUOUS'?'同班同日有多筆日誌，無法判定欠繳歸屬，日誌未刪除。請先請主管核對。':
      e.code==='STALE'?'這筆日誌已變更，請重新載入後再處理。':
      e.code==='INVALID'?'這筆舊日誌沒有可核對的班級或完整日期，未刪除。':
      '無法確認刪除結果，請重新載入後再處理。','error');
  } finally {deletingJournal=false;hideLoading();}
};

// ── REPORT ──

// ── REPORT PRINT SNAPSHOTS ──
// 班級/學生（老師端與主管端）共用列印區，列印內容必須綁定該模式最後一次成功產生的快照，
// 不能讀共用 printArea 的現值（會印到另一模式）。條件變更/無資料/失敗/載入中一律失效。
const reportPrintState = {}; // outputId -> {seq, key, printHtml}
function reportParamsKey(outputId) {
  const v = id => document.getElementById(id)?.value ?? '';
  const c = id => document.getElementById(id)?.checked ? '1' : '0';
  if (outputId === 'reportOutput')
    return ['class', v('reportStart'), v('reportEnd'),
      [...document.querySelectorAll('#reportClassList input:checked')].map(x=>x.value).sort().join(','),
      c('rptAttendance'), c('rptHomework'), c('rptScores')].join('|');
  if (outputId === 'studentReportOutput')
    return ['student', v('studentSearchInput').trim(), v('studentReportStart'), v('studentReportEnd')].join('|');
  if (outputId === 'adminStudentOutput')
    return ['adminStudent', v('adminStudentInput').trim(), v('adminStudentStart'), v('adminStudentEnd')].join('|');
  if (outputId === 'classReportOutput')
    return ['adminClass', v('classReportSelect'), v('classReportStart'), v('classReportEnd')].join('|');
  return outputId;
}
function beginReport(outputId) {
  const seq = (reportPrintState[outputId]?.seq || 0) + 1;
  reportPrintState[outputId] = {seq, key:null, printHtml:null};
  return seq;
}
function commitReport(outputId, seq, printHtml) {
  const st = reportPrintState[outputId];
  if (!st || st.seq !== seq) return false; // 晚回來的舊查詢不得覆蓋新預覽
  st.key = reportParamsKey(outputId);
  st.printHtml = printHtml;
  return true;
}
window.invalidateReport = function(outputId) { beginReport(outputId); };
function printReportSnapshot(outputId, areaId) {
  const st = reportPrintState[outputId];
  if (!st?.printHtml || st.key !== reportParamsKey(outputId)) {
    showToast('請先依目前條件重新產生報表再列印','error'); return;
  }
  const pa = document.getElementById(areaId);
  pa.innerHTML = st.printHtml;
  pa.style.display = 'block';
  window.print();
  setTimeout(()=>pa.style.display='none',1000);
}

window.switchReportMode = function(mode) {
  const isClass = mode==='class';
  document.getElementById('reportModeClass').style.display   = isClass ? 'block':'none';
  document.getElementById('reportModeStudent').style.display = isClass ? 'none':'block';
  document.getElementById('modeClassBtn').style.cssText   = isClass ? 'flex:1;padding:9px;border:none;border-radius:9px;font-family:inherit;font-size:13px;font-weight:700;cursor:pointer;background:linear-gradient(135deg,var(--teal),#2ecc71);color:#0d1117;' : 'flex:1;padding:9px;border:none;border-radius:9px;font-family:inherit;font-size:13px;font-weight:700;cursor:pointer;background:none;color:var(--muted);';
  document.getElementById('modeStudentBtn').style.cssText = !isClass? 'flex:1;padding:9px;border:none;border-radius:9px;font-family:inherit;font-size:13px;font-weight:700;cursor:pointer;background:linear-gradient(135deg,#8b5cf6,#6d28d9);color:#fff;' : 'flex:1;padding:9px;border:none;border-radius:9px;font-family:inherit;font-size:13px;font-weight:700;cursor:pointer;background:none;color:var(--muted);';
  if (!isClass) renderStudentQuickPick();
};

function renderReportClassList() {
  const el = document.getElementById('reportClassList');
  if (!myClasses.length) { el.innerHTML='<div style="color:var(--muted);font-size:13px">請先在「班級管理」新增班級</div>'; return; }
  el.innerHTML = myClasses.map(c => `
    <label class="class-check" id="cc_${esc(c._id)}">
      <input type="checkbox" value="${esc(c._id)}" ${journalAction('change','toggleClassCheck',c._id)}>
      <span class="class-check-label">${esc(c.name)}</span>
    </label>`).join('');
}
window.toggleClassCheck = function(id) {
  invalidateReport('reportOutput');
  const el = document.getElementById('cc_'+id);
  const cb = el.querySelector('input');
  el.classList.toggle('checked', cb.checked);
};

function renderStudentQuickPick() {
  const allNames = [...new Set(entries.flatMap(e => e.students||[]))].sort();
  const el = document.getElementById('studentQuickPick');
  if (!allNames.length) { el.innerHTML='<span style="color:var(--muted);font-size:13px">尚無學生資料</span>'; return; }
  el.innerHTML = allNames.map(n => `
    <button ${journalAction('click','selectStudent',n)} style="background:var(--surface3);border:1px solid var(--border);border-radius:20px;padding:5px 14px;color:var(--text);font-family:inherit;font-size:13px;cursor:pointer;"
      onmouseover="this.style.borderColor='var(--teal)';this.style.color='var(--teal)'"
      onmouseout="this.style.borderColor='var(--border)';this.style.color='var(--text)'">${n}</button>`).join('');
}
window.selectStudent = function(name) { document.getElementById('studentSearchInput').value=name; generateStudentReport(); };
window.onStudentInputChange = function() {
  invalidateReport('studentReportOutput');
  const q = document.getElementById('studentSearchInput').value.trim();
  document.querySelectorAll('#studentQuickPick button').forEach(b => { b.style.display=(!q||b.textContent.includes(q))?'':'none'; });
};

// New journal dates are ISO calendar keys. Never infer a legacy lesson year from savedAt.
function validJournalISO(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const dt = new Date(value + 'T00:00:00Z');
  return Number.isFinite(dt.getTime()) && dt.toISOString().slice(0,10) === value;
}
function journalTaipeiDate(now = Date.now()) {
  return new Date(now + 8 * 3600000).toISOString().slice(0,10);
}
function journalWeekday(date) {
  return validJournalISO(date) ? '日一二三四五六'[new Date(date + 'T00:00:00Z').getUTCDay()] : '';
}
window.changeJournalDate=function(){
  const field=document.getElementById('fDate');
  const next=field.value;
  if(next===enteredDay)return;
  if(!journalCanDiscard()){field.value=enteredDay;return;}
  onClassSelect(true,next);
};
window.updateJournalWeekday = function() {
  const field = document.getElementById('fWeekday');
  if (field) field.value = journalWeekday(document.getElementById('fDate').value);
  renderDutyTab(false);
};
function journalDateLabel(entry) {
  return validJournalISO(entry.date) ? entry.date : (entry.date || '無日期') + '（年份未記錄）';
}
function journalInRange(entry, from, to) {
  if (!from && !to) return true;
  return validJournalISO(entry.date) && (!from || entry.date >= from) && (!to || entry.date <= to);
}
function compareJournalDates(a,b) {
  const aDate = validJournalISO(a.date) ? a.date : '';
  const bDate = validJournalISO(b.date) ? b.date : '';
  return (aDate || '9999').localeCompare(bDate || '9999') || (a.savedAt || 0) - (b.savedAt || 0);
}
const legacyJournalHint = '<p style="color:var(--muted);font-size:12px">舊日誌未記錄年份，不列入指定日期的統計。仍可在日誌紀錄或清除日期範圍後查看。</p>';
function matchingLegacyJournalDay(entry, iso) {
  const value = String(entry.date || '');
  const m = /^(\d{1,2})\/(\d{1,2})$/.exec(value);
  return m ? m[1].padStart(2,'0')+'-'+m[2].padStart(2,'0') === iso.slice(5)
    : /^\d{3,4}$/.test(value) && value.padStart(4,'0') === iso.slice(5).replace('-','');
}
function journalFilingStatus(list, iso) {
  const filed = new Set(), legacy = new Set();
  for (const entry of list) {
    if (!entry.classId) continue;
    if (entry.date === iso) filed.add(entry.classId);
    else if (matchingLegacyJournalDay(entry, iso)) legacy.add(entry.classId);
  }
  return {filed, legacy};
}
function legacyFilingNotice(classes, status) {
  const names = classes.filter(c => status.legacy.has(c._id) && !status.filed.has(c._id)).map(c => esc(c.name));
  return names.length ? '<p style="font-size:12px;color:var(--yellow)">同月同日有舊紀錄，但年份未確認，不算已填：' + names.join('、') + '</p>' : '';
}

window.generateReport = function() {
  const seq = beginReport('reportOutput');
  const startStr = document.getElementById('reportStart').value;
  const endStr   = document.getElementById('reportEnd').value;
  if (startStr && endStr && startStr > endStr) { showToast('起日不能晚於迄日','error'); return; }
  const selectedClasses = [...document.querySelectorAll('#reportClassList input:checked')].map(cb=>cb.value);
  if (!selectedClasses.length) { showToast('請至少選擇一個班級','error'); return; }
  const showAtt = document.getElementById('rptAttendance').checked;
  const showHw  = document.getElementById('rptHomework').checked;
  const showSc  = document.getElementById('rptScores').checked;

  const startDate = startStr;
  const endDate = endStr;

  const filtered = entries.filter(e => {
    if (!selectedClasses.includes(e.classId)) return false;
    return journalInRange(e, startDate, endDate);
  });

  const outEl = document.getElementById('reportOutput');
  if (!filtered.length) {
    outEl.innerHTML = (startDate || endDate ? legacyJournalHint : '') + `<div style="color:var(--muted);padding:20px;text-align:center;">此範圍內無資料（${esc(startDate)}～${esc(endDate)}）</div>`;
    outEl.classList.add('show'); return;
  }

  const byClass = {};
  filtered.forEach(e => {
    if (!byClass[e.classId]) byClass[e.classId]={name:e.className,entries:[]};
    byClass[e.classId].entries.push(e);
  });

  let html='';
  Object.values(byClass).forEach(cls => {
    const es = cls.entries.sort(compareJournalDates);
    const dates = es.map(e=>journalDateLabel(e));
    const allStudents = [...new Set(es.flatMap(e=>e.students||[]))];

    html += `<div style="margin-bottom:24px"><div style="font-size:18px;font-weight:900;color:var(--purple);margin-bottom:14px">🏫 ${esc(cls.name)}</div>`;

    if (showAtt) {
      html += buildAttTable(es, dates, allStudents);
    }
    if (showHw) {
      html += buildHwTable(es, dates, allStudents);
    }
    if (showSc) {
      const scoreEntries = es.filter(e=>allStudents.some(s=>e.scores?.[s]!==''&&e.scores?.[s]!=null));
      if (scoreEntries.length) html += buildScoreTable(scoreEntries, allStudents);
    }
    html += `</div><hr style="border-color:var(--border);margin:20px 0">`;
  });

  if (!commitReport('reportOutput', seq, `<div style="font-family:'Noto Sans TC',sans-serif;padding:20px;color:#000;background:#fff;">${html}</div>`)) return;
  outEl.innerHTML = (startDate || endDate ? legacyJournalHint : '') + html;
  outEl.classList.add('show');
  showToast('✅ 報表已產生');
};

function buildAttTable(es, dates, students) {
  const attBg={present:'rgba(86,204,178,.25)',late:'rgba(255,159,67,.25)',sick:'rgba(86,130,204,.25)',leave:'rgba(192,132,252,.25)',absent:'rgba(255,107,107,.25)'};
  let t=`<div style="margin-bottom:20px"><div style="font-size:14px;font-weight:700;color:var(--teal);margin-bottom:10px">👥 出勤記錄</div><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13px">
    <thead><tr style="background:rgba(255,255,255,.06)">
      <th style="padding:8px 10px;text-align:left;border:1px solid var(--border)">學生</th>
      ${dates.map(d=>`<th style="padding:8px 6px;border:1px solid var(--border);min-width:52px;text-align:center">${d}</th>`).join('')}
      <th style="padding:8px;border:1px solid var(--border);text-align:center">出勤</th>
      <th style="padding:8px;border:1px solid var(--border);text-align:center">缺課</th>
    </tr></thead><tbody>`;
  students.forEach(s => {
    const stList = es.map(e=>normAtt(e.attendance?.[s]));
    const pCount = stList.filter(st=>st==='present').length;
    t += `<tr><td style="padding:8px 10px;border:1px solid var(--border);font-weight:700">${esc(s)}</td>
      ${stList.map(st=>`<td style="padding:6px;border:1px solid var(--border);text-align:center;background:${attBg[st]};font-size:14px">${ATT_EMOJI[st]}</td>`).join('')}
      <td style="padding:8px;border:1px solid var(--border);text-align:center;font-weight:700;color:#56ccb2">${pCount}</td>
      <td style="padding:8px;border:1px solid var(--border);text-align:center;font-weight:700;color:${(es.length-pCount)>0?'#ff6b6b':'var(--muted)'}">${es.length-pCount}</td>
    </tr>`;
  });
  return t+`</tbody></table></div></div>`;
}

function buildHwTable(es, dates, students) {
  let t=`<div style="margin-bottom:20px"><div style="font-size:14px;font-weight:700;color:var(--teal);margin-bottom:10px">📝 作業繳交</div><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13px">
    <thead><tr style="background:rgba(255,255,255,.06)">
      <th style="padding:8px 10px;text-align:left;border:1px solid var(--border)">學生</th>
      ${dates.map(d=>`<th style="padding:8px 6px;border:1px solid var(--border);min-width:52px;text-align:center">${d}</th>`).join('')}
      <th style="padding:8px;border:1px solid var(--border);text-align:center">優良</th>
      <th style="padding:8px;border:1px solid var(--border);text-align:center">異常</th>
    </tr></thead><tbody>`;
  students.forEach(s => {
    const hwList = es.map(e=>journalHomework(e,s));
    const done   = hwList.filter(h=>h==='good').length;
    const miss   = hwList.filter(h=>h!==null && h!=='good').length;
    t += `<tr><td style="padding:8px 10px;border:1px solid var(--border);font-weight:700">${esc(s)}</td>
      ${hwList.map(h=>{
        if (h===null) return `<td style="padding:6px;border:1px solid var(--border);text-align:center">${JOURNAL_LEAVE_NA}</td>`;
        const bg=h==='good'?'rgba(86,204,178,.2)':h==='partial'?'rgba(255,209,102,.2)':'rgba(255,107,107,.2)';
        return `<td style="padding:6px;border:1px solid var(--border);text-align:center;background:${bg};font-size:14px">${HW_EMOJI[h]}</td>`;
      }).join('')}
      <td style="padding:8px;border:1px solid var(--border);text-align:center;font-weight:700;color:#56ccb2">${done}</td>
      <td style="padding:8px;border:1px solid var(--border);text-align:center;font-weight:700;color:${miss>0?'#ff6b6b':'var(--muted)'}">${miss}</td>
    </tr>`;
  });
  return t+`</tbody></table></div></div>`;
}

function buildScoreTable(scoreEntries, students) {
  let t=`<div style="margin-bottom:20px"><div style="font-size:14px;font-weight:700;color:var(--teal);margin-bottom:10px">🏆 考試成績</div><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13px">
    <thead><tr style="background:rgba(255,255,255,.06)">
      <th style="padding:8px 10px;text-align:left;border:1px solid var(--border)">學生</th>
      ${scoreEntries.map(e=>`<th style="padding:8px 6px;border:1px solid var(--border);min-width:70px;text-align:center">${esc(journalDateLabel(e))}<br><span style="font-size:10px;color:var(--muted)">滿分${esc(e.maxScore||100)}</span></th>`).join('')}
      <th style="padding:8px;border:1px solid var(--border);text-align:center">平均%</th>
    </tr></thead><tbody>`;
  students.forEach(s => {
    const pcts = scoreEntries.filter(e=>e.scores?.[s]!==''&&e.scores?.[s]!=null).map(e=>Math.round(e.scores[s]/(e.maxScore||100)*100));
    const avg  = pcts.length ? Math.round(pcts.reduce((a,b)=>a+b,0)/pcts.length) : null;
    const avgColor = avg===null?'var(--muted)':avg>=90?'#56ccb2':avg>=60?'#ffd166':'#ff6b6b';
    t += `<tr><td style="padding:8px 10px;border:1px solid var(--border);font-weight:700">${esc(s)}</td>
      ${scoreEntries.map(e=>{const v=e.scores?.[s];const has=v!==''&&v!=null;const pct=has?Math.round(v/(e.maxScore||100)*100):null;const bg=!has?'':pct>=90?'rgba(86,204,178,.25)':pct>=60?'rgba(255,209,102,.2)':'rgba(255,107,107,.25)';const tc=!has?'var(--muted)':pct>=90?'#56ccb2':pct>=60?'#ffd166':'#ff6b6b';return `<td style="padding:8px 6px;border:1px solid var(--border);text-align:center;background:${bg};color:${tc};font-weight:700">${has?`${esc(v)}<br><span style="font-size:10px">${pct}%</span>`:'—'}</td>`;}).join('')}
      <td style="padding:8px;border:1px solid var(--border);text-align:center;font-weight:900;font-size:15px;color:${avgColor}">${avg!==null?avg+'%':'—'}</td>
    </tr>`;
  });
  return t+`</tbody></table></div></div>`;
}

window.generateStudentReport = function() {
  const seq = beginReport('studentReportOutput');
  const name = document.getElementById('studentSearchInput').value.trim();
  if (!name) { showToast('請輸入學生姓名','error'); return; }
  const startDate = document.getElementById('studentReportStart').value;
  const endDate = document.getElementById('studentReportEnd').value;
  if (startDate && endDate && startDate > endDate) { showToast('起日不能晚於迄日','error'); return; }

  const studentEntries = entries.filter(e => {
    if (!(e.students||[]).includes(name)) return false;
    return journalInRange(e, startDate, endDate);
  }).sort(compareJournalDates);

  const outEl = document.getElementById('studentReportOutput');
  if (!studentEntries.length) { outEl.innerHTML=(startDate || endDate ? legacyJournalHint : '') + `<div style="color:var(--muted);padding:20px;text-align:center">找不到「${esc(name)}」的任何記錄</div>`; outEl.classList.add('show'); return; }

  const byClass={};
  studentEntries.forEach(e=>{const k=e.className||'未知';if(!byClass[k])byClass[k]=[];byClass[k].push(e);});
  const totalPresent = studentEntries.filter(e=>normAtt(e.attendance?.[name])==='present').length;
  const totalAbsent  = studentEntries.length-totalPresent;
  const applicableHwDays = studentEntries.filter(e=>journalParticipationApplies(e.attendance,name));
  const totalHwDone = applicableHwDays.filter(e=>journalHomework(e,name)==='good').length;
  const scoreList    = studentEntries.flatMap(e=>getStudentScores(e,name).filter(s=>s.mode!=='grade'));
  const avgPct       = scoreList.length ? Math.round(scoreList.reduce((a,s)=>a+parseFloat(s.score)/s.max*100,0)/scoreList.length) : null;
  const avgColor     = avgPct===null?'var(--muted)':avgPct>=90?'var(--teal)':avgPct>=60?'var(--yellow)':'var(--red)';
  const ratingList   = studentEntries.filter(e=>journalRating(e,name)>0);
  const avgRating    = ratingList.length ? (ratingList.reduce((a,e)=>a+(e.classRating[name]||0),0)/ratingList.length).toFixed(1) : null;

  let html=`<div style="background:rgba(192,132,252,.08);border:1px solid rgba(192,132,252,.25);border-radius:14px;padding:18px;margin-bottom:18px">
    <div style="font-size:22px;font-weight:900;color:var(--purple);margin-bottom:6px">👤 ${esc(name)}</div>
    <div style="font-size:13px;color:var(--muted);margin-bottom:16px">共 ${studentEntries.length} 筆記錄　跨 ${Object.keys(byClass).length} 個班級${startDate||endDate?`　${startDate||'不限起日'}～${endDate||'不限迄日'}`:'（全部時間）'}</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px">
      <div style="background:rgba(255,255,255,.05);border-radius:12px;padding:14px;text-align:center"><div style="font-size:26px;font-weight:900;color:var(--teal)">${totalPresent}</div><div style="font-size:12px;color:var(--muted)">出勤次數</div></div>
      <div style="background:rgba(255,255,255,.05);border-radius:12px;padding:14px;text-align:center"><div style="font-size:26px;font-weight:900;color:${totalAbsent>0?'var(--red)':'var(--muted)'}">${totalAbsent}</div><div style="font-size:12px;color:var(--muted)">缺課次數</div></div>
      <div style="background:rgba(255,255,255,.05);border-radius:12px;padding:14px;text-align:center"><div style="font-size:26px;font-weight:900;color:${totalHwDone<applicableHwDays.length?'var(--yellow)':'var(--teal)'}">${applicableHwDays.length ? `${totalHwDone}/${applicableHwDays.length}` : '不適用'}</div><div style="font-size:12px;color:var(--muted)">作業繳交</div></div>
      <div style="background:rgba(255,255,255,.05);border-radius:12px;padding:14px;text-align:center"><div style="font-size:26px;font-weight:900;color:${avgColor}">${avgPct!==null?avgPct+'%':'—'}</div><div style="font-size:12px;color:var(--muted)">平均成績%</div></div>
      ${avgRating?`<div style="background:rgba(255,255,255,.05);border-radius:12px;padding:14px;text-align:center"><div style="font-size:26px;font-weight:900;color:var(--yellow)">⭐${avgRating}</div><div style="font-size:12px;color:var(--muted)">平均上課評分</div></div>`:''}
    </div>
  </div>`;

  Object.entries(byClass).forEach(([cls,es])=>{
    html+=`<div style="background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:16px;margin-bottom:14px">
      <div style="font-size:15px;font-weight:900;color:var(--purple);margin-bottom:12px">🏫 ${cls}</div>
      <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13px">
        <thead><tr style="background:rgba(255,255,255,.05)">
          <th style="padding:8px 10px;text-align:left;border:1px solid var(--border)">日期</th>
          <th style="padding:8px;border:1px solid var(--border);text-align:center">出勤</th>
          <th style="padding:8px;border:1px solid var(--border);text-align:center">作業</th>
          <th style="padding:8px;border:1px solid var(--border);text-align:center">成績</th>
          <th style="padding:8px;border:1px solid var(--border);text-align:center">上課評分</th>
          <th style="padding:8px;border:1px solid var(--border);text-align:left">進度</th>
          <th style="padding:8px;border:1px solid var(--border);text-align:left">作業</th>
        </tr></thead><tbody>`;
    es.forEach(e=>{
      const st     = normAtt(e.attendance?.[name]);
      const hw     = journalHomework(e,name);
      const hwBg   = hw===null?'transparent':hw==='good'?'rgba(86,204,178,.15)':hw==='partial'?'rgba(255,209,102,.15)':'rgba(255,107,107,.15)';
      const rating = journalRating(e,name);
      const rColor = rating?RATING_COLORS[rating]:'var(--muted)';
      html+=`<tr>
        <td style="padding:8px 10px;border:1px solid var(--border);font-weight:700;white-space:nowrap">${esc(journalDateLabel(e))} 星期${esc(e.weekday||'')}</td>
        <td style="padding:8px;border:1px solid var(--border);text-align:center;background:${ATT_BG[st]}">${ATT_EMOJI[st]} <span style="font-size:11px">${ATT_LABELS[st]}</span></td>
        <td style="padding:8px;border:1px solid var(--border);text-align:center;background:${hwBg}">${hw===null?JOURNAL_LEAVE_NA:`${HW_EMOJI[hw]} <span style="font-size:11px">${HW_LABELS[hw]}</span>`}</td>
        <td style="padding:8px;border:1px solid var(--border);text-align:center;line-height:1.6">${renderScoreCell(e,name)}</td>
        <td style="padding:8px;border:1px solid var(--border);text-align:center;font-weight:700;color:${rColor}">${rating===null?JOURNAL_LEAVE_NA:rating?`${'⭐'.repeat(rating)} ${rating}分`:'—'}</td>
        <td style="padding:8px;border:1px solid var(--border);font-size:12px;color:var(--muted)">${esc(e.todayProgress||'—')}</td>
        <td style="padding:8px;border:1px solid var(--border);font-size:12px;color:var(--muted)">${esc(e.todayHomework||'—')}</td>
      </tr>`;
    });
    html+=`</tbody></table></div></div>`;
  });

  if (!commitReport('studentReportOutput', seq, `<div style="font-family:'Noto Sans TC',sans-serif;padding:20px;color:#000;background:#fff"><h2>百宏文教機構 · 學生個人報表</h2><h3>${esc(name)}</h3><div style="font-size:12px;margin-bottom:16px">產生時間：${new Date().toLocaleString('zh-TW')}</div>${html}</div>`)) return;
  outEl.innerHTML=(startDate || endDate ? legacyJournalHint : '') + html;
  outEl.classList.add('show');
  showToast(`✅ 找到 ${name} 的 ${studentEntries.length} 筆記錄`);
};

window.printReport = function(outputId='reportOutput') {
  printReportSnapshot(outputId, 'printArea');
};

// ── ADMIN ──

function adminJournalState() {
  if (adminJournalHistory?.user !== currentUser) {
    adminJournalHistory = {user:currentUser, from:'', through:'', full:false, result:'idle', busy:null, todayLegacy:[], legacyOK:false};
  }
  return adminJournalHistory;
}

function journalDayKeys(iso) {
  const [m,d] = iso.slice(5).split('-');
  return [...new Set([iso,m+'/'+d,Number(m)+'/'+d,m+'/'+Number(d),Number(m)+'/'+Number(d),m+d,Number(m)+d])];
}
function journalWindowStart(iso) {
  const d = new Date(iso+'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - ADMIN_JOURNAL_WINDOW_DAYS + 1);
  return d.toISOString().slice(0,10);
}
function journalRecords(snapshot) {
  return snapshot.docs.map(d=>({...d.data(),_id:d.id}));
}
function renderAdminJournalScope() {
  const host = document.getElementById('adminJournalScope');
  const label = document.getElementById('adminJournalScopeText');
  const button = document.getElementById('loadFullJournalHistory');
  if (!host || !label || !button) return;
  const state = adminJournalState();
  const visible = ['overview','entries','stats','student','alerts','classreport'].some(t=>{
    const tab=document.getElementById('admin-tab-'+t);
    return tab && tab.style.display!=='none';
  });
  host.hidden = !visible;
  button.disabled = Boolean(state.busy) || state.full;
  button.textContent = state.busy ? '讀取中…' : state.full ? '已載入完整歷史' : '載入完整歷史（含舊日誌）';
  label.textContent = state.result==='error' ? '日誌讀取失敗，請重試；目前不能確認筆數。'
    : state.result!=='ready' ? '正在讀取日誌…'
    : state.full ? '顯示完整歷史（含年份未記錄的舊日誌）。'
    : '已載入 '+state.from+' 至 '+state.through+' 的日誌。較早或年份未記錄的日誌尚未載入。';
}
async function loadAdminJournalEntries(full=false, refresh=false) {
  const state=adminJournalState();
  if (!state.user?.isAdmin) return false;
  while(state.busy) await state.busy;
  if (state.user!==currentUser || state!==adminJournalHistory) return false;
  if (!refresh && state.result==='ready' && (!full || state.full)) return true;
  const wantFull=full || state.full;
  const through=journalTaipeiDate(), from=journalWindowStart(through);
  const root=collection(db,'entries');
  const task=(async()=>{
    try {
      const base=wantFull ? root : query(root,where('date','>=',from),where('date','<=',through));
      const [main,todayLegacy]=await Promise.all([
        getDocsFromServer(base),
        wantFull ? Promise.resolve(null) : getDocsFromServer(query(root,where('date','in',journalDayKeys(through).slice(1)))).catch(e=>{console.warn('日誌舊日期查詢失敗',e); return null;})
      ]);
      if (state.user!==currentUser || state!==adminJournalHistory) return false;
      allEntries=journalRecords(main).sort((a,b)=>(b.savedAt||0)-(a.savedAt||0));
      state.full=wantFull; state.from=from; state.through=through;
      state.todayLegacy=todayLegacy?journalRecords(todayLegacy):[];
      state.legacyOK=wantFull||Boolean(todayLegacy);
      state.result='ready';
      return true;
    } catch (e) {
      if (state===adminJournalHistory) {
        console.warn('主管日誌查詢失敗',e);
        if (!full || state.result!=='ready') state.result='error';
      }
      return false;
    }
  })();
  state.busy=task;
  renderAdminJournalScope();
  try {return await task;}
  finally {if(state.busy===task){state.busy=null;if(state===adminJournalHistory)renderAdminJournalScope();}}
}
async function adminJournalForReport(from,to) {
  const state=adminJournalState();
  if (state.result==='ready' && (state.full || (from&&to&&from>=state.from&&to<=state.through))) return allEntries;
  if (!from || !to) return await loadAdminJournalEntries(true) ? allEntries : null;
  const user=currentUser;
  try {
    const snap=await getDocsFromServer(query(collection(db,'entries'),where('date','>=',from),where('date','<=',to)));
    return user===currentUser ? journalRecords(snap) : null;
  } catch (e) {console.warn('日誌區間讀取失敗',e);return null;}
}
window.loadFullJournalHistory = async function() {
  const user=currentUser;
  if (!user?.isAdmin) return;
  if (!await loadAdminJournalEntries(true)) {
    if (user===currentUser) showToast('讀不到完整歷史，已保留原本的顯示範圍。請重試。','error');
    return;
  }
  if (user!==currentUser) return;
  adminRenderOverview(); adminPopulateFilters(); adminRenderEntries(); adminRenderStats(); renderAdminStudentPick();
  if (document.getElementById('admin-tab-alerts').style.display==='block') populateAlertFilters();
  if (document.getElementById('admin-tab-classreport').style.display==='block') populateClassReportSelect();
};

function selectAdminPage(name) {
  const tabs = [...document.querySelectorAll('#adminPage .admin-nav .tab')];
  const selected = tabs.find(tab => tab.getAttribute('aria-controls') === 'admin-tab-' + name);
  if (!selected) return;
  for (const tab of tabs) {
    const active = tab === selected;
    document.getElementById(tab.getAttribute('aria-controls')).style.display = active ? 'block' : 'none';
    tab.classList.toggle('active', active);
    if (active) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  // The existing stop-class form is mounted in just one visible panel.
  const closureCard=document.getElementById('closureManagementCard');
  const closureSlot=document.getElementById(name==='closures'?'directClosureSlot':'scheduleClosureSlot');
  if(closureCard && closureSlot && closureCard.parentElement!==closureSlot)closureSlot.append(closureCard);
  if(name!=='filing')filingRangeTicket++;
  return selected;
}

window.adminSwitchTab = function(name, el, contactSection) {
  const selected = selectAdminPage(name);
  if (!selected) return;
  if (selected !== el) selected.focus();
  renderAdminJournalScope();
  if (name==='entries') {
    const user=currentUser;
    loadAdminJournalEntries().then(()=>{if(user===currentUser){adminPopulateFilters();adminRenderEntries();}});
  }
  if (name==='stats')   { adminRenderStats(); showMonthlyReview(); }
  if (name==='accounts') { renderTeachers(); renderBackupAdmins(); }
  if (name==='student') renderAdminStudentPick();
  if (name==='filing') {
    if(!document.getElementById('filingFrom').value)window.setFilingRange(7);
    else window.checkFilingRange();
  }
  if (name==='closures') window.renderClosureAdmin();
  if (name==='schedule') { renderScheduleEditor(); renderExportPanel(); renderClosureAdmin().then(renderScheduleStatusBanner); }
  if (name==='accounts') renderResetPanel().catch(e => console.error('renderResetPanel:', e));
  if (name==='alerts') populateAlertFilters();
  if (name==='classreport') populateClassReportSelect();
  if (name==='promote') renderPromoteTab();
  if (name==='tasks')   showAdminAssignments();
  if (name==='contacts') renderAdminContacts(contactSection);
  if (name==='duty') renderDutyTab(true);
  if (name==='homework') renderHomeworkAdmin();
  if (name==='quiz') showAdminQuiz();
  if (name==='overview') showAdminTodo();
  if (name==='rules') showWorkRules(true);
};

async function adminLoadAll() {
  const adminUser=currentUser;
  dutyOverviewState='loading';
  let dutyLoadOK=true;
  const redrawDuty=()=>{if(currentUser===adminUser&&document.getElementById('admin-tab-duty').style.display==='block')renderDutyTab(true);};
  redrawDuty();
  showLoading('載入資料...');
  const entriesOK=await loadAdminJournalEntries(false,true);
  if(currentUser!==adminUser)return;
  if(!entriesOK)dutyLoadOK=false;
  try { const s=await getDocs(collection(db,'teachers')); teachers=s.docs.map(d=>({_id:d.id,...d.data()})); } catch(e) { console.error(e); teachers=[]; }
  // 提醒邏輯需要班級成員資料（共同授課／職務代理）
  try { const s=await getDocs(collection(db,'classes')); allClasses=s.docs.map(d=>({_id:d.id,...d.data()})).sort((a,b)=>(a.name||'').localeCompare(b.name||'')); } catch(e) { console.error(e); dutyLoadOK=false; }
  if (document.getElementById('admin-tab-homework').style.display === 'block') renderHomeworkAdmin();
  const [scheduleOK,closuresOK]=await Promise.all([loadSchedule(),loadClosures()]);
  if(currentUser===adminUser){
    dutyOverviewState=dutyLoadOK&&scheduleOK&&closuresOK?'ready':'error';
    redrawDuty();
    if(document.getElementById('admin-tab-quiz').style.display==='block')showAdminQuiz();
  }
  // 電訪「需主管關注」未處理數（只撈旗標紀錄，很少）
  try {
    const fl = await getDocs(query(collection(db,'contacts'), where('flag','==',true)));
    const n = fl.docs.filter(d => !d.data().flagResolvedAt).length;
    const el = document.getElementById('ctFlagBadge');
    if (el) { el.textContent = n ? `🚩 ${n}` : ''; el.style.display = n ? 'inline-block' : 'none'; }
  } catch(e) { console.error('flag badge:', e); }
  hideLoading();
  adminRenderOverview(); adminPopulateFilters(); renderAdminStudentPick();
  if (document.getElementById('admin-tab-entries').style.display==='block') adminRenderEntries();
  if (document.getElementById('admin-tab-stats').style.display==='block') adminRenderStats();
  if (currentUser===adminUser && document.getElementById('admin-tab-overview').style.display!=='none') showAdminTodo();
  // Pre-fill check date with today
  const todayISO = journalTaipeiDate();
  const checkDateEl = document.getElementById('checkDate');
  if (checkDateEl) checkDateEl.value = todayISO;
  if(currentUser===adminUser&&document.getElementById('admin-tab-filing').style.display==='block')window.checkFilingRange();
  if(currentUser===adminUser&&document.getElementById('admin-tab-closures').style.display==='block')window.renderClosureAdmin();
  return entriesOK;
}
window.adminRefresh = function() { adminLoadAll().then(ok=>showToast(ok?'🔄 已更新':'日誌沒有更新成功，請重試。',ok?'success':'error')); };

// ── 主管待辦清單（總覽最上方）──
// 停課申請、電訪「需主管關注」、缺繳作業、抽查照片、本期電訪未完成；各區即時讀取，讀不到就標示失敗。
function setFlagBadge(n) {
  const el = document.getElementById('ctFlagBadge');
  if (el) { el.textContent = n ? `🚩 ${n}` : ''; el.style.display = n ? 'inline-block' : 'none'; }
}
function adminGoTab(name) {
  // The overview shortcut is for missing reports, not the last visited subpage.
  adminSwitchTab(name, null, name === 'contacts' ? 'missing' : undefined);
}
async function contactsTodoData() {
  // contacts.js 是另一支模組，剛登入時可能還沒載完
  for (let i = 0; i < 30 && typeof window.ctTodoData !== 'function'; i++) await new Promise(r => setTimeout(r, 100));
  return window.ctTodoData();
}
// 某位老師那天要上的班，以及已經設好的代課老師
function leaveClassesOn(teacherId, date) {
  const days = effectiveClassDays(resolveScheduleSet(date)), weekday = journalWeekday(date);
  return allClasses.filter(c => !c.archived && c.teacherId === teacherId && (days[c._id]||[]).includes(weekday)).map(c => ({
    id:c._id, name:c.name||c._id,
    sub:(c.members||[]).filter(m => m.type==='sub' && m.to && (!m.from || m.from<=date) && date<=m.to).map(m => m.teacherName).join('、')
  }));
}
// 帶出代課設定，日期和代理人先填好，由主任確認後按加入
function openLeaveSub(classId, item) {
  adminGoTab('promote');
  openMemberPanel(classId);
  const teacher=document.getElementById('memberTeacherSel'), type=document.getElementById('memberTypeSel');
  if(!teacher||!type)return;
  type.value='sub';toggleMemberDates();
  document.getElementById('memberFrom').value=item.date;document.getElementById('memberTo').value=item.date;
  const match=[...teacher.options].find(o=>o.dataset.name===item.deputy);
  if(match)teacher.value=match.value;
  showToast(item.deputy&&!match?'請選擇代課老師；名單裡沒有「'+item.deputy+'」。':'已帶入日期，請確認代課老師後按「加入」。');
}
// 交辦待辦：逾期、延期申請、待驗收、今天到期；含文字交辦、作業抽查與定期工作
async function assignmentTodoData(today, nameOf) {
  const [texts, tasks, subs] = await Promise.all([
    getDocsFromServer(query(collection(db,'learningAssignments'), where('status','in',['assigned','returned','submitted']))),
    getDocsFromServer(collection(db,'tasks')), getDocsFromServer(collection(db,'taskSubs'))
  ]);
  const out = [];
  for (const d of texts.docs) {
    const x = d.data(), base = { title:x.title||'', who:x.teacherName||nameOf(x.teacherId), kind:x.kind==='other'?'other':'learning' };
    if (x.extension==='asked' && x.status!=='submitted') out.push({ ...base, state:'extension', due:x.dueDate, detail:'申請延到 '+x.progress?.expected });
    else if (assignmentOverdue(x,today)) out.push({ ...base, state:'overdue', due:x.dueDate });
    else if (x.status==='submitted') out.push({ ...base, state:'review', due:x.dueDate||'' });
    else if (x.dueDate===today) out.push({ ...base, state:'today', due:x.dueDate });
  }
  const allSubs = subs.docs.map(d => d.data());
  for (const d of tasks.docs) {
    const t = { ...d.data(), _id:d.id };
    if (t.status==='closed') continue;
    const own = allSubs.filter(s => s.taskId===d.id);
    if (isTextTask(t)) {
      if (isRoutine(t)) for (const id of t.assignees||[]) for (const x of openRoutinePeriods(t,own,id)) {
        const due = periodDueDate(t,x.period);
        if (x.late || due===today) out.push({ title:t.title||'', who:id===DIRECTOR?'主任':nameOf(id), kind:'routine', state:x.late?'overdue':'today', due, detail:periodLabel(x.period) });
      }
      continue;
    }
    const due = effectiveDueDate(t);
    const periods = isMonthlyTask(t) ? [...new Set([...overduePeriods(t,own), ...(due===today?[taskPeriod(t)]:[])])] : due && due<=today ? [''] : [];
    for (const p of periods) {
      const pending = pendingHomeworkTargets(t,own,taskTargets(t),p), on = p ? monthlyDueDate(t,p) : due;
      if (pending.length) out.push({ title:t.title||'', who:[...new Set(pending.map(x => (x.teacherName||nameOf(x.teacherId))+(x.className?'·'+x.className:'')))].join('、'),
        kind:'homework', state:on<today?'overdue':'today', due:on, detail:p?periodLabel(p):'' });
    }
  }
  const rank = { overdue:0, extension:1, review:2, today:3 };
  return out.sort((a,b) => rank[a.state]-rank[b.state] || a.due.localeCompare(b.due));
}
function showAdminTodo() {
  const user = currentUser, root = document.getElementById('adminTodo');
  if (!user?.isAdmin || !root) return;
  const today = journalTaipeiDate();
  const nameOfT = id => teachers.find(t => t.userId === id)?.name || id || '';
  let flagCount = 0;
  void renderStaffLeave(document.getElementById('adminStaffLeave'), { db, today, days:14, active: () => currentUser === user, classesOn:leaveClassesOn, openSub:openLeaveSub });
  renderAdminTodo(root, {
    today, active: () => currentUser === user,
    sources: {
      closures: async () => {
        if (!(await loadClosures(true))) throw Error('closures');
        return closures.filter(c => c.status === 'pending')
          .sort((a,b) => (a.date||'').localeCompare(b.date||''))
          .map(c => ({ id:c._id, range:closureRangeText(c), scope:closureScopeText(c), reason:c.reason||'', by:c.createdByName||'' }));
      },
      flags: async () => {
        const list = (await contactsTodoData()).flags;
        flagCount = list.length; setFlagBadge(flagCount);
        return list;
      },
      contacts: async () => (await contactsTodoData()).contacts,
      assign: () => assignmentTodoData(today, nameOfT),
      homework: async () => {
        const snap = await getDocsFromServer(query(collection(db,'homeworkFollowups'), where('status','==','pending')));
        return snap.docs.map(d => ({ id:d.id, ...d.data() }))
          .filter(x => x.status === 'pending' && typeof x.classId === 'string' && typeof x.student === 'string' && validJournalISO(x.date))
          .map(x => {
            const cls = allClasses.find(c => c._id === x.classId);
            const teacher = cls && !cls.archived ? teachers.find(t=>t.userId===cls.teacherId) : null;
            return { id:x.id, classId:x.classId, student:x.student, date:x.date, reminderTeacherId:teacher?.userId||'',
              remindedAt:cls?.homeworkReminder?.teacherId===teacher?.userId?homeworkStamp(cls?.homeworkReminder?.at):0,
              className: cls ? (cls.name || x.classId) + (cls.archived ? '（已封存）' : '') : '未能辨識的班級',
              teacher: cls ? nameOfT(cls.teacherId) : '', detail: x.action === 'test' ? '留班寫考卷' : '留班罰寫' };
          });
      },
      tasks: async () => {
        const [subs, tasks] = await Promise.all([
          getDocs(query(collection(db,'taskSubs'), where('status','==','submitted'))),
          getDocs(collection(db,'tasks'))
        ]);
        const titles = new Map(tasks.docs.filter(d => !isTextTask(d.data()) && !isStudentTask(d.data())).map(d => [d.id, d.data().title || '']));
        return subs.docs.map(d => d.data()).filter(s => titles.has(s.taskId))
          .sort((a,b) => (a.updatedAt||0) - (b.updatedAt||0))
          .map(s => ({ title: titles.get(s.taskId) || s.taskTitle || '', className: s.className || '', student: s.studentName || '',
            teacher: nameOfT(s.teacherId) || s.teacherName || '', photos: (s.photos||[]).length }));
      }
    },
    actions: {
      remindHomework: (id, classes, alive) => remindHomeworkTeacher(user,id,classes,alive),
      reviewClosure: (id, status) => window.reviewClosure(id, status),
      resolveFlag: async id => {
        await updateDoc(doc(db,'contacts',id), { flagResolvedAt:Date.now(), flagResolvedBy:user.id });
        flagCount = Math.max(0, flagCount - 1); setFlagBadge(flagCount);
      },
      go: key => {
        if (key === 'flags') { window.ctGoFlagged(); return; }
        if(key==='tasks')document.getElementById('adminAssignmentType').value='homework';
        adminGoTab({ closures:'closures', homework:'homework', tasks:'tasks', contacts:'contacts' }[key]);
      },
      openAssignment: kind => {
        document.getElementById('adminAssignmentType').value=kind;
        adminGoTab('tasks');
      }
    }
  });
}

function adminRenderOverview() {
  const {absent, leave, sick, missing} = journalStatusTotals(allEntries);
  document.getElementById('summaryGrid').innerHTML=`
    <div class="summary-card"><div class="summary-num" style="color:var(--teal)">${allEntries.length}</div><div class="summary-lbl">日誌總數</div></div>
    <div class="summary-card"><div class="summary-num" style="color:var(--purple)">${teachers.length}</div><div class="summary-lbl">老師</div></div>
    <div class="summary-card"><div class="summary-num" style="color:var(--purple)">${allClasses.filter(c=>!c.archived).length}</div><div class="summary-lbl">班級</div></div>
    <div class="summary-card"><div class="summary-num" style="color:var(--red)">${absent}</div><div class="summary-lbl">缺席（曠課）</div></div>
    <div class="summary-card"><div class="summary-num" style="color:var(--yellow)">${missing}</div><div class="summary-lbl">未繳作業</div></div>
    <div class="summary-card"><div class="summary-num" style="color:var(--purple)">${leave+sick}</div><div class="summary-lbl">請假（事假／病假）</div></div>`;
  if(adminJournalState().result!=='ready') {
    for(const card of [0,3,4,5])document.querySelectorAll('#summaryGrid .summary-num')[card].textContent='—';
  }
  document.getElementById('recentList').innerHTML = adminJournalState().result!=='ready' ? '<p>日誌尚未確認，請重試。</p>' : allEntries.slice(0,8).map((e,i)=>adminEntryCard(e,'r'+i)).join('') || '<div class="empty"><div class="empty-icon">📭</div><div>尚無日誌</div></div>';
  // Show today's schedule status in overview
  renderScheduleStatusBanner();
}

function adminPopulateFilters() {
  const names   = [...new Set(allEntries.map(e=>e.teacherName))].sort();
  const classes = [...new Set(allEntries.map(e=>e.className).filter(Boolean))].sort();
  const dates   = [...new Set(allEntries.map(e=>e.date))].sort().reverse();
  document.getElementById('filterTeacher').innerHTML = '<option value="">所有老師</option>'+names.map(n=>`<option>${esc(n)}</option>`).join('');
  document.getElementById('filterClass').innerHTML   = '<option value="">所有班級</option>'+classes.map(c=>`<option>${esc(c)}</option>`).join('');
  document.getElementById('filterDate').innerHTML    = '<option value="">所有日期</option>'+dates.map(d=>`<option>${esc(d)}</option>`).join('');
}

async function populateClassReportSelect() {
  const sel = document.getElementById('classReportSelect');
  if (!sel) return;
  const user=currentUser;
  const previous=sel.value;
  let classList=allClasses;
  if (!classList.length) {
    try {
      const snap=await getDocs(collection(db,'classes'));
      classList=snap.docs.map(d=>({_id:d.id,...d.data()}));
    } catch(e) { console.error(e); }
  }
  if (user!==currentUser) return;
  const teacherName=id=>teachers.find(t=>t.userId===id)?.name || '';
  const options=new Map();
  for (const c of classList) {
    options.set('id:'+c._id,{name:c.name||c._id,teacher:teacherName(c.teacherId),archived:!!c.archived});
  }
  for (const e of allEntries) {
    const key=journalClassReportKey(e);
    if(key && !options.has(key))
      options.set(key,{name:e.className||e.classId,teacher:teacherName(e.teacherId)||e.teacherName||'',legacy:!e.classId});
  }
  const rows=[...options].map(([key,x])=>({key,...x, label:x.name+
    (x.teacher?'（'+x.teacher+'）':'')+(x.archived?'（已封存）':'')+(x.legacy?'（舊紀錄未標班級）':'')}));
  const counts=new Map();
  for(const x of rows)counts.set(x.label,(counts.get(x.label)||0)+1);
  rows.sort((a,b)=>a.label.localeCompare(b.label,'zh-Hant') || a.key.localeCompare(b.key));
  sel.innerHTML='<option value="">-- 請選擇班級 --</option>'+rows.map(x=>
    `<option value="${esc(x.key)}" data-name="${esc(x.name)}">${esc(x.label+(counts.get(x.label)>1?' · '+x.key.slice(3):''))}</option>`).join('');
  if(options.has(previous))sel.value=previous;
}

window.adminRenderEntries = function() {
  const teacher = document.getElementById('filterTeacher').value;
  const cls     = document.getElementById('filterClass').value;
  const date    = document.getElementById('filterDate').value;
  if(adminJournalState().result!=='ready') {
    document.getElementById('entriesList').textContent='日誌尚未確認，請重試。';return;
  }
  let filtered  = allEntries;
  if (teacher) filtered=filtered.filter(e=>e.teacherName===teacher);
  if (cls)     filtered=filtered.filter(e=>e.className===cls);
  if (date)    filtered=filtered.filter(e=>e.date===date);
  document.getElementById('entriesList').innerHTML = filtered.length ? filtered.map((e,i)=>adminEntryCard(e,'e'+i)).join('') : '<div class="empty"><div class="empty-icon">🔍</div><div>沒有符合的日誌</div></div>';
};

function adminEntryCard(e, prefix) {
  const sts    = e.students||[];
  const status = journalStatusTotals([e]);
  const entryExams = e.exams?.length ? e.exams : (Object.keys(e.scores||{}).some(k=>e.scores[k]!==''&&e.scores[k]!=null) ? [{id:0,range:'',mode:'score',maxScore:e.maxScore||100,scores:e.scores||{}}] : []);
  const hasSc  = entryExams.some(ex=>sts.some(s=>ex.scores?.[s]!==''&&ex.scores?.[s]!=null));
  return `<div class="entry-card">
    <div class="entry-header" ${journalAction('click','adminToggle',prefix)}>
      <div><span class="entry-date">${esc(journalDateLabel(e))}</span><span class="entry-teacher">${esc(e.teacherName||'')}</span><span style="font-size:12px;color:var(--purple);margin-left:6px">${esc(e.className||'')}</span></div>
      <div class="entry-badges">
        ${status.absent?`<span class="ebadge ebadge-red">曠課 ${status.absent}</span>`:''}
        ${status.late?`<span class="ebadge ebadge-orange">遲到 ${status.late}</span>`:''}
        ${status.leave?`<span class="ebadge">事假 ${status.leave}</span>`:''}
        ${status.sick?`<span class="ebadge">病假 ${status.sick}</span>`:''}
        ${status.missing?`<span class="ebadge ebadge-yellow">未繳 ${status.missing}</span>`:''}
        ${status.partial?`<span class="ebadge ebadge-yellow">作業部分未完成 ${status.partial}</span>`:''}
        <span class="chevron" id="chev-${esc(prefix)}">▼</span>
      </div>
    </div>
    <div class="entry-body" id="body-${esc(prefix)}">
      <div class="detail-row"><div class="detail-label">出勤</div><div class="detail-value">${sts.map(s=>`<span class="tag ${ATT_TAG[normAtt(e.attendance?.[s])]}">${esc(s)}：${ATT_LABELS[normAtt(e.attendance?.[s])]}</span>`).join('')}</div></div>
      <div class="detail-row"><div class="detail-label">作業</div><div class="detail-value">${sts.map(s=>renderJournalHomeworkTag(e,s)).join('')}</div></div>
      ${hasSc?renderExamRows(entryExams,sts):''}
      ${e.todayProgress?`<div class="detail-row"><div class="detail-label">進度</div><div class="detail-value">${esc(e.todayProgress)}</div></div>`:''}
      ${e.todayHomework?`<div class="detail-row"><div class="detail-label">作業</div><div class="detail-value">${esc(e.todayHomework)}</div></div>`:''}
      ${e.nextExam?`<div class="detail-row"><div class="detail-label">考試</div><div class="detail-value" style="color:var(--red);font-weight:700">${esc(e.nextExam)}</div></div>`:''}
      ${e.notes?`<div class="detail-row"><div class="detail-label">備註</div><div class="detail-value" style="color:var(--muted)">${esc(e.notes)}</div></div>`:''}
      <div style="margin-top:10px">
        <button class="btn btn-ghost btn-sm" ${journalAction('click','openAdminEditModal',e._id)}>✏️ 編輯此日誌</button>
      </div>
    </div>
  </div>`;
}
window.adminToggle = function(p) {
  document.getElementById('body-'+p).classList.toggle('open');
  document.getElementById('chev-'+p).classList.toggle('open');
};

// ── 每月考核彙整（老師統計頁）──
function showMonthlyReview() {
  const user=currentUser, root=document.getElementById('adminMonthlyReview');
  if(!user?.isAdmin||!root)return;
  const active=()=>currentUser===user&&document.getElementById('admin-tab-stats').style.display==='block';
  const staff=teachers.filter(t=>t.userId&&t.userId!=='admin').sort((a,b)=>(a.name||'').localeCompare(b.name||'','zh-Hant'));
  renderMonthlyReview(root,{ today:journalTaipeiDate(), teachers:staff, active, load:loadMonthlyReview, streaks:loadAllStreaks,
    print:nodes=>{
      const area=document.getElementById('printArea');
      area.replaceChildren(...nodes.map(n=>n.cloneNode(true)));area.style.display='block';window.print();
      setTimeout(()=>{area.style.display='none';area.replaceChildren();},1000);
    }});
}
async function loadAllStreaks(alive) {
  const items=[];let failures=0;
  await forDashboardReads(allClasses.filter(c=>!c.archived&&!quizExemption(c)),alive,async cls=>{
    try{
      const headers=(await getDocsFromServer(collection(db,'classes',cls._id,'weeklyQuizzes'))).docs;
      const teacher=teachers.find(t=>t.userId===cls.teacherId)?.name||'';
      items.push(...(await streaksOf(cls,headers,journalTaipeiDate(),alive)).map(x=>({...x,teacher})));
    }catch{failures++;}
  });
  return {items:items.sort((a,b)=>b.count-a.count||a.className.localeCompare(b.className,'zh-Hant')),failures};
}
async function loadMonthlyReview(month,alive) {
  const today=journalTaipeiDate(), {from,to,partial}=reviewRange(month,today), days=daysOf(from,to);
  const classes=allClasses.filter(c=>!c.archived||taipeiOf(c.archivedAt)>from);
  const safe=async fn=>{try{return await fn();}catch(e){console.error('monthly review:',e);return null;}};
  const closureRows=await safe(async()=>(await getDocsFromServer(collection(db,'closures'))).docs.map(d=>d.data()));
  const dayClasses=new Map(days.map(d=>[d,effectiveClassDays(resolveScheduleSet(d))]));
  const open=(id,day)=>(dayClasses.get(day)?.[id]||[]).includes(journalWeekday(day))&&!filingClosure(closureRows,id,day)
    &&!classes.some(c=>c._id===id&&c.archived&&taipeiOf(c.archivedAt)<=day);
  const ready=dutyOverviewState==='ready'&&closureRows!==null;
  const journals=()=>safe(async()=>{
    if(!ready)throw Error('schedule');
    const snap=await getDocsFromServer(query(collection(db,'entries'),where('date','>=',from),where('date','<=',to)));
    return journalFacts(classes,days,new Set(snap.docs.map(d=>d.data()).map(e=>e.classId+'|'+e.date)),open);
  });
  const quizzes=()=>safe(async()=>{
    if(!ready)throw Error('schedule');
    const weeks=reviewWeeks(from,to), states=new Map(), jobs=classes.filter(c=>!quizExemption(c)).flatMap(c=>weeks.map(w=>[c._id,w]));
    let failed=false;
    await forDashboardReads(jobs,alive,async([id,week])=>{
      try{const r=await readQuiz(id,week);if(r)states.set(id+'|'+week,quizProgress(r).state);}catch{failed=true;}
    });
    if(failed)throw Error('quiz');
    return quizFacts(classes,weeks,(id,w)=>states.get(id+'|'+w)||'',open,quizExemption);
  });
  // 這個月截止的那一期電訪
  const contacts=()=>safe(async()=>{
    for(let i=0;i<30&&typeof window.ctPeriodProgress!=='function';i++)await new Promise(r=>setTimeout(r,100));
    return window.ctPeriodProgress(month);
  });
  const cleaning=()=>safe(()=>readCleaningMonth(db,{from,to,teachers,facts:cleaningFacts}));
  const assignments=()=>safe(async()=>{
    const [texts,tasks,subs]=await Promise.all([
      getDocsFromServer(query(collection(db,'learningAssignments'),where('dueDate','>=',from),where('dueDate','<=',to))),
      getDocsFromServer(collection(db,'tasks')),getDocsFromServer(collection(db,'taskSubs'))
    ]);
    const items=texts.docs.map(d=>textAssignmentItem(d.data())), all=subs.docs.map(d=>d.data()), inside=d=>d&&d>=from&&d<=to;
    for(const d of tasks.docs){
      const t={...d.data(),_id:d.id}, own=all.filter(s=>s.taskId===d.id), found=[];
      if(isRoutine(t)){
        for(const p of activePeriods(t,own).filter(p=>inside(periodDueDate(t,p))))for(const id of t.assignees||[])
          found.push(routineItem(t,p,id,own.find(s=>s.teacherId===id&&s.period===p)));
      }else if(!isTextTask(t)){
        const periods=isMonthlyTask(t)?activePeriods(t,own).filter(p=>inside(monthlyDueDate(t,p))):inside(t.dueDate)?['']:[];
        for(const p of periods){
          const targets=isStudentTask(t)?dueStudentTargets(t,p,taskTargets(t),studentTaskClass):taskTargets(t), pending=new Set(pendingHomeworkTargets(t,own,targets,p).map(x=>x.teacherId));
          for(const id of new Set(targets.map(x=>x.teacherId))){
            const mine=(p?subsInPeriod(t,own,p):own).filter(s=>s.teacherId===id);
            found.push({teacherId:id,title:(t.title||'')+(p?'・'+periodLabel(p):''),due:p?monthlyDueDate(t,p):t.dueDate,state:pending.has(id)?'open':'done',
              at:taipeiOf(Math.max(0,...mine.map(s=>s.submittedAt||0)))});
          }
        }
      }
      // 主任已經停止的工作，沒做完的不列
      items.push(...found.filter(x=>t.status!=='closed'||x.state==='done'));
    }
    return assignmentFacts(items);
  });
  const [j,q,c,k,a]=await Promise.all([journals(),quizzes(),contacts(),cleaning(),assignments()]);
  return {classes:allClasses.filter(x=>!x.archived),label:month.replace('-',' 年 ').replace(' 0',' ')+' 月'+(partial?'（算到 '+to.slice(5).replace('-','/')+'）':''),
    note:partial?'這個月還沒結束，只算到昨天。':'',journals:j,quizzes:q,contacts:c&&c.rows,contactLabel:c?.label||'',cleaning:k,assignments:a};
}

function adminRenderStats() {
  if(adminJournalState().result!=='ready') {
    document.getElementById('statsList')?.replaceChildren(document.createTextNode('日誌尚未確認，請重試。'));return;
  }
  const groups=new Map();
  const teacherNames=new Map(teachers.map(t=>[t.userId,t.name]));
  for(const e of allEntries) {
    const key=e.teacherId?'id:'+e.teacherId:'legacy:'+(e.teacherName||'');
    if(!groups.has(key))groups.set(key,{id:e.teacherId||'',name:teacherNames.get(e.teacherId)||e.teacherName||'未記錄老師',entries:[]});
    groups.get(key).entries.push(e);
  }
  if (!groups.size) { document.getElementById('statsList').innerHTML='<div class="empty"><div class="empty-icon">📈</div><div>尚無資料</div></div>'; return; }
  const labelCounts=new Map();
  for(const {name} of groups.values())labelCounts.set(name,(labelCounts.get(name)||0)+1);
  document.getElementById('statsList').innerHTML = [...groups.values()].sort((a,b)=>a.name.localeCompare(b.name,'zh-Hant')).map(({id,name,entries:te})=>{
    const t=labelCounts.get(name)>1?name+'（'+(id||'舊紀錄未標帳號')+'）':name;
    const {absent,leave,sick,missing}=journalStatusTotals(te);
    return `<div class="teacher-stat">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span style="font-size:16px;font-weight:900">${esc(t)}</span>
        <span style="font-size:12px;color:var(--muted)">最後填寫：${esc(te[0]?.date||'-')}</span>
      </div>
      <div class="mini-stats">
        <div class="mini-stat"><div class="mini-stat-num" style="color:var(--purple)">${te.length}</div><div class="mini-stat-lbl">📋 日誌數</div></div>
        <div class="mini-stat"><div class="mini-stat-num" style="color:var(--red)">${absent}</div><div class="mini-stat-lbl">缺席（曠課）</div></div>
        <div class="mini-stat"><div class="mini-stat-num" style="color:var(--yellow)">${missing}</div><div class="mini-stat-lbl">未繳作業</div></div>
        <div class="mini-stat"><div class="mini-stat-num" style="color:var(--purple)">${leave+sick}</div><div class="mini-stat-lbl">請假（事假／病假）</div></div>
      </div>
    </div>`;
  }).join('');
}

// ── ADMIN STUDENT SEARCH ──
function renderAdminStudentPick() {
  const allNames = [...new Set([...allEntries,...allClasses].flatMap(e=>e.students||[]))].sort();
  const el = document.getElementById('adminStudentPick');
  if (!el) return;
  el.innerHTML = allNames.map(n=>`
    <button ${journalAction('click','pickAdminStudent',n)} style="background:var(--surface3);border:1px solid rgba(255,255,255,.1);border-radius:20px;padding:5px 14px;color:var(--text);font-family:inherit;font-size:13px;cursor:pointer"
      onmouseover="this.style.borderColor='#c084fc';this.style.color='#c084fc'"
      onmouseout="this.style.borderColor='rgba(255,255,255,.1)';this.style.color='var(--text)'">${esc(n)}</button>`).join('') || '<span style="color:var(--muted);font-size:13px">尚無資料</span>';
}
window.pickAdminStudent = function(name) { document.getElementById('adminStudentInput').value=name; adminStudentSearch(); };
window.adminFilterStudentPick = function() {
  invalidateReport('adminStudentOutput');
  const q = document.getElementById('adminStudentInput').value.trim();
  document.querySelectorAll('#adminStudentPick button').forEach(b=>{ b.style.display=(!q||b.textContent.includes(q))?'':'none'; });
};

window.adminStudentSearch = async function() {
  const seq = beginReport('adminStudentOutput');
  const name = document.getElementById('adminStudentInput').value.trim();
  if (!name) { showToast('請輸入學生姓名','error'); return; }
  const startDate = document.getElementById('adminStudentStart').value;
  const endDate = document.getElementById('adminStudentEnd').value;
  if (startDate && endDate && startDate > endDate) { showToast('起日不能晚於迄日','error'); return; }

  const records=await adminJournalForReport(startDate,endDate);
  if(!records){showToast('日誌讀取失敗，未產生報表。請重試。','error');return;}
  if(reportPrintState['adminStudentOutput']?.seq!==seq) return;
  if(document.getElementById('adminStudentInput').value.trim()!==name || document.getElementById('adminStudentStart').value!==startDate || document.getElementById('adminStudentEnd').value!==endDate)return;
  const studentEntries = records.filter(e=>{
    if (!(e.students||[]).includes(name)) return false;
    return journalInRange(e, startDate, endDate);
  }).sort(compareJournalDates);

  const outEl = document.getElementById('adminStudentOutput');
  if (!studentEntries.length) { outEl.innerHTML=(startDate || endDate ? legacyJournalHint : '') + `<div style="color:var(--muted);padding:20px;text-align:center">找不到「${esc(name)}」的任何記錄</div>`; return; }

  const byGroup={};
  studentEntries.forEach(e=>{
    const k=`${e.teacherName||'未知老師'} · ${e.className||'未知班級'}`;
    if(!byGroup[k]) byGroup[k]={teacher:e.teacherName,cls:e.className,entries:[]};
    byGroup[k].entries.push(e);
  });

  const totalPresent = studentEntries.filter(e=>normAtt(e.attendance?.[name])==='present').length;
  const totalAbsent  = studentEntries.length-totalPresent;
  const applicableHwDays = studentEntries.filter(e=>journalParticipationApplies(e.attendance,name));
  const totalHwDone = applicableHwDays.filter(e=>journalHomework(e,name)==='good').length;
  const scoreList2   = studentEntries.flatMap(e=>getStudentScores(e,name).filter(s=>s.mode!=='grade'));
  const avgPct       = scoreList2.length?Math.round(scoreList2.reduce((a,s)=>a+parseFloat(s.score)/s.max*100,0)/scoreList2.length):null;
  const avgColor     = avgPct===null?'var(--muted)':avgPct>=90?'var(--teal)':avgPct>=60?'var(--yellow)':'var(--red)';

  let html=`<div style="background:rgba(192,132,252,.08);border:1px solid rgba(192,132,252,.25);border-radius:14px;padding:18px;margin-bottom:18px">
    <div style="font-size:22px;font-weight:900;color:var(--purple);margin-bottom:6px">👤 ${esc(name)}</div>
    <div style="font-size:13px;color:var(--muted);margin-bottom:16px">共 ${studentEntries.length} 筆　跨 ${Object.keys(byGroup).length} 個班級</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px">
      <div style="background:rgba(255,255,255,.05);border-radius:12px;padding:14px;text-align:center"><div style="font-size:26px;font-weight:900;color:var(--teal)">${totalPresent}</div><div style="font-size:12px;color:var(--muted)">出勤次數</div></div>
      <div style="background:rgba(255,255,255,.05);border-radius:12px;padding:14px;text-align:center"><div style="font-size:26px;font-weight:900;color:${totalAbsent>0?'var(--red)':'var(--muted)'}">${totalAbsent}</div><div style="font-size:12px;color:var(--muted)">缺課次數</div></div>
      <div style="background:rgba(255,255,255,.05);border-radius:12px;padding:14px;text-align:center"><div style="font-size:26px;font-weight:900;color:${totalHwDone<applicableHwDays.length?'var(--yellow)':'var(--teal)'}">${applicableHwDays.length ? `${totalHwDone}/${applicableHwDays.length}` : '不適用'}</div><div style="font-size:12px;color:var(--muted)">作業繳交</div></div>
      <div style="background:rgba(255,255,255,.05);border-radius:12px;padding:14px;text-align:center"><div style="font-size:26px;font-weight:900;color:${avgColor}">${avgPct!==null?avgPct+'%':'—'}</div><div style="font-size:12px;color:var(--muted)">平均成績%</div></div>
    </div>
  </div>`;

  Object.entries(byGroup).forEach(([groupName,g])=>{
    html+=`<div style="background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:16px;margin-bottom:14px">
      <div style="font-size:15px;font-weight:900;color:var(--purple)">${esc(g.cls)}</div>
      <div style="font-size:12px;color:var(--muted);margin-bottom:12px">授課老師：${esc(g.teacher)}</div>
      <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13px">
        <thead><tr style="background:rgba(255,255,255,.05)">
          <th style="padding:8px;text-align:left;border:1px solid var(--border)">日期</th>
          <th style="padding:8px;border:1px solid var(--border);text-align:center">出勤</th>
          <th style="padding:8px;border:1px solid var(--border);text-align:center">作業</th>
          <th style="padding:8px;border:1px solid var(--border);text-align:center">成績</th>
          <th style="padding:8px;border:1px solid var(--border);text-align:center">評分</th>
          <th style="padding:8px;border:1px solid var(--border);text-align:left">進度</th>
        </tr></thead><tbody>`;
    g.entries.forEach(e=>{
      const st    = normAtt(e.attendance?.[name]);
      const hw    = journalHomework(e,name);
      const hwBg  = hw===null?'transparent':hw==='good'?'rgba(86,204,178,.15)':hw==='partial'?'rgba(255,209,102,.15)':'rgba(255,107,107,.15)';
      const rating= journalRating(e,name);
      html+=`<tr>
        <td style="padding:8px;border:1px solid var(--border);font-weight:700;white-space:nowrap">${esc(journalDateLabel(e))} 星期${esc(e.weekday||'')}</td>
        <td style="padding:8px;border:1px solid var(--border);text-align:center;background:${ATT_BG[st]}">${ATT_EMOJI[st]}</td>
        <td style="padding:8px;border:1px solid var(--border);text-align:center;background:${hwBg}">${hw===null?JOURNAL_LEAVE_NA:HW_EMOJI[hw]}</td>
        <td style="padding:8px;border:1px solid var(--border);text-align:center;line-height:1.6">${renderScoreCell(e,name)}</td>
        <td style="padding:8px;border:1px solid var(--border);text-align:center;color:${rating?RATING_COLORS[rating]:'var(--muted)'}">${rating===null?JOURNAL_LEAVE_NA:rating?'⭐'.repeat(rating):'—'}</td>
        <td style="padding:8px;border:1px solid var(--border);font-size:12px;color:var(--muted)">${esc(e.todayProgress||'—')}</td>
      </tr>`;
    });
    html+=`</tbody></table></div></div>`;
  });

  if (!commitReport('adminStudentOutput', seq, `<div style="font-family:'Noto Sans TC',sans-serif;padding:20px;color:#000;background:#fff"><h2>百宏文教機構 · 學生個人報表</h2><h3>${esc(name)}</h3><div style="font-size:12px;margin-bottom:16px">產生時間：${new Date().toLocaleString('zh-TW')}</div>${html}</div>`)) return;
  outEl.innerHTML=(startDate || endDate ? legacyJournalHint : '') + html;
  showToast(`✅ 找到 ${name} 的 ${studentEntries.length} 筆跨班記錄`);
};

window.adminPrintStudentReport = function() {
  printReportSnapshot('adminStudentOutput', 'adminPrintArea');
};

// ── ALERT SEARCH ──
// ── ALERT SEARCH ──
let _alertResults = []; // cached for export
let _alertParams  = {};

function populateAlertFilters() {
  const classes = [...new Set(allEntries.map(e=>e.className).filter(Boolean))].sort();
  const names   = [...new Set(allEntries.map(e=>e.teacherName).filter(Boolean))].sort();
  document.getElementById('alertClass').innerHTML   = '<option value="">所有班級</option>'+classes.map(c=>`<option>${esc(c)}</option>`).join('');
  document.getElementById('alertTeacher').innerHTML = '<option value="">所有老師</option>'+names.map(n=>`<option>${esc(n)}</option>`).join('');
  const today = new Date();
  const ago30 = new Date(today); ago30.setDate(ago30.getDate()-30);
  document.getElementById('alertEnd').value   = today.toISOString().slice(0,10);
  document.getElementById('alertStart').value = ago30.toISOString().slice(0,10);
}

function collectAlertData(records) {
  const startDate = document.getElementById('alertStart').value;
  const endDate = document.getElementById('alertEnd').value;
  const filterClass = document.getElementById('alertClass').value;
  const filterTeach = document.getElementById('alertTeacher').value;
  const checkHw     = document.getElementById('alertHw').checked;
  const checkScore  = document.getElementById('alertScore').checked;
  const checkAbsent = document.getElementById('alertAbsent').checked;
  const threshold   = parseFloat(document.getElementById('alertThreshold').value)||80;

  _alertParams = { startDate, endDate, filterClass, filterTeach, checkHw, checkScore, checkAbsent, threshold,
    startStr: document.getElementById('alertStart').value,
    endStr:   document.getElementById('alertEnd').value };

  const filtered = records.filter(e => {
    if (filterClass && e.className !== filterClass) return false;
    if (filterTeach && e.teacherName !== filterTeach) return false;
    return journalInRange(e, startDate, endDate);
  });

  const studentIssues = {};
  filtered.forEach(e => {
    const sts = e.students||[];
    sts.forEach(s => {
      if (!studentIssues[s]) studentIssues[s] = { name:s, hwMiss:[], lowScore:[], absent:[], classes:new Set() };
      studentIssues[s].classes.add(`${e.className}（${e.teacherName||''}）`);
      if (checkHw) {
        const hw = journalHomework(e,s);
        if (hw !== null && hw !== 'good') studentIssues[s].hwMiss.push({ date:esc(journalDateLabel(e)), class:e.className, status:HW_LABELS[hw] });
      }
      if (checkScore) {
        getStudentScores(e, s).forEach(sc => {
          if (sc.mode === 'grade') return;
          const pct = Math.round(parseFloat(sc.score)/sc.max*100);
          if (!isNaN(pct) && pct < threshold)
            studentIssues[s].lowScore.push({ date:esc(journalDateLabel(e)), class:e.className, score:sc.score, max:sc.max, pct, range:sc.range });
        });
      }
      if (checkAbsent) {
        const att = normAtt(e.attendance?.[s]);
        if (att !== 'present') studentIssues[s].absent.push({ date:esc(journalDateLabel(e)), class:e.className, status:ATT_LABELS[att] });
      }
    });
  });

  _alertResults = Object.values(studentIssues)
    .filter(s => s.hwMiss.length || s.lowScore.length || s.absent.length)
    .sort((a,b) => (b.hwMiss.length+b.lowScore.length+b.absent.length) - (a.hwMiss.length+a.lowScore.length+a.absent.length));

  return { flagged: _alertResults, total: filtered.length };
}

window.runAlertSearch = async function() {
  if (!document.getElementById('alertHw').checked &&
      !document.getElementById('alertScore').checked &&
      !document.getElementById('alertAbsent').checked) {
    showToast('請至少勾選一個查詢條件','error'); return;
  }

  const from = document.getElementById('alertStart').value;
  const to = document.getElementById('alertEnd').value;
  if (from && to && from > to) { showToast('起日不能晚於迄日','error'); return; }
  const records=await adminJournalForReport(from,to);
  if(!records){showToast('日誌讀取失敗，未產生報表。請重試。','error');return;}
  if(document.getElementById('alertStart').value!==from||document.getElementById('alertEnd').value!==to)return;
  const { flagged, total } = collectAlertData(records);
  const p = _alertParams;
  const outEl = document.getElementById('alertResults');

  if (!flagged.length) {
    outEl.innerHTML = (from || to ? legacyJournalHint : '') + `<div style="background:rgba(86,204,178,.08);border:1px solid rgba(86,204,178,.2);border-radius:12px;padding:20px;text-align:center">
      <div style="font-size:32px;margin-bottom:8px">✅</div>
      <div style="font-size:15px;font-weight:700;color:var(--teal)">此範圍內沒有異常記錄</div>
      <div style="font-size:13px;color:var(--muted);margin-top:4px">共掃描 ${total} 筆日誌</div>
    </div>`;
    return;
  }

  const hwCount    = flagged.filter(s=>s.hwMiss.length).length;
  const scoreCount = flagged.filter(s=>s.lowScore.length).length;
  const absentCount= flagged.filter(s=>s.absent.length).length;

  let html = `
    <div style="background:rgba(255,107,107,.07);border:1px solid rgba(255,107,107,.2);border-radius:12px;padding:14px;margin-bottom:16px;display:flex;gap:20px;flex-wrap:wrap;align-items:center;">
      <span style="font-size:14px;font-weight:700;color:var(--red)">⚠️ 共 ${flagged.length} 位學生有異常</span>
      ${p.checkHw    ? `<span style="font-size:13px;color:var(--yellow)">📝 作業問題：${hwCount} 人</span>` : ''}
      ${p.checkScore ? `<span style="font-size:13px;color:var(--red)">📉 低於${p.threshold}%：${scoreCount} 人</span>` : ''}
      ${p.checkAbsent? `<span style="font-size:13px;color:var(--red)">❌ 缺課：${absentCount} 人</span>` : ''}
      <span style="font-size:12px;color:var(--muted);margin-left:auto">掃描 ${total} 筆</span>
    </div>
    <div style="overflow-x:auto;">
      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead><tr style="background:rgba(255,255,255,.06);">
          <th style="padding:10px 12px;text-align:left;border:1px solid var(--border)">學生</th>
          <th style="padding:10px 12px;text-align:left;border:1px solid var(--border)">班級</th>
          ${p.checkHw    ? `<th style="padding:10px 12px;text-align:center;border:1px solid var(--border);color:var(--yellow)">📝 作業問題</th>` : ''}
          ${p.checkScore ? `<th style="padding:10px 12px;text-align:center;border:1px solid var(--border);color:var(--red)">📉 低分次數</th><th style="padding:10px 12px;text-align:center;border:1px solid var(--border);color:var(--red)">最低分</th>` : ''}
          ${p.checkAbsent? `<th style="padding:10px 12px;text-align:center;border:1px solid var(--border);color:var(--red)">❌ 缺課</th>` : ''}
          <th style="padding:10px 12px;text-align:left;border:1px solid var(--border);color:var(--muted)">明細</th>
        </tr></thead><tbody>`;

  flagged.forEach(s => {
    const minScore = s.lowScore.length ? Math.min(...s.lowScore.map(r=>r.pct)) : null;
    const details = [
      ...s.hwMiss.map(r=>`<span style="color:var(--yellow)">${r.date} ${esc(r.class)} ${esc(r.status)}</span>`),
      ...s.lowScore.map(r=>`<span style="color:var(--red)">${r.date} ${esc(r.class)}${r.range?' ('+esc(r.range)+')':''} ${esc(r.pct)}%</span>`),
      ...s.absent.map(r=>`<span style="color:var(--muted)">${r.date} ${esc(r.class)} ${esc(r.status)}</span>`)
    ];
    html += `<tr>
      <td style="padding:10px 12px;border:1px solid var(--border);font-weight:700">${esc(s.name)}</td>
      <td style="padding:10px 12px;border:1px solid var(--border);font-size:12px;color:var(--muted)">${[...s.classes].map(esc).join('<br>')}</td>
      ${p.checkHw    ? `<td style="padding:10px 12px;border:1px solid var(--border);text-align:center;font-weight:700;color:${s.hwMiss.length?'var(--yellow)':'var(--muted)'}">${s.hwMiss.length||'—'}</td>` : ''}
      ${p.checkScore ? `<td style="padding:10px 12px;border:1px solid var(--border);text-align:center;font-weight:700;color:${s.lowScore.length?'var(--red)':'var(--muted)'}">${s.lowScore.length||'—'}</td>
        <td style="padding:10px 12px;border:1px solid var(--border);text-align:center;font-weight:700;color:${minScore!==null?(minScore>=60?'var(--yellow)':'var(--red)'):'var(--muted)'}">${minScore!==null?minScore+'%':'—'}</td>` : ''}
      ${p.checkAbsent? `<td style="padding:10px 12px;border:1px solid var(--border);text-align:center;font-weight:700;color:${s.absent.length?'var(--red)':'var(--muted)'}">${s.absent.length||'—'}</td>` : ''}
      <td style="padding:10px 12px;border:1px solid var(--border);font-size:11px;line-height:2">${details.join('<br>')}</td>
    </tr>`;
  });

  html += `</tbody></table></div>`;
  outEl.innerHTML = (from || to ? legacyJournalHint : '') + html;
  showToast(`找到 ${flagged.length} 位學生有異常記錄`);
};

window.exportAlertCSV = async function() {
  const from = document.getElementById('alertStart').value;
  const to = document.getElementById('alertEnd').value;
  if (from && to && from > to) { showToast('起日不能晚於迄日','error'); return; }
  const records=await adminJournalForReport(from,to);
  if(!records){showToast('日誌讀取失敗，未產生報表。請重試。','error');return;}
  if(document.getElementById('alertStart').value!==from||document.getElementById('alertEnd').value!==to)return;
  const { flagged, total } = collectAlertData(records);
  if (!flagged.length) { showToast('沒有資料可以匯出','error'); return; }

  const p = _alertParams;
  const now = new Date().toLocaleString('zh-TW');

  let html = `<!DOCTYPE html>
<html lang="zh-TW">
<head>
<meta charset="UTF-8">
<title>異常學生清單</title>
<style>
  body { font-family: 'Noto Sans TC', 'Microsoft JhengHei', sans-serif; padding: 32px; color: #111; background: #fff; font-size: 13px; }
  h1 { font-size: 20px; margin-bottom: 4px; }
  .meta { color: #666; font-size: 12px; margin-bottom: 24px; }
  .summary { display: flex; gap: 24px; background: #f8f8f8; border: 1px solid #ddd; border-radius: 8px; padding: 12px 16px; margin-bottom: 24px; font-size: 13px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 32px; }
  th { background: #f0f0f0; padding: 10px 12px; text-align: left; border: 1px solid #ccc; font-size: 12px; }
  td { padding: 10px 12px; border: 1px solid #ddd; vertical-align: top; }
  tr:nth-child(even) { background: #fafafa; }
  .student-name { font-weight: 700; font-size: 14px; }
  .badge-hw    { display:inline-block; background: #fff3cd; color: #856404; border-radius: 12px; padding: 2px 8px; font-size: 11px; font-weight: 700; margin: 2px; }
  .badge-score { display:inline-block; background: #f8d7da; color: #721c24; border-radius: 12px; padding: 2px 8px; font-size: 11px; font-weight: 700; margin: 2px; }
  .badge-absent{ display:inline-block; background: #d1ecf1; color: #0c5460; border-radius: 12px; padding: 2px 8px; font-size: 11px; font-weight: 700; margin: 2px; }
  .detail-item { display: block; color: #555; font-size: 12px; line-height: 1.8; }
  .detail-hw    { color: #856404; }
  .detail-score { color: #721c24; font-weight: 600; }
  .detail-absent{ color: #0c5460; }
  @media print {
    body { padding: 16px; }
    .no-print { display: none; }
  }
</style>
</head>
<body>
  <button class="no-print" onclick="window.print()" style="margin-bottom:16px;padding:8px 20px;background:#333;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:13px;">🖨 列印 / 存成 PDF</button>
  <h1>百宏文教機構・異常學生清單</h1>
  <div class="meta">
    查詢範圍：${p.startStr||''}${p.startStr&&p.endStr?' ～ ':''}${p.endStr||'（全部）'}
    ${p.filterClass ? '　班級：'+p.filterClass : ''}
    ${p.filterTeach ? '　老師：'+p.filterTeach : ''}
    　產生時間：${now}
  </div>
  <div class="summary">
    <span>⚠️ 共 <strong>${flagged.length}</strong> 位學生有異常</span>
    ${p.checkHw    ? `<span>📝 作業問題：<strong>${flagged.filter(s=>s.hwMiss.length).length}</strong> 人</span>` : ''}
    ${p.checkScore ? `<span>📉 低於${p.threshold}%：<strong>${flagged.filter(s=>s.lowScore.length).length}</strong> 人</span>` : ''}
    ${p.checkAbsent? `<span>❌ 有缺課：<strong>${flagged.filter(s=>s.absent.length).length}</strong> 人</span>` : ''}
    <span style="margin-left:auto;color:#999">掃描 ${total} 筆日誌</span>
  </div>

  <table>
    <thead><tr>
      <th style="min-width:70px">學生</th>
      <th>班級</th>
      ${p.checkHw    ? '<th style="min-width:60px;text-align:center">作業問題</th>' : ''}
      ${p.checkScore ? '<th style="min-width:60px;text-align:center">低分次數</th><th style="min-width:60px;text-align:center">最低分</th>' : ''}
      ${p.checkAbsent? '<th style="min-width:60px;text-align:center">缺課次數</th>' : ''}
      <th>異常明細</th>
    </tr></thead>
    <tbody>`;

  flagged.forEach(s => {
    const minScore = s.lowScore.length ? Math.min(...s.lowScore.map(r=>r.pct)) : null;
    html += `<tr>
      <td class="student-name">${esc(s.name)}</td>
      <td style="color:#555;font-size:12px">${[...s.classes].map(esc).join('<br>')}</td>
      ${p.checkHw    ? `<td style="text-align:center">${s.hwMiss.length ? `<span class="badge-hw">${s.hwMiss.length} 次</span>` : '—'}</td>` : ''}
      ${p.checkScore ? `<td style="text-align:center">${s.lowScore.length ? `<span class="badge-score">${s.lowScore.length} 次</span>` : '—'}</td>
        <td style="text-align:center;font-weight:700;color:${minScore!==null&&minScore<60?'#c00':'#856404'}">${minScore!==null?minScore+'%':'—'}</td>` : ''}
      ${p.checkAbsent? `<td style="text-align:center">${s.absent.length ? `<span class="badge-absent">${s.absent.length} 次</span>` : '—'}</td>` : ''}
      <td>
        ${s.hwMiss.map(r=>`<span class="detail-item detail-hw">📝 ${r.date} ${esc(r.class)}　${esc(r.status)}</span>`).join('')}
        ${s.lowScore.map(r=>`<span class="detail-item detail-score">📉 ${r.date} ${esc(r.class)}${r.range?' ('+esc(r.range)+')':''} ${esc(r.score)}/${esc(r.max)}（${esc(r.pct)}%）</span>`).join('')}
        ${s.absent.map(r=>`<span class="detail-item detail-absent">❌ ${r.date} ${esc(r.class)}　${esc(r.status)}</span>`).join('')}
      </td>
    </tr>`;
  });

  html += `</tbody></table></body></html>`;

  const blob = new Blob([html], {type:'text/html;charset=utf-8;'});
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  const dateStr = `${p.startStr||''}${p.startStr&&p.endStr?'_':''}${p.endStr||''}`;
  a.href = url;
  a.download = `異常學生清單_${dateStr}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('✅ 報表已下載，用瀏覽器開啟後可列印或存 PDF');
};
// ── SCHEDULE ──
const WEEKDAYS_LIST = ['一','二','三','四','五','六','日'];
let schedule           = {};   // 舊格式 { teacherId: [...] }，保留相容
let scheduleClassDays  = {};   // 目前生效課表 { classId: ['一','三','五'] }
let scheduleSets   = [];   // 所有課表版本
let editingSetId   = null; // 編輯中的課表版本
let editingDays    = {};   // 編輯中的排課（未儲存）
let scheduleConfig = { mode:'auto', activeSetId:'' };
let activeSetId    = null; // 實際生效中的課表版本

// ── 判斷某個日期該套用哪份課表 ──────────────────────────────
// 規則：先找日期區間涵蓋該日的課表（多份符合時取開始日最晚的，也就是最精確的）；
//      都不符合就用「常態課表」（沒有設定起訖日的那份）。
function resolveScheduleSet(iso, sets=scheduleSets, config=scheduleConfig) {
  if (!sets.length) return null;
  if (config.mode === 'manual' && config.activeSetId) {
    const forced = sets.find(x => x._id === config.activeSetId);
    if (forced) return forced;
  }
  const dated = sets
    .filter(x => (x.startDate || x.endDate))
    .filter(x => (!x.startDate || x.startDate <= iso) && (!x.endDate || iso <= x.endDate))
    .sort((a,b) => (b.startDate||'').localeCompare(a.startDate||''));
  if (dated.length) return dated[0];
  return sets.find(x => !x.startDate && !x.endDate) || null;
}

// 取得課表的班級排課表。舊課表只有老師層級，先用「主導老師的上課日」推導成
// 該老師每個班的排課，主管再進去逐班修掉不上課的日子。
function effectiveClassDays(set) {
  if (!set) return {};
  if (set.classDays) return { ...set.classDays };
  const out = {};
  allClasses.filter(c => !c.archived).forEach(c => {
    const d = (set.days || {})[c.teacherId] || [];
    if (d.length) out[c._id] = [...d];
  });
  return out;
}

async function loadSchedule() {
  try {
    const [setSnap, cfgSnap] = await Promise.all([
      getDocs(collection(db,'scheduleSets')),
      getDocs(collection(db,'scheduleConfig'))
    ]);
    scheduleSets = setSnap.docs.map(d => ({_id:d.id, ...d.data()}))
      .sort((a,b) => (a.startDate||'').localeCompare(b.startDate||'') || (a.createdAt||0)-(b.createdAt||0));

    const cfg = cfgSnap.docs.find(d => d.id === 'current');
    scheduleConfig = cfg ? { mode:'auto', activeSetId:'', ...cfg.data() } : { mode:'auto', activeSetId:'' };

    // 首次使用：把舊的 schedule collection 轉成一份「常態課表」
    if (!scheduleSets.length) {
      const legacy = await getDocs(collection(db,'schedule'));
      const days = {};
      legacy.docs.forEach(d => { if ((d.data().days||[]).length) days[d.id] = d.data().days; });
      const ref = await addDoc(collection(db,'scheduleSets'), {
        name:'常態課表', startDate:'', endDate:'', days,
        createdAt:Date.now(), updatedAt:Date.now()
      });
      scheduleSets = [{ _id:ref.id, name:'常態課表', startDate:'', endDate:'', days, createdAt:Date.now() }];
    }

    const act = resolveScheduleSet(todayISO());
    activeSetId  = act?._id || null;
    schedule     = act?.days ? {...act.days} : {};          // 舊的老師層級，僅供相容
    scheduleClassDays = effectiveClassDays(act);            // 新的班級層級

    if (editingSetId && !scheduleSets.some(x => x._id === editingSetId)) editingSetId = null;
    if (!editingSetId) editingSetId = activeSetId || scheduleSets[0]?._id || null;
    editingDays = { ...effectiveClassDays(scheduleSets.find(x => x._id === editingSetId)) };
    return true;
  } catch(e) { console.error('loadSchedule:', e); return false; }
}

function renderScheduleSetBar() {
  const el = document.getElementById('scheduleSetBar');
  if (!el) return;
  const cur = scheduleSets.find(x => x._id === editingSetId);
  const act = scheduleSets.find(x => x._id === activeSetId);

  el.innerHTML = `
    <div style="background:rgba(123,97,255,.07);border:1px solid rgba(123,97,255,.22);border-radius:var(--radius);padding:14px;margin-bottom:16px">
      <div style="font-size:13px;margin-bottom:12px">
        <span style="color:var(--muted)">目前生效：</span>
        <span style="font-weight:700;color:var(--purple)">${act ? esc(act.name) : '尚未設定'}</span>
        <span style="color:var(--muted);font-size:12px">
          ${scheduleConfig.mode === 'manual' ? '（手動指定）' : '（依日期自動判斷）'}
        </span>
      </div>

      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px">
        <label class="field-label" style="margin:0;min-width:64px">編輯課表</label>
        <select class="select-input" id="scheduleSetSel" onchange="switchEditingSet(this.value)"
          style="margin:0;flex:1;min-width:180px">
          ${scheduleSets.map(x => `<option value="${esc(x._id)}" ${x._id===editingSetId?'selected':''}>
            ${esc(x.name)}${x._id===activeSetId?'　★ 生效中':''}
          </option>`).join('')}
        </select>
        <button class="btn btn-ghost btn-sm" onclick="newScheduleSet()">➕ 新增</button>
        <button class="btn btn-ghost btn-sm" onclick="duplicateScheduleSet()">📋 複製</button>
        <button class="btn btn-sm" style="background:rgba(255,107,107,.15);color:var(--red)" onclick="deleteScheduleSet()">🗑</button>
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px">
        <div>
          <label class="field-label">課表名稱</label>
          <input class="field-input" id="setName" value="${esc(cur?.name||'')}" style="margin:0">
        </div>
        <div>
          <label class="field-label">適用起日</label>
          <input type="date" class="field-input" id="setStart" value="${esc(cur?.startDate||'')}" style="margin:0">
        </div>
        <div>
          <label class="field-label">適用迄日</label>
          <input type="date" class="field-input" id="setEnd" value="${esc(cur?.endDate||'')}" style="margin:0">
        </div>
      </div>
      <div style="font-size:12px;color:var(--muted);margin-top:8px">
        起訖日都留空 =「常態課表」，當沒有任何特殊期間涵蓋今天時就套用它。寒暑假課表請填上日期區間。
      </div>

      <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <label class="field-label" style="margin:0">生效方式</label>
        <select class="select-input" id="scheduleModeSel" onchange="setScheduleMode(this.value)" style="margin:0;flex:1;min-width:220px">
          <option value="auto" ${scheduleConfig.mode!=='manual'?'selected':''}>自動：依今天的日期判斷</option>
          ${scheduleSets.map(x => `<option value="m:${esc(x._id)}" ${scheduleConfig.mode==='manual'&&scheduleConfig.activeSetId===x._id?'selected':''}>
            手動固定套用：${esc(x.name)}
          </option>`).join('')}
        </select>
      </div>
    </div>`;
}

function renderScheduleEditor() {
  renderScheduleSetBar();
  const el = document.getElementById('scheduleEditor');
  if (!el) return;
  if (!teachers.length) {
    el.innerHTML = '<div style="color:var(--muted);font-size:13px">請先在「帳號管理」新增老師帳號</div>';
    return;
  }
  const active = allClasses.filter(c => !c.archived);
  if (!active.length) {
    el.innerHTML = '<div style="color:var(--muted);font-size:13px">尚無班級資料</div>';
    return;
  }

  const dayBtns = (cid, days) => WEEKDAYS_LIST.map(d => {
    const on = days.includes(d);
    return `<button ${journalAction('click','toggleScheduleDay',cid,d)} id="sched_${esc(cid)}_${d}"
      style="${on
        ? 'background:linear-gradient(135deg,var(--teal),#2ecc71);color:#0d1117;border:none;'
        : 'background:var(--surface3);color:var(--muted);border:1px solid var(--border);'}
        border-radius:8px;padding:6px 11px;font-family:inherit;font-size:13px;font-weight:700;cursor:pointer;min-width:40px;">
      ${d}
    </button>`;
  }).join('');

  const html = teachers.map(t => {
    const mine = active.filter(c => c.teacherId === t.userId);
    if (!mine.length) return '';
    return `
    <div style="margin-bottom:18px">
      <div style="font-size:12px;font-weight:700;color:var(--muted);letter-spacing:1px;margin-bottom:8px">👤 ${esc(t.name)}</div>
      ${mine.map(c => {
        const days = editingDays[c._id] || [];
        const co = (c.members||[]).map(m => m.teacherName);
        return `<div style="display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--border);flex-wrap:wrap">
          <div style="min-width:130px">
            <div style="font-size:14px;font-weight:700">${esc(c.name)}</div>
            ${co.length ? `<div style="font-size:11px;color:var(--purple)">👥 ${co.map(esc).join('、')}</div>` : ''}
          </div>
          <div style="display:flex;gap:5px;flex-wrap:wrap">${dayBtns(c._id, days)}</div>
        </div>`;
      }).join('')}
    </div>`;
  }).join('');

  const orphans = active.filter(c => !teachers.some(t => t.userId === c.teacherId));
  el.innerHTML = html + (orphans.length ? `
    <div style="margin-top:8px;padding-top:12px;border-top:1px solid var(--border)">
      <div style="font-size:12px;color:var(--muted);margin-bottom:8px">⚠️ 未對應到老師帳號的班級</div>
      ${orphans.map(c => `<div style="display:flex;align-items:center;gap:12px;padding:10px 0;flex-wrap:wrap">
        <div style="min-width:130px;font-size:14px;font-weight:700">${esc(c.name)}</div>
        <div style="display:flex;gap:5px;flex-wrap:wrap">${dayBtns(c._id, editingDays[c._id]||[])}</div>
      </div>`).join('')}
    </div>` : '');
}

window.toggleScheduleDay = function(classId, day) {
  if (!editingDays[classId]) editingDays[classId] = [];
  const idx = editingDays[classId].indexOf(day);
  if (idx >= 0) editingDays[classId].splice(idx, 1);
  else editingDays[classId].push(day);
  const btn = document.getElementById(`sched_${classId}_${day}`);
  if (btn) {
    const active = editingDays[classId].includes(day);
    btn.style.cssText = (active
      ? 'background:linear-gradient(135deg,var(--teal),#2ecc71);color:#0d1117;border:none;'
      : 'background:var(--surface3);color:var(--muted);border:1px solid var(--border);')
      + 'border-radius:8px;padding:6px 11px;font-family:inherit;font-size:13px;font-weight:700;cursor:pointer;min-width:40px;';
  }
};

window.saveSchedule = async function() {
  if (!editingSetId) { showToast('請先新增一份課表','error'); return; }
  const name  = document.getElementById('setName').value.trim();
  const start = document.getElementById('setStart').value;
  const end   = document.getElementById('setEnd').value;
  if (!name) { showToast('請填寫課表名稱','error'); return; }
  if (start && end && start > end) { showToast('起日不能晚於迄日','error'); return; }

  // 只保留還存在的班級，並清掉空陣列
  const classDays = {};
  allClasses.filter(c => !c.archived).forEach(c => {
    const d = editingDays[c._id] || [];
    if (d.length) classDays[c._id] = d;
  });

  showLoading('儲存課表...');
  try {
    await setDoc(doc(db,'scheduleSets',editingSetId), {
      name, startDate:start, endDate:end, classDays, updatedAt:Date.now()
    }, { merge:true });
    await loadSchedule();
    renderScheduleEditor();
    renderExportPanel();
    renderScheduleStatusBanner();
    showToast('💾 課表已儲存');
  } catch(e) { showToast('❌ 儲存失敗：'+e.message,'error'); }
  hideLoading();
};

window.switchEditingSet = function(id) {
  const dirty = JSON.stringify(editingDays) !== JSON.stringify(effectiveClassDays(scheduleSets.find(x=>x._id===editingSetId)));
  if (dirty && !confirm('這份課表有未儲存的變更，切換後會遺失。確定要切換嗎？')) {
    document.getElementById('scheduleSetSel').value = editingSetId;
    return;
  }
  editingSetId = id;
  editingDays  = effectiveClassDays(scheduleSets.find(x => x._id === id));
  renderScheduleEditor();
};

window.newScheduleSet = async function() {
  const name = prompt('新課表名稱：', '寒假課表');
  if (!name) return;
  showLoading('建立中...');
  try {
    const ref = await addDoc(collection(db,'scheduleSets'), {
      name, startDate:'', endDate:'', days:{}, createdAt:Date.now(), updatedAt:Date.now()
    });
    editingSetId = ref.id;
    await loadSchedule();
    editingSetId = ref.id;
    editingDays  = {};
    renderScheduleEditor();
    showToast('✅ 已建立，記得設定適用日期');
  } catch(e) { showToast('❌ 建立失敗：'+e.message,'error'); }
  hideLoading();
};

window.duplicateScheduleSet = async function() {
  const cur = scheduleSets.find(x => x._id === editingSetId);
  if (!cur) return;
  const name = prompt('複製為新課表，名稱：', cur.name + ' 複本');
  if (!name) return;
  showLoading('複製中...');
  try {
    const ref = await addDoc(collection(db,'scheduleSets'), {
      name, startDate:'', endDate:'', days:{ ...(cur.days||{}) },
      createdAt:Date.now(), updatedAt:Date.now()
    });
    editingSetId = ref.id;
    await loadSchedule();
    editingSetId = ref.id;
    editingDays  = { ...(cur.days||{}) };
    renderScheduleEditor();
    showToast('📋 已複製，記得設定適用日期');
  } catch(e) { showToast('❌ 複製失敗：'+e.message,'error'); }
  hideLoading();
};

window.deleteScheduleSet = async function() {
  const cur = scheduleSets.find(x => x._id === editingSetId);
  if (!cur) return;
  if (scheduleSets.length <= 1) { showToast('至少要保留一份課表','error'); return; }
  if (!confirm(`確定刪除課表「${cur.name}」？此操作無法還原。`)) return;
  showLoading('刪除中...');
  try {
    await deleteDoc(doc(db,'scheduleSets',editingSetId));
    if (scheduleConfig.mode === 'manual' && scheduleConfig.activeSetId === editingSetId) {
      await setDoc(doc(db,'scheduleConfig','current'), { mode:'auto', activeSetId:'' });
    }
    editingSetId = null;
    await loadSchedule();
    renderScheduleEditor();
    renderScheduleStatusBanner();
    showToast('🗑 課表已刪除');
  } catch(e) { showToast('❌ 刪除失敗：'+e.message,'error'); }
  hideLoading();
};

window.setScheduleMode = async function(val) {
  const manual = val.startsWith('m:');
  showLoading('更新中...');
  try {
    await setDoc(doc(db,'scheduleConfig','current'), {
      mode: manual ? 'manual' : 'auto',
      activeSetId: manual ? val.slice(2) : '',
      updatedAt: Date.now()
    });
    await loadSchedule();
    renderScheduleEditor();
    renderScheduleStatusBanner();
    showToast(manual ? '📌 已固定套用指定課表' : '🔄 已改為依日期自動判斷');
  } catch(e) { showToast('❌ 更新失敗：'+e.message,'error'); }
  hideLoading();
};

// 把班級依主要負責老師分組，讓未填名單以「人」為單位閱讀，而不是一長串班名
function groupByTeacher(classList) {
  const map = new Map();
  classList.forEach(c => {
    const name = teachers.find(t => t.userId === c.teacherId)?.name || c.teacherId || '未指定';
    if (!map.has(name)) map.set(name, []);
    map.get(name).push(c);
  });
  return [...map.entries()]
    .map(([teacher, classes]) => ({teacher, classes}))
    .sort((a,b) => b.classes.length - a.classes.length);
}

const filingCooldown=15*60*1000;
const filingLifetime=7*86400000;
let filingNoticeTicket=0, filingNoticeItems=[];
const filingRound=new Map();
function filingTargetRef(id,day,classId){
  return doc(db,'journalFilingReminders',id,'items',day+'_'+classId);
}
function resetFilingNotice(){
  filingNoticeTicket++;filingNoticeItems=[];
  const root=document.getElementById('teacherFilingNotice');root.hidden=true;root.replaceChildren();
}
function setFilingNotice(user,items,failed){
  const root=document.getElementById('teacherFilingNotice');
  filingNoticeItems=items;
  root.replaceChildren();
  root.hidden=!items.length&&!failed;
  if(root.hidden)return;
  const content=document.createElement('div'), title=document.createElement('strong');
  title.setAttribute('role','status');
  title.textContent=items.length?'主管提醒：'+items.length+' 筆日誌待補填。':'日誌提醒暫時無法核對。';
  content.append(title);root.append(content);
  if(failed&&items.length){const note=document.createElement('p');note.textContent='部分提醒暫時無法核對。';content.append(note);}
  for(const row of items){
    const button=document.createElement('button');
    button.type='button';button.className='btn btn-ghost btn-sm';
    button.textContent=row.day+' '+row.name+'｜去填寫';
    button.onclick=()=>{
      if(currentUser!==user||!myClasses.some(c=>c._id===row.classId&&c.teacherId===user.id&&!c.archived)||!journalCanDiscard())return;
      const nav=document.querySelector('#teacherQuickNav button[onclick*="\'journal\'"]');
      if(!nav)return;
      window.switchTab('journal',nav);
      const select=document.getElementById('journalClassSelect');select.value=row.classId;
      if(select.value!==row.classId){showToast('班級已不在你的名單，請重新整理確認。','error');return;}
      onClassSelect(true,row.day);
    };
    content.append(button);
  }
}
async function checkFilingNotice(user){
  if(!user||user.isAdmin||currentUser!==user)return;
  const ticket=++filingNoticeTicket;
  const live=()=>currentUser===user&&ticket===filingNoticeTicket;
  if(rosterLoadState!=='ready'||!myClasses.some(c=>c.teacherId===user.id&&!c.archived)){if(live())setFilingNotice(user,[],false);return;}
  try{
    const collectionRef=collection(db,'journalFilingReminders',user.id,'items');
    const snap=await getDocsFromServer(query(collectionRef,orderBy('at','desc'),limit(12)));
    if(!confirmedServer(snap))throw Error('unconfirmed');
    const rows=snap.docs.flatMap(d=>{
      const v=d.data(), cls=myClasses.find(c=>c._id===v.classId&&c.teacherId===user.id&&!c.archived);
      if(!cls||!validJournalISO(v.day)||v.day>journalTaipeiDate()||Date.now()-homeworkStamp(v.at)>=filingLifetime)return [];
      return [{...v,name:cls.name||'未命名班級'}];
    });
    if(!live())return;
    if(!rows.length){setFilingNotice(user,[],false);return;}
    let blocks;
    if(teacherClosureConfidence?.user===user&&teacherClosureConfidence.ok&&cacheFresh('closures'))blocks=closures;
    else {
      const closed=await getDocsFromServer(collection(db,'closures'));
      if(!confirmedServer(closed))throw Error('unconfirmed');
      blocks=closed.docs.map(d=>d.data());
    }
    const pending=[];let failed=false;
    await forDashboardReads(rows,live,async row=>{
      if(filingClosure(blocks,row.classId,row.day))return;
      try {
        const todayData=teacherTodaySchedule;
        const loaded=todayData?.user===user&&todayData.day===row.day&&cacheFresh('teacherToday')
          ? todayData.byClass.get(row.classId)?.rows : null;
        let records=loaded;
        if(!records){
          const q=query(collection(db,'entries'),where('classId','==',row.classId),where('date','in',journalDayKeys(row.day)));
          const found=await getDocsFromServer(q);
          if(!confirmedServer(found))throw Error('unconfirmed');
          records=journalRecords(found);
        }
        const status=journalFilingStatus(records,row.day);
        if(!status.filed.has(row.classId)&&!status.legacy.has(row.classId))pending.push(row);
      }catch { failed=true; }
    });
    if(live())setFilingNotice(user,pending.sort((a,b)=>b.day.localeCompare(a.day)||a.name.localeCompare(b.name,'zh-Hant')),failed);
  }catch{if(live())setFilingNotice(user,[],true);}
}
function confirmedServer(snap){return !snap.metadata?.fromCache&&!snap.metadata?.hasPendingWrites;}
function filingClosure(list,classId,day){
  return list.some(c=>c.status!=='rejected'&&c.date&&c.date<=day&&day<=(c.dateEnd||c.date)
    &&(c.scope==='all'||(c.classIds||[]).includes(classId)));
}
async function currentFilingEvidence(day){
  const read=Promise.all([
    getDocsFromServer(collection(db,'scheduleSets')),
    getDocFromServer(doc(db,'scheduleConfig','current')),
    getDocsFromServer(collection(db,'closures')),
    getDocsFromServer(query(collection(db,'entries'),where('date','in',journalDayKeys(day)),limit(501)))
  ]);
  const [sets,cfg,closuresSnap,entriesSnap]=await read;
  if(![sets,cfg,closuresSnap,entriesSnap].every(confirmedServer)||entriesSnap.docs.length>500)throw Error('unconfirmed');
  const rows=sets.docs.map(d=>({_id:d.id,...d.data()}));
  if(!rows.length){
    const old=await getDocsFromServer(collection(db,'schedule'));
    if(!confirmedServer(old))throw Error('unconfirmed');
    if(old.docs.length)rows.push({_id:'legacy',days:Object.fromEntries(old.docs.map(d=>[d.id,d.data().days||[]]))});
  }
  rows.sort((a,b)=>(a.startDate||'').localeCompare(b.startDate||'')||(a.createdAt||0)-(b.createdAt||0));
  const config=cfg.exists()?cfg.data():{};
  if(config.mode==='manual'&&config.activeSetId&&!rows.some(s=>s._id===config.activeSetId))throw Error('unconfirmed');
  const schedule=resolveScheduleSet(day,rows,config);
  return {schedule,closures:closuresSnap.docs.map(d=>d.data()),status:journalFilingStatus(journalRecords(entriesSnap),day)};
}
async function sendFilingReminder(user,day,id,classes,alive){
  const result={sent:[],skipped:0,failed:0};
  const data=await currentFilingEvidence(day);
  const active=()=>user===currentUser&&alive()&&day<=journalTaipeiDate();
  for(const listed of classes){
    const classId=listed._id, weekday=journalWeekday(day);
    if(!active())break;
    if(data.status.filed.has(classId)||data.status.legacy.has(classId)||filingClosure(data.closures,classId,day)){
      result.skipped++;continue;
    }
    try{
      const sent=await runTransaction(db,async tx=>{
        const ref=filingTargetRef(id,day,classId);
        const [snapshot, prior, canonical]=await Promise.all([
          tx.get(doc(db,'classes',classId)),tx.get(ref),
          tx.get(doc(db,'entries',dailyJournalId(classId,day)))
        ]);
        const cls=snapshot.exists()?snapshot.data():null;
        const old=prior.exists()?homeworkStamp(prior.data().at):0;
        if(!active()||!cls||cls.archived||cls.teacherId!==id||canonical.exists()||old&&Date.now()-old<filingCooldown)return false;
        if(!((data.schedule?.classDays?.[classId]||(data.schedule?.classDays?[]:data.schedule?.days?.[id]))||[]).includes(weekday))return false;
        tx.set(ref,{classId,day,at:serverTimestamp()});
        return true;
      });
      if(sent)result.sent.push(classId);else result.skipped++;
    }catch{result.failed++;}
  }
  return result;
}
function appendFilingReminderControls(root,day,missing,valid=()=>true){
  const user=currentUser;
  if(!root||!user?.isAdmin||!validJournalISO(day)||day>journalTaipeiDate()||!missing.length)return;
  const groups=new Map();
  for(const cls of missing){
    const id=cls.teacherId, teacher=teachers.find(t=>t.userId===id);
    if(!teacher)continue;
    if(!groups.has(id))groups.set(id,{name:teacher.name,classes:[]});
    groups.get(id).classes.push(cls);
  }
  if(!groups.size)return;
  const controls=document.createElement('section');controls.className='at-group filing-reminder-controls';
  const label=document.createElement('h4');label.textContent='提醒負責老師';controls.append(label);
  const note=document.createElement('p');note.className='at-note';note.setAttribute('role','status');
  note.textContent='只送站內提醒，不會發 LINE。';controls.append(note);
  let busy=false,selected='';
  const active=()=>user===currentUser&&controls.isConnected&&valid();
  function draw(){
    controls.querySelectorAll('.at-actions').forEach(row=>row.remove());
    for(const [id,g] of groups){
      const row=document.createElement('div');row.className='at-actions';
      const open=document.createElement('button'), pending=g.classes.filter(c=>Date.now()-(filingRound.get(day+'|'+c._id)||0)>=filingCooldown);
      open.type='button';open.className='btn btn-teal btn-sm';
      open.textContent=g.name+'｜'+(pending.length?'提醒 '+pending.length+' 班':'已提醒');
      open.disabled=busy||!pending.length;
      open.onclick=()=>{if(active()){selected=id;draw();}};row.append(open);
      if(selected===id&&pending.length){
        const yes=document.createElement('button'), no=document.createElement('button');
        for(const b of [yes,no]){b.type='button';b.className='btn btn-ghost btn-sm';b.disabled=busy;}
        yes.textContent='確認提醒 '+g.name;no.textContent='取消';
        no.onclick=()=>{selected='';draw();};
        yes.onclick=async()=>{
          if(busy||!active())return;
          busy=true;note.textContent='正在重新核對 '+day+'…';draw();
          try{
            const res=await sendFilingReminder(user,day,id,pending,active);
            if(!active())return;
            for(const cid of res.sent)filingRound.set(day+'|'+cid,Date.now());
            note.textContent=(res.sent.length?'已提醒 '+g.name+'（'+res.sent.length+' 班）。':'沒有新增提醒。')
              +(res.skipped?' '+res.skipped+' 班已填、停課、剛提醒或不符合目前課表。':'')
              +(res.failed?' '+res.failed+' 班無法確認，請重新查詢後再試。':'');
          }catch{if(active())note.textContent='無法核對課表、停課或日誌，沒有送出提醒。';}
          finally{busy=false;selected='';if(active())draw();}
        };
        row.append(yes,no);
      }
      controls.append(row);
    }
  }
  root.append(controls);draw();
}

function renderScheduleStatusBanner() {
  // 兩個位置共用同一份內容：總覽頁 + 周課表頁
  const banners = ['scheduleStatusBanner','scheduleStatusBanner2']
    .map(id => document.getElementById(id)).filter(Boolean);
  if (!banners.length) return;
  const banner = { set innerHTML(v) { banners.forEach(b => b.innerHTML = v); } };
  if(dutyOverviewState!=='ready'){banner.innerHTML='<p>課表或日誌尚未確認，請重新載入。</p>';return;}
  const todayIso = journalTaipeiDate();
  const todayWD = journalWeekday(todayIso);
  const todayStr = todayIso.slice(5).replace('-', '/');

  // 今天有排課的班級
  const nameOfT = id => teachers.find(t => t.userId === id)?.name || id;
  const allScheduled = allClasses.filter(c =>
    !c.archived && (scheduleClassDays[c._id]||[]).includes(todayWD));
  // 停課的班級不列入應填名單
  const closedToday    = allScheduled.map(c => ({c, cl:closureFor(c._id, todayIso)})).filter(x => x.cl);
  const scheduledToday = allScheduled.filter(c => !closureFor(c._id, todayIso));
  if (!scheduledToday.length && !closedToday.length) {
    banner.innerHTML = `<div style="background:rgba(86,204,178,.08);border:1px solid rgba(86,204,178,.2);border-radius:12px;padding:14px;font-size:13px;color:var(--muted)">今天（週${todayWD}）沒有班級排課</div>`;
    return;
  }

  // 今天已經有日誌的班級（任何一位負責老師填的都算）
  const journalState=adminJournalState();
  if(journalState.result!=='ready'||(!journalState.full&&(!journalState.legacyOK||journalState.through!==todayIso))){
    banner.innerHTML='<p>今日日誌尚未確認，請更新後再核對。不能判定為未填。</p>';return;
  }
  const filing = journalFilingStatus([...allEntries,...journalState.todayLegacy], todayIso);
  const classesFiledToday = filing.filed;

  const filed   = scheduledToday.filter(c =>  classesFiledToday.has(c._id));
  const missing = scheduledToday.filter(c => !classesFiledToday.has(c._id) && !filing.legacy.has(c._id));
  const uncertain = scheduledToday.length - filed.length - missing.length;

  // 課表只存星期，不能據此判定各班已下課。以既有 22:00 日誌通報時間做紅色提醒。
  const late = filingReminderDue(todayIso);
  const waitingColor = late ? 'var(--red)' : 'var(--muted)';
  const accent = missing.length ? waitingColor : uncertain ? 'var(--yellow)' : 'var(--teal)';
  banner.innerHTML = `
    <div style="background:var(--surface);border:1px solid var(--border);border-left:3px solid ${accent};border-radius:12px;padding:14px 16px;">
      <div style="font-size:14px;font-weight:700;color:${accent};margin-bottom:10px;">
        ${missing.length
          ? `今天 ${todayStr}（週${todayWD}）還有 ${missing.length} 班${late?'尚未填寫':'待填'}，共 ${allScheduled.length} 班有課${late?'':'（晚上 10 點後提醒未填）'}`
          : uncertain ? `今天 ${uncertain} 班的舊日誌年份待確認`
          : `✅ 今天（週${todayWD} ${todayStr}）應填的 ${filed.length} 個班級都已填寫${closedToday.length?`，另有 ${closedToday.length} 班停課`:''}`}
      </div>
      ${legacyFilingNotice(scheduledToday, filing)}
      ${missing.length ? `<div style="margin-bottom:6px">
        ${groupByTeacher(missing).map(g => `
          <div style="display:flex;align-items:baseline;gap:8px;padding:5px 0;flex-wrap:wrap">
            <span style="font-size:13px;font-weight:700;color:${waitingColor};min-width:76px">${esc(g.teacher)}</span>
            <span style="font-size:12px;color:${waitingColor};opacity:.75">${g.classes.length} 班</span>
            <span style="font-size:12px;color:var(--muted);flex:1;min-width:180px">${g.classes.map(c=>esc(c.name)).join('、')}</span>
          </div>`).join('')}
      </div>` : ''}
      ${filed.length ? `<div style="font-size:12px;color:var(--muted);padding-top:6px;border-top:1px solid rgba(255,255,255,.07)">
        已填寫 ${filed.length} 班：${filed.map(c=>esc(c.name)).join('、')}
      </div>` : ''}
      ${closedToday.length ? `<div style="margin-top:8px"><span style="font-size:12px;color:var(--muted)">停課：</span>${closedToday.map(x=>`<span style="display:inline-block;background:rgba(255,255,255,.08);color:var(--muted);border-radius:20px;padding:3px 10px;font-size:12px;font-weight:700;margin:2px">${esc(x.c.name)}<span style="opacity:.7;font-weight:400">（${esc(x.cl.reason||'停課')}${x.cl.status==='pending'?' · 待確認':''}）</span></span>`).join('')}</div>` : ''}
    </div>`;
  for(const root of banners)appendFilingReminderControls(root,todayIso,missing,()=>journalTaipeiDate()===todayIso);
}

function filingReminderDue(day, now=new Date()) {
  const today = journalTaipeiDate(now.getTime());
  if (day !== today) return day < today;
  const hour = Number(new Intl.DateTimeFormat('en-GB',{
    timeZone:'Asia/Taipei', hour:'2-digit', hourCycle:'h23'
  }).format(now));
  return hour >= 22;
}

window.checkMissingLogs = async function() {
  const dateVal = document.getElementById('checkDate').value;
  if (!dateVal) { showToast('請選擇日期','error'); return; }

  if (!validJournalISO(dateVal)) return;
  const weekday = journalWeekday(dateVal);

  const setForDay  = resolveScheduleSet(dateVal);
  const daysForDay = effectiveClassDays(setForDay);
  const nameOfT2   = id => teachers.find(t => t.userId === id)?.name || id;

  const allSchedOnDay  = allClasses.filter(c => !c.archived && (daysForDay[c._id]||[]).includes(weekday));
  const closedOnDay    = allSchedOnDay.map(c => ({c, cl:closureFor(c._id, dateVal)})).filter(x => x.cl);
  const scheduledOnDay = allSchedOnDay.filter(c => !closureFor(c._id, dateVal));
  const user=currentUser, output=document.getElementById('missingLogsResult');
  const check=++adminFilingCheck;
  let records;
  output.textContent='正在核對這一天的日誌…';
  try {
    records=journalRecords(await getDocsFromServer(query(collection(db,'entries'),where('date','in',journalDayKeys(dateVal)))));
  } catch(e) {
    if(user===currentUser&&check===adminFilingCheck)output.textContent='這一天的日誌讀取失敗，無法判定是否填寫。';return;
  }
  if(user!==currentUser||check!==adminFilingCheck||document.getElementById('checkDate').value!==dateVal)return;
  const filing = journalFilingStatus(records, dateVal);
  const classesFiledOnDay = filing.filed;

  const filed   = scheduledOnDay.filter(c =>  classesFiledOnDay.has(c._id));
  const missing = scheduledOnDay.filter(c => !classesFiledOnDay.has(c._id) && !filing.legacy.has(c._id));
  const late=filingReminderDue(dateVal);
  const waitingColor=late?'var(--red)':'var(--muted)';
  const waitingBg=late?'rgba(255,107,107,.08)':'rgba(255,255,255,.04)';
  const chip = (c, bg, fg, withTeacher) => `<span style="display:inline-block;background:${bg};color:${fg};border-radius:20px;padding:4px 12px;font-size:13px;font-weight:700;margin:3px">${esc(c.name)}${withTeacher?`<span style="opacity:.7;font-weight:400">（${esc(nameOfT2(c.teacherId))}）</span>`:''}</span>`;

  const el = document.getElementById('missingLogsResult');
  if (!scheduledOnDay.length && !closedOnDay.length) {
    el.innerHTML = `<div style="color:var(--muted);font-size:13px;padding:12px 0">${dateVal}（週${weekday}）沒有班級排課</div>`;
    return;
  }
  el.innerHTML = `
    <div style="font-size:13px;color:var(--muted);margin-bottom:12px">${dateVal}（週${weekday}）排課 ${scheduledOnDay.length} 個班級　<span style="opacity:.7">課表：${esc(setForDay?.name||'未設定')}</span></div>
    ${legacyFilingNotice(scheduledOnDay, filing)}
    ${missing.length ? `
    <div style="background:${waitingBg};border:1px solid var(--border);border-radius:10px;padding:14px;margin-bottom:10px;">
      <div style="font-size:13px;font-weight:700;color:${waitingColor};margin-bottom:8px;">${late?'尚未填寫':'待填'}（${missing.length} 個班級）</div>
      <div>${missing.map(c=>chip(c,waitingBg,waitingColor,true)).join('')}</div>
    </div>` : ''}
    ${filed.length ? `
    <div style="background:rgba(86,204,178,.08);border:1px solid rgba(86,204,178,.2);border-radius:10px;padding:14px;">
      <div style="font-size:13px;font-weight:700;color:var(--teal);margin-bottom:8px;">✅ 已填寫（${filed.length} 個班級）</div>
      <div>${filed.map(c=>chip(c,'rgba(86,204,178,.2)','var(--teal)',true)).join('')}</div>
    </div>` : ''}
    ${closedOnDay.length ? `
    <div style="background:rgba(255,255,255,.04);border:1px solid var(--border);border-radius:10px;padding:14px;margin-top:10px;">
      <div style="font-size:13px;font-weight:700;color:var(--muted);margin-bottom:8px;">🚫 停課（${closedOnDay.length} 個班級）</div>
      <div>${closedOnDay.map(x=>`<span style="display:inline-block;background:rgba(255,255,255,.07);color:var(--muted);border-radius:20px;padding:4px 12px;font-size:13px;margin:3px">${esc(x.c.name)}<span style="opacity:.7">（${esc(x.cl.reason||'停課')}${x.cl.status==='pending'?' · 待確認':''}）</span></span>`).join('')}</div>
    </div>` : ''}`;
  appendFilingReminderControls(el,dateVal,missing,()=>adminFilingCheck===check&&document.getElementById('checkDate').value===dateVal);
};

// ── 主管：待填及逾期日誌（獨立查詢，不全量讀取歷史） ──
function filingRangeDays(from,to) {
  if(!validJournalISO(from)||!validJournalISO(to)||from>to||to>journalTaipeiDate())return null;
  const days=[], d=new Date(from+'T00:00:00Z');
  while(d.toISOString().slice(0,10)<=to){
    if(days.length>=31)return null;
    days.push(d.toISOString().slice(0,10));d.setUTCDate(d.getUTCDate()+1);
  }
  return days;
}
window.invalidateFilingRange=function(){
  filingRangeTicket++;
  document.getElementById('adminFilingResults').textContent='日期已變更，請按查詢／更新。';
};
window.setFilingRange=function(count){
  if(!currentUser?.isAdmin)return;
  const today=journalTaipeiDate(), d=new Date(today+'T00:00:00Z');
  d.setUTCDate(d.getUTCDate()-count+1);
  document.getElementById('filingFrom').value=d.toISOString().slice(0,10);
  document.getElementById('filingTo').value=today;
  return window.checkFilingRange();
};
window.checkFilingRange=async function(){
  const user=currentUser, root=document.getElementById('adminFilingResults');
  if(!user?.isAdmin||document.getElementById('admin-tab-filing').style.display==='none')return;
  const from=document.getElementById('filingFrom').value,to=document.getElementById('filingTo').value;
  const days=filingRangeDays(from,to),ticket=++filingRangeTicket;
  const live=()=>currentUser===user&&ticket===filingRangeTicket&&document.getElementById('admin-tab-filing').style.display!=='none'
    &&document.getElementById('filingFrom').value===from&&document.getElementById('filingTo').value===to;
  if(!days){root.textContent='請選有效日期，最多 31 天且不可查未來日期。';return;}
  root.textContent='正在核對課表、停課及日誌…';
  try{
    const keys=[...new Set(days.flatMap(journalDayKeys))];
    const reads=[];
    for(let i=0;i<keys.length;i+=30)reads.push(getDocsFromServer(query(collection(db,'entries'),where('date','in',keys.slice(i,i+30)),limit(1001))));
    const [sets,cfg,closed,classes,...entries]=await Promise.all([
      getDocsFromServer(collection(db,'scheduleSets')),
      getDocFromServer(doc(db,'scheduleConfig','current')),
      getDocsFromServer(collection(db,'closures')),
      getDocsFromServer(collection(db,'classes')),
      ...reads
    ]);
    if(!live())return;
    if(![sets,cfg,closed,classes,...entries].every(confirmedServer)||entries.some(s=>s.docs.length>1000))throw Error('unconfirmed');
    const schedules=sets.docs.map(d=>({_id:d.id,...d.data()}));
    if(!schedules.length){
      const old=await getDocsFromServer(collection(db,'schedule'));
      if(!confirmedServer(old))throw Error('unconfirmed');
      if(old.docs.length)schedules.push({_id:'legacy',name:'舊課表',days:Object.fromEntries(old.docs.map(d=>[d.id,d.data().days||[]]))});
    }
    schedules.sort((a,b)=>(a.startDate||'').localeCompare(b.startDate||'')||(a.createdAt||0)-(b.createdAt||0));
    const config=cfg.exists()?cfg.data():{};
    if(config.mode==='manual'&&config.activeSetId&&!schedules.some(s=>s._id===config.activeSetId))throw Error('unconfirmed');
    const blocks=closed.docs.map(d=>d.data()), activeClasses=classes.docs.map(d=>({_id:d.id,...d.data()})).filter(c=>!c.archived);
    const records=entries.flatMap(journalRecords), rows=[], unknown=[];
    let overdue=0,waiting=0,legacy=0,filed=0,stopped=0;
    for(const day of days){
      const set=resolveScheduleSet(day,schedules,config);
      if(!set){unknown.push(day);continue;}
      const weekday=journalWeekday(day), status=journalFilingStatus(records,day), due=filingReminderDue(day);
      const missing=[], uncertain=[];
      for(const c of activeClasses){
        const scheduled=(set.classDays?.[c._id]||(set.classDays?[]:set.days?.[c.teacherId])||[]).includes(weekday);
        if(!scheduled)continue;
        if(filingClosure(blocks,c._id,day)){stopped++;continue;}
        if(status.filed.has(c._id)){filed++;continue;}
        if(status.legacy.has(c._id)){legacy++;uncertain.push(c);continue;}
        missing.push(c);if(due)overdue++;else waiting++;
      }
      if(missing.length||uncertain.length)rows.push({day,due,missing,uncertain});
    }
    if(!live())return;
    root.replaceChildren();
    const summary=document.createElement('section');summary.className='card';
    const heading=document.createElement('h3');heading.className='card-title';
    heading.textContent='逾期未填 '+overdue+' 筆・未到期待填 '+waiting+' 筆';
    const sub=document.createElement('p');sub.className='at-note';
    sub.textContent=from+' ～ '+to+'　已填 '+filed+' 筆｜停課 '+stopped+' 筆｜年份待確認 '+legacy+' 筆（以班級 × 日期計算）';
    summary.append(heading,sub);
    if(unknown.length){
      const note=document.createElement('p');note.className='at-note';note.textContent='課表未設定，無法判定：'+unknown.join('、');summary.append(note);
    }
    if(!overdue&&!waiting&&!legacy&&!unknown.length){
      const note=document.createElement('p');note.textContent='這段日期沒有未完成日誌。';summary.append(note);
    }
    root.append(summary);
    for(const row of rows.reverse()){
      const section=document.createElement('section');section.className='card';
      const title=document.createElement('h3');title.className='card-title';title.textContent=row.day+'（'+(row.due?'逾期未填':'待填，22:00 前不催')+'）';
      section.append(title);
      for(const c of row.missing){
        const line=document.createElement('div');line.className='at-actions';
        const name=document.createElement('span');
        name.textContent=(c.name||c._id)+'｜'+(teachers.find(t=>t.userId===c.teacherId)?.name||c.teacherId||'未指派老師');
        const stop=document.createElement('button');stop.type='button';stop.className='btn btn-ghost btn-sm';
        stop.textContent='登記停課';stop.onclick=()=>{if(live())window.openFilingClosure(row.day,c._id);};
        line.append(name,stop);section.append(line);
      }
      if(row.uncertain.length){
        const note=document.createElement('p');note.className='at-note';
        note.textContent='年份待確認（不催繳）：'+row.uncertain.map(c=>c.name||c._id).join('、');section.append(note);
      }
      if(row.due)appendFilingReminderControls(section,row.day,row.missing,live);
      root.append(section);
    }
  }catch{if(live())root.textContent='無法確認課表、停課或日誌；未判定為未填。請重新查詢。';}
};
window.openFilingClosure=async function(day,classId){
  if(!currentUser?.isAdmin||!validJournalISO(day)||day>journalTaipeiDate())return;
  const selected=selectAdminPage('closures');
  if(!selected)return;
  renderAdminJournalScope();selected.focus();
  await window.renderClosureAdmin({day,classId});
};

// ── ADMIN EDIT ENTRY ──
let adminEditingEntry = null;

window.openAdminEditModal = function(entryId) {
  const entry = allEntries.find(e=>e._id===entryId);
  if (!entry) return;
  adminEditingEntry = entry;

  const sts = entry.students||[];
  const attMap = entry.attendance||{};
  const entryExams = entry.exams?.length
    ? entry.exams
    : (Object.keys(entry.scores||{}).some(k=>entry.scores[k]!==''&&entry.scores[k]!=null)
        ? [{id:0, range:'', mode:'score', maxScore:entry.maxScore||100, scores:{...entry.scores}}]
        : [{id:0, range:'', mode:'score', maxScore:100, scores:{}}]);

  const modal = document.getElementById('adminEditModal');
  document.getElementById('adminEditTitle').textContent = `編輯日誌 — ${entry.teacherName} · ${entry.className} · ${entry.date}`;

  // Attendance
  document.getElementById('adminEditAttendance').innerHTML = sts.map(s=>{
    const st=normAtt(attMap[s]);
    return `<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
      <span style="min-width:60px;font-weight:700;font-size:14px">${esc(s)}</span>
      <select id="adm_att_${esc(s.replace(/\s/g,'_'))}" style="background:var(--surface3);border:1px solid rgba(255,255,255,.12);border-radius:8px;padding:6px 10px;color:var(--text);font-family:inherit;font-size:13px;outline:none;cursor:pointer">
        ${ATT_STATES.map(a=>`<option value="${a}"${a===st?' selected':''}>${ATT_LABELS[a]}</option>`).join('')}
      </select>
    </div>`;
  }).join('');

  // Homework
  document.getElementById('adminEditHomework').innerHTML = sts.map(s=>{
    const hw=journalHomework(entry,s) ?? 'good';
    return `<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
      <span style="min-width:60px;font-weight:700;font-size:14px">${esc(s)}</span>
      <select id="adm_hw_${esc(s.replace(/\s/g,'_'))}" style="background:var(--surface3);border:1px solid rgba(255,255,255,.12);border-radius:8px;padding:6px 10px;color:var(--text);font-family:inherit;font-size:13px;outline:none;cursor:pointer">
        <option value="" disabled hidden>${JOURNAL_LEAVE_NA}</option>
        ${HW_STATES.map(h=>`<option value="${h}"${h===hw?' selected':''}>${HW_LABELS[h]}</option>`).join('')}
      </select>
    </div>`;
  }).join('');

  // Rating
  document.getElementById('adminEditRating').innerHTML = sts.map(s=>{
    const r=journalRating(entry,s) ?? 0;
    return `<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
      <span style="min-width:60px;font-weight:700;font-size:14px">${esc(s)}</span>
      <select id="adm_rat_${esc(s.replace(/\s/g,'_'))}" style="background:var(--surface3);border:1px solid rgba(255,255,255,.12);border-radius:8px;padding:6px 10px;color:var(--text);font-family:inherit;font-size:13px;outline:none;cursor:pointer">
        <option value="" disabled hidden>${JOURNAL_LEAVE_NA}</option>
        <option value="0"${r===0?' selected':''}>未評分</option>
        ${[1,2,3,4,5].map(i=>`<option value="${i}"${r===i?' selected':''}>${'⭐'.repeat(i)} ${i}分</option>`).join('')}
      </select>
    </div>`;
  }).join('');
  const attControls = document.querySelectorAll('#adminEditAttendance select');
  const hwControls = document.querySelectorAll('#adminEditHomework select');
  const ratingControls = document.querySelectorAll('#adminEditRating select');
  attControls.forEach((control,index)=>{
    const sync = ()=>{
      const disabled = !journalParticipationAppliesToStatus(control.value);
      for (const field of [hwControls[index],ratingControls[index]]) {
        if (disabled && !field.disabled) field.dataset.beforeLeave = field.value;
        if (!disabled && field.disabled) field.value = field.dataset.beforeLeave;
        if (disabled) field.value = '';
        field.disabled = disabled;
      }
    };
    control.addEventListener('change',sync);
    sync();
  });

  // Exams
  document.getElementById('adminEditExams').innerHTML = entryExams.map((ex,ei)=>{
    const isGrade=ex.mode==='grade';
    return `<div style="background:rgba(255,255,255,.04);border:1px solid var(--border);border-radius:10px;padding:12px;margin-bottom:10px">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap">
        <span style="font-size:13px;font-weight:700;color:var(--teal)">考試 ${ei+1}</span>
        <input value="${esc(ex.range||'')}" placeholder="考試範圍"
          id="adm_ex_range_${ei}"
          style="flex:1;min-width:120px;background:var(--surface3);border:1px solid rgba(255,255,255,.12);border-radius:8px;padding:6px 10px;color:var(--text);font-family:inherit;font-size:13px;outline:none">
        <span style="font-size:12px;color:var(--muted)">模式：${isGrade?'等第':'分數'}　滿分：${ex.maxScore||100}</span>
      </div>
      ${sts.map(s=>{
        const val=ex.scores?.[s]||'';
        const input=isGrade
          ? `<select id="adm_sc_${ei}_${esc(s.replace(/\s/g,'_'))}" style="width:90px;background:var(--surface3);border:1px solid rgba(255,255,255,.12);border-radius:8px;padding:5px 8px;color:var(--text);font-family:inherit;font-size:13px;cursor:pointer;outline:none"><option value="">—</option>${GRADES.map(g=>`<option value="${g}"${g===val?' selected':''}>${g}</option>`).join('')}</select>`
          : `<input type="number" id="adm_sc_${ei}_${esc(s.replace(/\s/g,'_'))}" value="${esc(val)}" placeholder="—" min="0" style="width:72px;background:var(--surface3);border:1px solid rgba(255,255,255,.12);border-radius:8px;padding:5px 8px;color:var(--text);font-family:inherit;font-size:14px;text-align:center;outline:none">`;
        return `<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px"><span style="min-width:60px;font-weight:700;font-size:14px">${esc(s)}</span>${input}</div>`;
      }).join('')}
    </div>`;
  }).join('');

  // Course info
  document.getElementById('adminEditProgress').value = entry.todayProgress||'';
  document.getElementById('adminEditHomeworkNote').value = entry.todayHomework||'';
  document.getElementById('adminEditNextExam').value = entry.nextExam||'';
  document.getElementById('adminEditNotes').value = entry.notes||'';
  const field = document.getElementById('adminEditDate');
  const dated = validJournalISO(entry.date);
  field.type = dated ? 'date' : 'text';
  field.readOnly = !dated;
  field.value = journalDateLabel(entry);
  document.getElementById('adminEditWeekday').value = entry.weekday||'';

  modal.classList.add('show');
};

window.closeAdminEditModal = function() {
  document.getElementById('adminEditModal').classList.remove('show');
  adminEditingEntry = null;
};

window.saveAdminEdit = async function() {
  if (!adminEditingEntry) return;
  const entry = adminEditingEntry;
  const editDate = validJournalISO(entry.date) ? document.getElementById('adminEditDate').value : entry.date;
  if (validJournalISO(entry.date) && !validJournalISO(editDate)) { showToast('請選擇完整上課日期','error'); return; }
  if(editDate!==entry.date) {
    const user=currentUser;
    try {
      const sameDay=await getDocsFromServer(query(collection(db,'entries'),where('date','==',editDate)));
      if(user!==currentUser||entry!==adminEditingEntry||document.getElementById('adminEditDate').value!==editDate)return;
      if(sameDay.docs.some(d=>d.id!==entry._id&&d.data().classId===entry.classId)){
        showToast('這個班級在該日已有日誌；請直接編輯原紀錄','error');return;
      }
    } catch(e) {showToast('無法核對該日是否已有日誌，尚未儲存。請重試。','error');return;}
  }
  const sts   = entry.students||[];
  const entryExams = entry.exams?.length
    ? entry.exams
    : (Object.keys(entry.scores||{}).length
        ? [{id:0, range:'', mode:'score', maxScore:entry.maxScore||100, scores:{...entry.scores}}]
        : [{id:0, range:'', mode:'score', maxScore:100, scores:{}}]);

  // Collect attendance
  const newAtt = {};
  sts.forEach(s=>{
    const el=document.getElementById('adm_att_'+s.replace(/\s/g,'_'));
    newAtt[s]=el?el.value:'present';
  });
  // Collect homework
  const newHw = {};
  sts.forEach(s=>{
    const el=document.getElementById('adm_hw_'+s.replace(/\s/g,'_'));
    if (journalParticipationApplies(newAtt,s)) newHw[s]=el?el.value:'good';
  });
  // Collect rating
  const newRating = {};
  sts.forEach(s=>{
    const el=document.getElementById('adm_rat_'+s.replace(/\s/g,'_'));
    if (journalParticipationApplies(newAtt,s)) newRating[s]=el?parseInt(el.value)||0:0;
  });
  // Collect exams
  const newExams = entryExams.map((ex,ei)=>{
    const newScores={};
    sts.forEach(s=>{
      const el=document.getElementById(`adm_sc_${ei}_${s.replace(/\s/g,'_')}`);
      newScores[s]=el?el.value:'';
    });
    const rangeEl=document.getElementById(`adm_ex_range_${ei}`);
    return {...ex, range:rangeEl?rangeEl.value:ex.range, scores:newScores};
  });

  const updated = {
    ...entry,
    date: editDate,
    weekday: validJournalISO(editDate) ? journalWeekday(editDate) : entry.weekday,
    attendance: newAtt, homework: newHw, classRating: newRating, exams: newExams,
    todayProgress: document.getElementById('adminEditProgress').value,
    todayHomework: document.getElementById('adminEditHomeworkNote').value,
    nextExam: document.getElementById('adminEditNextExam').value,
    notes: document.getElementById('adminEditNotes').value,
    editedByAdmin: true, editedAt: Date.now()
  };
  delete updated._id;

  showLoading('儲存中...');
  try {
    await updateDoc(doc(db,'entries',entry._id), updated);
    showToast('✅ 日誌已更新');
    closeAdminEditModal();
    await adminLoadAll();
    adminRenderEntries();
  } catch(e) { showToast('❌ 儲存失敗：'+e.message,'error'); }
  hideLoading();
};

// ── ADMIN CLASS REPORT ──
window.generateClassReport = async function() {
  const seq = beginReport('classReportOutput');
  const classSelect=document.getElementById('classReportSelect');
  const classId=classSelect.value;
  const selectedName=classSelect.selectedOptions[0]?.dataset.name;
  const startStr = document.getElementById('classReportStart').value;
  const endStr   = document.getElementById('classReportEnd').value;
  if (!classId) { showToast('請選擇班級','error'); return; }

  const startDate = startStr;
  const endDate = endStr;
  if (startDate && endDate && startDate > endDate) { showToast('起日不能晚於迄日','error'); return; }

  const records=await adminJournalForReport(startDate,endDate);
  if(!records){showToast('日誌讀取失敗，未產生報表。請重試。','error');return;}
  if(reportPrintState['classReportOutput']?.seq!==seq) return;
  if(document.getElementById('classReportSelect').value!==classId || document.getElementById('classReportStart').value!==startDate || document.getElementById('classReportEnd').value!==endDate)return;
  const classEntries = records.filter(e=>{
    if (journalClassReportKey(e) !== classId) return false;
    return journalInRange(e, startDate, endDate);
  }).sort(compareJournalDates);

  const outEl = document.getElementById('classReportOutput');
  if (!classEntries.length) {
    outEl.innerHTML=(startDate || endDate ? legacyJournalHint : '') + '<div style="color:var(--muted);padding:20px;text-align:center">此範圍內無資料</div>';
    return;
  }

  // Normalize entries: ensure all have e.exams (compat with old e.scores)
  const normalizedEntries = classEntries.map(e => {
    if (e.exams?.length) return e;
    if (Object.keys(e.scores||{}).some(k=>e.scores[k]!==''&&e.scores[k]!=null)) {
      return {...e, exams:[{id:0,range:'',mode:'score',maxScore:e.maxScore||100,scores:e.scores}]};
    }
    return {...e, exams:[]};
  });

  const dates   = normalizedEntries.map(e=>journalDateLabel(e));
  const allStus = [...new Set(normalizedEntries.flatMap(e=>e.students||[]))];
  const className=selectedName||normalizedEntries[0].className||'班級';
  const teacherLabels=new Map();
  for(const e of normalizedEntries) {
    const key=e.teacherId || e.teacherName;
    if(key && !teacherLabels.has(key))
      teacherLabels.set(key,teachers.find(t=>t.userId===e.teacherId)?.name || e.teacherName || '未記錄老師');
  }
  const teacherName=[...teacherLabels.values()].join('、');

  let html = `<div style="font-size:16px;font-weight:900;color:var(--purple);margin-bottom:4px">🏫 ${esc(className)}</div>
    <div style="font-size:12px;color:var(--muted);margin-bottom:16px">授課老師：${esc(teacherName)}　共 ${normalizedEntries.length} 筆記錄　${startStr||''}${startStr&&endStr?' ～ ':''}${endStr||''}</div>`;

  html += buildAttTable(normalizedEntries, dates, allStus);
  html += buildHwTable(normalizedEntries, dates, allStus);

  const allExamSlots = Math.max(...normalizedEntries.map(e=>(e.exams||[]).length), 0);
  for (let ei=0; ei<allExamSlots; ei++) {
    const scoreEntries = normalizedEntries.filter(e=>(e.exams||[])[ei]);
    if (scoreEntries.length) {
      const label = scoreEntries[0].exams[ei].range || `考試${ei+1}`;
      html += adminBuildScoreTable(scoreEntries, allStus, ei, label);
    }
  }
  html += buildRatingTable(normalizedEntries, dates, allStus);

  if (!commitReport('classReportOutput', seq, `<div style="font-family:'Noto Sans TC',sans-serif;padding:20px;color:#000;background:#fff"><h2>百宏文教機構 · 班級報表</h2>${html}</div>`)) return;
  outEl.innerHTML = (startDate || endDate ? legacyJournalHint : '') + html;
  showToast('✅ 班級報表已產生');
};

function buildRatingTable(es, dates, students) {
  if (!es.some(e=>students.some(s=>journalRating(e,s)>0))) return '';
  let t=`<div style="margin-bottom:20px"><div style="font-size:14px;font-weight:700;color:var(--teal);margin-bottom:10px">⭐ 上課評分</div><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13px">
    <thead><tr style="background:rgba(255,255,255,.06)">
      <th style="padding:8px 10px;text-align:left;border:1px solid var(--border)">學生</th>
      ${dates.map(d=>`<th style="padding:8px 6px;border:1px solid var(--border);min-width:52px;text-align:center">${d}</th>`).join('')}
      <th style="padding:8px;border:1px solid var(--border);text-align:center">平均</th>
    </tr></thead><tbody>`;
  students.forEach(s=>{
    const vals=es.map(e=>journalRating(e,s));
    const rated=vals.filter(v=>v>0);
    const avg=rated.length?(rated.reduce((a,b)=>a+b,0)/rated.length).toFixed(1):null;
    t+=`<tr><td style="padding:8px 10px;border:1px solid var(--border);font-weight:700">${esc(s)}</td>
      ${vals.map(v=>`<td style="padding:6px;border:1px solid var(--border);text-align:center;color:${v?RATING_COLORS[v]:'var(--muted)'}">${v===null?JOURNAL_LEAVE_NA:v?'⭐'.repeat(v):'-'}</td>`).join('')}
      <td style="padding:8px;border:1px solid var(--border);text-align:center;font-weight:700;color:${avg?RATING_COLORS[Math.round(parseFloat(avg))]:'var(--muted)'}">${avg?avg+'分':'-'}</td>
    </tr>`;
  });
  return t+`</tbody></table></div></div>`;
}

function adminBuildScoreTable(scoreEntries, students, examIdx, label) {
  let t=`<div style="margin-bottom:20px"><div style="font-size:14px;font-weight:700;color:var(--teal);margin-bottom:10px">🏆 ${esc(label)}</div><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13px">
    <thead><tr style="background:rgba(255,255,255,.06)">
      <th style="padding:8px 10px;text-align:left;border:1px solid var(--border)">學生</th>
      ${scoreEntries.map(e=>{const ex=(e.exams||[])[examIdx];return `<th style="padding:8px 6px;border:1px solid var(--border);min-width:70px;text-align:center">${esc(journalDateLabel(e))}<br><span style="font-size:10px;color:var(--muted)">${ex?.mode==='grade'?'等第':'滿分'+esc(ex?.maxScore||100)}</span></th>`;}).join('')}
      <th style="padding:8px;border:1px solid var(--border);text-align:center">平均%</th>
    </tr></thead><tbody>`;
  students.forEach(s=>{
    const pcts=scoreEntries.map(e=>{const ex=(e.exams||[])[examIdx];const v=ex?.scores?.[s];if(!v)return null;if(GRADES.includes(String(v)))return null;return Math.round(parseFloat(v)/(ex.maxScore||100)*100);}).filter(p=>p!==null);
    const avg=pcts.length?Math.round(pcts.reduce((a,b)=>a+b,0)/pcts.length):null;
    t+=`<tr><td style="padding:8px 10px;border:1px solid var(--border);font-weight:700">${esc(s)}</td>
      ${scoreEntries.map(e=>{const ex=(e.exams||[])[examIdx];const v=ex?.scores?.[s];const has=v!==''&&v!=null;const isGrade=has&&GRADES.includes(String(v));if(isGrade){return `<td style="padding:8px;border:1px solid var(--border);text-align:center;font-weight:700;color:${GRADE_COLORS[v]||'var(--text)'}">${esc(v)}</td>`;}const pct=has?Math.round(parseFloat(v)/(ex.maxScore||100)*100):null;const bg=!has?'':pct>=90?'rgba(86,204,178,.25)':pct>=60?'rgba(255,209,102,.2)':'rgba(255,107,107,.25)';const tc=!has?'var(--muted)':pct>=90?'#56ccb2':pct>=60?'#ffd166':'#ff6b6b';return `<td style="padding:8px;border:1px solid var(--border);text-align:center;background:${bg};color:${tc};font-weight:700">${has?`${esc(v)}<br><span style="font-size:10px">${pct}%</span>`:'—'}</td>`;}).join('')}
      <td style="padding:8px;border:1px solid var(--border);text-align:center;font-weight:900;color:${avg===null?'var(--muted)':avg>=90?'#56ccb2':avg>=60?'#ffd166':'#ff6b6b'}">${avg!==null?avg+'%':'—'}</td>
    </tr>`;
  });
  return t+`</tbody></table></div></div>`;
}

window.adminPrintClassReport = function() {
  printReportSnapshot('classReportOutput', 'adminPrintArea');
};

// ── PROMOTE / TRANSFER ──
let allClasses   = []; // loaded fresh for promote tab
let promoteSource = null;
let promoteBusy = false;

async function renderPromoteTab() {
  // Load all classes fresh
  promoteSource = null;
  showLoading('載入班級...');
  try {
    const snap = await getDocs(collection(db,'classes'));
    allClasses = snap.docs.map(d=>({_id:d.id,...d.data()})).sort((a,b)=>(a.name||'').localeCompare(b.name||''));
  } catch(e) { console.error(e); allClasses=[]; }
  hideLoading();

  renderPromoteClassList();
  populateTransferSelects();
  document.getElementById('promotePanel').style.display='none';
}

// ══════════════════════════════════════════════════════════════
// 👥 班級協作老師（共同授課 / 職務代理）
// ══════════════════════════════════════════════════════════════
let memberPanelClassId = null;

window.openMemberPanel = function(classId) {
  memberPanelClassId = classId;
  const cls = allClasses.find(c => c._id === classId);
  if (!cls) return;
  const owner = teachers.find(t => t.userId === cls.teacherId);
  const members = cls.members || [];
  const available = teachers.filter(t =>
    t.userId !== cls.teacherId && !members.some(m => m.teacherId === t.userId));

  let panel = document.getElementById('memberPanel');
  if (!panel) {
    panel = document.createElement('div');
    panel.id = 'memberPanel';
    document.getElementById('promoteClassList').parentNode.insertBefore(panel, document.getElementById('promoteClassList'));
  }
  panel.innerHTML = `
    <div class="card" style="border:1px solid var(--purple);background:rgba(123,97,255,.06);margin-bottom:16px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
        <div class="card-title" style="margin:0">👥 ${esc(cls.name)} — 協作老師</div>
        <button class="btn btn-ghost btn-sm" onclick="closeMemberPanel()">✕ 關閉</button>
      </div>
      <div style="font-size:12px;color:var(--muted);margin-bottom:14px">
        主要負責：<strong style="color:var(--text)">${esc(owner?.name || cls.teacherId)}</strong>　
        協作老師可以填寫、編輯這個班的日誌，並上傳作業抽查照片。
      </div>

      ${members.length ? `<div style="margin-bottom:14px">
        ${members.map((m,i) => {
          const on = m.type!=='sub' || ((!m.from||m.from<=todayISO()) && (!m.to||todayISO()<=m.to));
          return `<div style="display:flex;align-items:center;gap:10px;padding:9px 12px;background:var(--surface3);border:1px solid var(--border);border-radius:10px;margin-bottom:6px;opacity:${on?1:.5}">
            <div style="flex:1">
              <span style="font-size:14px;font-weight:700">${esc(m.teacherName)}</span>
              <span style="font-size:11px;font-weight:700;border-radius:20px;padding:2px 9px;margin-left:8px;background:${m.type==='sub'?'rgba(255,209,102,.15);color:var(--yellow)':'rgba(123,97,255,.15);color:var(--purple)'}">
                ${m.type==='sub' ? '🔄 職務代理' : '👥 共同授課'}
              </span>
              ${m.type==='sub' ? `<div style="font-size:12px;color:var(--muted);margin-top:3px">
                ${esc(m.from||'不限')} ～ ${esc(m.to||'不限')}${on?'':'　·　已失效'}
              </div>` : ''}
            </div>
            <button class="btn btn-sm" style="background:rgba(255,107,107,.15);color:var(--red)" onclick="removeMember(${i})">移除</button>
          </div>`;
        }).join('')}
      </div>` : '<div style="font-size:13px;color:var(--muted);margin-bottom:14px">目前沒有協作老師</div>'}

      ${available.length ? `
      <div style="padding-top:14px;border-top:1px solid var(--border)">
        <label class="field-label">新增協作老師</label>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">
          <select class="select-input" id="memberTeacherSel" style="margin:0">
            ${available.map(t => `<option value="${esc(t.userId)}" data-name="${esc(t.name)}">${esc(t.name)}</option>`).join('')}
          </select>
          <select class="select-input" id="memberTypeSel" onchange="toggleMemberDates()" style="margin:0">
            <option value="co">👥 共同授課（無期限）</option>
            <option value="sub">🔄 職務代理（限期間）</option>
          </select>
        </div>
        <div id="memberDateRow" style="display:none;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">
          <div><label class="field-label">代理起日</label><input type="date" class="field-input" id="memberFrom" style="margin:0"></div>
          <div><label class="field-label">代理迄日</label><input type="date" class="field-input" id="memberTo" style="margin:0"></div>
        </div>
        <button class="btn btn-purple" style="width:100%;padding:11px" onclick="addMember()">➕ 加入</button>
      </div>` : '<div style="font-size:12px;color:var(--muted)">沒有其他老師可以加入</div>'}
    </div>`;
  panel.scrollIntoView({behavior:'smooth', block:'center'});
};

window.closeMemberPanel = function() {
  memberPanelClassId = null;
  const p = document.getElementById('memberPanel');
  if (p) p.remove();
};

window.toggleMemberDates = function() {
  const isSub = document.getElementById('memberTypeSel').value === 'sub';
  document.getElementById('memberDateRow').style.display = isSub ? 'grid' : 'none';
};

async function saveMembers(members) {
  const cls = allClasses.find(c => c._id === memberPanelClassId);
  if (!cls) return;
  showLoading('儲存中...');
  try {
    // memberIds 是給 Firestore array-contains 查詢用的扁平索引
    await updateDoc(doc(db,'classes',cls._id), {
      members,
      memberIds: members.map(m => m.teacherId),
      updatedAt: Date.now()
    });
    cls.members   = members;
    cls.memberIds = members.map(m => m.teacherId);
    renderPromoteClassList();
    openMemberPanel(cls._id);
    showToast('💾 已更新協作老師');
  } catch(e) { showToast('❌ 儲存失敗：'+e.message,'error'); }
  hideLoading();
}

window.addMember = function() {
  const sel  = document.getElementById('memberTeacherSel');
  const type = document.getElementById('memberTypeSel').value;
  const opt  = sel.selectedOptions[0];
  if (!opt) return;
  const from = type==='sub' ? document.getElementById('memberFrom').value : '';
  const to   = type==='sub' ? document.getElementById('memberTo').value   : '';
  if (type==='sub' && !to) { showToast('職務代理請至少填寫迄日','error'); return; }
  if (from && to && from > to) { showToast('起日不能晚於迄日','error'); return; }

  const cls = allClasses.find(c => c._id === memberPanelClassId);
  saveMembers([...(cls.members||[]), {
    teacherId: opt.value, teacherName: opt.dataset.name, type, from, to, addedAt: Date.now()
  }]);
};

window.removeMember = function(idx) {
  const cls = allClasses.find(c => c._id === memberPanelClassId);
  const m = (cls.members||[])[idx];
  if (!m) return;
  if (!confirm(`確定將 ${m.teacherName} 從「${cls.name}」移除？\n他將無法再存取這個班級的日誌。`)) return;
  saveMembers((cls.members||[]).filter((_,i) => i !== idx));
};

function renderPromoteClassList() {
  const el = document.getElementById('promoteClassList');
  if (!allClasses.length) { el.innerHTML='<div style="color:var(--muted);font-size:13px">尚無班級資料</div>'; return; }

  // Group by teacher
  const byTeacher = {};
  allClasses.forEach(c => {
    const tid = c.teacherId||'unknown';
    if (!byTeacher[tid]) byTeacher[tid] = {name: teachers.find(t=>t.userId===tid)?.name||tid, classes:[]};
    byTeacher[tid].classes.push(c);
  });

  el.innerHTML = Object.values(byTeacher).map(g => `
    <div style="margin-bottom:16px;">
      <div style="font-size:12px;font-weight:700;color:var(--muted);letter-spacing:1px;margin-bottom:8px;">👤 ${esc(g.name)}</div>
      ${g.classes.map(c => {
        const isArchived = c.archived;
        return `<div style="display:flex;align-items:center;gap:10px;padding:10px 12px;background:${isArchived?'rgba(255,255,255,.03)':'rgba(255,255,255,.05)'};border:1px solid ${isArchived?'var(--border)':'rgba(86,204,178,.15)'};border-radius:10px;margin-bottom:6px;opacity:${isArchived?'.5':'1'}">
          <div style="flex:1">
            <span style="font-size:14px;font-weight:700">${esc(c.name)}</span>
            ${isArchived?'<span style="margin-left:8px;font-size:11px;background:rgba(255,255,255,.1);border-radius:10px;padding:2px 8px;color:var(--muted)">已封存</span>':''}
            <div style="font-size:12px;color:var(--muted);margin-top:2px">${(c.students||[]).length}人：${esc((c.students||[]).slice(0,4).join('、'))}${(c.students||[]).length>4?'…':''}</div>
            ${(c.members||[]).length ? `<div style="margin-top:5px;display:flex;flex-wrap:wrap;gap:4px">
              ${c.members.map(m => {
                const on = m.type!=='sub' || ((!m.from||m.from<=todayISO()) && (!m.to||todayISO()<=m.to));
                const col = m.type==='sub' ? 'var(--yellow)' : 'var(--purple)';
                return `<span style="font-size:11px;font-weight:700;border-radius:20px;padding:2px 9px;background:${esc(col)}1f;color:${esc(col)};opacity:${on?1:.4}">
                  ${m.type==='sub'?'🔄':'👥'} ${esc(m.teacherName)}${m.type==='sub'&&m.to?`（至 ${m.to}）`:''}${on?'':'　已失效'}
                </span>`;
              }).join('')}
            </div>` : ''}
          </div>
          ${!isArchived ? `
            <button ${journalAction('click','openAdminClassModal',c._id)} style="background:rgba(255,255,255,.07);border:1px solid var(--border);border-radius:8px;padding:7px 12px;color:var(--muted);font-family:inherit;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap">✏️ 編輯</button>
            <button ${journalAction('click','openMemberPanel',c._id)} style="background:rgba(123,97,255,.15);border:1px solid rgba(123,97,255,.3);border-radius:8px;padding:7px 12px;color:var(--purple);font-family:inherit;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap">👥 協作</button>
            <button ${journalAction('click','openPromotePanel',c._id)} style="background:linear-gradient(135deg,var(--teal),#2ecc71);border:none;border-radius:8px;padding:7px 14px;color:#0d1117;font-family:inherit;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap">🎓 升班</button>
            <button ${journalAction('click','archiveClass',c._id,c.name)} style="background:rgba(255,107,107,.15);border:1px solid rgba(255,107,107,.3);border-radius:8px;padding:7px 12px;color:var(--red);font-family:inherit;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap">📦 封存</button>
          ` : `
            <button ${journalAction('click','unarchiveClass',c._id,c.name)} style="background:rgba(255,255,255,.07);border:1px solid var(--border);border-radius:8px;padding:7px 12px;color:var(--muted);font-family:inherit;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap">🔓 解封</button>
          `}
        </div>`;
      }).join('')}
    </div>`).join('');
}

window.openPromotePanel = function(classId) {
  const cls = allClasses.find(c=>c._id===classId);
  if (!currentUser?.isAdmin || promoteBusy || !cls || cls.archived) return;
  promoteSource = {...cls,students:[...(cls.students||[])]};

  const teacher = teachers.find(t=>t.userId===cls.teacherId);
  document.getElementById('promoteSourceName').textContent  = cls.name;
  document.getElementById('promoteSourceName2').textContent = cls.name;
  document.getElementById('promoteSourceTeacher').textContent = teacher?.name||cls.teacherId;
  document.getElementById('promoteNewName').value = '';
  document.getElementById('promoteNewName').placeholder = '例：' + cls.name.replace(/五/g,'六').replace(/六/g,'國一');

  // Teacher select
  const tSel = document.getElementById('promoteNewTeacher');
  tSel.innerHTML = '<option value="">-- 沿用原老師 --</option>' +
    teachers.map(t=>`<option value="${esc(t.userId)}"${t.userId===cls.teacherId?' selected':''}>${esc(t.name)}</option>`).join('');

  // Student list (editable)
  renderPromoteStudents([...promoteSource.students]);

  document.getElementById('promotePanel').style.display='block';
  document.getElementById('promotePanel').scrollIntoView({behavior:'smooth', block:'start'});
};

let promoteStudents = [];
function renderPromoteStudents(list) {
  promoteStudents = list;
  const el = document.getElementById('promoteStudentList');
  el.innerHTML = promoteStudents.map((s,i) => `
    <div style="display:flex;gap:8px;margin-bottom:8px;align-items:center">
      <input value="${esc(s)}" placeholder="學生姓名"
        style="flex:1;background:var(--surface3);border:1px solid rgba(255,255,255,.12);border-radius:8px;padding:8px 10px;color:var(--text);font-family:inherit;font-size:14px;outline:none"
        data-roster-index="${i}">
      <button onclick="removePromoteStudent(${i})" style="background:rgba(255,107,107,.15);border:1px solid rgba(255,107,107,.3);border-radius:8px;padding:6px 10px;color:var(--red);font-family:inherit;cursor:pointer;font-size:13px;">✕</button>
    </div>`).join('');
}

document.getElementById('promoteStudentList').addEventListener('input', event => {
  const input = event.target.closest('input[data-roster-index]');
  if (input) promoteStudents[Number(input.dataset.rosterIndex)] = input.value;
});
window.addPromoteStudent = function() {
  renderPromoteStudents([...promoteStudents, '']);
  // Focus last input
  setTimeout(()=>{
    const inputs = document.querySelectorAll('#promoteStudentList input');
    if (inputs.length) inputs[inputs.length-1].focus();
  },50);
};
window.removePromoteStudent = function(i) {
  promoteStudents.splice(i,1);
  renderPromoteStudents([...promoteStudents]);
};
window.cancelPromote = function() {
  document.getElementById('promotePanel').style.display='none';
  promoteSource=null;
};

window.archiveClass = async function(classId, className) {
  if (!confirm(`確定封存班級「${className}」？\n\n封存後老師無法再填寫新日誌，但所有歷史記錄保留可查閱。\n可隨時解封。`)) return;
  showLoading('封存中...');
  try {
    await updateDoc(doc(db,'classes',classId), {
      archived: true,
      archivedAt: Date.now(),
      archivedNote: '結業封存'
    });
    showToast(`📦 「${className}」已封存`);
    await renderPromoteTab();
  } catch(e) { showToast('❌ 封存失敗：'+e.message,'error'); }
  hideLoading();
};

window.unarchiveClass = async function(classId, className) {
  if (!confirm(`確定解封「${className}」？\n\n解封後老師可以繼續填寫日誌。`)) return;
  showLoading('解封中...');
  try {
    await updateDoc(doc(db,'classes',classId), {
      archived: false,
      archivedAt: null,
      archivedNote: null
    });
    showToast(`🔓 「${className}」已解封`);
    await renderPromoteTab();
  } catch(e) { showToast('❌ 解封失敗：'+e.message,'error'); }
  hideLoading();
};

window.executePromote = async function() {
  const user = currentUser, source = promoteSource;
  if (promoteBusy || !user?.isAdmin || !source) return;
  const name = document.getElementById('promoteNewName').value.trim();
  const teacherId = document.getElementById('promoteNewTeacher').value || source.teacherId;
  const teacher = teachers.find(t=>t.userId===teacherId);
  const students = promoteStudents.map(s=>s.trim()).filter(Boolean);
  if (!name) { showToast('請填寫新班級名稱','error'); return; }
  if (!students.length) { showToast('請至少保留一位學生','error'); return; }
  if (!teacher?._id) { showToast('找不到新任老師，請重新選擇。','error'); return; }
  if (!navigator.onLine) { showToast('目前離線，尚未送出升班。連線後再試。','error'); return; }
  if (!confirm(`確定執行升班？\n\n封存「${source.name}」，保留原班日誌。\n建立「${name}」：${teacher.name||teacherId}，${students.length} 位學生。\n\n請確認班級及名單正確。`)) return;

  const plan = {
    sourceRef:doc(db,'classes',source._id), destinationRef:doc(collection(db,'classes')),
    teacherRef:doc(db,'teachers',teacher._id), source, teacher:{...teacher}, name, students,
    now:Date.now(), today:journalTaipeiDate(), active:()=>currentUser===user && promoteSource===source
  };
  const submit = document.getElementById('promoteSubmit');
  promoteBusy = submit.disabled = true;
  showLoading('執行升班中...');
  try {
    await runTransaction(db, tx=>stageClassPromotion(tx,plan));
  } catch(e) {
    if (!plan.active()) return;
    const message = {
      PROMOTE_STALE:'原班已異動或已完成升班。請重新開啟升班管理，核對班級與名單。',
      PROMOTE_TEACHER:'老師資料已異動，請重新登入後核對新任老師。'
    }[e.message];
    showToast(message || '無法確認升班結果，請先重新開啟升班管理核對。原班封存與新班建立不會只完成一半。','error');
    return;
  } finally {
    promoteBusy = submit.disabled = false;
    if (currentUser===user) hideLoading();
  }
  if (!plan.active()) return;
  cancelPromote();
  showToast(`✅ 升班完成！「${source.name}」已封存，「${name}」已建立`);
  await renderPromoteTab();
};

function populateTransferSelects() {
  const activeCls = allClasses.filter(c=>!c.archived);
  const cSel = document.getElementById('transferClassSelect');
  const tSel = document.getElementById('transferTeacherSelect');
  cSel.innerHTML = '<option value="">-- 選擇班級 --</option>'+activeCls.map(c=>`<option value="${esc(c._id)}">${esc(c.name)}（${esc(teachers.find(t=>t.userId===c.teacherId)?.name||c.teacherId)}）</option>`).join('');
  tSel.innerHTML = '<option value="">-- 選擇新老師 --</option>'+teachers.map(t=>`<option value="${esc(t.userId)}">${esc(t.name)}</option>`).join('');
}

window.transferClass = async function(mode) {
  const classId   = document.getElementById('transferClassSelect').value;
  const newTchId  = document.getElementById('transferTeacherSelect').value;
  if (!classId)  { showToast('請選擇班級','error'); return; }
  if (!newTchId) { showToast('請選擇新老師','error'); return; }

  const cls      = allClasses.find(c=>c._id===classId);
  const newTch   = teachers.find(t=>t.userId===newTchId);
  const oldTch   = teachers.find(t=>t.userId===cls?.teacherId);
  if (!cls||!newTch) { showToast('資料錯誤','error'); return; }
  if (cls.teacherId===newTchId) { showToast('新老師與原老師相同','error'); return; }

  const actionText = mode==='move'?`轉移（${oldTch?.name} → ${newTch.name}，${oldTch?.name} 將移除此班）`:`複製（${oldTch?.name} 保留，${newTch.name} 新增一份）`;
  if (!confirm(`確定${actionText}？\n\n班級：${cls.name}`)) return;

  showLoading('處理中...');
  try {
    if (mode==='move') {
      // Transfer: update class teacherId + update all entries
      await updateDoc(doc(db,'classes',classId), {
        teacherId: newTchId,
        teacherName: newTch.name
      });
      // Update all entries for this class
      const eSnap = await getDocs(query(collection(db,'entries'), where('classId','==',classId)));
      const batch = eSnap.docs.map(d => updateDoc(doc(db,'entries',d.id), {teacherId:newTchId, teacherName:newTch.name}));
      await Promise.all(batch);
      showToast(`✅ 班級「${cls.name}」已轉移給 ${newTch.name}`);
    } else {
      // Copy: create new class with new teacher
      await addDoc(collection(db,'classes'), {
        teacherId: newTchId,
        teacherName: newTch.name,
        name: cls.name,
        students: [...cls.students],
        createdAt: Date.now(),
        copiedFrom: classId,
        copiedFromTeacher: cls.teacherId
      });
      showToast(`✅ 班級「${cls.name}」已複製給 ${newTch.name}`);
    }
    await renderPromoteTab();
  } catch(e) { showToast('❌ 操作失敗：'+e.message,'error'); }
  hideLoading();
};

// ── ADMIN ACCOUNTS ──
function renderTeachers() {
  document.getElementById('teacherCount').textContent = teachers.length;
  document.getElementById('teacherList').innerHTML = teachers.length ? teachers.map(t=>`
    <div class="teacher-card">
      <div class="teacher-info">
        <div class="teacher-name-big">${esc(t.name)}</div>
        <div class="teacher-meta">帳號：${esc(t.userId)}　日誌：${allEntries.filter(e=>e.teacherId===t.userId).length} 筆${(t.aliases||[]).length?`　點名表姓名：${esc(t.aliases.join('、'))}`:''}${t.mustChangePassword?'　<span class="tag tag-yellow">登入會提醒改密碼</span>':''}</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-ghost btn-sm" title="點名表上印的姓名與帳號不同時，在這裡設定以便匯入時自動對應" ${journalAction('click','setTeacherAliases',t._id)}>🏷 點名表姓名</button>
        <button class="btn btn-ghost btn-sm" ${journalAction('click','renameTeacher',t._id,t.userId,t.name)}>✏️ 改名</button>
        <button class="btn btn-ghost btn-sm" ${journalAction('click','resetPassword',t._id,t.name)}>🔑 重設密碼</button>
        <button class="btn btn-sm" style="background:rgba(255,107,107,.15);color:var(--red)" ${journalAction('click','promptDelete',t._id,t.name)}>🗑 刪除</button>
      </div>
    </div>`).join('') : '<div class="empty"><div class="empty-icon">👤</div><div>尚無老師帳號</div></div>';
}

// 建立一位老師：Auth 使用者 + teachers/{uid} + logins/{userId}
// authEmail 可指定（重設密碼時換一個新信箱），否則用 {userId}@bhcs.local
async function provisionTeacher(userId, name, pass, authEmail) {
  const email = authEmail || (userId + AUTH_DOMAIN_SUFFIX);
  const uid   = await createAuthUser(email, pass);
  await setDoc(doc(db,'teachers',uid), { userId, name, authEmail:email, mustChangePassword:true, createdAt:Date.now() });
  await setDoc(doc(db,'logins',userId), { authEmail:email, uid });
  return uid;
}

// 要求所有老師下次登入時改密碼
window.requireAllPasswordChange = async function() {
  if (!confirm(`全部 ${teachers.length} 位老師下次登入時會看到「建議改密碼」的提醒（可按稍後再說，改完密碼後即不再提醒）。確定？`)) return;
  showLoading('設定中...');
  try {
    for (const t of teachers) await updateDoc(doc(db,'teachers',t._id), { mustChangePassword:true, updatedAt:Date.now() });
    teachers.forEach(t => t.mustChangePassword = true);
    renderTeachers(); showToast('✅ 已設定，老師下次登入會看到提醒');
  } catch(e) { showToast('❌ '+authErrMsg(e),'error'); }
  hideLoading();
};

// 備援主管帳號：用真實 Email 建一個 Auth 使用者，寫入 admins/{uid}；忘記密碼時可收重設信
window.addBackupAdmin = async function() {
  const email = (prompt('備援主管帳號的 Email（真實信箱，忘記密碼時會寄重設信到這裡）：') || '').trim();
  if (!email) return;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.endsWith(AUTH_DOMAIN_SUFFIX)) { showToast('請輸入有效的真實 Email','error'); return; }
  const pass = prompt(`設定「${email}」的登入密碼（至少 ${PASS_MIN} 碼）：`);
  if (!pass) return;
  if (pass.length < PASS_MIN) { showToast(`密碼至少 ${PASS_MIN} 碼`,'error'); return; }
  showLoading('建立備援主管帳號...');
  try {
    const uid = await createAuthUser(email, pass);
    await setDoc(doc(db,'admins',uid), { email, createdAt:Date.now(), createdBy:currentUser.id });
    showToast(`✅ 備援主管帳號已建立：${email}`);
    await renderBackupAdmins();
  } catch(e) { showToast('❌ '+authErrMsg(e),'error'); console.error(e); }
  hideLoading();
};
window.removeBackupAdmin = async function(uid, email) {
  if (!confirm(`移除備援主管帳號「${email}」？（Auth 使用者仍在，但失去主管權限）`)) return;
  try { await deleteDoc(doc(db,'admins',uid)); showToast('已移除'); await renderBackupAdmins(); }
  catch(e) { showToast('❌ '+authErrMsg(e),'error'); }
};
async function renderBackupAdmins() {
  const box = document.getElementById('backupAdminList'); if (!box) return;
  try {
    const snap = await getDocs(collection(db,'admins'));
    const list = snap.docs.map(d => ({ _id:d.id, ...d.data() }));
    box.innerHTML = list.length ? list.map(a => `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-top:1px solid var(--border);font-size:13px">
        <span>📧 ${esc(a.email)}${a._id===currentUser.uid?' <span class="tag tag-green">目前登入</span>':''}</span>
        <button class="btn btn-ghost btn-sm" style="color:var(--red)" ${journalAction('click','removeBackupAdmin',a._id,a.email)}>移除</button>
      </div>`).join('') : '<div style="font-size:12px;color:var(--muted)">尚未設定。建議至少建一個，否則主管密碼忘了只能到 Firebase 主控台處理。</div>';
  } catch(e) { box.innerHTML = `<div style="font-size:12px;color:var(--red)">❌ ${esc(authErrMsg(e))}（規則可能尚未更新）</div>`; }
}

window.addTeacher = async function() {
  const name  = document.getElementById('newName').value.trim();
  const userId= document.getElementById('newUser').value.trim().toLowerCase();
  const pass  = document.getElementById('newPass').value;
  const pass2 = document.getElementById('newPass2').value;
  if (!name||!userId||!pass) { showToast('請填寫所有欄位','error'); return; }
  if (pass!==pass2)          { showToast('兩次密碼不一致','error'); return; }
  if (pass.length<PASS_MIN)  { showToast(`密碼至少 ${PASS_MIN} 碼`,'error'); return; }
  if (userId===ADMIN_USER)   { showToast('不能使用 admin 作為帳號','error'); return; }
  if (!/^[a-z0-9._-]{2,30}$/.test(userId)) { showToast('帳號只能用英文小寫、數字、. _ -','error'); return; }
  if (teachers.find(t=>t.userId===userId)) { showToast('此帳號已存在','error'); return; }
  showLoading('新增帳號...');
  try {
    await provisionTeacher(userId, name, pass);
    showToast(`✅ 已新增：${name}`);
    ['newName','newUser','newPass','newPass2'].forEach(id=>document.getElementById(id).value='');
    await adminLoadAll(); renderTeachers();
  } catch(e) { showToast('❌ 新增失敗：'+authErrMsg(e),'error'); console.error(e); }
  hideLoading();
};

// 重設密碼：前端無法改別人的 Auth 密碼，改用「換一個新的 Auth 使用者」達成。
// 舊 Auth 使用者失去 teachers 文件後規則上沒有任何權限，等同停用。
// 點名表姓名（別名）：jretc 點名表的「教師姓名」與帳號姓名不同時用，匯入名冊會據此自動配對
window.setTeacherAliases = async function(id) {
  const t = teachers.find(x => x._id === id); if (!t) return;
  const cur = (t.aliases||[]).join('、');
  const v = prompt(`「${t.name}」在點名表上的姓名（多個用、分隔，清空＝移除）：`, cur);
  if (v === null) return;
  const aliases = v.split(/[\s,，、]+/).map(x => x.trim()).filter(Boolean);
  showLoading('儲存中...');
  try {
    await updateDoc(doc(db,'teachers',id), { aliases, updatedAt:Date.now() });
    t.aliases = aliases; renderTeachers();
    showToast(aliases.length ? `🏷 ${t.name} ← ${aliases.join('、')}` : '已移除點名表姓名');
  } catch(e) { showToast('❌ '+authErrMsg(e),'error'); }
  hideLoading();
};

window.resetPassword = async function(id,name) {
  const t = teachers.find(x => x._id === id);
  if (!t) return;
  const newPass = prompt(`為「${name}」設定新密碼（至少 ${PASS_MIN} 碼）：`);
  if (!newPass) return;
  if (newPass.length<PASS_MIN) { showToast(`密碼至少 ${PASS_MIN} 碼`,'error'); return; }
  showLoading('重設密碼...');
  try {
    const email = `${t.userId}-r${Date.now().toString(36)}${AUTH_DOMAIN_SUFFIX}`;
    await provisionTeacher(t.userId, t.name, newPass, email);
    await deleteDoc(doc(db,'teachers',id));
    showToast(`🔑 ${name} 密碼已重設`);
    await adminLoadAll(); renderTeachers();
  } catch(e) { showToast('❌ 重設失敗：'+authErrMsg(e),'error'); console.error(e); }
  hideLoading();
};

window.promptDelete = function(id,name) {
  deleteTargetId=id;
  document.getElementById('deleteModalSub').textContent=`確定要刪除「${name}」的帳號嗎？`;
  document.getElementById('deleteModal').classList.add('show');
};
window.closeModal   = function() { document.getElementById('deleteModal').classList.remove('show'); deleteTargetId=null; };
window.confirmDelete= async function() {
  if (!deleteTargetId) return;
  const targetId = deleteTargetId;   // ★ 先存起來，closeModal() 會把 deleteTargetId 清成 null
  closeModal();
  showLoading('刪除中...');
  try {
    const t = teachers.find(x => x._id === targetId);
    await deleteDoc(doc(db,'teachers',targetId));
    if (t?.userId) await deleteDoc(doc(db,'logins',t.userId)).catch(()=>{});
    // 同步取消這位老師在電訪名冊上的所有配對
    let cleared = 0;
    if (t?.userId) {
      const snap = await getDocs(query(collection(db,'ctStudents'), where('teacherIds','array-contains',t.userId)));
      for (const d of snap.docs) {
        const s = d.data();
        const ct = { ...(s.classTeachers||{}) };
        Object.keys(ct).forEach(c => { if (ct[c] === t.userId) delete ct[c]; });
        await updateDoc(doc(db,'ctStudents',d.id), { teacherIds:(s.teacherIds||[]).filter(x => x !== t.userId), classTeachers:ct, updatedAt:Date.now() });
        cleared++;
      }
    }
    teachers=teachers.filter(t=>t._id!==targetId); renderTeachers(); showToast(`🗑 帳號已刪除${cleared?`，已取消 ${cleared} 位學生的配對`:''}`);
  }
  catch(e) { console.error(e); showToast('❌ 刪除失敗：'+e.message,'error'); }
  hideLoading(); deleteTargetId=null;
};

// ══════════════════════════════════════════════════════════════
// 📸 任務派遣 / 作業抽查 (TASK DISPATCH)
// ══════════════════════════════════════════════════════════════
// Firestore collections used by this module:
//   tasks           - admin 派遣的抽查任務
//   taskSubs        - 老師的繳交記錄 (一位老師 x 一個任務 x 一個班級 = 一筆)
//   taskPhotos      - 照片本體 (PHOTO_BACKEND='firestore' 時才使用)
// ──────────────────────────────────────────────────────────────

// ── 照片儲存設定 ──────────────────────────────────────────────
// 'firestore'  : 壓縮後存進 Firestore（零設定、免信用卡；免費額度 1GiB ≈ 8000 張）
// 'cloudinary' : 存到 Cloudinary（免費 25GB；需先建立 unsigned upload preset）
const PHOTO_BACKEND     = 'firestore';
const CLOUDINARY_CLOUD  = '';            // 例：'dxxxxxx'
const CLOUDINARY_PRESET = '';            // 例：'bhcs_unsigned'
const PHOTO_MAX_EDGE    = 1400;          // 壓縮後最長邊 (px)
const PHOTO_QUALITY     = 0.72;          // JPEG 品質
const PHOTO_DOC_LIMIT   = 900 * 1024;    // Firestore 單筆文件安全上限

// ── 工具：HTML escape（防止學生/班級名稱中的特殊字元破版或注入）──
function esc(v) {
  return String(v==null?'':v)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
window.esc = esc;

// Only this fixed set of UI handlers may receive arguments from a generated control.
const journalActions = new Set([
  'adminToggle',
  'archiveClass',
  'fillTeacherStart',
  'ctDeleteContact',
  'ctDeleteStudent',
  'ctOpenForm',
  'ctLineReplied',
  'ctOpenStudentModal',
  'ctRemoveMyStudent',
  'ctResolveFlag',
  'ctRestoreSnapshot',
  'ctTogglePair',
  'ctToggleStudent',
  'ctToggleStudentActive',
  'deleteArchive',
  'deleteClosure',
  'deleteTask',
  'downloadArchive',
  'onExMaxChange',
  'openAdminClassModal',
  'openAdminEditModal',
  'openClassModal',
  'openMemberPanel',
  'openPhotoView',
  'openPromotePanel',
  'openTaskUpload',
  'pickTaskPeriod',
  'pickAdminStudent',
  'promptDelete',
  'removeBackupAdmin',
  'removeExam',
  'renameTeacher',
  'resetPassword',
  'restoreArchive',
  'reviewClosure',
  'reviewSub',
  'selectStudent',
  'setRating',
  'setTeacherAliases',
  'toggleClassCheck',
  'toggleExamMode',
  'toggleScheduleDay',
  'toggleTaskDetail',
  'toggleTaskStatus',
  'toggleTeacherClasses',
  'unarchiveClass',
  'updateExamRange',
  'updateExamScore',
]);
function journalAction(type, name, ...args) {
  return `data-journal-${type}="${name}" data-journal-args="${esc(JSON.stringify(args))}"`;
}
for (const type of ['click','change','input','focusout']) {
  document.addEventListener(type, event => {
    const attr = 'data-journal-' + type;
    const control = event.target.closest?.('['+attr+']');
    if (!control || control.disabled) return;
    const name = control.getAttribute(attr);
    if (!journalActions.has(name) || typeof window[name] !== 'function') return;
    let args;
    try { args = JSON.parse(control.dataset.journalArgs); } catch { return; }
    if (!Array.isArray(args)) return;
    if (name === 'ctTogglePair') args.push(control.checked);
    if (name === 'updateExamRange') args.push(control.value);
    if (name === 'pickTaskPeriod') args.push(control.value);
    window[name](...args);
  });
}


// ── State ──
let allTasks       = [];   // admin: 所有任務
let myTasks        = [];   // teacher: 指派給我的任務
let taskSubsCache  = {};   // { taskId: [sub,...] }
let taskPhotoCache = {};   // { photoDocId: dataUrl }
let activeTaskId   = null; // 老師端目前展開的任務
let pendingPhotos  = [];   // [{dataUrl, size}] 尚未送出的照片
let adminOpenTaskId= null; // admin 端目前展開的任務
const adminTaskPeriod = {}; // { taskId: 'YYYY-MM' } 每月任務在詳細頁正在看的月份

const TASK_STATUS_LABEL = { open:'進行中', closed:'已結束' };
const SUB_STATUS = {
  submitted: { label:'待審核', color:'var(--yellow)', bg:'rgba(255,209,102,.15)' },
  approved:  { label:'已通過', color:'var(--teal)',   bg:'rgba(86,204,178,.15)' },
  rejected:  { label:'需補件', color:'var(--red)',    bg:'rgba(255,107,107,.15)' }
};

// ── 工具：日期 ──
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function isOverdue(task) {
  const due = effectiveDueDate(task);
  return !!due && due < todayISO() && task.status !== 'closed';
}

// 統一新舊格式：新任務有 targets（班級層級），舊任務只有 assignees（老師層級）
function taskTargets(task) {
  if (task.targets?.length) return task.targets;
  const ids = task.assignees?.length ? task.assignees : teachers.map(t => t.userId);
  return ids.map(id => ({
    classId: '', className: '',
    teacherId: id,
    teacherName: teachers.find(t => t.userId === id)?.name || id
  }));
}

// 這個任務指派給某位老師的班級 id 清單；回傳 null 代表「不限班級」（舊任務）
function taskClassIdsFor(task, teacherId) {
  if (!task.targets?.length) return null;
  return task.targets.filter(x => x.teacherId === teacherId).map(x => x.classId);
}

// ── 工具：圖片壓縮 ──
function compressImage(file, maxEdge = PHOTO_MAX_EDGE, quality = PHOTO_QUALITY) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) { reject(new Error('請選擇圖片檔')); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      let w = img.naturalWidth, h = img.naturalHeight;
      const scale = Math.min(1, maxEdge / Math.max(w, h));
      w = Math.max(1, Math.round(w * scale));
      h = Math.max(1, Math.round(h * scale));
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);   // 避免 PNG 透明變黑
      ctx.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);

      // 若超過 Firestore 單筆上限則逐步降畫質
      let q = quality, out = cv.toDataURL('image/jpeg', q);
      while (PHOTO_BACKEND === 'firestore' && out.length > PHOTO_DOC_LIMIT && q > 0.3) {
        q -= 0.12;
        out = cv.toDataURL('image/jpeg', q);
      }
      if (PHOTO_BACKEND === 'firestore' && out.length > PHOTO_DOC_LIMIT) {
        reject(new Error('照片太大，請重新拍攝或裁切')); return;
      }
      resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('圖片讀取失敗')); };
    img.src = url;
  });
}

const SAFE_TASK_PHOTO_DATA_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;

function safeTaskPhotoSrc(p) {
  if (!p || p.kind !== 'doc' || typeof p.id !== 'string' || !p.id) return '';
  const raw = taskPhotoCache[p.id];
  return typeof raw === 'string' && SAFE_TASK_PHOTO_DATA_RE.test(raw) ? raw : '';
}

// ── 工具：上傳單張照片，回傳 photo ref ──
async function uploadPhoto(dataUrl, meta) {
  if (typeof dataUrl !== 'string' || !SAFE_TASK_PHOTO_DATA_RE.test(dataUrl)) {
    throw new Error('照片格式不符');
  }
  if (PHOTO_BACKEND === 'cloudinary') {
    throw new Error('不支援外部照片來源');
  }
  const ref = await addDoc(collection(db, 'taskPhotos'), { ...meta, data:dataUrl, createdAt:Date.now() });
  taskPhotoCache[ref.id] = dataUrl;
  return { kind:'doc', id:ref.id };
}

// ── 工具：取得照片可顯示的 src ──
async function resolvePhotoSrc(p) {
  return safeTaskPhotoSrc(p) || null;   // 僅允許 Firestore doc 的 data:image/(jpeg|png|webp);base64,...；kind:'url' 一律拒絕
}

async function loadTaskPhotos(taskId) {
  try {
    // 老師只讀自己上傳的照片
    const own = currentUser?.isAdmin ? [] : [where('teacherId','==',currentUser?.id||'')];
    const snap = await getDocs(query(collection(db,'taskPhotos'), where('taskId','==',taskId), ...own));
    snap.docs.forEach(d => { taskPhotoCache[d.id] = d.data().data; });
  } catch(e) { console.error('loadTaskPhotos:', e); }
}

// 每位學生各一格的任務：照片點開才讀，一次一張
async function loadOnePhoto(id) {
  if (!taskPhotoCache[id]) {
    const snap = await getDoc(doc(db,'taskPhotos',id));
    if (snap.exists()) taskPhotoCache[id] = snap.data().data;
  }
  return safeTaskPhotoSrc({kind:'doc',id});
}
// 班級資料：還沒讀到是 undefined；已刪除（或老師已經沒有這班）是 null
function studentTaskClass(classId) {
  const admin = currentUser?.isAdmin, list = admin ? allClasses : myClasses;
  if (admin ? !list.length : rosterLoadState!=='ready') return undefined;
  return list.find(c => c._id === classId) || null;
}

// ── 資料載入 ──
async function loadTasks() {
  try {
    const snap = await getDocs(collection(db,'tasks'));
    allTasks = snap.docs.map(d => ({_id:d.id, ...d.data()})).filter(t => !isTextTask(t))
      .sort((a,b) => (b.createdAt||0)-(a.createdAt||0));
  } catch(e) { console.error('loadTasks:', e); allTasks = []; }
}

async function loadTaskSubs(taskId) {
  try {
    const snap = await getDocsFromServer(query(collection(db,'taskSubs'), where('taskId','==',taskId)));
    taskSubsCache[taskId] = snap.docs.map(d => ({_id:d.id, ...d.data()}));
  } catch(e) { console.warn('loadTaskSubs:', e); return null; }
  return taskSubsCache[taskId];
}

async function readTeacherHomework(user){
  const [tasks,subs]=await Promise.all([
    getDocsFromServer(collection(db,'tasks')),
    getDocsFromServer(query(collection(db,'taskSubs'),where('teacherId','==',user.id)))
  ]);
  return {
    tasks:tasks.docs.map(d=>({_id:d.id,...d.data()})).filter(t=>{
      const targets=taskClassIdsFor(t,user.id);
      return t.status!=='closed'&&(targets?targets.length>0:!t.assignees?.length||t.assignees.includes(user.id));
    }).sort((a,b)=>(b.createdAt||0)-(a.createdAt||0)),
    subs:subs.docs.map(d=>({_id:d.id,...d.data()})).filter(sub=>sub.teacherId===user.id)
  };
}
function homeworkProgress(task,subs,teacherId,period=taskPeriod(task)){
  if(isStudentTask(task)){ // 一班算一份：全班每位學生都有照片或原因才算交齊
    const classDone=id=>studentClassDone(task,subs.find(s=>s.teacherId===teacherId&&s.classId===id&&(s.period||'')===period),studentTaskClass(id),period);
    const done=dueStudentTargets(task,period,taskTargets(task),studentTaskClass).filter(t=>t.teacherId===teacherId).every(t=>classDone(t.classId));
    return {need:1,photos:id=>(id===undefined?done:classDone(id))?1:0,rejected:false,done};
  }
  subs=subsInPeriod(task,subs,period); // 每月任務只算該月的繳交
  const need=task.minPhotos||1, ids=taskClassIdsFor(task,teacherId);
  const photos=classId=>subs.filter(sub=>classId===undefined||sub.classId===classId)
    .reduce((sum,sub)=>sum+(sub.photos?.length||0),0);
  const rejected=subs.some(sub=>sub.status==='rejected');
  const done=ids?.length?ids.every(id=>photos(id)>=need):photos()>=need;
  return {need,photos,rejected,done};
}
// 這位老師還沒處理完的作業抽查或定期工作
function homeworkOpen(task,subs,userId){
  if(isTextTask(task))return isRoutine(task)&&openRoutinePeriods(task,subs,userId).length>0;
  if(isStudentTask(task))return openStudentPeriods(task,subs,userId,studentTaskClass).length>0;
  const {done,rejected}=homeworkProgress(task,subs,userId);
  return !done||rejected;
}
function hasHomeworkReminder(task,subs,userId){
  if(isTextTask(task))return false;
  const {done}=homeworkProgress(task,subs,userId);
  return !done&&reminderActive(task)&&task.reminderTeacherIds?.includes(userId);
}
let noticeSession=null;
function resetAssignmentNotice(){
  noticeSession=null;
  document.getElementById('teacherAssignmentNotice').hidden=true;
  document.getElementById('teacherAssignmentNoticeText').textContent='';
  document.getElementById('teacherAssignmentNoticeHint').textContent='';
}
function noticeFor(user){
  if(!noticeSession||noticeSession.user!==user)noticeSession={user,text:undefined,homework:undefined,textRev:0,homeworkRev:0};
  return noticeSession;
}
function paintAssignmentNotice(state){
  if(currentUser!==state.user||noticeSession!==state)return;
  const box=document.getElementById('teacherAssignmentNotice');
  const title=document.getElementById('teacherAssignmentNoticeText');
  const hint=document.getElementById('teacherAssignmentNoticeHint');
  const open=document.getElementById('teacherAssignmentNoticeOpen');
  const n=(state.text??0)+(state.homework??0), partial=state.text===null||state.homework===null;
  box.hidden=!n&&!partial;
  title.textContent=n?'主管交辦：'+n+' 件待你處理':'暫時無法確認主管交辦';
  const reminded=(state.textReminders||0)+(state.homeworkReminders||0), overdue=(state.textOverdue||0)+(state.homeworkOverdue||0);
  hint.textContent=partial?'部分交辦讀取失敗，請開啟交辦清單再查。':
    reminded?'主管已催繳 '+reminded+' 件，請優先處理。'+(overdue?'有 '+overdue+' 件已逾期。':''):
    overdue?'其中 '+overdue+' 件已逾期，請優先處理。':'包含待回報及需要補充或補件的交辦。';
  open.onclick=()=>{
    const tab=document.getElementById('teacherAssignmentsTab');
    tab.click();
    if(document.getElementById('tab-tasks').style.display!=='none'){
      tab.focus();
      document.getElementById('tab-tasks').scrollIntoView({block:'start'});
    }
  };
}
function setNoticeRows(state,type,rows,rev){
  if(currentUser!==state.user||noticeSession!==state||(rev!==undefined&&rev!==state[type+'Rev']))return;
  state[type+'Reminders']=rows===null?0:type==='text'?rows.filter(r=>r.status==='assigned'&&r.remindedAt).length:
    rows.tasks.filter(t=>hasHomeworkReminder(t,rows.subs.filter(s=>s.taskId===t._id),state.user.id)).length;
  state[type]=rows===null?null:type==='text'?rows.filter(r=>r.status==='assigned'||r.status==='returned').length:
    rows.tasks.filter(t=>homeworkOpen(t,rows.subs.filter(s=>s.taskId===t._id),state.user.id)).length;
  state[type+'Overdue']=rows===null?0:type==='text'?rows.filter(r=>assignmentOverdue(r)).length:
    rows.tasks.filter(t=>{
      const subs=rows.subs.filter(s=>s.taskId===t._id);
      if(isStudentTask(t))return openStudentPeriods(t,subs,state.user.id,studentTaskClass).some(x=>x.late);
      return isTextTask(t)?isRoutine(t)&&openRoutinePeriods(t,subs,state.user.id).some(x=>x.late):isOverdue(t)&&homeworkOpen(t,subs,state.user.id);
    }).length;
  paintAssignmentNotice(state);
}
async function refreshAssignmentNotice(user){
  if(!user||user.isAdmin)return;
  const state=noticeFor(user), textRev=++state.textRev, homeworkRev=++state.homeworkRev;
  await Promise.all([
    readTeacherAssignments(db,user.id).then(rows=>setNoticeRows(state,'text',rows,textRev),()=>setNoticeRows(state,'text',null,textRev)),
    readTeacherHomework(user).then(async rows=>{
      if(rows.tasks.some(isStudentTask))await teacherRosterPending; // 要先有班級名單才知道誰還沒交
      setNoticeRows(state,'homework',rows,homeworkRev);
    }).catch(()=>setNoticeRows(state,'homework',null,homeworkRev))
  ]);
}

function mySubsFor(taskId) {
  return (taskSubsCache._mine || []).filter(s => s.taskId === taskId);
}

// ══════════════════════════════════════════════════════════════
// 老師端
// ══════════════════════════════════════════════════════════════
window.renderTeacherTasks = async function() {
  const user=currentUser;
  if(!user||user.isAdmin)return;
  const root=document.getElementById('teacherLearningAssignments');
  const state=noticeFor(user), homeworkRev=++state.homeworkRev;
  ++state.textRev; // prefer the list's server read over an older login read
  const active=()=>currentUser===user&&document.getElementById('tab-tasks').style.display!=='none';
  renderLearningAssignments(root,{db,user,active,onTeacherRows:rows=>{
    ++state.textRev;setNoticeRows(state,'text',rows);
  }});
  const el = document.getElementById('teacherTaskList');
  if (!el) return;
  el.innerHTML = '<div style="color:var(--muted);font-size:13px;padding:20px 0">載入中...</div>';

  try{
    const rows=await readTeacherHomework(user);
    if(rows.tasks.some(isStudentTask))await teacherRosterPending;
    setNoticeRows(state,'homework',rows,homeworkRev);
    if(!active()||homeworkRev!==state.homeworkRev)return;
    renderRoutineTeacher(document.getElementById('teacherRoutineTasks'),{db,user,tasks:rows.tasks,subs:rows.subs,
      reload:async()=>{if(active())await renderTeacherTasks();},toast:showToast});
    const studentCards=renderStudentPhotosTeacher(document.getElementById('teacherStudentPhotos'),{db,user,tasks:rows.tasks,subs:rows.subs,lookup:studentTaskClass,
      reminded:t=>hasHomeworkReminder(t,rows.subs.filter(s=>s.taskId===t._id),user.id),
      reload:async()=>{if(active())await renderTeacherTasks();},confirm:m=>confirm(m),
      getPhoto:loadOnePhoto,openPhoto:id=>window.openPhotoView('doc',id),keepPhoto:(id,data)=>{taskPhotoCache[id]=data;},
      onSaved:(id,sub)=>{const at=rows.subs.findIndex(s=>s._id===id),next={...sub,_id:id};if(at<0)rows.subs.push(next);else rows.subs[at]=next;
        setNoticeRows(state,'homework',rows);}});
    myTasks=rows.tasks.filter(t=>!isTextTask(t)&&!isStudentTask(t));taskSubsCache._mine=rows.subs;
    if(rosterLoadState==='error'&&rows.tasks.some(isStudentTask))document.getElementById('teacherStudentPhotos').textContent='讀不到班級名單，請重新整理後再開啟主管交辦。';
    if(studentCards&&!myTasks.length){el.replaceChildren();return;}
  }catch{
    setNoticeRows(state,'homework',null,homeworkRev);
    if(active()&&homeworkRev===state.homeworkRev){
      el.textContent='讀不到作業抽查，請重新開啟主管交辦再試。';
    }
    return;
  }

  // 把自己已繳交任務的照片抓進快取，才能顯示縮圖
  if (PHOTO_BACKEND === 'firestore') {
    const taskIdsWithSubs = [...new Set((taskSubsCache._mine||[]).filter(x => x.photos?.length && myTasks.some(t=>t._id===x.taskId)).map(x => x.taskId))];
    await Promise.all(taskIdsWithSubs.map(id => loadTaskPhotos(id)));
  }

  if(!active()||homeworkRev!==state.homeworkRev)return;
  if (!myTasks.length) {
    el.innerHTML = '<div class="empty"><div class="empty-icon">📸</div><div>目前沒有待辦的抽查任務</div></div>';
    return;
  }

  el.innerHTML = myTasks.map(t => {
    const subs   = subsInPeriod(t, mySubsFor(t._id));
    const {need,photos,done,rejected}=homeworkProgress(t,subs,user.id);
    const myClassIds = taskClassIdsFor(t, user.id);   // null = 舊任務，不限班級
    const myTargets  = myClassIds
      ? myClassIds.map(id => ({ classId:id, name: (t.targets.find(x=>x.classId===id)?.className) || myClasses.find(c=>c._id===id)?.name || '（班級已刪除）' }))
      : [];

    // 每個指定班級是否已達張數
    const perClassDone = myTargets.map(tg => ({...tg,photos:photos(tg.classId)}));
    const over   = isOverdue(t);
    const color  = rejected ? 'var(--red)' : done ? 'var(--teal)' : over ? 'var(--red)' : 'var(--yellow)';
    const state  = rejected ? '❗ 需補件' : done ? '✅ 已繳交' : over ? '⏰ 已逾期' : '📥 待繳交';
    return `
    <div class="card" style="border-left:3px solid ${color}">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">
        <div style="flex:1;min-width:200px">
          <div style="font-size:15px;font-weight:700;margin-bottom:4px">${esc(t.title)}</div>
          <div style="font-size:12px;color:var(--muted);line-height:1.6">
            ${isMonthlyTask(t) ? `🔁 每月重複 · 本月（${esc(periodLabel(taskPeriod(t)))}）　` : ''}${effectiveDueDate(t) ? `截止：${esc(effectiveDueDate(t))}　` : ''}每班需 ${need} 張
          </div>
          ${hasHomeworkReminder(t,subs,user.id)?'<p class="la-reminder">主管催繳：請完成未繳交的作業抽查。</p>':''}
          ${myTargets.length ? `<div style="margin-top:8px;display:flex;flex-wrap:wrap;gap:5px">
            ${perClassDone.map(c => {
              const ok = c.photos >= need;
              return `<span style="display:inline-flex;align-items:center;gap:4px;background:${ok?'rgba(86,204,178,.15)':'rgba(255,255,255,.06)'};border:1px solid ${ok?'rgba(86,204,178,.35)':'var(--border)'};color:${ok?'var(--teal)':'var(--muted)'};border-radius:20px;padding:3px 10px;font-size:12px;font-weight:700">
                ${ok?'✅':'○'} ${esc(c.name)} ${c.photos}/${need}
              </span>`;
            }).join('')}
          </div>` : ''}
          ${t.desc ? `<div style="font-size:13px;color:var(--text);margin-top:8px;white-space:pre-wrap;opacity:.85">${esc(t.desc)}</div>` : ''}
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;align-items:flex-end">
          <span class="badge" style="background:${color}22;color:${color};border:1px solid ${color}55">${state}</span>
          <button class="btn btn-teal btn-sm" ${journalAction('click','openTaskUpload',t._id)}>📷 上傳作業</button>
        </div>
      </div>
      ${subs.length ? `<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
        ${subs.map(s => {
          const st = SUB_STATUS[s.status] || SUB_STATUS.submitted;
          return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;font-size:12px;flex-wrap:wrap">
            <span style="color:var(--muted)">${esc(s.className||'—')}${s.studentName?' · '+esc(s.studentName):''}　${s.photos?.length||0} 張</span>
            <span style="background:${st.bg};color:${st.color};border-radius:20px;padding:2px 10px;font-weight:700">${st.label}</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;padding-bottom:8px">
            ${(s.photos||[]).map(p => {
              const src = safeTaskPhotoSrc(p);
              return src
                ? `<img src="${esc(src)}" ${journalAction('click','openPhotoView','doc',p.id)} style="width:56px;height:56px;object-fit:cover;border-radius:6px;border:1px solid var(--border);cursor:zoom-in">`
                : '';
            }).join('')}
          </div>${s.reviewNote ? `<div style="font-size:12px;color:var(--red);padding-bottom:6px">主管備註：${esc(s.reviewNote)}</div>` : ''}`;
        }).join('')}
      </div>` : ''}
    </div>`;
  }).join('') + `<div id="taskUploadPanel" style="display:none"></div>`;
};

window.openTaskUpload = function(taskId) {
  activeTaskId  = taskId;
  pendingPhotos = [];
  const t = myTasks.find(x => x._id === taskId) || allTasks.find(x => x._id === taskId);
  if (!t) { showToast('找不到這個任務，請重新開啟主管交辦','error'); return; }

  // 只讓老師選這個任務指定給他的班級
  const allowedIds = taskClassIdsFor(t, currentUser.id);
  const selectable = allowedIds
    ? myClasses.filter(c => allowedIds.includes(c._id))
    : myClasses;
  if (allowedIds && !selectable.length) {
    showToast('這個任務指定的班級已不存在，請聯絡主管','error');
    return;
  }

  const panel = document.getElementById('taskUploadPanel');
  panel.style.display = 'block';
  panel.innerHTML = `
    <div class="card" style="border:1px solid var(--teal);background:rgba(86,204,178,.05)">
      <div class="card-title">📷 上傳作業照片 — ${esc(t.title)}${isMonthlyTask(t) ? `（${esc(periodLabel(taskPeriod(t)))}）` : ''}</div>
      ${t.desc ? `<div style="font-size:13px;color:var(--muted);margin-bottom:14px;white-space:pre-wrap">${esc(t.desc)}</div>` : ''}

      <label class="field-label">班級${allowedIds ? '（本次抽查指定）' : ''}</label>
      <select class="select-input" id="taskClassSel" onchange="renderTaskStudentSel()" style="margin-bottom:12px">
        <option value="">-- 請選擇班級 --</option>
        ${selectable.map(c => `<option value="${esc(c._id)}">${esc(c.name)}</option>`).join('')}
      </select>

      <label class="field-label">學生（選填，可只上傳全班一組）</label>
      <select class="select-input" id="taskStudentSel" style="margin-bottom:12px">
        <option value="">-- 全班 / 不指定 --</option>
      </select>

      <label class="field-label">照片（可一次選多張，手機可直接拍照）</label>
      <input type="file" id="taskPhotoInput" accept="image/*" capture="environment" multiple
        onchange="onTaskPhotoPick(event)"
        style="width:100%;background:var(--surface3);border:1px solid rgba(255,255,255,.12);border-radius:10px;padding:10px 12px;color:var(--text);font-family:inherit;font-size:13px;margin-bottom:12px">

      <div id="taskPhotoPreview" style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px"></div>

      <label class="field-label">備註（選填）</label>
      <textarea class="field-input" id="taskNote" rows="2" placeholder="例：王小明未帶作業" style="margin-bottom:14px;resize:vertical"></textarea>

      <div style="display:flex;gap:10px">
        <button class="btn btn-teal" style="flex:1;padding:12px" onclick="submitTaskPhotos()">☁️ 送出</button>
        <button class="btn btn-ghost" style="padding:12px 20px" onclick="closeTaskUpload()">取消</button>
      </div>
    </div>`;
  panel.scrollIntoView({behavior:'smooth', block:'center'});
};

window.closeTaskUpload = function() {
  activeTaskId = null; pendingPhotos = [];
  const p = document.getElementById('taskUploadPanel');
  if (p) { p.style.display = 'none'; p.innerHTML = ''; }
};

window.renderTaskStudentSel = function() {
  const cid = document.getElementById('taskClassSel').value;
  const cls = myClasses.find(c => c._id === cid);
  const sel = document.getElementById('taskStudentSel');
  sel.innerHTML = '<option value="">-- 全班 / 不指定 --</option>' +
    (cls?.students || []).map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
};

window.onTaskPhotoPick = async function(ev) {
  const files = [...(ev.target.files || [])];
  if (!files.length) return;
  showLoading('壓縮照片...');
  for (const f of files) {
    try {
      const dataUrl = await compressImage(f);
      pendingPhotos.push({ dataUrl, size: dataUrl.length });
    } catch(e) { showToast('❌ '+e.message, 'error'); }
  }
  hideLoading();
  ev.target.value = '';
  renderPendingPhotos();
};

function renderPendingPhotos() {
  const el = document.getElementById('taskPhotoPreview');
  if (!el) return;
  el.innerHTML = pendingPhotos.map((p,i) => `
    <div style="position:relative">
      <img src="${p.dataUrl}" style="width:84px;height:84px;object-fit:cover;border-radius:8px;border:1px solid var(--border)">
      <button onclick="removePendingPhoto(${i})"
        style="position:absolute;top:-6px;right:-6px;width:22px;height:22px;border-radius:50%;border:none;background:var(--red);color:#fff;font-size:12px;cursor:pointer;line-height:1">✕</button>
    </div>`).join('') ||
    '<div style="font-size:12px;color:var(--muted)">尚未選擇照片</div>';
}
window.removePendingPhoto = function(i) { pendingPhotos.splice(i,1); renderPendingPhotos(); };

window.submitTaskPhotos = async function() {
  const t = myTasks.find(x => x._id === activeTaskId) || allTasks.find(x => x._id === activeTaskId);
  if (!t) { showToast('找不到這個任務，請重新開啟主管交辦','error'); return; }
  const period = taskPeriod(t);   // 每月任務：照片記在送出當月
  const clsId = document.getElementById('taskClassSel').value;
  const cls   = myClasses.find(c => c._id === clsId);
  const stu   = document.getElementById('taskStudentSel').value;
  const note  = document.getElementById('taskNote').value.trim();
  if (!cls) { showToast('請選擇班級','error'); return; }
  if (!pendingPhotos.length) { showToast('請至少上傳一張照片','error'); return; }
  // 同任務 + 同班級 + 同學生 → 累加到既有紀錄；上傳前先檢查單筆 30 張上限
  const existing = mySubsFor(t._id).find(s => sameSubmissionSlot(t, s, { classId:clsId, studentName:stu, period }));
  if ((existing?.photos?.length || 0) + pendingPhotos.length > 30) {
    showToast('每筆繳交最多 30 張，請分批或刪減', 'error');
    return;
  }

  showLoading(`上傳中 0/${pendingPhotos.length}...`);
  try {
    const meta   = { taskId:t._id, teacherId:currentUser.id, classId:clsId, ...(period?{period}:{}) };
    const photos = [];
    for (let i = 0; i < pendingPhotos.length; i++) {
      document.getElementById('loadingText').textContent = `上傳中 ${i+1}/${pendingPhotos.length}...`;
      photos.push(await uploadPhoto(pendingPhotos[i].dataUrl, meta));
    }

    if (existing?._id) {
      await updateDoc(doc(db,'taskSubs',existing._id), {
        photos: [...(existing.photos||[]), ...photos],
        note, status:'submitted', reviewNote:'', updatedAt:Date.now()
      });
    } else {
      await addDoc(collection(db,'taskSubs'), {
        taskId:t._id, taskTitle:t.title,
        teacherId:currentUser.id, teacherName:currentUser.name,
        classId:clsId, className:cls.name,
        studentName:stu, photos, note,
        ...(period?{period}:{}),
        status:'submitted', reviewNote:'',
        submittedAt:Date.now(), updatedAt:Date.now()
      });
    }
    showToast(`☁️ 已上傳 ${photos.length} 張`);
    closeTaskUpload();
    await renderTeacherTasks();
  } catch(e) { showToast('❌ 上傳失敗：'+e.message,'error'); console.error(e); }
  hideLoading();
};

// ══════════════════════════════════════════════════════════════
// Admin 端
// ══════════════════════════════════════════════════════════════
let adminAssignmentRev=0;
async function showAdminAssignments(){
  const user=currentUser;
  if(!user?.isAdmin)return;
  const picker=document.getElementById('adminAssignmentType');
  picker.onchange=showAdminAssignments;
  const rev=++adminAssignmentRev, kind=picker.value, routine=kind==='routine', textMode=kind!=='homework'&&!routine, root=document.getElementById('adminLearningAssignments');
  const routineRoot=document.getElementById('adminRoutineTasks');
  root.hidden=!textMode;routineRoot.hidden=!routine;document.getElementById('adminHomeworkAssignments').hidden=kind!=='homework';
  clearRoutineTasks(routineRoot);
  if(kind==='homework'){clearLearningAssignments(root);return window.renderAdminTasks();}
  if(routine){
    clearLearningAssignments(root);routineRoot.textContent='正在讀取老師…';
    const shown=()=>currentUser===user&&adminAssignmentRev===rev&&picker.value===kind&&document.getElementById('admin-tab-tasks').style.display!=='none';
    try{
      const staff=await getDocsFromServer(collection(db,'teachers'));
      if(shown())renderRoutineAdmin(routineRoot,{db,user,active:shown,toast:showToast,confirm:m=>confirm(m),
        teachers:staff.docs.map(d=>d.data()).filter(t=>typeof t.userId==='string'&&typeof t.name==='string')});
    }catch{if(shown())routineRoot.textContent='無法讀取老師，請退出交辦分頁再試。';}
    return;
  }
  clearLearningAssignments(root);
  root.textContent=kind==='other'?'正在讀取老師…':'正在讀取班級與老師…';
  const active=()=>currentUser===user&&adminAssignmentRev===rev&&picker.value===kind&&document.getElementById('admin-tab-tasks').style.display!=='none';
  try{
    const [snap,staff]=await Promise.all([kind==='other'?null:getDocsFromServer(collection(db,'classes')),getDocsFromServer(collection(db,'teachers'))]);
    if(!active())return;
    const classes=(snap?.docs||[]).map(d=>({...d.data(),_id:d.id})).sort((a,b)=>(a.name||'').localeCompare(b.name||'','zh-Hant'));
    const eligibleTeachers=staff.docs.map(d=>d.data()).filter(t=>typeof t.userId==='string'&&typeof t.name==='string');
    renderLearningAssignments(root,{db,user,active,kind,classes,teachers:eligibleTeachers,hasAccess:(c,id)=>hasClassAccess(c,id,journalTaipeiDate())});
  }catch{if(active())root.textContent='無法讀取班級或老師，請退出交辦分頁再試。';}
}
function pendingHomeworkTargets(task,subs,targets=taskTargets(task),period=taskPeriod(task)){
  const byTeacher=new Map();
  for(const sub of subs){
    if(!byTeacher.has(sub.teacherId))byTeacher.set(sub.teacherId,[]);
    byTeacher.get(sub.teacherId).push(sub);
  }
  if(isStudentTask(task))targets=dueStudentTargets(task,period,targets,studentTaskClass);
  return targets.filter(t=>{
    const own=byTeacher.get(t.teacherId)||[], {need,photos}=homeworkProgress(task,own,t.teacherId,period);
    // 被要求補件、還沒補的，不算交齊
    return photos(t.classId||undefined)<need||subsInPeriod(task,own,period).some(s=>s.status==='rejected'&&(!t.classId||s.classId===t.classId));
  });
}
function pendingHomeworkTeachers(task,subs) {
  if(task.status==='closed')return [];
  return [...new Set(pendingHomeworkTargets(task,subs).map(t=>t.teacherId).filter(Boolean))];
}
function addHomeworkAssignmentControls(host,task,subs,subsVerified,user){
  const active=()=>host.isConnected&&currentUser===user&&user?.isAdmin
    &&document.getElementById('adminAssignmentType').value==='homework'
    &&document.getElementById('admin-tab-tasks').style.display!=='none';
  const stale=()=>Object.assign(new Error(),{code:'STALE'});
  addAssignmentEditor(host,task,{bodyKey:'desc',bodyLabel:'修改任務說明',showDue:!isMonthlyTask(task),save:async details=>{
    if(!active())throw stale();
    const changed=await runTransaction(db,async tx=>{
      const ref=doc(db,'tasks',task._id),snap=await tx.get(ref),old=snap.exists()?snap.data():null;
      if(!active()||!old||!sameAssignmentDetails(old,task,'desc'))throw stale();
      const patch=assignmentEditPatch(old,details,'desc',serverTimestamp());
      if(patch)tx.update(ref,patch);
      return !!patch;
    });
    if(changed&&active()){showToast('已修改交辦，原有回報保留。');await renderAdminTasks();}
    return changed;
  }});
  const pending=pendingHomeworkTeachers(task,subs);
  const note=document.createElement('p');note.className='la-note';note.setAttribute('role','status');
  if(task.remindedAt)note.textContent='上次站內催繳：'+assignmentStampLabel(task.remindedAt);
  if(!subsVerified)note.textContent='無法確認繳交狀態，暫不能催繳。';
  if(task.remindHistory?.length)host.append(reminderLog(task.remindHistory.map(x=>x.at)));
  if(task.status!=='closed'&&subsVerified&&pending.length){
    const button=document.createElement('button');button.type='button';button.className='btn btn-ghost btn-sm';
    button.textContent='提醒未回報（'+pending.length+' 位）';button.disabled=!canRemind(task.remindedAt);
    if(button.disabled)note.textContent+='；15 分鐘後可再提醒。';
    button.onclick=async()=>{
      if(!active()||button.disabled)return;
      button.disabled=true;note.textContent='正在核對最新繳交狀態…';
      try{
        const fresh=await getDocsFromServer(query(collection(db,'taskSubs'),where('taskId','==',task._id)));
        if(!active())throw stale();
        const count=await runTransaction(db,async tx=>{
          const ref=doc(db,'tasks',task._id),snap=await tx.get(ref),current=snap.exists()?snap.data():null;
          if(!active()||!current||current.status==='closed'||!canRemind(current.remindedAt))throw stale();
          const ids=pendingHomeworkTeachers(current,fresh.docs.map(d=>d.data()));
          if(ids.length)tx.update(ref,{remindedAt:serverTimestamp(),reminderTeacherIds:ids,
            remindHistory:[...(current.remindHistory||[]),{at:Date.now(),teacherIds:ids,...(isMonthlyTask(current)?{period:taskPeriod(current)}:{})}],...(isMonthlyTask(current)?{reminderPeriod:taskPeriod(current)}:{})});
          return ids.length;
        });
        if(active()){
          showToast(count?'已設定 '+count+' 位老師的站內催繳。':'已無需要提醒的老師。');
          await renderAdminTasks();
        }
      }catch(e){
        if(active())note.textContent=e?.code==='STALE'?'任務已更新或剛催繳過，請重開清單確認。':'無法確認繳交或提醒狀態，請重開清單再試。';
      }finally{if(active())button.disabled=false;}
    };
    host.append(button);
  }
  host.append(note);
}
window.renderAdminTasks = async function() {
  const user=currentUser;
  if(!user?.isAdmin)return;
  const el = document.getElementById('adminTaskList');
  el.innerHTML = '<div style="color:var(--muted);font-size:13px;padding:20px 0">載入中...</div>';

  // 派遣表單需要班級清單（升班頁以外的地方不會自動載入）
  if (!allClasses.length) {
    try {
      const snap = await getDocs(collection(db,'classes'));
      allClasses = snap.docs.map(d=>({_id:d.id,...d.data()})).sort((a,b)=>(a.name||'').localeCompare(b.name||''));
    } catch(e) { console.error('loadClasses(admin):', e); }
  }
  renderTaskAssigneePicker();
  await loadTasks();

  if (!allTasks.length) {
    el.innerHTML = '<div class="empty"><div class="empty-icon">📸</div><div>尚未派遣任何任務</div></div>';
    return;
  }

  // 一次撈完所有繳交紀錄，計算各任務進度
  let subsAll = [], subsVerified=false;
  try {
    const snap = await getDocsFromServer(collection(db,'taskSubs'));
    subsAll = snap.docs.map(d => ({_id:d.id, ...d.data()}));
    subsVerified=true;
  } catch(e) { console.warn('loadAdminTaskSubmissions:',e); }
  if(currentUser!==user||document.getElementById('adminAssignmentType').value!=='homework')return;
  allTasks.forEach(t => { taskSubsCache[t._id] = subsAll.filter(s => s.taskId === t._id); });

  el.innerHTML = allTasks.map(t => {
    const student = isStudentTask(t);
    const target  = student ? dueStudentTargets(t,taskPeriod(t),taskTargets(t),studentTaskClass) : taskTargets(t);
    const subs    = taskSubsCache[t._id] || [];
    const doneN   = subsVerified ? target.length-pendingHomeworkTargets(t,subs,target).length : 0;
    const pct     = target.length ? Math.round(doneN/target.length*100) : 0;
    const over    = isOverdue(t);
    const barCol  = pct === 100 ? 'var(--teal)' : over ? 'var(--red)' : 'var(--yellow)';
    return `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;margin-bottom:12px">
        <div style="flex:1;min-width:200px">
          <div style="font-size:15px;font-weight:700">
            ${esc(t.title)}
            ${t.status==='closed' ? '<span class="badge" style="background:rgba(255,255,255,.08);color:var(--muted);margin-left:6px">已結束</span>' : ''}
            ${over ? '<span class="badge" style="background:rgba(255,107,107,.15);color:var(--red);margin-left:6px">逾期</span>' : ''}
          </div>
          <div style="font-size:12px;color:var(--muted);margin-top:4px">
            ${t.targets?.length
              ? `${new Set(t.targets.map(x=>x.teacherId)).size} 位老師 · ${t.targets.length} 個班級`
              : `派遣 ${target.length} 位老師`}　${isMonthlyTask(t)?`🔁 每月重複（${dueRuleLabel(t)}）　`:t.dueDate?`截止 ${esc(t.dueDate)}　`:''}${student?'每位學生各一格':`每班需 ${t.minPhotos||1} 張`}
          </div>
          ${isMonthlyTask(t)?`<div style="font-size:12px;color:var(--muted);margin-top:2px">下方進度是本月（${esc(periodLabel(taskPeriod(t)))}）；檢視可看過去月份的照片</div>`:''}
        </div>
        <div style="display:flex;gap:6px">
          <button class="btn btn-ghost btn-sm" ${journalAction('click','toggleTaskDetail',t._id)}>📂 檢視</button>
          <button class="btn btn-ghost btn-sm" ${journalAction('click','toggleTaskStatus',t._id)}>${t.status==='closed'?'♻️ 重啟':'🔒 結束'}</button>
          <button class="btn btn-sm" style="background:rgba(255,107,107,.15);color:var(--red)" ${journalAction('click','deleteTask',t._id,t.title)}>🗑</button>
        </div>
      </div>
      ${subsVerified?`<div style="display:flex;align-items:center;gap:10px">
        <div style="flex:1;height:8px;background:var(--surface3);border-radius:20px;overflow:hidden">
          <div style="width:${pct}%;height:100%;background:${barCol};transition:width .3s"></div>
        </div>
        <div style="font-size:12px;font-weight:700;color:${barCol};min-width:78px;text-align:right">${isMonthlyTask(t)?'本月 ':''}${doneN}/${target.length} ${t.targets?.length?'班':'位老師'}已交齊</div>
      </div>`:''}
      <div data-assignment-control></div>
      <div id="taskDetail_${esc(t._id)}" style="display:none;margin-top:14px;padding-top:14px;border-top:1px solid var(--border)"></div>
    </div>`;
  }).join('');
  el.querySelectorAll('[data-assignment-control]').forEach((host,i)=>{
    const task=allTasks[i];
    addHomeworkAssignmentControls(host,task,taskSubsCache[task._id]||[],subsVerified,user);
  });
};

function renderTaskAssigneePicker() {
  const el = document.getElementById('taskAssigneePicker');
  if (!el) return;
  if (!teachers.length) {
    el.innerHTML = '<div style="font-size:13px;color:var(--muted)">請先新增老師帳號</div>';
    return;
  }
  const active = allClasses.filter(c => !c.archived);
  if (!active.length) {
    el.innerHTML = '<div style="font-size:13px;color:var(--muted)">尚無班級資料，請稍候或按上方「更新」</div>';
    return;
  }

  // 依老師分組；找不到對應老師的班級歸到「未指定老師」
  const html = teachers.map(t => {
    // 主導的班級 + 有權限協作的班級都可以被指派
    const mine = active.filter(c => hasClassAccess(c, t.userId));
    if (!mine.length) return '';
    return `
    <div style="margin-bottom:10px">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
        <span style="font-size:13px;font-weight:700">${esc(t.name)}</span>
        <button class="btn btn-ghost btn-sm" style="padding:2px 10px;font-size:11px"
          ${journalAction('click','toggleTeacherClasses',t.userId)}>切換全部</button>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:4px">
        ${mine.map(c => `
        <label style="display:inline-flex;align-items:center;gap:6px;background:var(--surface3);border:1px solid var(--border);border-radius:20px;padding:6px 12px;font-size:13px;cursor:pointer">
          <input type="checkbox" class="taskAssignee" data-teacher="${esc(t.userId)}"
            data-tname="${esc(t.name)}" data-cname="${esc(c.name)}" value="${c._id}" style="accent-color:var(--teal)">
          ${esc(c.name)}${c.teacherId !== t.userId ? '<span style="opacity:.6;font-size:11px">（協作）</span>' : ''}
        </label>`).join('')}
      </div>
    </div>`;
  }).join('');

  const orphans = active.filter(c => !teachers.some(t => hasClassAccess(c, t.userId)));
  el.innerHTML = html + (orphans.length ? `
    <div style="margin-top:6px;padding-top:10px;border-top:1px solid var(--border)">
      <div style="font-size:12px;color:var(--muted);margin-bottom:6px">⚠️ 未對應到老師帳號的班級（無法派遣）</div>
      <div style="font-size:12px;color:var(--muted)">${orphans.map(c=>esc(c.name)).join('、')}</div>
    </div>` : '');
}

window.toggleTeacherClasses = function(userId) {
  const boxes = [...document.querySelectorAll(`.taskAssignee[data-teacher="${userId}"]`)];
  const allOn = boxes.every(b => b.checked);
  boxes.forEach(b => b.checked = !allOn);
};

window.toggleAllAssignees = function(on) {
  document.querySelectorAll('.taskAssignee').forEach(c => c.checked = on);
};

window.createTask = async function() {
  const title = document.getElementById('newTaskTitle').value.trim();
  const desc  = document.getElementById('newTaskDesc').value.trim();
  const monthly = document.getElementById('newTaskRepeat')?.value === 'monthly';
  const due   = monthly ? '' : document.getElementById('newTaskDue').value;
  const dueDay = parseInt(document.getElementById('newTaskDueDay')?.value, 10);
  const minP  = parseInt(document.getElementById('newTaskMin').value) || 1;
  const student = document.getElementById('newTaskMode')?.value === 'students';
  let targets = [...document.querySelectorAll('.taskAssignee:checked')].map(c => ({
    classId:   c.value,
    className: c.dataset.cname || '',
    teacherId: c.dataset.teacher || '',
    teacherName: c.dataset.tname || ''
  }));
  if (!title) { showToast('請填寫任務名稱','error'); return; }
  if (!targets.length) { showToast('請至少選擇一個班級','error'); return; }

  // 每位學生各一格：一班只由一位老師交，重複勾選以主帶老師為準
  if (student) targets = targets.filter((x,i) => {
    const same = targets.filter(y => y.classId === x.classId), lead = allClasses.find(c => c._id === x.classId)?.teacherId;
    return x === (same.find(y => y.teacherId === lead) || same[0]);
  });

  // assignees 保留為老師清單（去重），供 LINE 通知腳本與舊資料相容使用
  const assignees = [...new Set(targets.map(t => t.teacherId))];

  showLoading('建立任務...');
  try {
    await addDoc(collection(db,'tasks'), {
      title, desc, dueDate:due||'', minPhotos:student ? 1 : minP, ...(student ? { proof:'students' } : {}),
      ...(monthly ? { repeat:'monthly', dueDay: dueDay>=1&&dueDay<=28 ? dueDay : null, startPeriod: taskPeriod({repeat:'monthly'}) } : {}),
      targets, assignees, status:'open',
      createdBy:'admin', createdAt:Date.now()
    });
    showToast(monthly ? `✅ 已派遣每月任務：${title}` : `✅ 已派遣：${title}`);
    ['newTaskTitle','newTaskDesc','newTaskDue'].forEach(id => document.getElementById(id).value='');
    document.getElementById('newTaskMin').value = '1';
    if (document.getElementById('newTaskMode')) document.getElementById('newTaskMode').value='';
    if (document.getElementById('newTaskRepeat')) { document.getElementById('newTaskRepeat').value=''; document.getElementById('newTaskDueDay').value=''; syncTaskRepeat(); }
    toggleAllAssignees(false);
    await renderAdminTasks();
  } catch(e) { showToast('❌ 建立失敗：'+e.message,'error'); }
  hideLoading();
};

window.syncTaskRepeat = function() {
  const monthly = document.getElementById('newTaskRepeat')?.value === 'monthly';
  document.getElementById('newTaskDueOnce').hidden = monthly;
  document.getElementById('newTaskDueMonthly').hidden = !monthly;
  const student = document.getElementById('newTaskMode')?.value === 'students';
  document.getElementById('newTaskMinBox').hidden = student;
  document.getElementById('newTaskModeNote').hidden = !student;
};

window.toggleTaskStatus = async function(taskId) {
  const t = allTasks.find(x => x._id === taskId);
  if (!t) return;
  const next = t.status === 'closed' ? 'open' : 'closed';
  showLoading('更新中...');
  try {
    await updateDoc(doc(db,'tasks',taskId), { status:next, updatedAt:Date.now() });
    showToast(next==='closed' ? '🔒 任務已結束' : '♻️ 任務已重啟');
    await renderAdminTasks();
  } catch(e) { showToast('❌ 更新失敗：'+e.message,'error'); }
  hideLoading();
};

window.deleteTask = async function(taskId, title) {
  if (!confirm(`確定刪除任務「${title}」？\n所有繳交紀錄與照片將一併刪除，且無法還原。`)) return;
  showLoading('刪除中...');
  try {
    const student = isStudentTask(allTasks.find(t => t._id === taskId));
    const subSnap = await getDocs(query(collection(db,'taskSubs'), where('taskId','==',taskId)));
    // 每位學生各一格的任務照片很多：照名單上的代號刪，不先把照片全部讀回來
    const photoIds = student ? studentPhotoIds(subSnap.docs.map(d => d.data()))
      : (await getDocs(query(collection(db,'taskPhotos'), where('taskId','==',taskId)))).docs.map(d => d.id);
    for (let i = 0; i < photoIds.length; i += 50) await Promise.all(photoIds.slice(i,i+50).map(id => deleteDoc(doc(db,'taskPhotos',id))));
    await Promise.all(subSnap.docs.map(d => deleteDoc(doc(db,'taskSubs',d.id))));
    await deleteDoc(doc(db,'tasks',taskId));
    showToast('🗑 任務已刪除');
    await renderAdminTasks();
  } catch(e) { showToast('❌ 刪除失敗：'+e.message,'error'); console.error(e); }
  hideLoading();
};

window.toggleTaskDetail = async function(taskId) {
  const box = document.getElementById('taskDetail_'+taskId);
  if (!box) return;
  if (box.style.display === 'block') { box.style.display='none'; adminOpenTaskId=null; return; }
  adminOpenTaskId = taskId;
  box.style.display = 'block';
  box.innerHTML = '<div style="font-size:13px;color:var(--muted)">載入照片中...</div>';

  const t = allTasks.find(x => x._id === taskId);
  const allSubs = await loadTaskSubs(taskId);
  if(!allSubs){box.textContent='讀不到繳交紀錄，請關閉後重新檢視。';return;}
  if (PHOTO_BACKEND === 'firestore' && !isStudentTask(t)) await loadTaskPhotos(taskId);
  renderTaskDetail(t, allSubs, box);
};

window.pickTaskPeriod = function(taskId, period) {
  const t = allTasks.find(x => x._id === taskId);
  const box = document.getElementById('taskDetail_'+taskId);
  if (!t || !box || !taskSubsCache[taskId]) return;
  adminTaskPeriod[taskId] = period;
  renderTaskDetail(t, taskSubsCache[taskId], box);
};

function renderTaskDetail(t, allSubs, box) {
  const taskId = t._id;
  const periods = taskPeriods(t, allSubs);
  if (isMonthlyTask(t) && !periods.includes(adminTaskPeriod[taskId])) adminTaskPeriod[taskId] = periods[0];
  const period = isMonthlyTask(t) ? adminTaskPeriod[taskId] : '';
  if (isStudentTask(t)) return renderStudentPhotosAdmin(box, { db, task:t, subs:allSubs, period, periods, classes:allClasses, lookup:studentTaskClass,
    onPeriod:p => window.pickTaskPeriod(taskId,p), getPhoto:loadOnePhoto, openPhoto:id => window.openPhotoView('doc',id),
    ask:m => prompt(m), toast:showToast, teacherName:id => teachers.find(x => x.userId === id)?.name || '', hasAccess:(c,id) => hasClassAccess(c,id,journalTaipeiDate()),
    reload:async () => { await renderAdminTasks(); await window.toggleTaskDetail(taskId); },
    saveTargets:async targets => {
      await updateDoc(doc(db,'tasks',taskId), { targets, assignees:[...new Set(targets.map(x => x.teacherId))], updatedAt:Date.now() });
      showToast('已更新要交的班級。'); await renderAdminTasks(); await window.toggleTaskDetail(taskId);
    } });
  const subs = subsInPeriod(t, allSubs, period);
  const missing = pendingHomeworkTargets(t,allSubs,taskTargets(t),period)
    .map(x => x.className ? `${x.teacherName||x.teacherId} · ${x.className}` : x.teacherName||x.teacherId);

  box.innerHTML = `
    ${isMonthlyTask(t) ? `
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px">
      <label class="field-label" style="margin:0" for="taskPeriod_${esc(taskId)}">檢視月份</label>
      <select class="select-input" id="taskPeriod_${esc(taskId)}" style="width:auto;margin:0" ${journalAction('change','pickTaskPeriod',taskId)}>
        ${periods.map(p => `<option value="${esc(p)}" ${p===period?'selected':''}>${esc(periodLabel(p))}${p===periods[0]?'（本月）':''}</option>`).join('')}
      </select>
      <span style="font-size:12px;color:var(--muted)">截止 ${esc(monthlyDueDate(t, period))}</span>
    </div>` : ''}
    ${missing.length ? `
    <div style="background:rgba(255,107,107,.08);border:1px solid rgba(255,107,107,.2);border-radius:10px;padding:12px;margin-bottom:12px">
      <div style="font-size:13px;font-weight:700;color:var(--red);margin-bottom:8px">尚未交齊（${missing.length} ${t.targets?.length?'個班級':'位老師'}）</div>
      <div>${missing.map(n=>`<span style="display:inline-block;background:rgba(255,107,107,.2);color:var(--red);border-radius:20px;padding:3px 10px;font-size:12px;font-weight:700;margin:2px">${esc(n)}</span>`).join('')}</div>
    </div>` : ''}
    ${subs.length ? subs.map(s => {
      const st = SUB_STATUS[s.status] || SUB_STATUS.submitted;
      return `
      <div style="background:var(--surface3);border:1px solid var(--border);border-radius:10px;padding:12px;margin-bottom:10px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">
          <div style="font-size:14px;font-weight:700">${esc(s.teacherName)}　<span style="font-weight:400;font-size:12px;color:var(--muted)">${esc(s.className||'')}${s.studentName?' · '+esc(s.studentName):''}</span></div>
          <span style="background:${st.bg};color:${st.color};border-radius:20px;padding:3px 12px;font-size:12px;font-weight:700">${st.label}</span>
        </div>
        ${s.note ? `<div style="font-size:13px;color:var(--muted);margin-bottom:10px">備註：${esc(s.note)}</div>` : ''}
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px">
          ${(s.photos||[]).map(p => {
            const src = safeTaskPhotoSrc(p);
            return src
              ? `<img src="${esc(src)}" ${journalAction('click','openPhotoView','doc',p.id)} title="點擊放大" style="width:96px;height:96px;object-fit:cover;border-radius:8px;border:1px solid var(--border);cursor:zoom-in">`
              : `<div style="width:96px;height:96px;border-radius:8px;border:1px dashed var(--border);display:flex;align-items:center;justify-content:center;font-size:11px;color:var(--muted)">載入失敗</div>`;
          }).join('') || '<span style="font-size:12px;color:var(--muted)">無照片</span>'}
        </div>
        ${s.reviewNote ? `<div style="font-size:12px;color:var(--red);margin-bottom:8px">主管備註：${esc(s.reviewNote)}</div>` : ''}
        <div style="display:flex;gap:8px">
          <button class="btn btn-teal btn-sm" ${journalAction('click','reviewSub',s._id,'approved')}>✅ 通過</button>
          <button class="btn btn-sm" style="background:rgba(255,107,107,.15);color:var(--red)" ${journalAction('click','reviewSub',s._id,'rejected')}>❗ 要求補件</button>
        </div>
      </div>`;
    }).join('') : `<div style="font-size:13px;color:var(--muted)">${isMonthlyTask(t)?'這個月':''}尚無老師繳交</div>`}`;
}

// ── 照片燈箱 ──────────────────────────────────────────────────
// 注意：Chrome 會阻擋直接開啟 data: URL 的分頁，所以放大一定要用
// 同頁面的 overlay，不能用 window.open()。
// ══════════════════════════════════════════════════════════════
// 🏫 主管端班級管理（新增 / 編輯 / 指派老師）
// ══════════════════════════════════════════════════════════════
let adminEditClassId = null;

window.openAdminClassModal = function(classId) {
  adminEditClassId = classId || null;
  const cls = classId ? allClasses.find(c => c._id === classId) : null;
  let panel = document.getElementById('adminClassPanel');
  if (!panel) {
    panel = document.createElement('div');
    panel.id = 'adminClassPanel';
    const anchor = document.getElementById('promoteClassList');
    anchor.parentNode.insertBefore(panel, anchor);
  }
  panel.innerHTML = `
    <div class="card" style="border:1px solid var(--teal);background:rgba(86,204,178,.06);margin-bottom:16px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
        <div class="card-title" style="margin:0">${cls ? '✏️ 編輯班級' : '🏫 新增班級'}</div>
        <button class="btn btn-ghost btn-sm" onclick="closeAdminClassModal()">✕ 關閉</button>
      </div>

      <label class="field-label">班級名稱</label>
      <input class="field-input" id="admClassName" value="${esc(cls?.name||'')}" placeholder="例：國三數學" style="margin-bottom:12px">

      <label class="field-label">主要負責老師</label>
      <select class="select-input" id="admClassTeacher" style="margin-bottom:12px">
        ${teachers.map(t => `<option value="${esc(t.userId)}" ${cls?.teacherId===t.userId?'selected':''}>${esc(t.name)}</option>`).join('')}
      </select>

      <label class="field-label">學生名單（一行一位）</label>
      <textarea class="field-input" id="admClassStudents" rows="8"
        placeholder="王小明&#10;李小華&#10;張小美" style="margin-bottom:14px;resize:vertical;line-height:1.8">${esc((cls?.students||[]).join('\\n'))}</textarea>

      ${cls ? `<fieldset style="margin:0 0 14px;padding:10px;border:1px solid var(--border);border-radius:8px">
        <legend>班級免排</legend>
        <label style="display:block;margin-bottom:6px"><input type="checkbox" id="admClassDutyExempt" ${classroomDutyExemption(cls)?'checked':''}> 免排教室值日生</label>
        <label style="display:block"><input type="checkbox" id="admClassQuizExempt" ${classWeeklyQuizExemption(cls)?'checked':''}> 免排每週小考（手動設定）</label>
        <p id="admClassQuizStatus" role="status" style="font-size:14px;margin:8px 0 0"></p>
        <p style="font-size:12px;color:var(--muted);margin:8px 0 0">手動勾選後，即使更改班名仍免排。免排不會刪掉原紀錄；已安排的小考練習、輔導可在「學生待辦」照常結案。</p>
      </fieldset>` : ''}
      ${cls ? `<div style="font-size:13px;color:var(--muted);margin-bottom:14px"><span id="admClassStart" role="status">${esc(teacherStartText(cls))}</span>
        ${currentTeacherStart(cls)?'':`<button type="button" class="btn btn-ghost btn-sm" ${journalAction('click','fillTeacherStart',cls._id)}>用這學期第一份日誌補登</button>`}</div>` : ''}
      <button class="btn btn-teal" style="width:100%;padding:12px" onclick="saveAdminClass()">
        ${cls ? '💾 儲存變更' : '✅ 建立班級'}
      </button>
      ${cls ? '<div style="font-size:12px;color:var(--muted);margin-top:10px">更換主要負責老師不會搬動已填的日誌，歷史紀錄仍保留原本填寫者。</div>' : ''}
    </div>`;
  if (cls) {
    const nameInput = panel.querySelector('#admClassName');
    const quizInput = panel.querySelector('#admClassQuizExempt');
    const refreshQuizStatus = () => {
      const subjectExempt = quizSubjectExemption({...cls, name:nameInput.value.trim()});
      panel.querySelector('#admClassQuizStatus').textContent = subjectExempt
        ? '國文／社會科自動免排小考，不必另外勾選。'
        : quizInput.checked ? '本班已手動免排小考。' : '本班每週至少安排一次小考。';
    };
    nameInput.addEventListener('input', refreshQuizStatus);
    quizInput.addEventListener('change', refreshQuizStatus);
    refreshQuizStatus();
  }
  panel.scrollIntoView({behavior:'smooth', block:'center'});
};

window.closeAdminClassModal = function() {
  adminEditClassId = null;
  const p = document.getElementById('adminClassPanel');
  if (p) p.remove();
};

// 接班人數：老師開始帶這個班那天的學生數，學期末結算人數時用來比較
function teacherStart(teacherId, students, date=journalTaipeiDate()) {
  return { teacherId, date, count:students.length };
}
// 現任老師的接班紀錄；同一位老師離開又回來時取最後一次
function currentTeacherStart(cls) {
  return (cls?.teacherStarts||[]).filter(x => x.teacherId === cls.teacherId).at(-1) || null;
}
// 一份日誌登記了幾位學生
function journalRosterCount(entry) {
  return (Array.isArray(entry?.students)?entry.students:Object.keys(entry?.attendance||{})).length;
}
// 這學期的第一天：上學期 8/1，下學期 2/1
function semesterStart(iso=journalTaipeiDate()) {
  const y=Number(iso.slice(0,4)), m=Number(iso.slice(5,7));
  return m>=8 ? y+'-08-01' : m>=2 ? y+'-02-01' : (y-1)+'-08-01';
}
// 沒有接班紀錄的舊班級：用這學期第一份日誌上的名單人數補登
window.fillTeacherStart = async function(classId) {
  const user=currentUser, cls=allClasses.find(c=>c._id===classId), el=document.getElementById('admClassStart');
  if(!user?.isAdmin||!cls||currentTeacherStart(cls))return;
  if(el)el.textContent='正在找這學期的第一份日誌…';
  try{
    const from=semesterStart(), snap=await getDocsFromServer(query(collection(db,'entries'),where('classId','==',classId)));
    const first=journalRecords(snap).filter(e=>validJournalISO(e.date)&&e.date>=from&&journalRosterCount(e)>0).sort((a,b)=>a.date.localeCompare(b.date))[0];
    if(currentUser!==user)return;
    if(!first){if(el)el.textContent='這學期還沒有日誌，無法補登接班人數。';return;}
    const item={teacherId:cls.teacherId,date:first.date,count:journalRosterCount(first),source:'journal'};
    await updateDoc(doc(db,'classes',classId),{teacherStarts:[...(cls.teacherStarts||[]),item]});
    cls.teacherStarts=[...(cls.teacherStarts||[]),item];
    if(el&&adminEditClassId===classId)el.textContent=teacherStartText(cls);
  }catch(e){console.error(e);if(el)el.textContent='沒有補登成功，請重試。';}
};
function teacherStartText(cls) {
  const x=currentTeacherStart(cls);
  return x ? `接班人數：${x.count} 人（${x.date}${x.source==='journal'?'，依這學期第一份日誌':''}），目前 ${(cls.students||[]).length} 人。` : '還沒有接班人數。';
}

window.saveAdminClass = async function() {
  const name      = document.getElementById('admClassName').value.trim();
  const teacherId = document.getElementById('admClassTeacher').value;
  const students  = document.getElementById('admClassStudents').value
    .split('\n').map(x => x.trim()).filter(Boolean);
  if (!name)      { showToast('請輸入班級名稱','error'); return; }
  if (!teacherId) { showToast('請選擇負責老師','error'); return; }
  if (!students.length) { showToast('請至少輸入一位學生','error'); return; }

  showLoading('儲存中...');
  try {
    if (adminEditClassId) {
      const before = allClasses.find(c => c._id === adminEditClassId);
      await updateDoc(doc(db,'classes',adminEditClassId), {
        name,teacherId,students,updatedAt:Date.now(),
        ...(before && before.teacherId !== teacherId ? { teacherStarts:[...(before.teacherStarts||[]), teacherStart(teacherId,students)] } : {}),
        dutyExempt:document.getElementById('admClassDutyExempt').checked,
        weeklyQuizExempt:document.getElementById('admClassQuizExempt').checked
      });
      showToast('💾 班級已更新');
    } else {
      await addDoc(collection(db,'classes'), {
        teacherId, name, students, members:[], memberIds:[], teacherStarts:[teacherStart(teacherId,students)], createdAt:Date.now()
      });
      showToast('✅ 班級已建立，記得到上方設定周課表');
    }
    closeAdminClassModal();
    const snap = await getDocs(collection(db,'classes'));
    allClasses = snap.docs.map(d=>({_id:d.id,...d.data()})).sort((a,b)=>(a.name||'').localeCompare(b.name||''));
    renderPromoteClassList();
  } catch(e) { showToast('❌ 儲存失敗：'+e.message,'error'); }
  hideLoading();
};

// ══════════════════════════════════════════════════════════════
// ✏️ 修改老師姓名
// ══════════════════════════════════════════════════════════════
window.renameTeacher = async function(docId, userId, oldName) {
  const name = prompt(`修改老師姓名（帳號 ${userId}）：`, oldName);
  if (name === null) return;
  const trimmed = name.trim();
  if (!trimmed) { showToast('姓名不能空白','error'); return; }
  if (trimmed === oldName) return;

  if (!confirm(`將「${oldName}」改名為「${trimmed}」？\n\n所有日誌、班級與任務紀錄上的姓名都會一併更新。`)) return;

  showLoading('更新中...');
  try {
    const journals=await getDocsFromServer(query(collection(db,'entries'),where('teacherId','==',userId)));
    await updateDoc(doc(db,'teachers',docId), { name:trimmed, updatedAt:Date.now() });

    // 姓名在多處被反正規化儲存，需要同步更新，否則舊紀錄會顯示舊名字
    const jobs = [];
    journalRecords(journals).filter(e => e.teacherName !== trimmed)
      .forEach(e => jobs.push(updateDoc(doc(db,'entries',e._id), { teacherName:trimmed })));

    const clsSnap = await getDocs(collection(db,'classes'));
    clsSnap.docs.forEach(d => {
      const ms = d.data().members || [];
      if (ms.some(m => m.teacherId === userId && m.teacherName !== trimmed)) {
        jobs.push(updateDoc(doc(db,'classes',d.id), {
          members: ms.map(m => m.teacherId === userId ? {...m, teacherName:trimmed} : m)
        }));
      }
    });

    const taskSnap = await getDocs(collection(db,'tasks'));
    taskSnap.docs.forEach(d => {
      const tg = d.data().targets || [];
      if (tg.some(x => x.teacherId === userId && x.teacherName !== trimmed)) {
        jobs.push(updateDoc(doc(db,'tasks',d.id), {
          targets: tg.map(x => x.teacherId === userId ? {...x, teacherName:trimmed} : x)
        }));
      }
    });

    const subSnap = await getDocs(query(collection(db,'taskSubs'), where('teacherId','==',userId)));
    subSnap.docs.forEach(d => jobs.push(updateDoc(doc(db,'taskSubs',d.id), { teacherName:trimmed })));

    const ctSnap = await getDocs(query(collection(db,'contacts'), where('teacherId','==',userId)));
    ctSnap.docs.forEach(d => { if (d.data().teacherName !== trimmed) jobs.push(updateDoc(doc(db,'contacts',d.id), { teacherName:trimmed })); });

    await Promise.all(jobs);
    showToast(`✅ 已改名為 ${trimmed}（同步更新 ${jobs.length} 筆）`);
    await adminLoadAll();
    renderTeachers();
  } catch(e) { showToast('❌ 改名失敗：'+e.message,'error'); console.error(e); }
  hideLoading();
};

// ══════════════════════════════════════════════════════════════
// 📤 課表匯出
// ══════════════════════════════════════════════════════════════
function downloadCSV(filename, rows) {
  const csv = rows.map(r => r.map(v => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g,'""')}"` : s;
  }).join(',')).join('\r\n');
  const blob = new Blob(['\ufeff' + csv], { type:'text/csv;charset=utf-8;' });
  const url  = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// 匯出用的課表來源：目前編輯中的那一份
function exportSourceDays() {
  return editingDays && Object.keys(editingDays).length
    ? editingDays
    : effectiveClassDays(scheduleSets.find(x => x._id === editingSetId));
}
function exportSetName() {
  return scheduleSets.find(x => x._id === editingSetId)?.name || '課表';
}

window.renderExportPanel = function() {
  const el = document.getElementById('exportPanel');
  if (!el) return;
  const students = [...new Set(allClasses.filter(c=>!c.archived).flatMap(c => c.students||[]))].sort();
  el.innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;margin-bottom:12px">
      <div>
        <label class="field-label">老師課表</label>
        <div style="display:flex;gap:6px">
          <select class="select-input" id="expTeacher" style="margin:0;flex:1">
            ${teachers.map(t=>`<option value="${esc(t.userId)}">${esc(t.name)}</option>`).join('')}
          </select>
          <button class="btn btn-ghost btn-sm" onclick="exportSchedule('teacher')">匯出</button>
        </div>
      </div>
      <div>
        <label class="field-label">學生課表</label>
        <div style="display:flex;gap:6px">
          <select class="select-input" id="expStudent" style="margin:0;flex:1">
            ${students.map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join('') || '<option value="">尚無學生</option>'}
          </select>
          <button class="btn btn-ghost btn-sm" onclick="exportSchedule('student')">匯出</button>
        </div>
      </div>
    </div>
    <button class="btn btn-purple" style="width:100%;padding:11px" onclick="exportSchedule('all')">📤 匯出全部課表（CSV）</button>
    <div style="font-size:12px;color:var(--muted);margin-top:8px">
      匯出的是目前編輯中的「${esc(exportSetName())}」。要匯出其他期間，先在上方切換課表。
    </div>
    <div id="exportPreview" style="margin-top:14px"></div>`;
};

window.exportSchedule = function(mode) {
  const days     = exportSourceDays();
  const setName  = exportSetName();
  const active   = allClasses.filter(c => !c.archived);
  const nameOfT  = id => teachers.find(t => t.userId === id)?.name || id;
  const stamp    = todayISO();
  let rows = [], title = '', preview = [];

  const dayCells = cid => WEEKDAYS_LIST.map(d => (days[cid]||[]).includes(d) ? '●' : '');

  if (mode === 'all') {
    title = `${setName}｜全部班級`;
    rows = [[`課表：${setName}`, `匯出日期：${stamp}`], [],
            ['班級','主要負責老師','協作老師', ...WEEKDAYS_LIST.map(d=>'週'+d), '每週堂數']];
    active.forEach(c => {
      const co = (c.members||[]).map(m => m.teacherName).join('、');
      const cells = dayCells(c._id);
      rows.push([c.name, nameOfT(c.teacherId), co, ...cells, cells.filter(Boolean).length]);
      preview.push({ label:c.name, sub:nameOfT(c.teacherId), cells });
    });

  } else if (mode === 'teacher') {
    const tid = document.getElementById('expTeacher').value;
    const tName = nameOfT(tid);
    title = `${setName}｜${tName}`;
    const mine = active.filter(c => hasClassAccess(c, tid));
    rows = [[`課表：${setName}`, `老師：${tName}`, `匯出日期：${stamp}`], [],
            ['班級','身分', ...WEEKDAYS_LIST.map(d=>'週'+d), '每週堂數']];
    mine.forEach(c => {
      const role = c.teacherId===tid ? '主要負責'
        : ((c.members||[]).find(m=>m.teacherId===tid)?.type === 'sub' ? '職務代理' : '共同授課');
      const cells = dayCells(c._id);
      rows.push([c.name, role, ...cells, cells.filter(Boolean).length]);
      preview.push({ label:c.name, sub:role, cells });
    });
    if (!mine.length) { showToast('這位老師沒有班級','error'); return; }

  } else {
    const stu = document.getElementById('expStudent').value;
    if (!stu) { showToast('請選擇學生','error'); return; }
    title = `${setName}｜${stu}`;
    const mine = active.filter(c => (c.students||[]).includes(stu));
    rows = [[`課表：${setName}`, `學生：${stu}`, `匯出日期：${stamp}`], [],
            ['班級','授課老師', ...WEEKDAYS_LIST.map(d=>'週'+d), '每週堂數']];
    mine.forEach(c => {
      const who = [nameOfT(c.teacherId), ...(c.members||[]).map(m=>m.teacherName)].join('、');
      const cells = dayCells(c._id);
      rows.push([c.name, who, ...cells, cells.filter(Boolean).length]);
      preview.push({ label:c.name, sub:who, cells });
    });
    if (!mine.length) { showToast(`${stu} 沒有在任何班級中`,'error'); return; }
  }

  // 每週合計
  rows.push([]);
  rows.push(['每日班級數','', ...(mode==='all'?['']:[]),
    ...WEEKDAYS_LIST.map(d => preview.filter(p => p.cells[WEEKDAYS_LIST.indexOf(d)]).length)]);

  downloadCSV(`${title.replace(/[｜\/\\]/g,'_')}_${stamp}.csv`, rows);

  const box = document.getElementById('exportPreview');
  if (box) box.innerHTML = `
    <div style="font-size:12px;color:var(--muted);margin-bottom:8px">${esc(title)}　已下載 CSV</div>
    <div style="overflow-x:auto">
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <tr style="color:var(--muted)">
          <th style="text-align:left;padding:6px 8px;border-bottom:1px solid var(--border)">班級</th>
          ${WEEKDAYS_LIST.map(d=>`<th style="padding:6px 4px;border-bottom:1px solid var(--border)">${d}</th>`).join('')}
        </tr>
        ${preview.map(p => `<tr>
          <td style="padding:6px 8px;border-bottom:1px solid var(--border)">
            <span style="font-weight:700">${esc(p.label)}</span>
            <span style="color:var(--muted);margin-left:6px">${esc(p.sub)}</span>
          </td>
          ${p.cells.map(v=>`<td style="text-align:center;padding:6px 4px;border-bottom:1px solid var(--border);color:${v?'var(--teal)':'var(--border)'}">${v||'·'}</td>`).join('')}
        </tr>`).join('')}
      </table>
    </div>`;
};

// ══════════════════════════════════════════════════════════════
// 🚫 停課登記 (CLASS CLOSURES)
// ══════════════════════════════════════════════════════════════
// closures 文件格式：
//   date/dateEnd  適用日期（單日時 dateEnd 留空）
//   scope         'all' 全校 | 'class' 指定班級
//   classIds[]    scope==='class' 時的班級清單
//   reason        停課原因
//   status        'pending' 待確認 | 'approved' 已確認 | 'rejected' 已駁回
//   主管登記 → 直接 approved；老師登記 → pending，需主管確認
//
// pending 也會暫時跳過提醒（否則當晚就會被 LINE 誤催），
// 但橫幅與 LINE 通知會標成「待確認」，主管才知道要去審。
// ──────────────────────────────────────────────────────────────

let closures = [];

const CLOSURE_STATUS = {
  pending:  { label:'待確認', color:'var(--yellow)' },
  approved: { label:'已確認', color:'var(--teal)'   },
  rejected: { label:'已駁回', color:'var(--red)'    }
};

async function loadClosures(force) {
  const user=currentUser;
  if (!force && !user?.isAdmin && cacheFresh('closures')) return teacherClosureConfidence?.ok;
  try {
    const snap = await (user?.isAdmin?getDocsFromServer(collection(db,'closures')):getDocs(collection(db,'closures')));
    if(currentUser!==user)return false;
    if(user?.isAdmin&&!confirmedServer(snap))throw Error('unconfirmed');
    if(user&&!user.isAdmin)teacherClosureConfidence={user,ok:snap.metadata?.fromCache!==true};
    closures = snap.docs.map(d => ({_id:d.id, ...d.data()}))
      .sort((a,b) => (b.date||'').localeCompare(a.date||''));
    cacheMark('closures');
    return true;
  } catch(e) { console.error('loadClosures:', e); if(currentUser===user){closures=[];teacherClosureConfidence=null;} return false; }
  finally { if(currentUser===user&&!user?.isAdmin)renderTeacherToday(); }
}

// 這個班級在這天是否停課；回傳該筆停課記錄或 null
function closureFor(classId, iso) {
  return closures.find(c =>
    c.status !== 'rejected' &&
    c.date && c.date <= iso && iso <= (c.dateEnd || c.date) &&
    (c.scope === 'all' || (c.classIds||[]).includes(classId))
  ) || null;
}

function closureRangeText(c) {
  return c.dateEnd && c.dateEnd !== c.date ? `${c.date} ～ ${c.dateEnd}` : c.date;
}
function closureScopeText(c) {
  if (c.scope === 'all') return '全校停課';
  const names = (c.classIds||[]).map(id =>
    (typeof allClasses !== 'undefined' ? allClasses : []).find(x => x._id===id)?.name ||
    (typeof myClasses  !== 'undefined' ? myClasses  : []).find(x => x._id===id)?.name || id);
  return names.join('、') || '（班級已刪除）';
}

// ══════════════════════════════════════════════════════════════
// 老師端：登記停課（送出後為待確認）
// ══════════════════════════════════════════════════════════════
window.openTeacherClosure = function() {
  const panel = document.getElementById('teacherClosurePanel');
  if (panel.style.display === 'block') { closeTeacherClosure(); return; }
  panel.style.display = 'block';
  panel.innerHTML = `
    <div class="card" style="border:1px solid var(--yellow);background:rgba(255,209,102,.06)">
      <div class="card-title">🚫 登記停課</div>
      <div style="font-size:12px;color:var(--muted);margin-bottom:14px">
        送出後狀態為「待確認」，主管確認前系統不會催你填這天的日誌。
      </div>

      <label class="field-label">日期</label>
      <input type="date" class="field-input" id="closureDate" value="${todayISO()}" style="margin-bottom:12px">

      <label class="field-label">班級</label>
      <select class="select-input" id="closureClass" style="margin-bottom:12px">
        ${myClasses.map(c => `<option value="${esc(c._id)}">${esc(c.name)}</option>`).join('')}
      </select>

      <label class="field-label">停課原因</label>
      <input class="field-input" id="closureReason" placeholder="例：颱風停課 / 段考週 / 教室整修" style="margin-bottom:14px">

      <div style="display:flex;gap:10px">
        <button class="btn btn-teal" style="flex:1;padding:12px" onclick="submitTeacherClosure()">送出</button>
        <button class="btn btn-ghost" style="padding:12px 20px" onclick="closeTeacherClosure()">取消</button>
      </div>

      <div id="myClosureList" style="margin-top:16px"></div>
    </div>`;
  renderMyClosures();
};

window.closeTeacherClosure = function() {
  const p = document.getElementById('teacherClosurePanel');
  if (p) { p.style.display='none'; p.innerHTML=''; }
};

async function renderMyClosures() {
  await loadClosures(true);
  const el = document.getElementById('myClosureList');
  if (!el) return;
  const myIds = myClasses.map(c => c._id);
  const mine = closures.filter(c =>
    c.createdBy === currentUser.id || (c.classIds||[]).some(id => myIds.includes(id)) || c.scope==='all');
  if (!mine.length) { el.innerHTML = ''; return; }
  el.innerHTML = `
    <div style="font-size:12px;color:var(--muted);margin-bottom:8px;padding-top:14px;border-top:1px solid var(--border)">近期停課記錄</div>
    ${mine.slice(0,8).map(c => {
      const st = CLOSURE_STATUS[c.status] || CLOSURE_STATUS.pending;
      return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;font-size:12px;flex-wrap:wrap">
        <span style="color:var(--muted)">${esc(closureRangeText(c))}　${esc(closureScopeText(c))}${c.reason?'　'+esc(c.reason):''}</span>
        <span style="background:${st.color}22;color:${st.color};border-radius:20px;padding:2px 10px;font-weight:700">${st.label}</span>
      </div>${c.reviewNote?`<div style="font-size:11px;color:var(--red);padding-bottom:6px">主管：${esc(c.reviewNote)}</div>`:''}`;
    }).join('')}`;
}

window.submitTeacherClosure = async function() {
  const user=currentUser;
  if(!user||user.isAdmin)return;
  const date    = document.getElementById('closureDate').value;
  const classId = document.getElementById('closureClass').value;
  const reason  = document.getElementById('closureReason').value.trim();
  if (!validJournalISO(date)) { showToast('請選擇有效日期','error'); return; }
  if (!classId) { showToast('請選擇班級','error'); return; }
  if (!reason)  { showToast('請填寫停課原因','error'); return; }

  showLoading('送出中...');
  try {
    // Recheck only the selected class. Position is a locator into the current
    // stored members array, not a client-granted identity or role.
    const snapshot=await getDocFromServer(doc(db,'classes',classId));
    if(currentUser!==user)return;
    const cls=snapshot.exists()?snapshot.data():null;
    if(!confirmedServer(snapshot)||!cls||cls.archived||!hasClassAccess(cls,user.id))
      throw Error('班級權限或資料已變更，請重新整理後再試');
    const owner=cls.teacherId===user.id;
    const memberPosition=owner?-1:(cls.members||[]).findIndex(m=>m.teacherId===user.id);
    if(!owner&&(memberPosition<0||!(cls.memberIds||[]).includes(user.id)||!['co','sub'].includes(cls.members[memberPosition].type)))
      throw Error('班級權限或資料已變更，請重新整理後再試');
    await addDoc(collection(db,'closures'), {
      date, dateEnd:'', scope:'class', classIds:[classId], reason,
      status:'pending', createdRole:'teacher',
      createdBy:user.id, createdByName:user.name,
      createdAt:Date.now(), memberPosition
    });
    if(currentUser!==user)return;
    showToast('📮 已送出，等待主管確認');
    const input=document.getElementById('closureReason');if(input)input.value='';
    await renderMyClosures();
  } catch(e) {
    if(currentUser===user)showToast('❌ 送出失敗：'+(e.code==='permission-denied'?'班級權限可能已變更，請重新整理後再試':e.message),'error');
  } finally { if(currentUser===user)hideLoading(); }
};

// ══════════════════════════════════════════════════════════════
// 主管端：登記與審核
// ══════════════════════════════════════════════════════════════
let closureAdminTicket=0, closureCreateBusy=false;
window.renderClosureAdmin = async function(prefill) {
  const el = document.getElementById('closureAdmin'), user=currentUser, ticket=++closureAdminTicket;
  if (!el||!user?.isAdmin) return;
  el.textContent='正在讀取停課記錄…';
  let active;
  try{
    // A missing/failed roster cannot be treated as an empty class list.
    const [ok,roster]=await Promise.all([loadClosures(),getDocsFromServer(collection(db,'classes'))]);
    if(!ok||!confirmedServer(roster))throw Error('unconfirmed');
    active=roster.docs.map(d=>({_id:d.id,...d.data()})).filter(c=>!c.archived)
      .sort((a,b)=>(a.name||'').localeCompare(b.name||'','zh-Hant'));
  }catch{
    if(currentUser===user&&ticket===closureAdminTicket)el.textContent='停課或班級資料讀取失敗，請重新進入或按更新。';
    return;
  }
  if(currentUser!==user||ticket!==closureAdminTicket)return;

  const pending  = closures.filter(c => c.status === 'pending');
  const others   = closures.filter(c => c.status !== 'pending');

  el.innerHTML = `
    ${pending.length ? `
    <div style="background:rgba(255,209,102,.08);border:1px solid rgba(255,209,102,.25);border-radius:10px;padding:14px;margin-bottom:16px">
      <div style="font-size:13px;font-weight:700;color:var(--yellow);margin-bottom:10px">⏳ 待確認的停課申請（${pending.length}）</div>
      ${pending.map(c => `
        <div style="background:var(--surface3);border:1px solid var(--border);border-radius:10px;padding:11px;margin-bottom:8px">
          <div style="font-size:13px;font-weight:700;margin-bottom:3px">${esc(closureRangeText(c))}　${esc(closureScopeText(c))}</div>
          <div style="font-size:12px;color:var(--muted);margin-bottom:9px">${esc(c.reason||'')}　·　${esc(c.createdByName||'')} 申請</div>
          <div style="display:flex;gap:8px">
            <button class="btn btn-teal btn-sm" ${journalAction('click','reviewClosure',c._id,'approved')}>✅ 確認</button>
            <button class="btn btn-sm" style="background:rgba(255,107,107,.15);color:var(--red)" ${journalAction('click','reviewClosure',c._id,'rejected')}>❌ 駁回</button>
          </div>
        </div>`).join('')}
    </div>` : ''}

    <div style="background:var(--surface3);border:1px solid var(--border);border-radius:10px;padding:14px;margin-bottom:16px">
      <div style="font-size:13px;font-weight:700;margin-bottom:12px">➕ 新增停課</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">
        <div><label class="field-label">起日</label><input type="date" class="field-input" id="admClosureFrom" value="${esc(prefill?.day||journalTaipeiDate())}" style="margin:0"></div>
        <div><label class="field-label">迄日（單日可留空）</label><input type="date" class="field-input" id="admClosureTo" style="margin:0"></div>
      </div>
      <label class="field-label">範圍</label>
      <select class="select-input" id="admClosureScope" onchange="toggleClosureClasses()" style="margin-bottom:10px">
        <option value="class">🎯 指定班級</option>
        <option value="all">🏫 全校停課</option>
      </select>
      <div id="admClosureClasses" style="display:block;margin-bottom:10px;max-height:180px;overflow-y:auto">
        ${active.map(c => `<label style="display:inline-flex;align-items:center;gap:6px;background:var(--surface3);border:1px solid var(--border);border-radius:20px;padding:6px 12px;font-size:13px;cursor:pointer;margin:3px">
          <input type="checkbox" class="admClosureCls" value="${esc(c._id)}" ${prefill?.classId===c._id?'checked':''} style="accent-color:var(--teal)">${esc(c.name)}
        </label>`).join('') || '<div style="font-size:12px;color:var(--muted)">尚無班級</div>'}
      </div>
      <label class="field-label">停課原因</label>
      <input class="field-input" id="admClosureReason" placeholder="例：國定假日 / 颱風停課 / 段考週" style="margin-bottom:12px">
      <button class="btn btn-purple" style="width:100%;padding:11px" id="admClosureSubmit" onclick="createClosure()">🚫 主管直接登記（立即生效）</button>
    </div>

    <div style="font-size:12px;color:var(--muted);margin-bottom:8px">停課記錄</div>
    ${others.length ? others.slice(0,30).map(c => {
      const st = CLOSURE_STATUS[c.status] || CLOSURE_STATUS.approved;
      return `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:9px 12px;background:rgba(255,255,255,.04);border:1px solid var(--border);border-radius:10px;margin-bottom:6px;flex-wrap:wrap">
        <div style="flex:1;min-width:180px">
          <div style="font-size:13px;font-weight:700">${esc(closureRangeText(c))}　${esc(closureScopeText(c))}</div>
          <div style="font-size:12px;color:var(--muted)">${esc(c.reason||'')}${c.createdByName?`　·　${esc(c.createdByName)}`:''}</div>
        </div>
        <span style="background:${st.color}22;color:${st.color};border-radius:20px;padding:3px 10px;font-size:12px;font-weight:700">${st.label}</span>
        <button class="btn btn-sm" style="background:rgba(255,107,107,.15);color:var(--red)" ${journalAction('click','deleteClosure',c._id)}>🗑</button>
      </div>`;
    }).join('') : '<div style="font-size:13px;color:var(--muted)">尚無停課記錄</div>'}`;
};

window.toggleClosureClasses = function() {
  const on = document.getElementById('admClosureScope').value === 'class';
  document.getElementById('admClosureClasses').style.display = on ? 'block' : 'none';
};

window.createClosure = async function() {
  const user=currentUser;if(!user?.isAdmin||closureCreateBusy)return;
  if(!document.getElementById('admClosureFrom'))return;
  const from   = document.getElementById('admClosureFrom').value;
  const to     = document.getElementById('admClosureTo').value;
  const scope  = document.getElementById('admClosureScope').value;
  const reason = document.getElementById('admClosureReason').value.trim();
  const classIds = [...document.querySelectorAll('.admClosureCls:checked')].map(c => c.value);
  if (!validJournalISO(from)||(to&&!validJournalISO(to))) { showToast('請選擇有效的停課日期','error'); return; }
  if(!['all','class'].includes(scope))return;
  if (to && to < from) { showToast('迄日不能早於起日','error'); return; }
  if (scope === 'class' && !classIds.length) { showToast('請至少選擇一個班級','error'); return; }
  if (!reason) { showToast('請填寫停課原因','error'); return; }

  const target=scope==='all'?'全校':[...document.querySelectorAll('.admClosureCls:checked')].map(c=>c.parentElement.textContent.trim()).join('、');
  if(!confirm('確認立即停課？\n'+from+(to?' ～ '+to:'')+'\n'+target+'\n'+reason+'\n原有日誌不刪除，該日期不再列入未填提醒。'))return;
  closureCreateBusy=true;
  const button=document.getElementById('admClosureSubmit');if(button)button.disabled=true;
  showLoading('登記中...');
  try {
    // Recheck selected classes before writing. A stale/archived class may not be acted on.
    if(scope==='class'){
      const fresh=await Promise.all(classIds.map(id=>getDocFromServer(doc(db,'classes',id))));
      if(!fresh.every(s=>confirmedServer(s)&&s.exists()&&!s.data().archived))throw Error('班級資料已變更，請更新後再試');
    }
    if(currentUser!==user)return;
    await addDoc(collection(db,'closures'), {
      date:from, dateEnd:to||'', scope, classIds:scope==='class'?classIds:[], reason,
      status:'approved', createdRole:'admin',
      createdBy:'admin', createdByName:'主管',
      createdAt:Date.now()
    });
    if(currentUser!==user)return;
    showToast('🚫 已登記停課');
    await renderClosureAdmin();
    renderScheduleStatusBanner();
    if(document.getElementById('admin-tab-filing').style.display==='block')window.checkFilingRange();
  } catch(e) { if(currentUser===user)showToast('❌ 登記失敗：'+e.message,'error'); }
  finally{closureCreateBusy=false;if(button)button.disabled=false;if(currentUser===user)hideLoading();}
};

window.reviewClosure = async function(id, status) {
  if(!currentUser?.isAdmin)return;
  let note = '';
  if (status === 'rejected') {
    note = prompt('駁回原因（老師會看到）：') || '';
    if (!note) return;
  }
  showLoading('更新中...');
  try {
    await updateDoc(doc(db,'closures',id), {
      status, reviewNote:note, reviewedBy:'admin', reviewedAt:Date.now()
    });
    showToast(status==='approved' ? '✅ 已確認停課' : '❌ 已駁回');
    await renderClosureAdmin();
    renderScheduleStatusBanner();
  } catch(e) { showToast('❌ 更新失敗：'+e.message,'error'); }
  hideLoading();
};

window.deleteClosure = async function(id) {
  if(!currentUser?.isAdmin)return;
  if (!confirm('確定刪除這筆停課記錄？刪除後會依課表、其他停課（含待確認）及已填日誌重新判定，不一定恢復為應填日誌。')) return;
  showLoading('刪除中...');
  try {
    await deleteDoc(doc(db,'closures',id));
    showToast('🗑 已刪除');
    await renderClosureAdmin();
    renderScheduleStatusBanner();
  } catch(e) { showToast('❌ 刪除失敗：'+e.message,'error'); }
  hideLoading();
};

window.openPhotoView = function(kind, key) {
  if (kind !== 'doc' || typeof key !== 'string' || !key) {
    showToast('不支援的照片來源，已阻擋開啟', 'error');
    return;
  }
  const raw = taskPhotoCache[key] || '';
  if (!raw) { showToast('照片尚未載入完成，請稍候再試', 'error'); return; }
  if (!SAFE_TASK_PHOTO_DATA_RE.test(raw)) {
    showToast('照片格式不符，已阻擋開啟', 'error');
    return;
  }

  let ov = document.getElementById('photoLightbox');
  if (!ov) {
    ov = document.createElement('div');
    ov.id = 'photoLightbox';
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.92);z-index:99999;'
      + 'display:none;align-items:center;justify-content:center;padding:24px;cursor:zoom-out;';
    ov.addEventListener('click', ev => { if (ev.target === ov) closePhotoView(); });
    document.body.appendChild(ov);
  }

  const img = document.createElement('img');
  img.src = raw;
  img.alt = '作業抽查照片';
  img.style.cssText = 'max-width:100%;max-height:84vh;object-fit:contain;border-radius:10px;box-shadow:0 8px 40px rgba(0,0,0,.6);cursor:default';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', '關閉');
  closeBtn.textContent = '✕';
  closeBtn.style.cssText = 'position:absolute;top:18px;right:22px;width:40px;height:40px;border-radius:50%;border:none;background:rgba(255,255,255,.15);color:#fff;font-size:20px;cursor:pointer;line-height:1;';
  closeBtn.addEventListener('click', closePhotoView);

  const extMatch = raw.match(/^data:image\/(jpeg|png|webp);base64,/);
  const ext = extMatch && extMatch[1] === 'png' ? 'png' : (extMatch && extMatch[1] === 'webp' ? 'webp' : 'jpg');
  const dl = document.createElement('a');
  dl.href = raw;
  dl.download = '作業抽查.' + ext;
  dl.textContent = '⬇️ 下載原圖';
  dl.style.cssText = 'position:absolute;bottom:24px;left:50%;transform:translateX(-50%);background:rgba(255,255,255,.15);color:#fff;text-decoration:none;border-radius:20px;padding:9px 22px;font-size:13px;font-weight:700;';

  ov.replaceChildren(img, closeBtn, dl);
  ov.style.display = 'flex';
  document.body.style.overflow = 'hidden';
};

window.closePhotoView = function() {
  const ov = document.getElementById('photoLightbox');
  if (ov) { ov.style.display = 'none'; ov.replaceChildren(); }
  document.body.style.overflow = '';
};

document.addEventListener('keydown', ev => {
  if (ev.key === 'Escape') closePhotoView();
});

window.reviewSub = async function(subId, status) {
  let note = '';
  if (status === 'rejected') {
    note = prompt('請說明需要補件的原因：') || '';
    if (!note) return;
  }
  showLoading('更新中...');
  try {
    await updateDoc(doc(db,'taskSubs',subId), { status, reviewNote:note, reviewedAt:Date.now() });
    showToast(status==='approved' ? '✅ 已通過' : '❗ 已要求補件');
    if (adminOpenTaskId) {
      const box = document.getElementById('taskDetail_'+adminOpenTaskId);
      if (box) { box.style.display='none'; await toggleTaskDetail(adminOpenTaskId); }
    }
  } catch(e) { showToast('❌ 更新失敗：'+e.message,'error'); }
  hideLoading();
};


// ── 供 js/contacts.js 使用 ──
export { authErrMsg, cacheFresh, cacheMark, currentUser, db, downloadCSV, esc, journalAction, hideLoading, showLoading, showToast, teachers, todayISO };

setupJournalArchive({
  db, collection, getDocs, getDocsFromServer, getDocFromServer, doc, setDoc, updateDoc, deleteDoc, query, where, limit, runTransaction,
  getCurrentUser:()=>currentUser,
  todayISO, esc, journalAction, showToast, showLoading, hideLoading, adminLoadAll, renderTeachers
});
