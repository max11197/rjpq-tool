# 執行計畫：移除 OCR、新增語音輸入

> 開始前先讀根目錄的 `CLAUDE.md`，裡面有遊戲規則、資料模型、檔案結構和 commit 規範。本計畫只寫這次要改的部分。

## 目標

1. **完整移除 OCR**：包括螢幕擷取、Tesseract、ROI 設定。實際用起來辨識效果不好。
2. **新增語音輸入**：用 Web Speech API 辨識中文或英文。使用者選好玩家後，說出「一一」「十三 叉」「二四 消」這類指令，就會直接把當前玩家的標記寫到對應平台上。格式是「層數＋平台（＋動作）」，層數 1～10，平台 1～4，詳見第二部分。

分成兩個 commit，格式依 `CLAUDE.md` 的規範：
- `refactor: 移除 OCR 偵測功能`
- `feat: 新增語音輸入`

---

## 第一部分：移除 OCR

### 要刪除的項目

| 檔案 | 動作 |
|---|---|
| `js/detector.js` | 整個刪掉 |
| `index.html` | 刪掉以下項目：<br>- Tesseract 的 `<script>`<br>- `#ai-controls-main` 整塊<br>- `#roi-setup` 整塊<br>- `#screenVideo`、`#screenCanvas`<br>- 載入 `js/detector.js` 的 `<script>`<br>- 快速操作說明裡的 `P` 鍵項目 |
| `js/ui.js` | 從 `createShortcutHandler` 刪掉 `p` 鍵那個分支（目前會參考 `isDetecting` / `togglePauseDetection`） |
| `js/core.js`、`tests/core.test.js` | 刪掉 `applyPath` 和它的測試（見下方） |
| `js/p2p.js` | 刪掉 `sendFullSync()`，OCR 是唯一的呼叫者。**保留** `handleData` 對 `FULL_SYNC` 的處理，讓舊版用戶在同一房間時仍然相容 |
| `css/style.css` | 刪掉只給 OCR 用的樣式：<br>- `.ai-controls`、`.name-input`、`.res-select`、`.player-name-input`<br>- `.capture-btn.btn-warning`、`.capture-btn.btn-success`<br>- `.inline-option`、`.interval-*`<br>- `.status-text*`、`@keyframes pulse-text`<br>- 整段「手動 ROI 設定」（`.roi-*`、`#previewVideo`、`#roi-box-interactive`、`.resize-handle*`）<br>**注意**：`.capture-btn` 和 `.capture-btn.btn-danger` 還有其他地方在用（顏色設定、懸浮視窗按鈕），不要刪 |
| `README.md` | 刪掉 AI 自動辨識功能、`P` 快捷鍵、Tesseract 技術棧；「快速上手」的自動偵測步驟改成語音（第二部分完成後再補） |
| `CLAUDE.md` | 刪掉「OCR 偵測」段落、Tesseract 依賴、檔案結構裡的 detector.js；`sendFullSync` 的描述也一併更新 |

### 一併刪除的 core 函式

- `RJPQ.applyPath` 只有 OCR 在用，自動偵測也確定不做，所以從 `js/core.js` 和匯出清單一起刪掉，`tests/core.test.js` 裡的 `applyPath` 測試區塊也要刪。刪掉後，「重複套用相同路線」這類測試也會消失，屬於正常情況。

### 完成條件

- 用 `grep -ri "ocr\|tesseract\|detector\|isDetecting\|roi" --include=*.{js,html,css,md} .` 檢查，除了 `docs/plans/` 以外應該沒有殘留。
- `npm test` 全部通過。
- 用瀏覽器開頁面，console 沒有錯誤；建房、點擊、快捷鍵、懸浮視窗都照常運作。
- commit：`refactor: 移除 OCR 偵測功能`

---

## 第二部分：語音輸入

### 0. 指令規格（使用者已確認）

每組指令是「**層數 平台 [動作]**」，一句話裡可以有好幾組：

| 說法 | 結果 |
|---|---|
| `一一` | 第 1 層第 1 平台，標成當前玩家的正確格（O） |
| `一一 叉` | 第 1 層第 1 平台，標上當前玩家的 X |
| `一一 消` | 第 1 層第 1 平台，清除當前玩家在這格的標記（O 或 X） |
| `十一`、`十二`、`十三`、`十四` | 第 10 層第 1～4 平台。**這裡的「十」就是第 10 層，不是「十一 = 11」的意思** |
| `一一 二三 叉 三四` | 三組：第 1 層 1 號 O、第 2 層 3 號 X、第 3 層 4 號 O |

- 層數 1～10，平台 1～4。動作接在該組數字後面，只作用於前面那一組；沒有動作就是 O，**不看 X 標記模式的勾選狀態**。
- **開啟語音時一律直接寫入，不跳任何確認框**，包括覆蓋別人的正確格、在正確格上打 X、標在別人的推算格上。
- 數字快捷鍵維持現狀（0 代表第 10 層），語音不受「兩碼」的限制。

### 1. 核心邏輯（`js/core.js`，純函式＋單元測試）

#### 1-1 `parseVoiceCommand(transcript)`

回傳：

```js
{ ok: true, commands: [{ layer: 10, platform: 1, action: 'o' | 'x' | 'clear' }, ...] }
// 或
{ ok: false, reason: '無法辨識：...' }
```

**斷詞規則：**

1. 全形數字轉半形，英文轉小寫，去掉標點。可選的修飾字 `第`、`層`、`號`、`格`、`平台` 直接當成分隔符號（例如「第十層一號」）。
2. 數字 token：
   - 中文：`一 壹 幺 么`→1、`二 兩 貳`→2、`三 參`→3、`四 肆`→4、`五`～`九`→5～9、`十 拾`→10。**不做「十一 = 11」這類十進位換算**，「十」就是 10 這個 token。
   - 英文：`one won`→1、`two to too`→2、`three tree`→3、`four for fore`→4、`five`～`nine`、`ten`→10。
   - 阿拉伯數字字串：`10` 後面接 1～4 時切成 10 加上平台（`101`→10,1）；其他情況逐位切開（`11`→1,1、`1121`→1,1,2,1）。
3. 動作 token（同音字要一起收，實測後再補）：
   - X：`叉 差 插 岔 x ex cross`
   - 清除：`消 銷 宵 蕭 取消 清除 clear cancel delete`
4. 組合：依序讀「層數 token（1～10）→ 平台 token（1～4）→ 可選的動作 token」。任何一處不合法（平台是 5～9 或 10、多出數字、動作前面沒有數字），**整句拒絕**，避免誤標。

**⚠ 已知風險：辨識器可能自動轉成阿拉伯數字**

Chrome 的中文辨識常常把「十一」輸出成「11」，這樣就和「一一」分不出來了。實作時一定要做以下處理：

- 開發階段在 console 印出每次 final 的原始文字（`rjpq.voiceDebug` 這個 localStorage 旗標打開時才印），手動實測「一一」「十一」「十四」「二十一」各會被轉成什麼。
- 如果「十一」會變成「11」：在快速說明裡建議使用不會混淆的說法，例如「十層一」→ `10層1` → 10,1，或英文 "ten one"；同時把實測結果寫進 CLAUDE.md。**不要猜**，要以實測結果決定。

**測試至少涵蓋以下情況**（用表格驅動的寫法）：

| 輸入 | 預期 |
|---|---|
| `一一` / `11` / `one one` / `１１` | [1,1,o] |
| `十一` / `101` / `ten one` / `第十層一號` / `10層1` | [10,1,o] |
| `一一 叉` / `一一叉` / `11 x` / `一一 差` | [1,1,x] |
| `一一 消` / `11 取消` / `one one clear` | [1,1,clear] |
| `一一 二三 叉 三四` | [1,1,o] [2,3,x] [3,4,o] |
| `十四 消 九二` | [10,4,clear] [9,2,o] |
| `一五` / `一十` / `一` / `叉` / `一一一` / `你好` / 空字串 | ok: false |

#### 1-2 `applyVoiceMark(state, index, player, action)`

語音專用的「直接寫入」，結果和執行次數無關（重複說同一句不會變成取消），**沒有任何阻擋**：

- `o`：該格設成 player，清除該格所有 X，再 `enforceOnePerRow`（可以覆蓋別人）。
- `x`：該格若有正確格（不論是誰的）就清成 EMPTY，然後設定 player 的 X 位元。
- `clear`：該格是 player 的正確格就清成 EMPTY，並清除 player 在該格的 X 位元；別人的標記不動。
- 回傳 `{ changed: boolean, overwrote: number | null }`，`overwrote` 是被覆蓋的玩家，用來顯示提示。並補上對應測試。

### 2. 語音模組（新檔 `js/voice.js`，在 `index.html` 的 `ui.js` 之後、`main.js` 之前載入）

#### 2-1 基本設定

- 功能偵測用 `window.SpeechRecognition || window.webkitSpeechRecognition`。不支援時，語音按鈕顯示為停用，並加上 tooltip：「此瀏覽器不支援語音辨識，請使用 Chrome 或 Edge」。
- `continuous = true`、`interimResults = true`，`lang` 由語言選單決定（`zh-TW` / `en-US`）。
- 開關：`toggleVoice()`。開啟前必須已選擇玩家（`selectedColor !== -1`），否則 alert「請先選擇一個玩家位置」。觀察模式下不顯示語音功能。
- 設定都存在 `localStorage`：`rjpq.voiceLang`、`rjpq.voiceDelay`、`rjpq.voiceThreshold`、`rjpq.voiceWakeWord`。

#### 2-2 輸入延遲（停頓後才執行）

避免剛說出「一一」就被執行，接著說的「叉」卻來不及併入：

- 把 final 文字累積在緩衝區。**每收到任何結果（interim 或 final）就重新計時**；計時 `voiceDelay` 毫秒內都沒有新結果，才把整個緩衝區交給 `parseVoiceCommand` 執行，然後清空。
- `voiceDelay` 可以調整：滑桿加數字輸入，範圍 300～3000ms，預設 800ms。UI 寫法比照舊 OCR 的「偵測頻率」。
- 等待期間在狀態列顯示「⏳ 一一 叉…」。

#### 2-3 只接受本機使用者的聲音

Web Speech API 無法辨識說話者，所以用以下方式把關，並在 UI 說明裡建議**戴耳機**（避免把喇叭裡隊友的聲音收進來）：

1. **只處理本機**：語音只在這台裝置辨識，指令只寫入這台裝置選的玩家（`selectedColor`），再透過現有的 `sendToRoom` 同步。不接收、不轉送任何其他人的語音或文字。
2. **音量門檻**（預設開啟）：
   - 開啟語音時，另外用 `getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })` 開一路麥克風，以 Web Audio 的 `AnalyserNode` 持續計算音量。
   - 記錄「自上次執行以來的最大音量」。執行時如果最大音量低於 `voiceThreshold`，就丟棄這次緩衝並提示「🔇 音量過低已忽略（可能是其他人的聲音）」；執行後重設最大音量。
   - UI 提供門檻滑桿和即時音量條，讓使用者自己校正：自己說話時要明顯超過門檻，背景聲音要低於門檻。
   - 關閉語音時要停止這路 MediaStream 的所有 track，並 `close()` AudioContext。
3. **喚醒詞**（選用，預設關閉）：設定一個詞，例如「標記」。開啟後，緩衝區的文字必須以喚醒詞開頭才執行，喚醒詞本身會先移除再解析。

#### 2-4 事件處理

- `onresult`：interim 和 final 都會重新計時；interim 文字只顯示在狀態列，只有 final 才放進緩衝區。
- `onend`：瀏覽器大約每分鐘或靜音一段時間就會自動停止。如果使用者沒有關閉語音，就在約 300ms 後自動 `start()`。
- `onerror`：
  - `not-allowed` / `service-not-allowed` → 關閉語音，提示需要允許麥克風權限，並且要用 https 或 localhost 開啟；
  - `no-speech` / `aborted` → 交給 `onend` 自動重新開始；
  - `network` → 提示「語音辨識需要網路連線」，用退避方式重試（1s、2s、4s，最多 5 次）。

#### 2-5 執行指令

- 每組指令：用 `RJPQ.cellIndex(layer, platform)` 算出格子，呼叫 `RJPQ.applyVoiceMark`。
- 一句話裡的所有指令都套用完後，只呼叫一次 `renderPlatforms()`；每個有變動的格子各送一次 `sendToRoom({ type: 'UPDATE', index, value, xValue })`。
- 回饋：主頁和懸浮視窗都顯示短暫提示，例如「🎤 第1層1號 O、第10層3號 X」，覆蓋別人時加註「（覆蓋玩家 2）」；解析失敗時顯示「🎤 無法辨識：一五」。請另外做一個中性色或綠色的提示，不要沿用紅色的覆蓋警告 toast。

### 3. 介面

- 在原本 OCR 控制列的位置放一個精簡的語音列：
  - 🎤 開關按鈕，開啟時要有明顯的錄音中樣式，例如紅點閃爍；
  - 語言選單：中文 / English；
  - 輸入延遲：滑桿加數字；
  - 音量門檻：滑桿加即時音量條；
  - 喚醒詞：勾選框加文字欄位；
  - 狀態文字：顯示 interim 文字、等待中的緩衝、最後一次執行的結果，或錯誤訊息。
- 進階設定（延遲、門檻、喚醒詞）可以收在一個可展開的區塊，讓語音列保持精簡。
- 快捷鍵 `V`：開關語音，加在 `createShortcutHandler` 裡，主頁和懸浮視窗都適用。
- 懸浮視窗：標題旁加一個小型 🎤 狀態指示，至少要看得出現在有沒有在收音，方便遊戲時確認。
- 快速操作說明：刪掉 `P`，新增 `V`，並加上語音指令說明：「說『一一』標記、『一一 叉』標 X、『一一 消』清除；第 10 層說『十一』～『十四』；開啟語音時會直接覆蓋，不會確認；建議戴耳機」。

### 4. 文件

- `README.md`：功能列表加上語音輸入（指令格式、直接覆蓋、建議戴耳機），並註明支援的瀏覽器（Chrome、Edge）、需要網路、需要 https 或 localhost。
- `CLAUDE.md`：
  - 新增「語音輸入」段落：`voice.js` 的職責、指令規格、`parseVoiceCommand`、`applyVoiceMark`、輸入延遲、音量門檻、喚醒詞、自動重啟，以及「十一 vs 11」的實測結論；
  - 檔案結構加上 `voice.js`；
  - 執行方式補充：語音需要安全環境，本機測試用 `python -m http.server` 再開 `http://localhost:8000`。`file://` 在部分瀏覽器不能使用麥克風。

### 5. 驗證

1. `npm test`：新增的 `parseVoiceCommand` 和 `applyVoiceMark` 測試全部通過。
2. 用 headless 瀏覽器做煙霧測試。真實語音沒辦法自動化，改用**假的 SpeechRecognition**：
   - 在頁面腳本載入前，用 CDP 的 `Page.addScriptToEvaluateOnNewDocument` 注入一個假類別，掛在 `window.SpeechRecognition`；它的 `start()` 不做事，由測試手動觸發 `onresult`。
   - 音量門檻：同樣用假的 `getUserMedia` 或 `AnalyserNode` 控制音量數值；或者在 voice.js 暴露一個可替換的音量取得函式。
   - 要驗證：
     - 開關語音，未選玩家時無法開啟；
     - final 結果要等延遲時間過後才執行，延遲期間再收到「叉」會併入同一組；interim 結果本身不執行；
     - 「一一」「十三 叉」「二四 消」的效果正確；
     - 覆蓋別人的正確格時不跳確認框，並且有提示；
     - 音量低於門檻時丟棄，喚醒詞開啟時沒說喚醒詞會被忽略；
     - 兩個分頁之間會同步；
     - `onend` 後會自動重啟；`not-allowed` 會關閉語音。
   - **小心**：用 CDP `Runtime.evaluate` 搭配 `awaitPromise` 呼叫會跳出確認框的函式時，測試會一直等下去，記得改用 `void fn()`。
3. 手動實測：在 Chrome 用 localhost 開啟，中文和英文各說幾組指令；特別記錄「十一」與「一一」的原始辨識文字（見 1-1 的已知風險），並調整同音字表。

### 完成條件

- 以上驗證全部通過。
- commit：`feat: 新增語音輸入`，下方逐行列出改動。
