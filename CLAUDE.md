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
- 外部依賴走 CDN：PeerJS 1.5.4（使用 PeerJS 公開信令伺服器）。
- 單元測試：`npm test`（Node 內建 `node:test`，無任何相依套件，需 Node 20+）。測試檔在 `tests/`，只測 `js/core.js` 的純邏輯。
- 無 lint、無打包。UI / P2P 變更請開兩個以上分頁進同一房號手動測試同步。
- 語音輸入需要安全環境（https 或 localhost），`file://` 在部分瀏覽器不能使用麥克風。本機測試用 `python -m http.server` 再開 `http://localhost:8000`。

## 檔案結構

載入順序固定（皆為 `defer` 的全域腳本，彼此透過全域變數/函式溝通）：

1. `js/core.js` — **純邏輯**（座標換算、盤面操作、訊息驗證、路線格式、快捷鍵換算、語音指令解析），以全域 `RJPQ` 匯出，Node 可 `require`。不得碰 DOM 或網路。
2. `js/p2p.js` — PeerJS 連線、`handleData` 訊息處理、`broadcast`、`sendToRoom`
3. `js/ui.js` — 平台繪製、`clickPlatform`、快捷鍵、懸浮視窗、顏色設定、長按 O/X 面板
4. `js/voice.js` — 語音輸入：Web Speech API 辨識、輸入延遲、音量門檻、喚醒詞、語音列 UI
5. `js/main.js` — 全域狀態宣告（`roomData`、`xMarkData`、`selectedColor`…）、房間建立/加入、`requestReset`

新增邏輯時：能寫成純函式的放 `core.js` 並補測試，其餘檔案只負責 DOM 與網路。

`css/style.css` 為主樣式（玻璃擬態）；`index.html` 內另有少量 inline `<style>`。

## 資料模型

- `roomData: number[40]` — 每格正解歸屬，`0~3` = P1~P4，`4` = 無。
- `xMarkData: number[40]` — X 標記位元遮罩（`1`=P1, `2`=P2, `4`=P3, `8`=P4），可多人疊加。
- 索引：`index = row * 4 + col`，**`row 0` 是第 10 層、`row 9` 是第 1 層**；`col 0~3` 對應平台 1~4。
  - 第 N 層（1~10）→ `row = 10 - N`；路線字串第 `layer` 位（0 起算）→ `row = 9 - layer`。
- 規則（皆在 `core.js`）：同一層同一玩家只能有一個正解（`enforceOnePerRow`）；設定正解會清除該格 X；在正解格打 X 會清除正解（需確認，見 `overwriteWarning`）。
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
- 訊息類型：`INIT`（Host→新成員，全量）、`UPDATE`（單格 `index/value/xValue`）、`FULL_SYNC`（全量；目前沒有送出端，保留接收處理以相容舊版用戶）、`RESET`、`WRONG_PWD`。
- 收到的訊息一律先經 `RJPQ.isValidMessage` 驗證，新增訊息類型時要同步更新它與測試。
- 密碼放在連線 `metadata.password`，由 Host 比對。Client 斷線會直接 `location.reload()`。

## 懸浮視窗

- 優先 Document PiP，不支援時退回 `window.open` 空白頁；兩者都由主頁直接操作其 DOM（同源），**沒有獨立腳本、沒有 postMessage**。
- 共用：`buildPlatformGrid(container, { compact, win })` 繪製平台格、`createShortcutHandler(win)` 處理快捷鍵；懸浮視窗樣式在 `STATUS_WINDOW_CSS`，沿用主頁的 class 名稱。
- `renderPlatforms()` 會順便呼叫 `refreshStatusWindow()`；選取玩家/X 模式變更呼叫 `syncPopupControls()`，顏色變更呼叫 `syncPopupColors()`。
- 確認框 `showCustomConfirm(msg, win)` 會顯示在觸發操作的視窗內。

## 語音輸入（`voice.js`）

- 指令格式「層數 平台 [動作]」，一句可多組：`一一`＝第 1 層 1 號 O、`一一 叉`＝X、`一一 消`＝清除自己的標記；第 10 層說 `零一`～`零四`（層數位置的 0 / 零 / 〇 / zero 視為 10，同快捷鍵）或 `十層一`、`ten one`（「十」就是 10 這個 token，**不做十一 = 11 的十進位換算**）。動作只作用於前一組；沒說動作就是 O，不看 X 模式勾選。
- `RJPQ.parseVoiceCommand(text)` → `{ ok, commands: [{ layer, platform, action: 'o'|'x'|'clear' }] }` 或 `{ ok: false, reason }`。正式數字與動作詞在 `VOICE_NUMBER_WORDS` / `VOICE_ACTION_WORDS`（只放真正的數字字）；同音字在 `VOICE_SOUND_GROUPS`，只在 `parseVoiceCommand(text, { fuzzy: true })` 讀音比對時使用。`VOICE_SOUND_GROUPS` 由 `tools/gen_voice_sounds.py`（需 `pip install pypinyin`，只有產生時需要）從 Big5 常用字的主要讀音產生，寫在 `core.js` 的 `<voice-sounds:begin/end>` 標記之間，**不要手改**，要調規則改腳本再重跑；台灣口音 s/sh 不分，所以 si/shi 二聲歸 10、其餘歸 4（「巴士」→ 八四）；`第/層/號/格/平台` 當分隔符號；阿拉伯數字 `10` 後接 1~4 或結尾視為 10，其餘逐位切開。任何一處不合法**整句拒絕**。
- `RJPQ.applyVoiceMark(state, index, player, action)`：與執行次數無關的直接寫入（重複說不會變成取消），**不經 `overwriteWarning`、不跳確認框**，可覆蓋他人；回傳 `{ changed, overwrote }`。執行完一句只 `renderPlatforms()` 一次，有變動的格子各送一次 `UPDATE`。結果用中性色的 `showVoiceToast`（不是紅色的 `showToast`）。
- 多候選：辨識設 `maxAlternatives = 5`，每段結果保留所有候選（`voiceSegments` / `voiceInterimSegs`）。執行時 `RJPQ.voiceCandidates(segments)` 依名次總和組出候選句，`RJPQ.chooseVoiceCommand(texts, { wakeWord })` **先用嚴格比對試完所有候選，都不行才用讀音比對**，並處理喚醒詞。採用非第一候選或讀音比對時，提示會加註「（聽到「…」）」。Chrome 不一定真的回傳多個候選（尤其 interim），以除錯模式印出的 final 陣列為準。
- 只處理本機：只寫入 `selectedColor`，不轉送語音或文字。開啟前必須已選玩家；觀察模式隱藏語音列。
- 輸入延遲 `voiceDelay`（300~3000ms，預設 800）：任何 interim/final 結果都重新計時，到期才執行。Chrome 的 final 常在說完 1~2 秒後才來，所以到期時若「已累積的 final + 目前 interim」能解析成指令就直接執行，並重啟辨識（丟掉之後才到的 final，避免重複）；interim 無法解析就只執行已累積的 final，或繼續等。
- 音量門檻 `voiceThreshold`（0~100，0 = 關閉）：另開一路 `getUserMedia`（echoCancellation/noiseSuppression），由 AudioWorklet（Blob URL 載入）每 50ms 回報 RMS，換算為 -60dB→0、0dB→100。執行時取「這句話第一個結果前 1.5 秒起（但不早於上次執行）」的最大音量，低於門檻就丟棄。音量偵測沒在運作（例如被拒絕權限）時不套用門檻。
- 背景分頁的 `setTimeout` 會被節流到約 1 秒，所以 AudioWorklet 的每次音量回報也會檢查延遲是否到期（`onVoiceLevel` → `checkVoiceFlush`）。
- 喚醒詞（預設關閉）：`RJPQ.stripWakeWord` 比對開頭（忽略空白、標點、全半形），去掉後再解析。
- 自動重啟：**每次都建立新的辨識物件**（重複對同一物件 `start()` 時 Chrome 偶爾會停止回傳結果、也不觸發 `onend`，表現為「說幾次後卡住」）；舊物件先解除所有事件再 `abort()`（`discardRecognition`）。`onend` 時若使用者沒關閉就約 150ms 後重啟；預定的重啟和輸入延遲一樣也由音量取樣檢查，背景分頁不會被拖到 1 秒。卡住偵測（`checkVoiceStall`）：收到說話音量後 8 秒沒有任何辨識事件，或 60 秒完全沒事件，就強制重啟。`network` 錯誤以 1/2/4/8/16 秒退避，最多 5 次；`not-allowed` / `service-not-allowed` / `audio-capture` 直接關閉。
- 設定存在 `localStorage`：`rjpq.voiceLang`、`rjpq.voiceDelay`、`rjpq.voiceThreshold`、`rjpq.voiceWakeWord`（JSON `{ enabled, word }`）。設 `rjpq.voiceDebug` 為任意值時，console 會印出辨識事件（start/end/error）、interim/final 原始文字、執行內容與重啟原因。
- 快捷鍵 `V` 開關（主頁與懸浮視窗）；懸浮視窗標題旁有 🎤 收音指示，點擊也能開關；收音中時標題下方顯示音量條與即時辨識狀態（`syncPopupVoice()` / `syncPopupVoiceStatus()`，音量由 `renderVoiceLevel()` 同步）。語音結果提示 `showVoiceToast(text, kind)`（kind：ok / error / ignored 決定外框顏色）在主頁固定於畫面頂端，在懸浮視窗以大字覆蓋在標題下方；網頁無法蓋過其他應用程式，要置頂只能靠懸浮視窗（同一頁只能開一個 PiP）。
- **實測結論（Chrome zh-TW）**：「一一」與「十一」都輸出 `11`、「十四」→ `14`、「二十一」→ `21`，兩者無法分辨，所以 `11`～`14` 一律是第 1 層，第 10 層改說「零一」～「零四」；說明文字要警告不要說「十一」～「十四」。「零一」實測輸出 `01`，解析正確；「十層一」尚未實測，但 `10層1` / `十層一` 都能解析。若辨識器丟掉開頭的 0 只剩 `1`，會因缺少平台而整句拒絕，不會誤標。Chrome 的語音辨識不吃 `--use-file-for-fake-audio-capture`，無法用 TTS 音檔自動化測試。
- 自動化測試做法：以 CDP `Page.addScriptToEvaluateOnNewDocument` 注入假的 `SpeechRecognition`（手動觸發 `onresult`/`onend`/`onerror`）與假的 `getUserMedia`（OscillatorNode + GainNode 控制音量）。注意被測分頁若在背景，計時器會被節流。

## 開發慣例

- UI 文字、註解皆使用繁體中文。
- Vanilla JS、全域函式（HTML 用 inline `onclick` 呼叫），不引入框架或建置工具。
- commit 訊息格式（繁體中文）：第一行 `<type>: 摘要`，type 用 `feat` / `fix` / `refactor` / `test` / `docs` / `style` / `chore`；空一行後，多個改動逐行以 `- ` 列出（第一行後一定要空行，否則 GUI 會把整段當成摘要）。**不加 `Co-Authored-By` 等署名行。**
- 分支：`develop` 開發，`main` 為主線。
