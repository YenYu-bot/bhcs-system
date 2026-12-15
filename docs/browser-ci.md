# 教室日誌：瀏覽器回歸與版本檢查

- GitHub **Browser tests** 在 PR 與 main 更新時執行。先驗證快取版本，再啟動 Chromium，跑 Firebase 假件測試；不連正式 Firebase、不送 LINE、不部署。Firestore 規則仍由獨立的 **Firestore rules** 工作流程驗收。
- 本機：`npm install --no-package-lock`、`npx playwright install chromium`，再執行 `npm test -- --allow-skip=pdf-import.test.js`。也可用 `CHROMIUM_PATH` 指定 Chrome。PDF 測試缺合成樣本時明確記 SKIP，不算通過；其他跳過、錯誤和逾時都會擋住 CI。
- `python3 tools/test_cache_versions.py` 驗證版本檢查器自身；`python3 tools/check-cache-versions.py --base origin/main` 以 Git 提交比較版本，不含未提交的本機變更。
- 從 HTML 入口循靜態本機引用檢查：改過的 JS/CSS 要換新 `?v=`；同一頁載入同一模組時版本須一致。不同檔案可用不同版號。沒有版號的舊 import 在改到目標檔時補。第三方 CDN 和執行時組合的 URL 不在範圍。
- `python3 tools/bump-version.py` 可更新部分既有引用；變更 `app.js` 要一併核對入口、電訪模組與名冊橋接的 URL。
