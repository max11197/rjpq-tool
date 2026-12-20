// --- 全域變數 ---
const urlParams = new URLSearchParams(window.location.search);
// 房號不分大小寫，一律正規化（舊網址的小寫 GUID、自訂房號都適用）
let roomCode = RJPQ.filterRoomCode(urlParams.get("code") || "");
let roomPwd = urlParams.get("pwd");
const isObserver = urlParams.get("obs") === "1";

// 盤面狀態，格式說明見 js/core.js
let { roomData, xMarkData } = RJPQ.createBoard();
let isXMarkMode = [false, false, false, false]; // 各玩家是否處於X標記模式 (僅本機)

let selectedColor = -1;

// --- 初始化 ---
document.addEventListener("DOMContentLoaded", () => {
    if (!roomCode) {
        // 顯示建立/加入房間介面
        document.getElementById('room-setup-overlay').style.display = 'flex';
        document.getElementById('main-content').style.display = 'none';

        // 被擋下（房間已滿、密碼錯誤）回到入口時帶入剛才的房號
        try {
            const last = sessionStorage.getItem('rjpq.lastRoom');
            if (last) {
                document.getElementById('roomInput').value = last;
                sessionStorage.removeItem('rjpq.lastRoom');
            }
        } catch (e) { /* 無痕模式可能不能讀 */ }
        startEntryStats();

        // 綁定輸入框 Enter 事件
        document.getElementById('roomInput').addEventListener('keypress', (e) => {
            if (e.key === 'Enter') joinRoom();
        });
        const pwdInput = document.getElementById('passwordInput');
        if (pwdInput) {
            pwdInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') joinRoom();
            });
        }
    } else {
        if (urlParams.get("code") !== roomCode) {
            // 網址列同步成正規化後的房號，複製出去的網址才會一致
            urlParams.set("code", roomCode);
            history.replaceState(null, "", `?${urlParams.toString()}${location.hash}`);
        }
        if (roomPwd === null) {
            roomPwd = prompt("請輸入房間密碼 (若無密碼請直接按確定留白):") || "";
        }

        // 已有房號，顯示主介面並啟動
        document.getElementById('room-setup-overlay').style.display = 'none';
        document.getElementById('main-content').style.display = ''; // 交給 CSS（手機橫向為 grid）

        if (document.getElementById('roomCodeDisplay')) {
            document.getElementById('roomCodeDisplay').textContent = roomCode;
        }

        if (isObserver) {
            const controls = document.querySelector('.controls');
            if (controls) {
                controls.style.display = 'none';
            }
            const voiceControls = document.getElementById('voice-controls');
            if (voiceControls) voiceControls.style.display = 'none';
            document.querySelectorAll('.instruction-section').forEach(el => el.style.display = 'none');
        }

        // 啟動連線與渲染
        initRealtime();
        renderPlatforms();
        initScreenWakeLock();
        // 有操作就重新計算閒置時間（盤面變更、收到訊息在 realtime.js 計算）
        ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, markActivity, { passive: true }));
    }
});

// 加入房間
function joinRoom() {
    const input = document.getElementById('roomInput');
    const pwdInput = document.getElementById('passwordInput');
    let code = input.value.trim();
    let pwd = pwdInput ? pwdInput.value.trim() : "";

    if (!code) {
        showError("請輸入房間代碼");
        return;
    }

    // 清洗房號 (移除空格與 URL 特殊字元)
    code = RJPQ.filterRoomCode(code);

    if (!code) {
        showError("房間代碼無效 (僅限英文字母與數字及橫線)");
        return;
    }

    // 跳轉
    const obsChecked = document.getElementById('chkObserver').checked;
    window.location.search = `?code=${encodeURIComponent(code)}&pwd=${encodeURIComponent(pwd)}` + (obsChecked ? "&obs=1" : "");
}

// 建立房間 (產生隨機短房號)
function createRoom() {
    const pwdInput = document.getElementById('passwordInput');
    const pwd = pwdInput ? pwdInput.value.trim() : "";
    const fullText = entryServerFullText();
    if (fullText) {
        showError(fullText);
        return;
    }
    const randomCode = RJPQ.generateRoomCode();

    window.location.search = `?code=${randomCode}&pwd=${encodeURIComponent(pwd)}`;
}

function showError(msg) {
    const errEl = document.getElementById('setup-error');
    errEl.textContent = msg;
    errEl.style.opacity = 1;
    setTimeout(() => { errEl.style.opacity = 0; }, 3000);
}

// 重設所有平台
function requestReset() {
    if (!confirm("確定要重設所有位置嗎？")) return;
    RJPQ.resetBoard({ roomData, xMarkData });
    renderPlatforms();
    sendToRoom({ type: 'RESET' });
}
