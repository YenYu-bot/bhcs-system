# 班級停用：封存，不刪班

- 老師在「班級管理」可編輯目前班級；要停用請找主管。主管在「升班管理」按「封存」或「解封」；封存保留原班級 ID 及相關日誌、小考、值日生與補課資料，不刪除紀錄。
- 規則生效後，老師不能硬刪班級、改封存狀態或替已封存班級新增日誌。原有歷史讀取範圍不放寬。主管原有整批封存與資料維護權限不變。
- 發布前先備份並比對正式 bhcs-system 的生效規則。前端上線和 Firestore 規則發布是兩件事：只做前端不會封住舊分頁的刪除。按授權順序更新前端、確認版本，再單獨發布核准的規則。不動 Firebase 資料、索引、Authentication 或其他專案。
- 用合成資料驗收：`node test/class-archive.test.js`。規則測試 `test/class-archive-rules.cjs` 只在 Firestore Emulator 執行，已由現有的 Firestore rules workflow 掃描。瀏覽器測試使用 Firebase 假件，不能替代規則測試。
