# 端對端測試報告

- 測試日期：2026-12-19 ~ 2026-12-20
- 測試對象：正式版 https://max11197.github.io/rjpq-tool/（連到實際的 Supabase Realtime）
- 工具：Playwright（Chromium），腳本在 [`e2e/`](../e2e/)
- 結果：**共 44 項檢查全數通過（16 + 19 + 9），頁面無 JS 錯誤**；另有 1 項 X 標記同步檢查在 `x-mark-reset.js` 以數值輸出驗證（見下）

## 如何重跑

```bash
cd e2e
npm install
npm run install-browser          # 只需一次，下載 Chromium
npm run all                      # 全部；或 single-room / x-mark-reset / long-press / multi-room
```

環境變數：`E2E_URL` 指定測試網址（預設正式版，本機可用 `http://localhost:8000/`）、`E2E_HEADLESS=1` 不開視窗（`long-press` 預設會開視窗並放慢操作，方便觀看）。截圖輸出到 `e2e/output/`（已被 gitignore）。

這些測試會連到真的 Supabase，每次約送出數百則 Realtime 訊息；房號為隨機產生，不會干擾他人的房間。

## 測試項目

### 1. 單一房間：4 玩家 + 1 觀察者（`single-room.js`，16 項）

P1、P2 桌機；P3 模擬 Pixel 7；P4 模擬 iPhone 14（觸控點擊）；另 1 位觀察者（`obs=1`）。

| 項目 | 結果 |
|---|---|
| 5 個分頁都顯示「4 位玩家在線 (+1觀看)」 | 通過 |
| 觀察者沒有玩家按鈕 | 通過 |
| 10 層隨機排列填完後，5 端盤面都與預期一致 | 通過 |
| P4 少填第 10 層，觀察者端正確推算出該格 | 通過 |
| 4 位玩家各自的路線字串正確；觀察者顯示 `????? ?????` | 通過 |
| P4 在手機點推算格後，各端同步為 P4 正解 | 通過 |
| 觀察者強制點擊格子不改動盤面 | 通過 |
| 重設後各端盤面與 X 標記清空 | 通過 |

### 2. X 標記疊加與重設（`x-mark-reset.js`，數值輸出驗證）

手機 P3 與桌機 P1 在同一格打 X，疊加後位元遮罩為 5（P1+P3），另一格為 4，桌機、手機、觀察者三端一致；重設後三端殘留標記數皆為 0。

### 3. 長按 O/X 面板與手機橫向（`long-press-landscape.js`，19 項）

桌機用滑鼠事件，手機用 CDP `Input.dispatchTouchEvent` 送觸控事件。

| 情境 | 結果 |
|---|---|
| 桌機長按出現面板；滑到 O 放開設為正解並同步；滑到 X 放開打 X；面板外放開取消 | 通過 |
| 觸控 250ms 未出面板、600ms 出現 | 通過 |
| 觸控原地放開，面板保留（sticky）；再點 X 執行並同步；點面板外只關閉 | 通過 |
| 觸控移動超過 10px 視為捲動，取消長按 | 通過 |
| 觸控長按後滑到 O 放開，設為正解並同步 | 通過 |
| 橫向（915×412）為左控制右平台的 grid、無水平溢出、10 層一屏可見 | 通過 |
| 橫向長按面板完整在畫面內，點 O 可設正解並同步 | 通過 |

### 4. 多房間同時進行（`multi-room.js`，9 項）

4 個房間 × 4 位玩家（共 16 個連線），各房同時進行、答案各不相同。

| 項目 | 結果 |
|---|---|
| 各房人數顯示都是 4 位玩家 | 通過 |
| 各房 4 端盤面皆等於該房預期，沒有串房 | 通過 |
| 一房重設後清空，其他房維持 40 格 | 通過 |

## 未涵蓋的範圍

- **真機行為**：行動裝置是 Playwright 的裝置模擬（viewport + 觸控事件），震動、系統長按選單、真實手指捲動手感、Wake Lock 都沒測。
- 懸浮視窗（Document PiP）、語音輸入、斷線重連與密碼錯誤流程沒有自動化測試。
- 規模：最多只測到 16 個連線、4 個房間，沒有壓力測試。

## 測試過程發現的注意事項

- 工具本身**沒有發現 bug**。
- 同房多人「同一瞬間」點格子時，每次收到更新都會重繪整個盤面，自動化測試的格子參照會失效；真人操作不受影響。腳本因此在同房內依序點擊，並加上重試。
- 重設用的是瀏覽器原生 `confirm()`，自動化需要處理 dialog 事件。

## Supabase 免費方案用量評估

依官方文件（[Realtime Limits](https://supabase.com/docs/guides/realtime/limits)、[Realtime Pricing](https://supabase.com/docs/guides/realtime/pricing)、[Messages usage](https://supabase.com/docs/guides/platform/manage-your-usage/realtime-messages)）：

| 項目 | Free 上限 |
|---|---|
| 同時連線數 | 200 |
| 每月訊息數 | 200 萬 |
| 每秒訊息數 | 100 |
| 每秒 Presence 訊息數 | 20 |
| 單則 Broadcast 大小 | 256 KB |

訊息計算：一則 Broadcast = 送出 1 + 每位收到者 1。4 人加 1 位觀察者的房間，每次點格子約算 5 則。

以下為**估算，未實測**：

- 每場約 400~600 則（40~80 次點擊 + 進房的 Presence 同步），每月約可玩 **4,000 場**。
- 每房約 5 個連線，同時約可容納 **40 個房間**。
- 每秒訊息數很難碰到；最先可能碰到的是每秒 20 則的 Presence 上限（很多房間同一秒集中進房時）。
- 超額時免費方案不扣款，而是通知並進入寬限期。
- 免費專案閒置會被暫停，專案以 GitHub Actions 每天呼叫 `ping()` 避免（見 CLAUDE.md）；本次搜尋未找到官方文件對「7 天」的明確說明。

要確認實際用量，可看 Supabase 後台 Usage 頁的 Realtime Messages 與 Peak Connections。
