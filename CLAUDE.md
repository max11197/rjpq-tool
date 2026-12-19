# CLAUDE.md

楓之谷「羅密歐與茱麗葉」組隊任務 (RJPQ) 第六關「研究室平台」的多人協作標記工具。純前端，無建置流程。

## 遊戲規則（工具的核心假設）

- 共 10 層，每層 4 個平台；隊伍 4 人，代號 101~104（P1~P4）。
- 每位玩家每層只有 1 個正確平台，且**同一層 4 位玩家的正確平台互不相同**（每層恰好是 1~4 的一個排列）。
- 玩家站上平台按「上」，正確就會傳送到上一層；確認後在工具上點選對應格子，隊友即時看到。
- 後期隊友都標完時，最後一位玩家可由「該層剩下的那格」推得自己的路線。
- 路線字串格式：第 1 層 → 第 10 層，例如 `42213 34112`（顯示時第 5、6 位之間加空格）。

## 執行方式

- 直接以瀏覽器開啟 `index.html`（或任一靜態伺服器），網址參數：`?code=<房號>&pwd=<密碼>[&obs=1]`。
- 外部依賴走 CDN：PeerJS 1.5.4（使用 PeerJS 公開信令伺服器）、Tesseract.js 5。
- 單元測試：`npm test`（Node 內建 `node:test`，無任何相依套件，需 Node 20+）。測試檔在 `tests/`，只測 `js/core.js` 的純邏輯。
- 無 lint、無打包。UI / P2P 變更請開兩個以上分頁進同一房號手動測試同步。

## 檔案結構

載入順序固定（皆為 `defer` 的全域腳本，彼此透過全域變數/函式溝通）：

1. `js/core.js` — **純邏輯**（座標換算、盤面操作、訊息驗證、路線格式、快捷鍵換算），以全域 `RJPQ` 匯出，Node 可 `require`。不得碰 DOM 或網路。
2. `js/p2p.js` — PeerJS 連線、`handleData` 訊息處理、`broadcast`、`sendToRoom`、`sendFullSync`
3. `js/ui.js` — 平台繪製、`clickPlatform`、快捷鍵、懸浮視窗、顏色設定、長按 O/X 面板
4. `js/detector.js` — 螢幕擷取 + OCR 偵測聊天中的路線數字（預計移除）
5. `js/main.js` — 全域狀態宣告（`roomData`、`xMarkData`、`selectedColor`…）、房間建立/加入、`requestReset`

新增邏輯時：能寫成純函式的放 `core.js` 並補測試，其餘檔案只負責 DOM 與網路。

`css/style.css` 為主樣式（玻璃擬態）；`index.html` 內另有少量 inline `<style>`。

## 資料模型

- `roomData: number[40]` — 每格正解歸屬，`0~3` = P1~P4，`4` = 無。
- `xMarkData: number[40]` — X 標記位元遮罩（`1`=P1, `2`=P2, `4`=P3, `8`=P4），可多人疊加。
- 索引：`index = row * 4 + col`，**`row 0` 是第 10 層、`row 9` 是第 1 層**；`col 0~3` 對應平台 1~4。
  - 第 N 層（1~10）→ `row = 10 - N`；路線字串第 `layer` 位（0 起算）→ `row = 9 - layer`。
- 規則（皆在 `core.js`）：同一層同一玩家只能有一個正解（`enforceOnePerRow`）；設定正解會清除該格 X；在正解格打 X 會清除正解（需確認，見 `overwriteWarning`）；`applyPath` 不覆蓋他人正解。
- `roomData` / `xMarkData` 會在收到 `INIT`/`FULL_SYNC` 時被整個替換，不要長期持有舊陣列參照；呼叫 core 函式時每次現組 `{ roomData, xMarkData }`。
- `selectedColor` = 本機目前代表的玩家（-1 為未選），`isXMarkMode[4]` 為各玩家 X 模式開關（僅本機，不同步）。

## 推算（`analyzeBoard`）

- 每層 4 人的正解是 1~4 的排列，只有 24 種；`analyzeRow` 列舉與現有正解、X 標記相容的排列，所有相容排列都指向同一格的玩家即為「推算」。涵蓋剩最後一格、X 排除、某格只剩一人能走與連鎖推論。
- 沒有相容排列 → 該層 `conflict`，附 `reason`；矛盾層不做推算。
- 推算結果**不寫入 `roomData`、不同步**，各端由同一份盤面自行計算；`renderPlatforms()` 會更新全域 `boardAnalysis`，繪製、路線、進度都讀它。
- UI：推算格為虛線框淡色、點擊即轉為正解（他人點擊會先確認）；層號旁 ✓ / ⚠；玩家按鈕下顯示進度（已知層數、下一個未知層）；遠端更新覆蓋自己的正解時 `showToast` 提示（`findOverwrites`）。

## P2P 同步

- 星狀拓撲：第一個進房者以 Peer ID `rjpq-room-v1-<房號>` 成為 Host；其他人 2 秒內連不上 Host 就嘗試自己接管。
- 本機變更：先改本機盤面並 `renderPlatforms()`，再 `sendToRoom(payload)`；Host 收到後套用並 `broadcast` 給其他人（排除來源）。
- 訊息類型：`INIT`（Host→新成員，全量）、`UPDATE`（單格 `index/value/xValue`）、`FULL_SYNC`（全量，OCR 套用時使用）、`RESET`、`WRONG_PWD`。
- 收到的訊息一律先經 `RJPQ.isValidMessage` 驗證，新增訊息類型時要同步更新它與測試。
- 密碼放在連線 `metadata.password`，由 Host 比對。Client 斷線會直接 `location.reload()`。

## 懸浮視窗

- 優先 Document PiP，不支援時退回 `window.open` 空白頁；兩者都由主頁直接操作其 DOM（同源），**沒有獨立腳本、沒有 postMessage**。
- 共用：`buildPlatformGrid(container, { compact, win })` 繪製平台格、`createShortcutHandler(win)` 處理快捷鍵；懸浮視窗樣式在 `STATUS_WINDOW_CSS`，沿用主頁的 class 名稱。
- `renderPlatforms()` 會順便呼叫 `refreshStatusWindow()`；選取玩家/X 模式變更呼叫 `syncPopupControls()`，顏色變更呼叫 `syncPopupColors()`。
- 確認框 `showCustomConfirm(msg, win)` 會顯示在觸發操作的視窗內。

## OCR 偵測

- 擷取 `getDisplayMedia` 畫面中 ROI 區域（依解析度預設比例或手動拖曳），放大 2 倍、反相增強後送 Tesseract。
- 由最後一行往前找，取冒號後內容中由 `1-4` 與空白組成的字串（長度 1~10），與上次不同才套用。
- `applyPathToRoom(selectedColor, str)` → `RJPQ.applyPath`：先清除該玩家所有標記，再依字串重新填入；遇到他人正解不覆蓋；完成後 `sendFullSync()`。

## 開發慣例

- UI 文字、註解皆使用繁體中文。
- Vanilla JS、全域函式（HTML 用 inline `onclick` 呼叫），不引入框架或建置工具。
- commit 訊息格式（繁體中文）：第一行 `<type>: 摘要`，type 用 `feat` / `fix` / `refactor` / `test` / `docs` / `style` / `chore`；空一行後，多個改動逐行以 `- ` 列出（第一行後一定要空行，否則 GUI 會把整段當成摘要）。**不加 `Co-Authored-By` 等署名行。**
- 分支：`develop` 開發，`main` 為主線。
