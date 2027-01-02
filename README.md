# 百宏文教 · 教室日誌與電訪表（bhcs-system）

靜態站、零建置工具：`index.html`（版面）＋ `css/app.css` ＋ `js/app.js`（核心與教室日誌）＋ `js/contacts.js`（電訪表，從 app.js import 共用物件）。Firebase 專案 `bhcs-system`，使用 Firestore + Authentication（電子郵件/密碼）。

**改了 css/ 或 js/ 之後**執行 `python3 tools/bump-version.py`（或 `npm run bump`）更新 `index.html` 的 `?v=` 版本號，否則瀏覽器可能用舊快取。
前身為 `bhcs-journal`（無 Auth、規則全開），本專案把帳號改為 Firebase Auth，並新增電訪表。

## 首次部署

1. **Firebase 主控台**
   - Firestore Database：建立（asia-east1、正式版模式）。
   - Authentication → 登入方法：啟用「電子郵件/密碼」。
   - Authentication → 設定 → 已授權網域：加入 `yenyu-bot.github.io`。
   - Firestore Database → 規則：把 [`firestore.rules`](firestore.rules) 全文貼上 → 發布。
2. **GitHub Pages**：repo Settings → Pages → Source 選 `main` / root → 等網址生效（`https://yenyu-bot.github.io/bhcs-system/`）。
3. 開啟網站 → 登入頁下方「首次使用？建立主管帳號」→ 設定主管密碼（帳號固定 `admin`）。

## 帳號制度

| 集合 | 內容 |
|---|---|
| Auth 使用者 | 老師 `{userId}@bhcs.local`，主管 `admin@bhcs.local`（合成信箱，不會寄信） |
| `teachers/{uid}` | `{ userId, name, authEmail }`，沒有密碼 |
| `logins/{userId}` | `{ authEmail, uid }`，登入前查帳號用，規則只開單筆 get |
| `admins/{uid}` | 備援主管帳號（真實 Email 建立），可在登入頁直接用 Email 登入、忘記密碼可收重設信 |

- 老師／主管登入後可按「🔑 改密碼」。主管新增／重設的老師帳號登入時會「提醒」改密碼（`teachers.mustChangePassword`，不強迫，可按「稍後再說」，改完密碼後即不再提醒）；帳號管理有「提醒全部老師改密碼」。
- 主管密碼忘了：用備援主管帳號（帳號管理 → 備援主管帳號）登入，或登入頁「忘記密碼？」寄重設信到該 Email。主要帳號 `admin@bhcs.local` 收不到信。
- 主管「重設密碼」會為該老師換一個新的 Auth 使用者（前端無法改別人的密碼）；舊登入因失去 `teachers` 文件而失效。想清掉舊使用者可到 Firebase 主控台 Authentication 刪除。
- 刪除老師只刪 `teachers` / `logins` 文件，Auth 使用者同樣失效。

## 電訪表

| 集合 | 內容 |
|---|---|
| `ctStudents/{id}` | `{ name, phones[], english, sourceClasses[], teacherIds[], active }` — 一個學生可配多位老師 |
| `contacts/{id}` | `{ studentId, studentName, teacherId, teacherName, date, method, callee, content, followUp, nextDate, flag, flagResolvedAt }` — `flag` = 需主管關注；顯示時學生姓名一律從 `ctStudents` 即時取 |
| `ctSnapshots/{id}` | 匯入名冊前自動保存的整份名冊（保留最近 3 份），可在匯入頁一鍵還原 |

- 老師端只看得到 `teacherIds` 含自己的學生、只讀寫自己的紀錄（由 `firestore.rules` 強制）。
- 主管端：未填回報（每個老師×學生配對在期間內至少一筆）、配對矩陣、紀錄瀏覽／匯出（CSV、列印版）、從點名表 PDF 匯入名冊（pdf.js 於瀏覽器端解析；也可貼文字）。
- 名冊匯入：只有一筆同名名冊的電話相符才自動合併；無法唯一辨識時請在預覽選擇合併或新增。不完整名冊不能覆蓋整班。有電訪紀錄的學生不能刪除（請用停用或合併重複）。
- 「未接通」不算完成一次電訪（`CT_COUNT_NOANSWER = false`，網站與 GAS 一致），卡片會顯示已嘗試次數。
- 「LINE 待回覆」也不算完成：存成 `method:'noanswer'` ＋ `pendingVia:'line'`，所以 GAS 晚報、每月 9 日名單和考核彙整不必改就不計。家長回覆後在同一筆按「家長已回覆」，改成 `method:'line'`、`date` 換成實際聯絡上的日期、原傳訊日期留在 `lineSentDate`；期別與補做的計算和新登記相同。已登記的 `line` 紀錄照舊算完成。
- 主管端 `contacts` 預設只載入最近 3 期（`CT_ADMIN_PERIODS`），選更早的月份或按「全部」才補撈；旗標紀錄一律載入。老師端資料有 60 秒快取，右上 🔄 可強制重撈。
- LINE 推播失敗通知：`dailyCheck` 出錯會推錯誤到 LINE 並寄 Email（指令碼屬性 `ALERT_EMAIL`，沒設就寄給執行者）；`healthCheck` 每晚 23:30 檢查每日回報和每月電訪觸發器，9 日另核對月報是否已送出。`installTrigger` 只重建每日及晚間檢查，**不會建立或移除每月電訪觸發器**。
- 每月 9 日 10:00：`monthlyContactReport` 推一份本期（上月 11 日～本月 10 日）電訪未完成名單，依老師 → 班別列出每位未填學生，太長自動拆成多則訊息。限台灣時間每月 9 日與原有 LINE 一對一收件人；月報觸發器獨立維護。`testMonthlyContactSetup` 僅顯示統計與收件類型，不推播；會讀取名冊，日常驗收請改跑本機合成測試。
- 電訪週期：每月 11 日起算、次月 10 日截止（「10 月份」= 10/11～11/10，「12 月份」= 12/11～隔年 1/10）。網站與 `gas/Code.gs` 共用常數 `CT_CYCLE_START_DAY = 11`，要改兩邊一起改。LINE 每晚推播當期進度，週一、四與截止前 5 天列出未填學生姓名。

## 百宏靈獸（課堂加分 × 本命靈獸）

`beasts.html`（老師／主管）＋ `beast.html?t=<token>`（學生 QR，無登入、唯讀）。老師入口在百宏官網的教師專區（<https://www.bhcs.com.tw/jiaoshi.html>），教室日誌不放入口；網址和登入帳號不變。同一個 Firebase 專案、同一組老師帳號、同一份 `classes` 名單。設定文件（規則與數值）：<https://claude.ai/artifact/DvcTpCWrMjF71RCzrwxoVy>。

| 檔案 | 內容 |
|---|---|
| `js/beast-core.js` | 12 境界門檻、12 靈獸、道具、預設設定、上限／倍率／境界計算（純函式，可單獨測） |
| `js/beasts.js` | 老師端：課堂加分、懲罰、試煉、商店、換獸、任務與靈石、全班目標、護山管家、投影模式、主管設定／報表、名人堂 |
| `js/beast-view.js` | 學生頁 |
| `js/vendor/qr.js` | 自寫 QR 產生器（版本 1–6，夠放學生連結） |
| `assets/beasts/` | 系統用圖：512×512 透明 PNG（256 色量化，每張約 50–100 KB）。找不到 PNG 時自動用同名 `*.svg` 佔位圖（`python3 tools/make-beast-placeholders.py` 重新產生） |
| `assets/beasts-src/` | 原始圖檔不納入版控，另行備份（重切時放回本機執行 `python3 tools/split-beast-sheets.py --v2 assets/beasts-src/v2`） |

| 集合 | 內容 |
|---|---|
| `beastConfig/main` | 主管設定：加分原因、扣分原因、上限、倍率、道具價格、現實獎勵、管家預設、境界門檻。缺的欄位用 `DEFAULT_CONFIG` |
| `beasts/{token}` | 一個學生一隻（以姓名 `nameKey` 跨班共用）：`beast, petName, realm, pts, stones, weekKey, weekPts, weekStones, weekBuys, courseCount, swapUsed, trials{lv:true}, trialFailAt{lv:ts}, items{}, decoOwned[], equip{cat:id}, forge, julingActive, hall`。`token` 同時是 QR 連結鑰匙，規則只開 `get` 不開列舉 |
| `beasts/{token}/log/{id}` | `{ ts, type, delta, stones, reason, by, byName, classId, className, undone }`；`type` = new／pts／penalty／stones／buy／item／trial／swap／goal／realm／undo |
| `beastTasks/{id}` | 任務：`{ title, stones, kind(once/daily/weekly), scope(class/students), students[], deadline, classId, teacherId, awarded{nameKey:[key]} }` |
| `beastClass/{classId}` | `goal{text, weekKey, doneWeek, blockedWeek}`、`issued{weekKey, total}`（本週靈石發放額）、`steward{on, strikes, lastStrikeAt, scaredUntil, scaredLevel, paused}`、`stats{YYYY-MM:{ptsIssued, stonesIssued, stonesSpent, penaltyPts, penaltyStones}}`（報表直接讀，不用 collectionGroup 索引） |

規則摘要（細節都在 `beast-core.js`，數值可在主管「設定」頁改）：

- 靈獸綁姓名不綁班；課程數 = 該姓名出現在幾個班（`classes.students`）；同名學生請在名單加後綴區分。
- 每週上限：靈氣 25、靈石入帳 40、持有 200（單門課）；2 門 ×1.5、3 門以上 ×1.8；週一 00:00（台灣）重置，第一次寫入時自動歸零。
- 境界只升不降；老師扣靈氣最多扣到當前境界門檻。第 4／7／10／12 境要老師在學生面板按「試煉通過」，失敗冷卻 7 天（破境丹可當場重試）。
- 靈石只能從任務拿（單一任務 ≤ 20；每班每週總額 = 人數 × 30），只能在補習班由老師操作購買。聚靈丹每週限購 1 顆。
- 管家：麥克風只算音量不錄音；同節課第 1 次超標警告、第 2 次全班「受驚」10 分鐘（中級：加分減半、無條件進位；重級：再取消本週全班目標）；第 3 次彈出懲罰轉盤（老師端與投影同步，項目與比重各班自訂，「扣靈石」項目會自動扣全班並寫進紀錄）；安靜 10 分鐘歸零。管家只在開啟它的那台裝置偵測，狀態寫 `beastClass` 讓投影／手機同步。
- 裝扮與鍛體：`DECO`（靈染、靈光、台座、卡框、背景、稱號，共 26 件，全是 CSS 效果）買了永久擁有、每類裝備一件，學生可在 QR 頁衣櫃自己換已擁有的（規則只允許未登入者改 `equip`，且值須在 `decoOwned` 內）；鍛體 0～10 級（20→110 靈石，共 650），純展示不影響靈氣，是靈石的長期出口。
- 撤銷：當天內、自己的紀錄（主管可撤所有人）；只有 pts／penalty／stones／goal 可撤。

**部署**：(1) `firestore.rules` 全文重新貼到 Firebase 主控台並發布；(2) 改了 css/ 或 js/ 執行 `python3 tools/bump-version.py`。

**圖片檔名**（共 119 張，v2 已全部到位；原始圖檔不納入版控，另行備份，重切時放回本機後再跑切圖工具）：

| 檔名 | 張數 | 說明 |
|---|---|---|
| `{key}-{1..4}.png` | 48 | 12 隻 × 4 階。`key` = qinglong 青龍、zhuque 朱雀、qilin 麒麟、jiuwei 九尾狐、orochi 八岐大蛇、baku 夢貘、angel 小天使、mermaid 人魚、unicorn 獨角獸、griffin 獅鷲、fenrir 芬里爾、bastet 巴斯特貓 |
| `{key}-{1..4}-scared.png` | 48 | 受驚態（管家懲罰時顯示）；某隻還沒有就退回一般圖加灰階抖動 |
| `steward-{1..3}.png` | 3 | 護山管家：平時／警告／懲罰 |
| `realm-{1..12}.png` | 12 | 境界徽章（目前 UI 未使用，預留） |
| `item-{stone,dingxin,pojing,juling,xisui,rename,hat,real}.png` | 8 | 道具圖示（目前 UI 未使用，預留） |

加分、進化、招式橫幅都是 CSS 動畫；受驚有專屬圖，抖動是 CSS。

## 測試

Playwright 無頭瀏覽器 + Firebase 假件（`test/mocks/`），不會碰真的 Firebase。

```bash
npm i -D playwright && npx playwright install chromium   # 第一次
npm test                                                  # 全部：node test/run-all.js
node test/contacts-admin.test.js                          # 單一檔
```

- `beasts`：百宏靈獸全流程（選獸、加分、上限、試煉、任務發放、商店、懲罰、撤銷、全班目標、設定、學生頁）
- `auth`：主管建立、老師新增／重設／刪除、改密碼提醒、備援主管、忘記密碼
- `journal`：班級、填日誌、歷史、停課申請、主管所有日誌
- `contacts-teacher` / `contacts-admin`：電訪表老師端與主管端全部流程
- `period`：電訪週期與跨年
- `pdf-import`：真實點名表 PDF，需要把 PDF 放到 `test/fixtures/roster.pdf`（含個資，已 gitignore）；沒有會自動略過。連不到 CDN 的環境可設 `PDFJS_DIR=<pdfjs-dist/build>` 用本機 pdf.js。

**GitHub Actions 有兩套自動檢查**：Browser tests 跑瀏覽器回歸並檢查靜態資源版本；Firestore 規則工作使用 Emulator 和合成資料。測試通過不會自動發布 Firebase 規則。

規則回復請在 Firebase Console 確認專案為 `bhcs-system`，從規則發布歷史選擇事前核對過的上一個版本並確認發布時間；`firestore.rules.prev` 只是早期留存，不可直接拿來覆蓋現行規則。規則、Apps Script 與網頁各自發布，依該功能已驗證的順序安排。

## 教室值日生與教師環境整潔

- **教室值日生**：老師在「填寫日誌」選班級、日期後，於同一份表單的「教室值日生」選本節開始時間、開啟本節、勾選打掃的學生並儲存值日生。它沿用日誌的班級與日期；同班同日不同節各自保存。一筆日誌仍可涵蓋整天，不要求登記值日生。若時段有填錯，可撤回原時段，再登記正確的時間。主管原有查詢保留；學生名單不進每日 LINE 通知。
- **教師環境整潔**：主管首頁展開「教師環境整潔 → 設定清潔分工」為老師指定區域。老師登入首頁就能看自己的分工，全部打掃完直接按「打掃完成」。以台灣日期計，完成當天不再提醒、次日未到期、第二天重新提醒；沒有完成就保持待打掃，沒有分工不列入待打掃。主管首頁與每日 LINE 回報區分完成、未到期、待打掃及分工調整待確認；查詢失敗不視為零筆。同日調整分工時保留原歷史，隔天起依新分工登記。
- **發布順序**：先在 **Firebase 專案 `bhcs-system`** 發布 `firestore.rules`，再將 `gas/Code.gs` 儲存到既有「百宏教室日誌通知」Apps Script（不改既有觸發器，也不要手動推測試通知），最後合併以更新 GitHub Pages。不要改 Auth、Functions、索引或搬遷資料，也不要將規則發布到請假或薪資專案。
- **測試**：`npm test` 執行瀏覽器回歸測試；Firestore 規則使用合成資料，在裝好 Firebase CLI、Firebase SDK 與 `@firebase/rules-unit-testing` 後，執行 `firebase emulators:exec --config firebase.cleaning-emulator.json --project demo-bhcs-cleaning --only firestore "node test/environment-cleaning-rules.cjs"`。只用 demo 專案，不連正式資料庫。

### 每日值日生與未繳交作業
- 每班、每日只選一次值日生，不選時段。勾選該班學生、主帶老師、共同授課老師或當日有效的代理老師，隨日誌一起儲存；舊的分節名冊仍可從主管的「教室值日生」查閱。
- 老師從日誌的「未繳交作業」選班級名冊內的學生及處理方式。補交後須拍攝或上傳作業照片，請勿拍到臉。結案後退出待補交清單，但保留紀錄供查閱。未送出證明或網路失敗，不會清除待辦。
- 作業照片與欠交紀錄只供該班有權限的老師與主管查閱；既有 LINE 每日通報列學生姓名、班級、處理方式及件數，不含照片、照片連結或個資附件；名單超出訊息長度時提示到主管頁查完整名單。
- 請在同一個維護時段更新「百宏教室日誌通知」Apps Script、發布 **bhcs-system** 的 Firestore 規則與發布 GitHub Pages 版本，勿向薪資／請假專案發布。由於舊前端不會隨日誌送出值日生，規則更新後請老師重新整理再填寫，不要為了測試而送出真實通知或學生資料；保留前一版規則與頁面做還原。
- 測試：Chromium 本機使用合成資料；`test/homework-rules.cjs` 只接受 Firestore Emulator。

欠交作業的「更正／作廢誤登」由該班授權老師與主管操作，須選原因。改登時，新紀錄與原紀錄作廢一起儲存；作廢保留原內容及操作人、日期，不列入每日通報。任何新紀錄仍需照片才可標為已補交。已封存班級可作廢誤登；需重新登記或補交時先解封。

主管的「未繳交作業」預設跨所有班級（含封存班級）列出待補交，依班級分組，不受日期篩選影響。選擇單一班級後才顯示已補交／更正紀錄的日期選項。

主管「教室值日生」預設依當天適用課表和停課紀錄列出上課班級，也納入當日課表外的實際日誌。指定免排班級免排值日生，不計入未排；不更改已儲存的舊值日生名單。單班與舊版節次查詢仍保留。

### 每週小考

老師可從「每週小考」或日誌的「管理本週小考」進入。每班每週（台灣時間週一至週日）登記一份用來核對的必做小考，原有日誌仍可登記多次考試。可先排日，考後補成績，並可從當日日誌帶入第一筆數字成績（換算百分制）。個人目標為 60～100 的整數；下次會沿用前次目標。缺考不算零分。未達標且成績不低於 60、相差至多 15 分時可加發試卷或安排輔導；其餘僅限輔導。選輔導須填日期與台灣時間，可先儲存為待家長確認。老師聯絡家長後勾選「已與家長確認」並儲存；改期會回到待家長確認。到安排時間、上傳輔導成果照片才結案；舊版已完成紀錄原樣保留。系統不會自行聯絡家長。

「每週小考」的老師選單與主管總覽不列免排班級；主管頁會在其餘班級中區分未排、已排、已完成與停課／課表未完整，並可展開確認各生待跟進的安排。指定免排班級須以班級完整名稱比對；國文、社會以班名或既有科目欄位辨識。小考成績走各班獨立的 Firestore 路徑，只給所屬有效任課教師和主管，不加入 LINE 回報。

發布前先驗證 `test/weekly-quiz-rules.cjs`（Firestore Emulator）與 `test/weekly-quiz.test.js`（合成資料），並只向教室日誌的 `bhcs-system` 專案發布相符的 Firestore 規則；不需 Firebase indexes、不更新薪資或請假專案、不補寫歷史資料。

### 老師的學生待辦主控面板

「學生待辦」從老師目前負責班級的原始紀錄一次列出未結案欠交作業、加發試卷及輔導，跨小考週次。當天的輔導優先顯示。留班罰寫、留班寫考卷都可在欠交清單或學生待辦登記日期、台灣時間及家長確認；改期須重新確認。留班與輔導皆須在安排時間後上傳成果照片才結案；單純加發試卷不受此限制。已完成時移出清單但保留來源紀錄。跨裝置的改動可重新整理查詢；部分班級讀取失敗時會標示清單不完整，不會誤報為零。不發訊息給家長；照片另存、按需讀取，不放進 LINE 通報。上線須同步更新本專案的 Firestore 規則與 Pages 前端，無新增索引；上線完成後請重新開啟舊分頁。

### 主管待辦清單

主管登入後，「總覽」最上方的「📌 待辦清單」一次列出五類項目：停課申請待審核、電訪「需主管關注」、學生缺繳作業、抽查照片待審核、本期電訪未完成。上方數字可點，直接捲到該區。

- 停課申請可就地確認／駁回（駁回要填原因）；電訪標記可就地「標記已處理」。其餘三區只列出並提供跳轉：缺繳作業結案仍須任課老師上傳照片，抽查照片要到任務派遣看過再審，電訪未完成到「未填回報」看學生名單。
- 缺繳作業依班級分組、欠最久的排前面，滿 7 天標紅，並列出主帶老師方便催辦。電訪未完成以「老師 × 學生」配對數計，規則與「未填回報」相同（未接通不算）。
- 每次進入總覽、按「🔄 更新」或清單內的「重新整理」都會重讀。各區各自讀取，讀不到的區標示「讀取失敗」並可單獨重讀，不會當成 0 筆。
- 今日未填日誌仍看清單下方原有的橫幅；每週小考、值日生、環境整潔沒有列入，仍在各自分頁。
- 只用到主管原本就能讀的集合，不需部署 Firestore 規則或索引。程式在 `js/admin-todo.mjs`（畫面）、`js/app.js` 的 `showAdminTodo`（資料來源）、`js/contacts.js` 的 `ctTodoData`；測試 `test/admin-todo.test.js`（合成資料）。

## 工作規則與常見問答

老師的「工作規則」分頁最上方是可收起的「快速上手」；先選職務，再用四種方式查：遇到狀況（逐步引導）、流程勾選、常見問答、規則全文。點條號可直接看該條原文。勾選只存在該裝置。

- **內容不在程式庫裡。** 這個 repo 是公開的；條文、問答、引導只存 Firestore，測試一律用合成條文。請勿把真正的內容寫進程式、測試、PR 或 commit。
- `workRules/{id}`：一份文件一個版本，`content` 是 JSON 字串（`sections`／`faqs`／`guides`／`checks`，加上選填的 `start`＝快速上手依職務列出的項目，格式檢查在 `js/work-rules.mjs` 的 `parseRules`）。`workRulesMeta/current`：目前開放的版本與歷次開放日期。
- `workRules/{版本}/reads/{老師 uid}`：老師按「我已看過整份工作規則」的紀錄（版本、帳號、姓名、伺服器時間），每人每版一筆，不能改或刪；換新版後會提醒重新確認。主管在「誰看過了」依版本看名單；老闆帳號不列入還沒確認的名單。
- 權限：老師只讀得到已開放的那一版；草稿與舊版限主管。開放過的版本不能再改內容或刪除，「修改內容」會另存草稿，按「開放給老師」才換版。
- 主管操作：管理 → 工作規則 →「匯入內容檔」→ 檢查預覽 →「開放給老師」。「下載備份」可取回 JSON。
- 上線：發布本專案的 `firestore.rules`（新增上述兩段），無需索引。未發布前頁面會顯示權限還沒開通，不影響其他功能。
- 測試：`node test/work-rules.test.js`；規則 `test/work-rules-rules.cjs`（只接受 Firestore Emulator）。

## VocabMaster（英文單字系統，另一個 repo）

[`YenYu-bot/vocabmaster`](https://github.com/YenYu-bot/vocabmaster) 共用這個 Firebase 專案與主管／老師帳號，資料全部放在 `vm_` 開頭的集合，規則在 `firestore.rules` 最後一段。學生是另一種 Auth 使用者（`{學號}@stu.bhcs.local`，`logins/{學號}` 查信箱、`vm_uids/{uid}` 對回學號），沒有 `teachers/{uid}`，所以教室日誌、電訪表、靈獸後台的資料學生都讀不到。集合說明見該 repo 的 README。

- 規則測試：`test/vocab-rules.cjs`（只接受 Firestore Emulator，合成資料），涵蓋學生互相隔離、排名摘要防竄改、老師與主管的權限範圍，以及學生碰不到本系統既有集合。
- 改了 `vm_` 規則後一樣要把 `firestore.rules` 全文貼到主控台發布。

### 主管交辦：調查學生學習表現
- 「主管交辦」保留檢查作業（照片），新增「調查學生學習表現」。每筆指定一位老師、一個班級，學生可選定某一位或填全班概況。截止日期與調查重點選填。
- 老師填寫文字回報；主管可確認或附原因退回補充。確認後可查歷史。回報不發給家長、也不加入原有每日 LINE 通知。
- 回報放在獨立的 `learningAssignments`，限受交辦老師和主管讀取。未發布新規則前不能啟用，不可以改用舊的全職員作業照片資料存放。
- 正式上線前，先比對 `bhcs-system` 正式規則與發行基底，保留線上獨有規則；發布並驗證含此新增路徑的規則後，再合併發布網頁。此功能不需要新增索引，也不應部署其他 Firebase 專案。

### 主管交辦：每位學生各一格（每月講義檢查）
- 「檢查作業」的收件方式選「每位學生各一格」（`tasks.proof = 'students'`），每班名單上的每位學生都要有照片，或寫沒檢查到的原因和補查日期；補查日過了還沒補照片，會再變成未交。同一班只由一位老師交。
- 每位老師 × 每班 × 每期一筆 `taskSubs/{任務}__{期別}__{班級}__{老師}`：`checks` 記每位學生的照片代號、原因、補查日期和重拍原因，`roster` 是當時的名單，`complete` 是存檔當下是否全班處理完。`photos` 只在交齊時才填，讓只看張數的舊程式判斷正確。
- 照片一張一筆放在 `taskPhotos`，每張不超過 16 萬字元（約 160 KB）；主管和老師都先看名單，點開才讀照片。Firestore 免費儲存 1 GiB 約可放 6,500 張。結束並刪除舊任務時，該任務的名單與照片一起刪除。
- 名單跟著 `classes.students`：轉入的學生本期就要交，轉出的不再追；過去的月份看當時的名單。封存的班不再追。換老師或開新班時，在任務的「更改要交的班級」更新，新加入的班從當月開始算（`targets[].since`）。
- 不需要發布資料庫規則。程式在 `js/student-photos.mjs`，測試 `test/student-photos.test.js`（合成資料）。

### VocabMaster 學習紀錄防呆

學生只可寫自己的學習欄位，新紀錄只能從空值與 0 分開始。每次更新積分不得倒扣或增加超過 5,000 分（單次寫入的防呆，不是每日上限）。排名分數必須與原學習紀錄一致；這會在學生寫排名時多查自己的學習文件，不會增加看榜或老師看班級的查詢。

逐班隔離開啟時，每日任務只接受台灣今天和昨天的寫入，保留跨午夜續答或重試；更早的紀錄可讀，但學生不能補寫或更改。已完成的紀錄不可由學生改寫，原內容重送可去重，不需要補登。超過時間的未確認紀錄由老師或主管核對，不回填歷史摘要。主管原有權限不變。

此機制無法驗證實際作答，也不應作為自動發靈石的依據。合併不等於發布規則；發布前先確認正式前端已使用班級摘要的同批存檔，且合成資料的 Emulator 測試與前端相容測試都通過，再另請主管同意。

### VocabMaster 全班易錯字（選擇性啟用）

開關位於既有的 `vm_settings/class_progress_rollout`：只有 `teacherSummariesOnly` 和 `writeClassWrongIds` 皆為 true 時，才接受同班同日完成摘要的 `wrongIds`。只接受與來源初次作答錯字 ID 完全一致的清單，不接受任意答題文字；沒有該欄是未記錄，空清單才表示這份完成紀錄沒有錯字。舊前端可繼續提交原本不含錯字欄位的摘要。不回填舊紀錄。

權限與班級摘要相同：老師（與主管）有權讀取其班級摘要，所以規則層仍可讀到單一學生的錯字 ID；「全班易錯字」畫面不列出學生姓名或個人錯字。不能把全班報表當作匿名的資料儲存方式。錯字與原紀錄一致不代表已由後端驗證作答。未獲另行批准前不發佈規則、不啟用開關；若啟用，先讓相容前端與已驗證規則就緒，再單獨開啟。

### 缺席補課（學生待辦）
- 從功能正式啟用的台灣日期起（含當天）追蹤日誌上的病假、事假、曠課（含舊版的缺席狀態），不追溯舊日誌；遲到不列入。每筆原日誌和每名學生分開登記。
- 老師在「學生待辦 → 缺席補課」只選補課日期，不能早於原缺課日。不填時間、不上傳照片。儲存後移到「已登記補課日期」，可再修正日期；已登記不代表已補課。原始出勤仍保留；若將原缺課改為出席，該筆不再顯示於待辦。
- 日期另存於 `classes/{classId}/makeupFollowups`，沿用本班授權；不寫入出勤、不影響請假、核薪、電訪。晚間 LINE 缺課名單由獨立的通知程式處理。
- 上線（只限 `bhcs-system`）：先比對線上 Firestore 規則與發布基底，保留線上獨有規則。確認 `entries` 集合索引包含 `classId ASC, date ASC`；若缺少只追加這一組並等待可用，不覆蓋既有索引。核准後讓正式站載入新版前端、發布相容的 Firestore 規則；當日確認功能可用後，才由主管一次建立 `scheduleConfig/makeupTracking`，欄位 `startOn` 為當天的台灣日期（`YYYY-MM-DD` 字串）。未設定不產生待辦；日後更新不重設起算日。不發布 Hosting、Auth 或其他專案。
- 合成資料：`node test/makeup-followup.test.js`；規則：`npx firebase emulators:exec --only firestore --project demo-bhcs-rules --config firebase.cleaning-emulator.json 'node test/makeup-rules.cjs'`。
