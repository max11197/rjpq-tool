/* =========================================================
   平台繪製（主頁與懸浮視窗共用）
   ========================================================= */

// 最近一次的盤面分析（推算、每層狀態），於 renderPlatforms 更新
let boardAnalysis = RJPQ.analyzeBoard(RJPQ.createBoard());

/**
 * 在 container 內繪製 10x4 平台格。
 * @param {HTMLElement} container 目標容器（可位於懸浮視窗的 document）
 * @param {{ compact?: boolean, win?: Window }} options
 *   compact: 懸浮視窗精簡模式（不顯示平台編號與層狀態、不支援長按）
 *   win: 點擊時確認框要顯示在哪個視窗
 */
function buildPlatformGrid(container, { compact = false, win = window } = {}) {
    if (!container) return;
    const doc = container.ownerDocument;
    const state = { roomData, xMarkData };
    container.replaceChildren();

    for (let row = 0; row < RJPQ.LAYERS; row++) {
        const layer = RJPQ.LAYERS - row;
        const rowInfo = boardAnalysis.rows[row];

        const rowDiv = doc.createElement("div");
        rowDiv.className = "row-group";

        const label = doc.createElement("div");
        label.className = "row-label";
        label.innerText = layer;
        if (rowInfo.conflict) {
            label.classList.add("row-conflict");
            label.title = rowInfo.reason;
        } else if (rowInfo.complete) {
            label.classList.add("row-complete");
        }
        rowDiv.appendChild(label);

        const wrapper = doc.createElement("div");
        wrapper.className = "platforms-wrapper";

        for (let col = 0; col < RJPQ.PLATFORMS; col++) {
            const index = row * RJPQ.PLATFORMS + col;
            const { owner, xPlayers } = RJPQ.describeCell(state, index);
            const inferredPlayer = boardAnalysis.inferred[index];
            const platformText = compact ? "" : String(col + 1);

            const cell = doc.createElement("div");
            cell.className = "platform-cell";
            cell.dataset.index = index;

            if (owner !== null) {
                cell.classList.add(`active-${owner}`);
                cell.innerText = platformText;
            } else if (inferredPlayer !== null) {
                cell.classList.add("inferred", `inferred-${inferredPlayer}`);
                cell.title = `推算：玩家 ${inferredPlayer + 1} 的平台（點擊確認）`;
                cell.innerText = platformText;
            } else if (xPlayers.length > 0) {
                cell.classList.add("x-mark");
                if (xPlayers.length === 1) {
                    cell.classList.add(`active-${xPlayers[0]}`);
                } else {
                    cell.classList.add("x-multi");
                    cell.style.background = xMarkGradient(xPlayers);
                    cell.style.boxShadow = `0 0 10px var(--color-${xPlayers[0]})`;
                }
                cell.innerText = "X";
            } else {
                cell.innerText = platformText;
            }

            if (!compact) {
                cell.onpointerdown = (e) => handlePlatformPointerDown(e, index);
                cell.oncontextmenu = handlePlatformContextMenu;
            }
            cell.onclick = () => {
                if (isClickSuppressed()) return; // 長按誘發的放開不視為點擊
                clickPlatform(index, { win });
            };

            wrapper.appendChild(cell);
        }
        rowDiv.appendChild(wrapper);

        if (!compact) {
            const status = doc.createElement("div");
            status.className = "row-status";
            if (rowInfo.conflict) {
                status.classList.add("row-conflict");
                status.innerText = "⚠";
                status.title = rowInfo.reason;
            } else if (rowInfo.complete) {
                status.classList.add("row-complete");
                status.innerText = "✓";
                status.title = "此層 4 人平台皆已知";
            }
            rowDiv.appendChild(status);
        }

        container.appendChild(rowDiv);
    }
}

/** 多位玩家同時打 X 時的斜向分色背景 */
function xMarkGradient(players) {
    const step = 100 / players.length;
    const stops = players.map((p, i) => `var(--color-${p}) ${i * step}% ${(i + 1) * step}%`);
    return `linear-gradient(135deg, ${stops.join(', ')})`;
}

function renderPlatforms() {
    boardAnalysis = RJPQ.analyzeBoard({ roomData, xMarkData });
    buildPlatformGrid(document.getElementById("platforms"));
    renderPath();
    renderProgress();
    refreshStatusWindow();
}

/** 上方路線：含推算值（推算的數字以不同樣式顯示） */
function renderPath() {
    const pathEl = document.getElementById("path");
    if (!pathEl) return;
    const route = RJPQ.getPlayerRoute(boardAnalysis, selectedColor);
    pathEl.replaceChildren();
    route.forEach((step, i) => {
        if (i === 5) pathEl.appendChild(document.createTextNode(" "));
        const span = document.createElement("span");
        span.className = "path-step";
        if (step === null) {
            span.innerText = "?";
        } else {
            span.innerText = step.platform;
            if (step.inferred) {
                span.classList.add("inferred");
                span.title = `第 ${i + 1} 層為推算結果`;
            }
        }
        pathEl.appendChild(span);
    });
}

/** 各玩家按鈕下方的進度：已知層數與下一個未知層 */
function renderProgress() {
    for (let p = 0; p < RJPQ.PLAYERS; p++) {
        const el = document.getElementById("progress" + p);
        if (!el) continue;
        const { known, nextLayer } = RJPQ.routeProgress(RJPQ.getPlayerRoute(boardAnalysis, p));
        el.classList.toggle("done", nextLayer === null);
        el.classList.toggle("stuck", nextLayer !== null && boardAnalysis.rows[RJPQ.LAYERS - nextLayer].conflict);
        if (nextLayer === null) {
            el.innerText = "✓ 路線完成";
        } else if (known === 0) {
            el.innerText = "尚無資料";
        } else {
            el.innerText = `${known}/10・下一層 ${nextLayer}`;
        }
    }
}

/** 遠端更新覆蓋了自己的正解時提示 */
function notifyOverwrites(beforeRoomData) {
    const overwrites = RJPQ.findOverwrites(beforeRoomData, roomData, selectedColor);
    if (overwrites.length === 0) return;
    const detail = overwrites.map(o => `第 ${o.layer} 層被玩家 ${o.by + 1} 覆蓋`).join("、");
    showToast(`⚠ 你的平台${detail}`);
}

/* =========================================================
   玩家選取 / X 模式
   ========================================================= */

function setSelectedColor(idx) {
    selectedColor = idx;
    document.querySelectorAll('.color-btn').forEach(btn => btn.classList.remove('active'));

    const targetBtn = document.getElementById('btn' + idx);
    if (targetBtn) targetBtn.classList.add('active');

    renderPath();
    syncPopupControls();
}

function toggleXMode(idx) {
    isXMarkMode[idx] = !isXMarkMode[idx];
    const chk = document.getElementById('chkXMode' + idx);
    if (chk) chk.checked = isXMarkMode[idx];
    syncPopupControls();
}

/* =========================================================
   點擊平台
   ========================================================= */

/** 自訂確認框（可顯示在懸浮視窗內），Enter 確定、Esc 取消 */
function showCustomConfirm(msg, win = window) {
    return new Promise(resolve => {
        const doc = win.document;
        const overlay = doc.createElement('div');
        overlay.className = 'confirm-overlay';
        overlay.style.cssText = "position: fixed; inset: 0; background: rgba(0,0,0,0.6); display: flex; align-items: center; justify-content: center; z-index: 10000; font-family: sans-serif;";
        const box = doc.createElement('div');
        box.style.cssText = "background: #1e293b; border: 1px solid #38bdf8; padding: 20px; border-radius: 8px; text-align: center; color: white; max-width: 80%; box-shadow: 0 4px 15px rgba(0,0,0,0.8);";
        const text = doc.createElement('div');
        text.innerText = msg;
        text.style.cssText = "margin-bottom: 20px; font-size: 14px; line-height: 1.5;";
        const btnRow = doc.createElement('div');
        btnRow.style.cssText = "display: flex; gap: 15px; justify-content: center;";
        const btnYes = doc.createElement('button');
        btnYes.innerText = "確定";
        btnYes.style.cssText = "min-width: 88px; padding: 10px 20px; border-radius: 4px; border: none; background: #38bdf8; color: #0f172a; cursor: pointer; font-weight: bold; font-size: 14px;";
        const btnNo = doc.createElement('button');
        btnNo.innerText = "取消";
        btnNo.style.cssText = "min-width: 88px; padding: 10px 20px; border-radius: 4px; border: 1px solid #94a3b8; background: transparent; color: #cbd5e1; cursor: pointer; font-size: 14px;";

        const finish = (answer) => {
            win.removeEventListener('keydown', handleKeyDown, true);
            overlay.remove();
            resolve(answer);
        };

        const handleKeyDown = (e) => {
            if (e.key === 'Enter' || e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation(); // 避免同時觸發快捷鍵
                finish(e.key === 'Enter');
            }
        };

        btnYes.onclick = () => finish(true);
        btnNo.onclick = () => finish(false);

        btnRow.append(btnYes, btnNo);
        box.append(text, btnRow);
        overlay.appendChild(box);
        doc.body.appendChild(overlay);

        win.addEventListener('keydown', handleKeyDown, true);
        btnYes.focus();
    });
}

/**
 * 以目前選取的玩家點擊平台。
 * @param {number} index 平台索引
 * @param {{ win?: Window, isX?: boolean }} options isX 未指定時依該玩家的 X 模式
 */
async function clickPlatform(index, { win = window, isX } = {}) {
    if (isObserver) return;

    const player = selectedColor;
    if (player === -1) {
        win.alert("請先選擇一個玩家位置");
        return;
    }
    const useX = isX !== undefined ? isX : isXMarkMode[player];

    const inferredPlayer = boardAnalysis.inferred[index];
    const warning = RJPQ.overwriteWarning({ roomData, xMarkData }, index, player, useX) ||
        (!useX && inferredPlayer !== null && inferredPlayer !== player
            ? `此平台推算為玩家 ${inferredPlayer + 1} 的位置，確定要標記為自己的嗎？`
            : null);
    if (warning && !(await showCustomConfirm(warning, win))) return;

    // 等待確認期間盤面可能被同步覆蓋，因此重新取得最新狀態
    RJPQ.toggleCell({ roomData, xMarkData }, index, player, useX);
    renderPlatforms();
    sendToRoom({ type: 'UPDATE', index, value: roomData[index], xValue: xMarkData[index] });
}

/* =========================================================
   連線狀態
   ========================================================= */

function updateStatus(state, text) {
    const dot = document.getElementById('status-dot');
    const txt = document.getElementById('status-text');
    if (dot) dot.className = "status-dot " + state;
    if (txt) txt.innerText = text;
}

/** info 為 RJPQ.analyzePresence 的結果 */
function updatePeerCount(info) {
    const count = document.getElementById('peer-count');
    if (!count) return;
    if (!info || !info.self) {
        count.innerText = "";
        return;
    }
    count.innerText = `● ${info.players} 位玩家在線` + (info.observers > 0 ? ` (+${info.observers}觀看)` : "");
}

/**
 * 入口頁的全站統計。summary 為 RJPQ.summarizeRooms 的結果；
 * opts：loading 讀取中、error 讀不到、paused 已停止即時更新（點擊重新讀取）
 */
function renderEntryStats(summary, { loading = false, error = false, paused = false } = {}) {
    const el = document.getElementById('entry-stats');
    if (!el) return;
    const { maxRooms, maxUsers } = RJPQ.LIMITS;
    const full = !!RJPQ.serverFullReason(summary);
    let text;
    if (loading) text = "正在讀取目前使用狀況...";
    else if (error || !summary) text = "無法取得目前使用狀況";
    else {
        text = `目前 ${summary.rooms} / ${maxRooms} 間房間・${summary.users} / ${maxUsers} 人在線`;
        if (full) text += "（已滿，暫時無法建立新房間，可加入既有房間）";
    }
    if (paused) text += "・點擊更新";
    el.textContent = text;
    el.classList.toggle('full', full);
    el.classList.toggle('clickable', paused);
    el.onclick = paused ? () => startEntryStats() : null;
}

/** 閒置斷線提示 */
function showIdleBanner(show) {
    const el = document.getElementById('idle-banner');
    if (el) el.style.display = show ? '' : 'none';
}

/* =========================================================
   快捷鍵（主頁與懸浮視窗共用）
   ========================================================= */

const SHORTCUT_TIMEOUT_MS = 2000;

/** 產生一個 keydown 處理器；每個視窗各自持有一份「層數」輸入緩衝 */
function createShortcutHandler(win) {
    let pendingLayerDigit = null;
    let timer = null;

    const clearPending = () => {
        pendingLayerDigit = null;
        if (timer) clearTimeout(timer);
        timer = null;
        hideShortcutBubble();
    };

    return function onKeyDown(e) {
        if (isObserver) return;
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        // 正在輸入文字時忽略（勾選框除外）
        const target = e.target;
        if (target && target.matches && target.matches('input:not([type="checkbox"]), textarea')) return;

        const key = e.key.toLowerCase();
        const playerKeys = ['a', 's', 'd', 'f'];

        if (key === 'c') {
            clearPending();
        } else if (playerKeys.includes(key)) {
            setSelectedColor(playerKeys.indexOf(key));
        } else if (key === 'x') {
            if (selectedColor !== -1) toggleXMode(selectedColor);
        } else if (key === 'v') {
            toggleVoice(win);
        } else if (key === 'r') {
            requestReset();
        } else if (/^[0-9]$/.test(e.key)) {
            const digit = Number(e.key);
            if (pendingLayerDigit === null) {
                pendingLayerDigit = digit;
                showShortcutBubble(`準備點選第 ${RJPQ.shortcutLayer(digit)} 層，等待輸入 1~4 (按 C 取消)`);
                if (timer) clearTimeout(timer);
                timer = setTimeout(clearPending, SHORTCUT_TIMEOUT_MS);
            } else {
                const index = RJPQ.shortcutIndex(pendingLayerDigit, digit);
                clearPending();
                if (index !== -1) clickPlatform(index, { win });
            }
        }
    };
}

document.addEventListener('keydown', createShortcutHandler(window));

function showShortcutBubble(text) {
    for (const el of shortcutBubbleElements()) {
        el.innerText = text;
        el.style.display = 'block';
    }
}

function hideShortcutBubble() {
    for (const el of shortcutBubbleElements()) {
        el.style.display = 'none';
        el.innerText = '';
    }
}

const TOAST_MS = 4000;

/** 建立短暫提示函式：同時顯示在主頁（mainId）與懸浮視窗（popupId） */
function createFlashMessage(mainId, popupId) {
    let timer = null;
    return function (text, kind = "") {
        const els = [document.getElementById(mainId)];
        const win = getStatusWindow();
        if (win) els.push(win.document.getElementById(popupId));
        for (const el of els.filter(Boolean)) {
            el.innerText = text;
            el.dataset.kind = kind;
            el.style.display = 'block';
        }
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
            for (const el of els.filter(Boolean)) el.style.display = 'none';
        }, TOAST_MS);
    };
}

/** 警告提示（紅色，例如平台被隊友覆蓋） */
const showToast = createFlashMessage('toast', 'pip-toast');
/** 語音執行結果提示（中性色；kind 為 ok / error / ignored 時改變外框顏色） */
const showVoiceToast = createFlashMessage('voice-toast', 'pip-voice-toast');

function shortcutBubbleElements() {
    const els = [document.getElementById('shortcut-bubble')];
    if (statusWindow && !statusWindow.closed) {
        els.push(statusWindow.document.getElementById('pip-shortcut-bubble'));
    }
    return els.filter(Boolean);
}

/* =========================================================
   懸浮視窗（Document PiP，不支援時退回一般彈出視窗）
   兩種視窗都由本頁直接操作其 DOM，共用同一套繪製與快捷鍵邏輯
   ========================================================= */

let statusWindow = null;

const STATUS_WINDOW_SIZE = { width: 300, height: 550 };

const STATUS_WINDOW_CSS = `
    body { background: #0f172a; color: white; font-family: sans-serif; padding: 10px; margin: 0; overflow: hidden; }
    h3 { font-size: 14px; margin: 0 0 10px 0; color: #38bdf8; text-align: center; display: flex; align-items: center; justify-content: center; gap: 8px; }
    .pip-voice { font-size: 11px; font-weight: normal; color: #64748b; border: 1px solid #475569; border-radius: 10px; padding: 1px 6px; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; }
    .pip-voice.hidden { display: none; }
    .pip-voice.on { color: #fca5a5; border-color: #ef4444; }
    .pip-voice .rec-dot { width: 7px; height: 7px; border-radius: 50%; background: #64748b; }
    .pip-voice.on .rec-dot { background: #ef4444; animation: rec-blink 1s infinite; }
    @keyframes rec-blink { 50% { opacity: 0.2; } }
    .pip-voice-row { display: none; align-items: center; gap: 6px; margin: -4px 0 8px 0; font-size: 11px; color: #94a3b8; min-height: 16px; }
    .pip-voice-row.on { display: flex; }
    .pip-voice-meter { position: relative; width: 50px; height: 6px; flex-shrink: 0; border-radius: 3px; background: #1e293b; border: 1px solid #334155; overflow: hidden; }
    .pip-voice-level { height: 100%; width: 0; background: #64748b; }
    .pip-voice-level.above { background: #4ade80; }
    .pip-voice-mark { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: white; }
    .pip-voice-status { flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .pip-voice-status.listening { color: #fca5a5; }
    .pip-voice-status.pending { color: #fbbf24; }
    .pip-voice-status.ok { color: #4ade80; }
    .pip-voice-status.ignored { color: #64748b; }
    .pip-voice-status.error { color: #f87171; }
    .pip-controls { display: flex; gap: 4px; justify-content: center; margin-bottom: 10px; }
    .p-col { display: flex; flex-direction: column; align-items: center; gap: 2px; }
    .p-btn { padding: 2px 6px; border-radius: 4px; border: 1px solid; background: transparent; color: white; cursor: pointer; font-size: 12px; transition: background 0.2s; }
    .p-col label { font-size: 10px; color: #94a3b8; cursor: pointer; display: flex; align-items: center; }
    .grid-container { display: flex; flex-direction: column; gap: 4px; }
    .row-group { display: flex; gap: 4px; align-items: center; }
    .row-label { width: 20px; font-size: 10px; color: #64748b; text-align: right; }
    .platforms-wrapper { display: flex; gap: 4px; flex: 1; }
    .platform-cell { flex: 1; height: 30px; border-radius: 4px; background: #334155; cursor: pointer;
        display: flex; align-items: center; justify-content: center; font-size: 16px; font-weight: bold; color: white; user-select: none; }
    .platform-cell.active-0 { background: var(--color-0); box-shadow: 0 0 8px var(--color-0); }
    .platform-cell.active-1 { background: var(--color-1); box-shadow: 0 0 8px var(--color-1); }
    .platform-cell.active-2 { background: var(--color-2); box-shadow: 0 0 8px var(--color-2); }
    .platform-cell.active-3 { background: var(--color-3); box-shadow: 0 0 8px var(--color-3); }
    .platform-cell.inferred-0 { border: 2px dashed var(--color-0); background: color-mix(in srgb, var(--color-0) 30%, #334155); }
    .platform-cell.inferred-1 { border: 2px dashed var(--color-1); background: color-mix(in srgb, var(--color-1) 30%, #334155); }
    .platform-cell.inferred-2 { border: 2px dashed var(--color-2); background: color-mix(in srgb, var(--color-2) 30%, #334155); }
    .platform-cell.inferred-3 { border: 2px dashed var(--color-3); background: color-mix(in srgb, var(--color-3) 30%, #334155); }
    .platform-cell.inferred { box-sizing: border-box; }
    .row-label.row-complete { color: #4ade80; }
    .row-label.row-conflict { color: #f87171; font-weight: bold; }
    .pip-toast { display: none; background: rgba(248, 113, 113, 0.95); color: white; padding: 8px; border-radius: 8px;
        font-weight: bold; font-size: 12px; text-align: center; margin-top: 10px; }
    .pip-voice-toast { display: none; position: fixed; top: 34px; left: 8px; right: 8px; z-index: 50; pointer-events: none;
        background: rgba(15, 23, 42, 0.97); color: #f1f5f9; border: 2px solid #38bdf8; padding: 10px 8px; border-radius: 10px;
        font-size: 16px; font-weight: bold; line-height: 1.4; text-align: center; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.7); }
    .pip-voice-toast[data-kind="ok"] { border-color: #4ade80; }
    .pip-voice-toast[data-kind="error"] { border-color: #f87171; color: #fecaca; }
    .pip-voice-toast[data-kind="ignored"] { border-color: #64748b; color: #cbd5e1; }
    .pip-bubble { display: none; background: rgba(56, 189, 248, 0.95); color: #0f172a; padding: 10px; border-radius: 8px;
        font-weight: bold; font-size: 14px; text-align: center; margin-top: 10px; box-shadow: 0 4px 10px rgba(56, 189, 248, 0.4); }
`;

async function openStatusWindow() {
    if (isObserver) return;

    if (statusWindow && !statusWindow.closed) {
        statusWindow.focus();
        return;
    }

    let win = null;
    if (window.documentPictureInPicture) {
        try {
            win = await window.documentPictureInPicture.requestWindow(STATUS_WINDOW_SIZE);
        } catch (e) {
            console.warn("無法開啟 Document PiP，退回普通視窗", e);
        }
    }

    if (!win) {
        const { width, height } = STATUS_WINDOW_SIZE;
        win = window.open("", "RJPQStatus", `width=${width},height=${height},menubar=no,toolbar=no,location=no,status=no`);
        if (!win) {
            alert("請允許彈出視窗以開啟懸浮視窗。");
            return;
        }
        win.document.open();
        win.document.write('<!DOCTYPE html><html lang="zh-TW"><head><meta charset="UTF-8"><title>RJPQ 懸浮視窗</title></head><body></body></html>');
        win.document.close();
    }

    setupStatusWindow(win);
}

function setupStatusWindow(win) {
    statusWindow = win;
    const doc = win.document;

    const style = doc.createElement('style');
    style.textContent = STATUS_WINDOW_CSS;
    doc.head.appendChild(style);

    const title = doc.createElement('h3');
    const voiceIndicator = doc.createElement('span');
    voiceIndicator.id = "pip-voice";
    voiceIndicator.className = "pip-voice";
    voiceIndicator.title = "語音輸入（點擊或按 V 開關）";
    voiceIndicator.onclick = () => toggleVoice(win);
    title.append(doc.createTextNode("懸浮視窗"), voiceIndicator);

    // 語音偵測列：音量條 + 即時辨識文字（收音中才顯示）
    const voiceRow = doc.createElement('div');
    voiceRow.id = "pip-voice-row";
    voiceRow.className = "pip-voice-row";
    const meter = doc.createElement('div');
    meter.className = "pip-voice-meter";
    const level = doc.createElement('div');
    level.id = "pip-voice-level";
    level.className = "pip-voice-level";
    const mark = doc.createElement('div');
    mark.id = "pip-voice-mark";
    mark.className = "pip-voice-mark";
    meter.append(level, mark);
    const voiceStatus = doc.createElement('span');
    voiceStatus.id = "pip-voice-status";
    voiceStatus.className = "pip-voice-status";
    voiceRow.append(meter, voiceStatus);

    const controls = doc.createElement('div');
    controls.className = "pip-controls";
    for (let i = 0; i < RJPQ.PLAYERS; i++) {
        const col = doc.createElement('div');
        col.className = "p-col";

        const btn = doc.createElement('button');
        btn.id = "pip-btn" + i;
        btn.className = "p-btn";
        btn.innerText = `P${i + 1}`;
        btn.style.borderColor = `var(--color-${i})`;
        btn.onclick = () => setSelectedColor(i);

        const label = doc.createElement('label');
        const chk = doc.createElement('input');
        chk.type = "checkbox";
        chk.id = "pip-chk" + i;
        chk.onchange = () => toggleXMode(i);
        label.append(chk, doc.createTextNode("X標記"));

        col.append(btn, label);
        controls.appendChild(col);
    }

    const grid = doc.createElement('div');
    grid.id = "grid";
    grid.className = "grid-container";

    const bubble = doc.createElement('div');
    bubble.id = "pip-shortcut-bubble";
    bubble.className = "pip-bubble";

    const toast = doc.createElement('div');
    toast.id = "pip-toast";
    toast.className = "pip-toast";

    const voiceToast = doc.createElement('div');
    voiceToast.id = "pip-voice-toast";
    voiceToast.className = "pip-voice-toast";

    doc.body.replaceChildren(title, voiceRow, voiceToast, controls, grid, bubble, toast);

    win.addEventListener('keydown', createShortcutHandler(win));
    win.addEventListener('pagehide', () => {
        if (statusWindow === win) statusWindow = null;
    });

    syncPopupColors();
    syncPopupControls();
    syncPopupVoice();
    refreshStatusWindow();
}

// 主頁關閉或重新整理時一併關閉一般彈出視窗（PiP 會自動關閉）
window.addEventListener('pagehide', () => {
    if (statusWindow && !statusWindow.closed) statusWindow.close();
});

/** 取得可用的懸浮視窗，已關閉則清除參照 */
function getStatusWindow() {
    if (statusWindow && statusWindow.closed) statusWindow = null;
    return statusWindow;
}

function refreshStatusWindow() {
    const win = getStatusWindow();
    if (!win) return;
    buildPlatformGrid(win.document.getElementById("grid"), { compact: true, win });
}

function syncPopupControls() {
    const win = getStatusWindow();
    if (!win) return;
    for (let i = 0; i < RJPQ.PLAYERS; i++) {
        const btn = win.document.getElementById('pip-btn' + i);
        if (btn) btn.style.background = i === selectedColor ? `var(--color-${i})` : "transparent";
        const chk = win.document.getElementById('pip-chk' + i);
        if (chk) chk.checked = !!isXMarkMode[i];
    }
}

function syncPopupColors() {
    const win = getStatusWindow();
    if (!win) return;
    const styles = getComputedStyle(document.documentElement);
    for (let i = 0; i < RJPQ.PLAYERS; i++) {
        const color = styles.getPropertyValue(`--color-${i}`).trim() || colorTemplates.standard[i];
        win.document.documentElement.style.setProperty(`--color-${i}`, color);
    }
}

/* =========================================================
   房號複製
   ========================================================= */

function copyRoomCode() {
    const code = document.getElementById('roomCodeDisplay').innerText;
    if (code === '------') return;

    // 複製完整網址（不帶 obs，讓隊友以玩家身分加入）
    const url = new URL(window.location.href);
    url.searchParams.delete('obs');
    url.hash = '';

    navigator.clipboard.writeText(url.toString()).then(() => {
        const label = document.querySelector('.room-label');
        const originalText = label.innerText;
        label.innerText = "已複製！";
        label.style.color = "#4ade80";
        setTimeout(() => {
            label.innerText = originalText;
            label.style.color = "";
        }, 1500);
    }).catch(err => {
        console.error('無法複製網址:', err);
    });
}

/* =========================================================
   顏色與無障礙設定
   ========================================================= */

const colorTemplates = {
    standard: ['#f87171', '#4ade80', '#60a5fa', '#c084fc'],
    protanopia: ['#9ea160', '#9ea160', '#60a5fa', '#c084fc'],
    deuteranopia: ['#a29d66', '#a29d66', '#60a5fa', '#c084fc'],
    tritanopia: ['#f87171', '#00b1b9', '#00b1b9', '#c084fc']
};

function openColorSettings() {
    document.getElementById('color-settings-modal').style.display = 'flex';
    const styles = getComputedStyle(document.documentElement);
    for (let i = 0; i < RJPQ.PLAYERS; i++) {
        const color = styles.getPropertyValue(`--color-${i}`).trim();
        if (color) document.getElementById(`color-picker-${i}`).value = color;
    }
}

function closeColorSettings() {
    document.getElementById('color-settings-modal').style.display = 'none';
}

function setColorTemplate(type) {
    const colors = colorTemplates[type] || colorTemplates.standard;
    for (let i = 0; i < RJPQ.PLAYERS; i++) {
        document.getElementById(`color-picker-${i}`).value = colors[i];
    }
}

function applyColors() {
    for (let i = 0; i < RJPQ.PLAYERS; i++) {
        const color = document.getElementById(`color-picker-${i}`).value;
        document.documentElement.style.setProperty(`--color-${i}`, color);
    }
    syncPopupColors();
    renderPlatforms();
    closeColorSettings();
}

/* =========================================================
   長按 O/X 面板（滑鼠與觸控共用 Pointer Events）
   ========================================================= */

const LONG_PRESS_MS = 150;         // 滑鼠
const LONG_PRESS_TOUCH_MS = 400;   // 觸控：太短會和捲動衝突
const LONG_PRESS_MOVE_TOLERANCE = 10; // 觸發前移動超過此距離視為捲動，取消長按
const OX_HIT_PADDING = 10;
const OX_HIT_PADDING_TOUCH = 20;

// 進行中的長按：{ pointerId, isTouch, x, y, timer, active }
let longPress = null;
// 觸控長按後放開手指，面板保留讓使用者再點選
let oxPanelSticky = false;
let currentLongPressIndex = -1;
// 長按結束、關閉面板後一小段時間內忽略點擊，避免同時觸發平台的 click
let suppressClickUntil = 0;

function isClickSuppressed() {
    return Date.now() < suppressClickUntil;
}

function suppressNextClick() {
    suppressClickUntil = Date.now() + 400;
}

function handlePlatformPointerDown(e, index) {
    if (isObserver || selectedColor === -1) return;
    if (!e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return; // 僅限左鍵

    cancelLongPress();
    const isTouch = e.pointerType !== 'mouse';
    currentLongPressIndex = index;
    longPress = { pointerId: e.pointerId, isTouch, x: e.clientX, y: e.clientY, active: false };
    longPress.timer = setTimeout(() => {
        if (!longPress) return;
        longPress.active = true;
        showOXPanel(longPress.x, longPress.y);
        if (isTouch && navigator.vibrate) navigator.vibrate(15);
    }, isTouch ? LONG_PRESS_TOUCH_MS : LONG_PRESS_MS);

    window.addEventListener('pointermove', handleLongPressMove);
    window.addEventListener('pointerup', handleLongPressUp);
    window.addEventListener('pointercancel', handleLongPressCancel);
}

function removeLongPressListeners() {
    window.removeEventListener('pointermove', handleLongPressMove);
    window.removeEventListener('pointerup', handleLongPressUp);
    window.removeEventListener('pointercancel', handleLongPressCancel);
}

function cancelLongPress() {
    if (longPress) clearTimeout(longPress.timer);
    longPress = null;
    removeLongPressListeners();
}

function oxOptionAt(x, y, isTouch) {
    const padding = isTouch ? OX_HIT_PADDING_TOUCH : OX_HIT_PADDING;
    if (isPointInside(document.getElementById('ox-o'), x, y, padding)) return 'O';
    if (isPointInside(document.getElementById('ox-x'), x, y, padding)) return 'X';
    return null;
}

function highlightOXOption(type) {
    document.getElementById('ox-o').classList.toggle('hover', type === 'O');
    document.getElementById('ox-x').classList.toggle('hover', type === 'X');
}

function handleLongPressMove(e) {
    if (!longPress || e.pointerId !== longPress.pointerId) return;
    if (!longPress.active) {
        // 尚未觸發就移開：觸控視為捲動；滑鼠視為移出格子
        if (Math.hypot(e.clientX - longPress.x, e.clientY - longPress.y) > LONG_PRESS_MOVE_TOLERANCE) {
            cancelLongPress();
        }
        return;
    }
    highlightOXOption(oxOptionAt(e.clientX, e.clientY, longPress.isTouch));
}

function handleLongPressUp(e) {
    if (!longPress || e.pointerId !== longPress.pointerId) return;
    const { active, isTouch } = longPress;
    cancelLongPress();
    if (!active) return; // 一般點擊交給 click 處理

    suppressNextClick();
    const type = oxOptionAt(e.clientX, e.clientY, isTouch);
    if (type) {
        handleOXSelection(type);
        hideOXPanel();
    } else if (isTouch) {
        // 手指在原地放開：保留面板，等待點選 O / X 或點其他地方關閉
        highlightOXOption(null);
        oxPanelSticky = true;
        document.addEventListener('pointerdown', handleStickyPanelPointerDown, true);
    } else {
        hideOXPanel();
    }
}

function handleLongPressCancel(e) {
    if (!longPress || e.pointerId !== longPress.pointerId) return;
    const wasActive = longPress.active;
    cancelLongPress();
    if (wasActive) hideOXPanel();
}

/** 面板保留時的點擊：點 O / X 執行，點其他地方只關閉面板 */
function handleStickyPanelPointerDown(e) {
    const type = oxOptionAt(e.clientX, e.clientY, e.pointerType !== 'mouse');
    e.preventDefault();
    e.stopPropagation();
    suppressNextClick();
    if (type) handleOXSelection(type);
    hideOXPanel();
}

function handlePlatformContextMenu(e) {
    // 觸控長按會觸發系統選單，進行長按時取消它
    if (longPress || oxPanelSticky || e.pointerType === 'touch') e.preventDefault();
}

function isPointInside(el, x, y, padding) {
    const r = el.getBoundingClientRect();
    return x >= r.left - padding && x <= r.right + padding && y >= r.top - padding && y <= r.bottom + padding;
}

function showOXPanel(x, y) {
    const panel = document.getElementById('ox-panel');
    panel.style.display = 'block';
    highlightOXOption(null);
    // 置於按壓點上方，避免被手指或滑鼠擋住；超出畫面時往內收
    const { width, height } = panel.getBoundingClientRect();
    const margin = 8;
    const vw = document.documentElement.clientWidth;
    let left = Math.min(Math.max(x - width / 2, margin), vw - width - margin);
    let top = y - height - 40;
    if (top < margin) top = y + 40;
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
}

function hideOXPanel() {
    document.getElementById('ox-panel').style.display = 'none';
    highlightOXOption(null);
    if (oxPanelSticky) {
        oxPanelSticky = false;
        document.removeEventListener('pointerdown', handleStickyPanelPointerDown, true);
    }
}

function handleOXSelection(type) {
    if (currentLongPressIndex === -1 || selectedColor === -1) return;
    clickPlatform(currentLongPressIndex, { isX: type === 'X' });
    currentLongPressIndex = -1;
}

// 長按觸發後手指移動時阻止捲動，否則瀏覽器會中斷 pointer 事件（需非 passive 監聽）
document.getElementById('platforms')?.addEventListener('touchmove', (e) => {
    if (longPress && longPress.active) e.preventDefault();
}, { passive: false });

/* =========================================================
   螢幕常亮（手機上避免自動鎖定）
   ========================================================= */

let screenWakeLock = null;

async function requestScreenWakeLock() {
    if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    if (screenWakeLock && !screenWakeLock.released) return;
    try {
        screenWakeLock = await navigator.wakeLock.request('screen');
    } catch (err) {
        // 省電模式、非安全環境或尚未互動時可能被拒絕，之後互動時再試
        console.warn('無法保持螢幕常亮:', err.message);
    }
}

/** 觸控裝置進房後保持螢幕常亮；切回分頁或點擊時重新取得 */
function initScreenWakeLock() {
    if (!('wakeLock' in navigator)) return;
    if (!window.matchMedia('(hover: none) and (pointer: coarse)').matches) return;
    requestScreenWakeLock();
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') requestScreenWakeLock();
    });
    // 部分瀏覽器（Safari）需要使用者互動後才允許
    document.addEventListener('pointerup', requestScreenWakeLock, { passive: true });
}
