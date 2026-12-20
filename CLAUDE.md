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
- 房號：「建立新房間」產生 6 碼短房號（`RJPQ.generateRoomCode`，字元排除 0/O、1/I/L），短房號本身就是房號，沒有對照表；也可輸入自訂房號。房號一律經 `RJPQ.filterRoomCode` 正規化（只留英數與 `-`、轉大寫，即不分大小寫），網址參數與正規化結果不同時以 `history.replaceState` 改寫網址列。密碼選填。
- 外部依賴走 CDN：supabase-js 2.120.1（只用 Realtime；Supabase 專案 `rjpq-tool`，URL 與 publishable key 寫在 `js/realtime.js` 開頭）。
- 單元測試：`npm test`（Node 內建 `node:test`，無任何相依套件，需 Node 20+）。測試檔在 `tests/`，主要測 `js/core.js` 的純邏輯；`assets.test.js` 檢查 `index.html` 的版本號。
- 端對端測試：`e2e/`（Playwright，獨立的 `package.json`，不影響根目錄「無相依套件」），預設連正式版與真實 Supabase；說明與最近一次報告見 `docs/e2e-report.md`；`capacity.js` 會把全站房間數開到上限，避開使用尖峰再跑。
- 無 lint、無打包。UI / 連線變更請開兩個以上分頁進同一房號手動測試同步。
- **合併到 `main` 前執行 `npm run bump`**：更新 `index.html` 內本站 JS / CSS 網址的 `?v=` 版本號（`tools/bump-assets.js`）。GitHub Pages 對所有檔案快取 10 分鐘，不換網址會出現新的 `index.html` 配舊的 JS。新增本站 JS / CSS 時也要帶 `?v=`。
- 語音輸入需要安全環境（https 或 localhost），`file://` 在部分瀏覽器不能使用麥克風。本機測試用 `python -m http.server` 再開 `http://localhost:8000`。

## 檔案結構

載入順序固定（皆為 `defer` 的全域腳本，彼此透過全域變數/函式溝通）：

1. `js/core.js` — **純邏輯**（座標換算、盤面操作、訊息驗證、路線格式、快捷鍵換算、語音指令解析），以全域 `RJPQ` 匯出，Node 可 `require`。不得碰 DOM 或網路。
2. `js/realtime.js` — Supabase Realtime 連線、`handleData` 訊息處理、`sendToRoom`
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
- `roomData` / `xMarkData` 會在收到 `INIT` 時被整個替換，不要長期持有舊陣列參照；呼叫 core 函式時每次現組 `{ roomData, xMarkData }`。
- `selectedColor` = 本機目前代表的玩家（-1 為未選），`isXMarkMode[4]` 為各玩家 X 模式開關（僅本機，不同步）。

## 推算（`analyzeBoard`）

- 每層 4 人的正解是 1~4 的排列，只有 24 種；`analyzeRow` 列舉與現有正解、X 標記相容的排列，所有相容排列都指向同一格的玩家即為「推算」。涵蓋剩最後一格、X 排除、某格只剩一人能走與連鎖推論。
- 沒有相容排列 → 該層 `conflict`，附 `reason`；矛盾層不做推算。
- 推算結果**不寫入 `roomData`、不同步**，各端由同一份盤面自行計算；`renderPlatforms()` 會更新全域 `boardAnalysis`，繪製、路線、進度都讀它。
- UI：推算格為虛線框淡色、點擊即轉為正解（他人點擊會先確認）；層號旁 ✓ / ⚠；玩家按鈕下顯示進度（已知層數、下一個未知層）；遠端更新覆蓋自己的正解時 `showToast` 提示（`findOverwrites`）。

## 即時同步（Supabase Realtime）

- 三個頻道：
  - 房間頻道 `rjpq-v1-room-<SHA-256(房號+密碼) 前 32 碼>`：Broadcast（`self: false`）傳盤面訊息。
  - 大廳頻道 `rjpq-v1-lobby-<房號>`：Presence，每人 track `{ v: 密碼驗證碼, t: 進房時間, obs }`，用於人數顯示與密碼檢查（`RJPQ.analyzePresence`）。
  - 全站統計頻道 `rjpq-v1-stats`：Presence，**每房只由大廳最早進房者（`isRepresentative`）加入**並 track `{ r: 房號雜湊, n: 大廳連線數 }`；入口頁只讀，顯示房間數與在線人數。不可改成每人都加入（Presence 進出通知會隨人數平方成長，容易超過每秒 100 則）。
- 沒有 Host。新成員進房（含斷線重連）廣播 `SYNC_REQUEST`，由同密碼成員中最早進房者回傳 `INIT { to }`；2 秒內沒收到就改帶 `all: true` 請所有人回應，只採用第一份；再 2 秒仍沒收到就當作房內只有自己（`awaitingSync = false`）。自己還在等盤面（`awaitingSync`）時不回應別人的 `SYNC_REQUEST`，避免送出空白或過時的盤面。
- 本機變更：先改本機盤面並 `renderPlatforms()`，再 `sendToRoom(payload)` 廣播給其他人；收到的人各自套用，不轉送。
- 訊息類型：`SYNC_REQUEST`（`from`, `all?`）、`INIT`（全量，`to` 指定收件人）、`UPDATE`（單格 `index/value/xValue`）、`RESET`。
- 收到的訊息一律先經 `RJPQ.isValidMessage` 驗證，新增訊息類型時要同步更新它與測試。
- 密碼不經過網路比對：密碼不同就進到不同的房間頻道。最早進房者的驗證碼與自己不同即判定密碼錯誤；Presence 列表會陸續補齊，所以進房後 3 秒內持續檢查。
- 斷線由 supabase-js 自動重連，重連成功後重新 `SYNC_REQUEST`。
- 重新整理沿用身分：`sessionStorage` 的 `rjpq.session` 存 `{ code, v, id, t, at }`，同房號同密碼且 5 分鐘內（`RJPQ.resumeSession`）就沿用原本的成員代號與進房時間，不會多算 1 人、不會被當成超額，獨自一人時也不受全站上限擋下。閒置斷線後重新連線則用新的進房時間。被拒絕回到入口時清除。
- 容量上限與節流（`RJPQ.LIMITS`，設計與估算見 `docs/capacity.md`）：全站 40 連線與 8 間房只擋開新房間（進房前讀統計，`checkRoomAdmission`），既有房間只受每房 8 連線限制（進房 3 秒內以 `rank` 檢查）；`sendToRoom` 以 token bucket 節流（每秒 2、瞬間 6，排隊不丟棄）；房內 30 分鐘無操作與訊息即斷線（`disconnectForIdle`，頂端提示可重新連線）。Supabase 的每秒 100 則把每位接收者都算進去。
- 盤面不寫入資料庫，全員離開即消失。Supabase 後台已關閉註冊；Data API 只開放 `keepalive` schema（僅 `ping()`，供 `.github/workflows/supabase-keepalive.yml` 每天呼叫，避免免費專案因 7 天沒有資料庫查詢被暫停，Realtime 不算查詢）。

## 懸浮視窗

- 優先 Document PiP，不支援時退回 `window.open` 空白頁；兩者都由主頁直接操作其 DOM（同源），**沒有獨立腳本、沒有 postMessage**。
- 共用：`buildPlatformGrid(container, { compact, win })` 繪製平台格、`createShortcutHandler(win)` 處理快捷鍵；懸浮視窗樣式在 `STATUS_WINDOW_CSS`，沿用主頁的 class 名稱。
- `renderPlatforms()` 會順便呼叫 `refreshStatusWindow()`；選取玩家/X 模式變更呼叫 `syncPopupControls()`，顏色變更呼叫 `syncPopupColors()`。
- 確認框 `showCustomConfirm(msg, win)` 會顯示在觸發操作的視窗內。

## RWD 與觸控

- 手機是正式使用情境（遊戲在電腦上，手機放旁邊點選），版面斷點都在 `css/style.css` 結尾的 RWD 區塊：
  - `(hover: none) and (pointer: coarse)`（觸控裝置）：顯示 `.touch-only`、隱藏 `.kbd-only`（鍵盤快捷鍵說明）與懸浮視窗按鈕（手機、平板不支援）。
  - `max-width: 600px`（手機直向）：房號與路線同一列、玩家 4 欄並排、X 模式改為小切換鈕；平台格高依 `100dvh` 計算，多數手機一屏可看完 10 層。
  - `orientation: landscape and max-height: 500px`（手機橫向）：`.container-main` 改為 grid，左側控制、右側平台。因此 `main.js` 顯示主畫面時要清空 inline `display`，不能設成 `block`。
  - 狀態列只在寬螢幕桌機固定於右下角，其餘放在頁面底部，避免蓋住平台。
- hover 效果一律包在 `@media (hover: hover)`，否則觸控後會卡在 hover 狀態；`body` 設 `touch-action: manipulation` 取消雙擊縮放。
- 長按 O/X 面板用 Pointer Events，滑鼠與觸控共用：滑鼠 150ms、觸控 400ms；觸發前移動超過 10px 視為捲動並取消。觸控在原地放開時面板保留（`oxPanelSticky`），再點 O / X 執行，點其他地方只關閉。長按結束後 400ms 內忽略平台的 click（`isClickSuppressed`）。`#platforms` 掛了非 passive 的 `touchmove`，長按觸發後阻止捲動。
- 螢幕常亮：觸控裝置進房後以 Screen Wake Lock API 保持螢幕不鎖定（`initScreenWakeLock`），切回分頁或點擊時重新取得；需 https 或 localhost。
- 測試：以 CDP `Emulation.setDeviceMetricsOverride`（`mobile: true`）＋ `setTouchEmulationEnabled` 模擬裝置，`Input.dispatchTouchEvent` 模擬點擊、長按、滑動。同一個分頁先模擬觸控再切回桌機時 media query 可能殘留，桌機要另開瀏覽器測。

## 語音輸入（`voice.js`）

- **依序模式（使用者決定）**：語音只接受 1~4 四種答案，說了就填入 `selectedColor` 的下一個未知層；撤銷、修改、打 X 一律用滑鼠或手機操作，語音不做。一次說多個號碼會依序往上填。
- `RJPQ.parseVoiceAnswers(text, { fuzzy })` → `{ ok, platforms }` 或 `{ ok: false, reason }`；任何一個不是 1~4 就整句拒絕（其他數字詞仍收錄，只為了回報「只接受 1～4」）。阿拉伯數字逐位切開（Chrome 會把連續數字合成「23」）；`第/層/號/格/平台` 當分隔符號（可說「三號」）。正式數字詞在 `VOICE_NUMBER_WORDS`（只放真正的數字字）；同音字在 `VOICE_SOUND_GROUPS`，只在 `fuzzy: true` 讀音比對時使用。`VOICE_SOUND_GROUPS` 由 `tools/gen_voice_sounds.py`（需 `pip install pypinyin`，只有產生時需要）從 Big5 常用字的主要讀音產生，寫在 `core.js` 的 `<voice-sounds:begin/end>` 標記之間，**不要手改**，要調規則改腳本再重跑；台灣口音 s/sh 不分，所以 si/shi 二聲歸 10（被拒絕）、其餘歸 4。
- `RJPQ.findAnswerLayer(state, player, platform)`：由第 1 層往上找 player 沒有正解的層；若該層已推算出 player 的平台，答案相同視為「確認推算」，不同則視為玩家跳過沒說、繼續往上找；全部已知回傳 null。`RJPQ.applyVoiceAnswers(state, player, platforms)` 依序寫入（**不經 `overwriteWarning`、不跳確認框**，可覆蓋他人並清除該格 X），回傳 `{ results, changed }`。執行完一句只 `renderPlatforms()` 一次，有變動的格子各送一次 `UPDATE`。結果用中性色的 `showVoiceToast`（不是紅色的 `showToast`）。
- 多候選：辨識設 `maxAlternatives = 5`，每段結果保留所有候選（`voiceSegments` / `voiceInterimSegs`）。執行時 `RJPQ.voiceCandidates(segments)` 依名次總和組出候選句，`RJPQ.chooseVoiceAnswer(texts, { wakeWord })` **先用嚴格比對試完所有候選，都不行才用讀音比對**，並處理喚醒詞。採用非第一候選或讀音比對時，提示會加註「（聽到「…」）」。Chrome 不一定真的回傳多個候選（尤其 interim），以除錯模式印出的 final 陣列為準。
- 只處理本機：只寫入 `selectedColor`，不轉送語音或文字。開啟前必須已選玩家；觀察模式隱藏語音列。
- 輸入延遲 `voiceDelay`（300~3000ms，預設 800）：任何 interim/final 結果都重新計時，到期才執行。Chrome 的 final 常在說完 1~2 秒後才來，所以到期時若「已累積的 final + 目前 interim」能解析成答案就直接執行，**不重啟辨識**（重啟期間說的話會漏掉，造成「答完不能馬上說下一個」），改用 `voiceConsumed = { index, text }` 記住執行到哪一段結果：之後同一段的 interim/final 只取以已執行文字開頭、多出來的部分（`stripConsumedText`，例如「一」執行後同一段變成「一二」只再執行「二」），更早的段落直接丟掉，該段 final 到了就清除記錄；interim 無法解析就只執行已累積的 final，或繼續等。
- 音量門檻 `voiceThreshold`（0~100，0 = 關閉）：另開一路 `getUserMedia`（echoCancellation/noiseSuppression），由 AudioWorklet（Blob URL 載入）每 50ms 回報 RMS，換算為 -60dB→0、0dB→100。執行時取「這句話第一個結果前 1.5 秒起（但不早於上次執行）」的最大音量，低於門檻就丟棄。音量偵測沒在運作（例如被拒絕權限）時不套用門檻。
- 背景分頁的 `setTimeout` 會被節流到約 1 秒，所以 AudioWorklet 的每次音量回報也會檢查延遲是否到期（`onVoiceLevel` → `checkVoiceFlush`）。
- 喚醒詞（預設關閉）：`RJPQ.stripWakeWord` 比對開頭（忽略空白、標點、全半形），去掉後再解析。
- 自動重啟：**每次都建立新的辨識物件**（重複對同一物件 `start()` 時 Chrome 偶爾會停止回傳結果、也不觸發 `onend`，表現為「說幾次後卡住」）；舊物件先解除所有事件再 `abort()`（`discardRecognition`）。`onend` 時若使用者沒關閉就約 50ms 後重啟；預定的重啟和輸入延遲一樣也由音量取樣檢查，背景分頁不會被拖到 1 秒。卡住偵測（`checkVoiceStall`）：上一個辨識結果 1.5 秒後若出現說話音量、之後 5 秒仍沒有任何辨識**結果**就強制重啟（只看結果，因為 Chrome 卡住時可能仍持續送 speechstart/speechend），或 60 秒完全沒事件也重啟。`network` 錯誤以 1/2/4/8/16 秒退避，最多 5 次；`not-allowed` / `service-not-allowed` / `audio-capture` 直接關閉。
- 設定存在 `localStorage`：`rjpq.voiceLang`、`rjpq.voiceDelay`、`rjpq.voiceThreshold`、`rjpq.voiceWakeWord`（JSON `{ enabled, word }`）。設 `rjpq.voiceDebug` 為任意值時，console 會印出辨識事件（start/end/error）、interim/final 原始文字、執行內容與重啟原因。
- 快捷鍵 `V` 開關（主頁與懸浮視窗）；懸浮視窗標題旁有 🎤 收音指示，點擊也能開關；收音中時標題下方顯示音量條與即時辨識狀態（`syncPopupVoice()` / `syncPopupVoiceStatus()`，音量由 `renderVoiceLevel()` 同步）。語音結果提示 `showVoiceToast(text, kind)`（kind：ok / error / ignored 決定外框顏色）在主頁固定於畫面頂端，在懸浮視窗以大字覆蓋在標題下方；網頁無法蓋過其他應用程式，要置頂只能靠懸浮視窗（同一頁只能開一個 PiP）。
- 實測（Chrome zh-TW）：「一一」「十一」都輸出 `11`、「十四」→ `14`、「零一」→ `01`。這是舊的「層＋平台」格式被放棄、改成依序模式的原因之一。Chrome 的語音辨識不吃 `--use-file-for-fake-audio-capture`，無法用 TTS 音檔自動化測試。
- 自動化測試做法：以 CDP `Page.addScriptToEvaluateOnNewDocument` 注入假的 `SpeechRecognition`（手動觸發 `onresult`/`onend`/`onerror`）與假的 `getUserMedia`（OscillatorNode + GainNode 控制音量）。注意被測分頁若在背景，計時器會被節流。

## 開發慣例

- UI 文字、註解皆使用繁體中文。
- Vanilla JS、全域函式（HTML 用 inline `onclick` 呼叫），不引入框架或建置工具。
- commit 訊息格式（繁體中文）：第一行 `<type>: 摘要`，type 用 `feat` / `fix` / `refactor` / `test` / `docs` / `style` / `chore`；空一行後，多個改動逐行以 `- ` 列出（第一行後一定要空行，否則 GUI 會把整段當成摘要）。**不加 `Co-Authored-By` 等署名行。**
- 分支：`develop` 開發，`main` 為主線。
