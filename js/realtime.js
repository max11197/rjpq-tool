/* =========================================================
   Supabase Realtime 連線
   - 房間頻道 (Broadcast)：名稱由「房號 + 密碼」雜湊而成，傳遞盤面變更
   - 大廳頻道 (Presence)：名稱只用房號，用來顯示在線人數、檢查密碼
   - 全站統計頻道 (Presence)：每房只由大廳最早進房者回報 { r: 房間標記, n: 連線數 }，
     入口顯示房間數與在線人數、進房前檢查房間數上限（上限見 RJPQ.LIMITS）
   沒有 Host：新成員進房時廣播 SYNC_REQUEST，由最早進房者回傳 INIT。
   ========================================================= */

// Supabase 專案設定（publishable key 本來就是公開金鑰，可以放在前端）
const SUPABASE_URL = "https://wfqwafxslurqddyascfi.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_rqQSo2kY0ZHO030QcatW4g_u6ckiLwo";

const TOPIC_PREFIX = "rjpq-v1-";
const SYNC_RETRY_MS = 2000;
// Presence 列表會陸續補齊（可能先只看到自己），進房後這段時間內持續檢查密碼
const PASSWORD_CHECK_MS = 3000;
// 全站統計：每房只有一人加入，避免「全站每人都收到每次進出」的訊息量隨人數平方成長
const STATS_TOPIC = `${TOPIC_PREFIX}stats`;
const STATS_WAIT_MS = 3000;          // 進房前讀取統計的等待上限，逾時就放行
const STATS_REPORT_DELAY_MS = 1500;  // 房內人數變動後合併回報
const LOBBY_STATS_LIVE_MS = 2 * 60 * 1000; // 入口即時更新統計的時間，之後斷線並改為點擊更新
const IDLE_CHECK_MS = 60 * 1000;

const SESSION_KEY = 'rjpq.session';

// 重新整理時若能沿用（RJPQ.resumeSession），initRealtime 會換成原本的代號
let myId = crypto.randomUUID();
let joinedAt = Date.now();
let resumed = null;        // 沿用的 { id, t }，只用於第一次進房
let sbClient = null;
let lobbyChannel = null;
let roomChannel = null;
let statsChannel = null;   // 自己是本房代表時才有
let statsJoined = false;
let lastStatsN = null;
let statsReportTimer = null;
let statsLeaving = null;   // 離開統計頻道的 Promise；同主題的頻道要等舊的移除完才能再建立
let lastAdmissionSummary = null;
let myVerifier = "";
let myRoomKey = "";
let myRoomTag = "";
let roomReady = false;
let awaitingSync = false;
let syncRetryTimer = null;
let passwordCheckDeadline = 0;
let lastActivity = Date.now();
let idleDisconnected = false;
let idleTeardown = null;

async function sha256Hex(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function getSupabaseClient() {
    if (!sbClient) {
        if (!SUPABASE_URL || !SUPABASE_ANON_KEY || typeof supabase === 'undefined') return null;
        sbClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
            realtime: { params: { eventsPerSecond: 20 } }
        });
    }
    return sbClient;
}

async function initRealtime() {
    if (!getSupabaseClient()) {
        updateStatus("offline", "尚未設定 Supabase 連線資訊");
        return;
    }
    updateStatus("connecting", "正在連線...");

    const pwd = roomPwd || "";
    myRoomKey = (await sha256Hex(`room\n${roomCode}\n${pwd}`)).slice(0, 32);
    myVerifier = (await sha256Hex(`verify\n${roomCode}\n${pwd}`)).slice(0, 16);
    // 統計頻道是公開的，只放房號雜湊，不洩漏房號
    myRoomTag = (await sha256Hex(`tag\n${roomCode}`)).slice(0, 12);

    resumed = RJPQ.resumeSession(loadSession(), { code: roomCode, v: myVerifier, now: Date.now() });
    if (resumed) myId = resumed.id;

    if (!(await admitToServer())) {
        onServerFull();
        return;
    }
    connectRoom();

    setInterval(() => {
        checkIdle();
        if (lobbyChannel && !idleDisconnected) saveSession();
    }, IDLE_CHECK_MS);
    document.addEventListener('visibilitychange', checkIdle);
    window.addEventListener('pagehide', () => {
        if (lobbyChannel && !idleDisconnected) saveSession();
    });
}

/* ---------- 重新整理沿用身分（存在分頁的 sessionStorage） ---------- */

function loadSession() {
    try {
        return JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
    } catch (e) {
        return null;
    }
}

function saveSession() {
    try {
        sessionStorage.setItem(SESSION_KEY, JSON.stringify({
            code: roomCode, v: myVerifier, id: myId, t: joinedAt, at: Date.now()
        }));
    } catch (e) { /* 無痕模式可能不能寫 */ }
}

function clearSession() {
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) { /* 忽略 */ }
}

/** 進房前讀取全站統計：新房間在房間數已滿時拒絕；讀不到統計就放行 */
async function admitToServer() {
    const summary = await fetchStatsOnce();
    lastAdmissionSummary = summary;
    return RJPQ.checkRoomAdmission(summary, myRoomTag, RJPQ.LIMITS, { resumed: !!resumed }).ok;
}

/** 訂閱房間與大廳頻道（首次進房、閒置斷線後重新連線共用） */
function connectRoom() {
    // 重新整理沿用原本的進房時間；閒置後重新連線則視為新進房（本機盤面可能已過時，不該當回應者）
    joinedAt = resumed ? resumed.t : Date.now();
    resumed = null;
    saveSession();
    passwordCheckDeadline = 0;
    markActivity();

    const lobby = sbClient.channel(`${TOPIC_PREFIX}lobby-${roomCode}`, {
        config: { presence: { key: myId } }
    });
    lobbyChannel = lobby;
    lobby.on('presence', { event: 'sync' }, onPresenceSync);
    lobby.subscribe((status) => {
        if (lobbyChannel !== lobby) return; // 閒置斷線後的舊頻道
        if (status === 'SUBSCRIBED') {
            if (!passwordCheckDeadline) passwordCheckDeadline = Date.now() + PASSWORD_CHECK_MS;
            lobby.track({ v: myVerifier, t: joinedAt, obs: isObserver });
        }
    });

    const room = sbClient.channel(`${TOPIC_PREFIX}room-${myRoomKey}`, {
        config: { broadcast: { self: false } }
    });
    roomChannel = room;
    room.on('broadcast', { event: 'msg' }, ({ payload }) => handleData(payload));
    room.subscribe((status) => {
        if (roomChannel !== room) return;
        if (status === 'SUBSCRIBED') {
            roomReady = true;
            updateStatus("online", "已連線到房間");
            // 進房或斷線重連後都向房內要一次最新盤面
            requestSync(false);
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            roomReady = false;
            updateStatus("offline", "連線中斷，自動重連中...");
        }
    });
}

/** 目前的房間成員，每人取第一筆 presence */
function currentMembers() {
    if (!lobbyChannel) return [];
    const state = lobbyChannel.presenceState();
    return Object.entries(state).map(([id, metas]) => ({ ...(metas[0] || {}), id }));
}

function presenceInfo() {
    return RJPQ.analyzePresence(currentMembers(), myId, myVerifier);
}

function onPresenceSync() {
    const info = presenceInfo();
    if (!info.self) return;
    if (Date.now() < passwordCheckDeadline) {
        if (info.wrongPassword) {
            onWrongPassword();
            return;
        }
        // 只檢查剛進房的人：名次超過上限才拒絕，先進房的人不會被後來的人擠掉
        if (info.rank >= RJPQ.LIMITS.maxRoomMembers) {
            onRoomFull();
            return;
        }
    }
    updatePeerCount(info);
    scheduleStatsReport();
}

/** 離開房間回到入口；入口會帶入剛才的房號 */
function leaveToEntry(statusText, message) {
    updateStatus("offline", statusText);
    clearSession();
    if (sbClient) sbClient.removeAllChannels();
    try { sessionStorage.setItem('rjpq.lastRoom', roomCode); } catch (e) { /* 無痕模式可能不能寫 */ }
    alert(message);
    window.location.href = "?";
}

function onWrongPassword() {
    leaveToEntry("❌ 密碼錯誤，拒絕連線", "房間密碼錯誤！");
}

function onRoomFull() {
    leaveToEntry("❌ 房間人數已滿",
        `此房間已有 ${RJPQ.LIMITS.maxRoomMembers} 個連線，無法再加入。\n（同一人電腦與手機同時開啟算 2 個連線）`);
}

function serverFullMessage() {
    return RJPQ.serverFullText(lastAdmissionSummary) || "伺服器名額已滿，暫時無法建立新房間，請稍後再試。";
}

function onServerFull() {
    leaveToEntry("❌ 伺服器名額已滿", serverFullMessage());
}

/* ---------- 全站統計 ---------- */

function statsEntries(ch) {
    return Object.values(ch.presenceState()).map(metas => metas[0]).filter(Boolean);
}

/** 訂閱全站統計（只讀不回報），每次變動呼叫 onChange(summary)；回傳頻道 */
function subscribeStats(onChange) {
    const ch = getSupabaseClient().channel(STATS_TOPIC);
    ch.on('presence', { event: 'sync' }, () => onChange(RJPQ.summarizeRooms(statsEntries(ch))));
    ch.subscribe();
    return ch;
}

/** 讀一次全站統計後離開頻道；逾時或失敗回傳 null */
function fetchStatsOnce() {
    return new Promise(resolve => {
        let ch = null;
        let done = false;
        const finish = async (summary) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            // 等頻道移除完再繼續，之後要以同一主題建立回報用的頻道
            try { await sbClient.removeChannel(ch); } catch (e) { /* 忽略 */ }
            resolve(summary);
        };
        const timer = setTimeout(() => finish(null), STATS_WAIT_MS);
        ch = subscribeStats(finish);
    });
}

function scheduleStatsReport() {
    clearTimeout(statsReportTimer);
    statsReportTimer = setTimeout(reportStats, STATS_REPORT_DELAY_MS);
}

/** 本房代表（大廳最早進房者）回報本房連線數；不再是代表就離開統計頻道 */
function reportStats() {
    if (!lobbyChannel || idleDisconnected) return;
    if (statsLeaving) {
        scheduleStatsReport();
        return;
    }
    const info = presenceInfo();
    if (info.self && info.isRepresentative) {
        if (!statsChannel) {
            const ch = sbClient.channel(STATS_TOPIC, { config: { presence: { key: myId } } });
            ch.on('presence', { event: 'sync' }, () => { });
            ch.subscribe((status) => {
                if (statsChannel !== ch) return;
                statsJoined = status === 'SUBSCRIBED';
                if (statsJoined) {
                    lastStatsN = null; // 新加入或重連後都要重新 track
                    reportStats();
                }
            });
            statsChannel = ch;
            statsJoined = false;
            return;
        }
        if (statsJoined && lastStatsN !== info.total) {
            lastStatsN = info.total;
            statsChannel.track({ r: myRoomTag, n: info.total });
        }
    } else if (statsChannel) {
        leaveStats();
    }
}

function leaveStats() {
    if (!statsChannel) return;
    const ch = statsChannel;
    statsChannel = null;
    statsJoined = false;
    lastStatsN = null;
    statsLeaving = sbClient.removeChannel(ch).catch(() => { }).finally(() => { statsLeaving = null; });
}

/* ---------- 入口頁的統計顯示 ---------- */

let entryStatsChannel = null;
let entryStatsTimer = null;
let entryStats = null;
let entryStatsLeaving = null;

/** 入口頁即時顯示房間數與在線人數；一段時間後自動斷線，避免開著入口頁佔用連線 */
async function startEntryStats() {
    if (entryStatsChannel) return;
    if (!getSupabaseClient()) {
        renderEntryStats(null, { error: true });
        return;
    }
    if (entryStatsLeaving) await entryStatsLeaving;
    if (entryStatsChannel) return;
    entryStats = null;
    renderEntryStats(null, { loading: true });
    entryStatsChannel = subscribeStats(summary => {
        entryStats = summary;
        renderEntryStats(summary, {});
    });
    clearTimeout(entryStatsTimer);
    entryStatsTimer = setTimeout(stopEntryStats, LOBBY_STATS_LIVE_MS);
    setTimeout(() => {
        if (entryStatsChannel && !entryStats) renderEntryStats(null, { error: true });
    }, STATS_WAIT_MS * 2);
}

function stopEntryStats() {
    clearTimeout(entryStatsTimer);
    if (entryStatsChannel) {
        // 沒有其他頻道時 supabase-js 會自動斷開連線，入口頁不再佔用名額
        entryStatsLeaving = sbClient.removeChannel(entryStatsChannel)
            .catch(() => { }).finally(() => { entryStatsLeaving = null; });
        entryStatsChannel = null;
    }
    renderEntryStats(entryStats, { paused: true, error: !entryStats });
}

/** 入口按「建立新房間」前的檢查：已知全站已滿時回傳提示文字，否則空字串 */
function entryServerFullText() {
    return RJPQ.serverFullText(entryStats);
}

/* ---------- 閒置斷線 ---------- */

function markActivity() {
    lastActivity = Date.now();
}

function checkIdle() {
    if (idleDisconnected || !lobbyChannel) return;
    if (Date.now() - lastActivity < RJPQ.LIMITS.idleMs) return;
    disconnectForIdle();
}

/** 房內整段時間沒有任何操作或訊息：斷線以釋出連線名額，盤面保留在本機 */
function disconnectForIdle() {
    idleDisconnected = true;
    roomReady = false;
    awaitingSync = false;
    clearTimeout(syncRetryTimer);
    clearTimeout(statsReportTimer);
    clearSendQueue();
    lobbyChannel = null;
    roomChannel = null;
    statsChannel = null;
    statsJoined = false;
    lastStatsN = null;
    idleTeardown = sbClient.removeAllChannels().catch(() => { });
    updateStatus("offline", `閒置超過 ${Math.round(RJPQ.LIMITS.idleMs / 60000)} 分鐘，已自動斷線`);
    updatePeerCount(null);
    showIdleBanner(true);
}

async function reconnectAfterIdle() {
    if (!idleDisconnected) return;
    showIdleBanner(false);
    updateStatus("connecting", "重新連線中...");
    if (idleTeardown) await idleTeardown;
    idleTeardown = null;
    if (!(await admitToServer())) {
        updateStatus("offline", "❌ 伺服器名額已滿");
        showIdleBanner(true);
        alert(serverFullMessage());
        return;
    }
    idleDisconnected = false;
    connectRoom();
}

/**
 * 向房內要盤面。先只請最早進房者回應；SYNC_RETRY_MS 內沒收到就改請所有人回應
 * （例如自己剛好是最早進房者、斷線重連的情況）。
 */
function requestSync(all) {
    awaitingSync = true;
    clearTimeout(syncRetryTimer);
    sendToRoom({ type: 'SYNC_REQUEST', from: myId, all });
    // 請所有人回應後仍沒收到，就當作房內只有自己，以本機盤面為準（之後也能回應別人）
    syncRetryTimer = setTimeout(() => {
        if (!awaitingSync) return;
        if (all) awaitingSync = false;
        else requestSync(true);
    }, SYNC_RETRY_MS);
}

function handleData(payload) {
    if (!RJPQ.isValidMessage(payload)) return;
    markActivity();
    const state = { roomData, xMarkData };
    const before = [...roomData];

    switch (payload.type) {
        case 'SYNC_REQUEST':
            if (payload.from === myId) return;
            // 自己還在等盤面（剛重新整理、斷線重連）時不回應，以免送出空白或過時的盤面
            if (awaitingSync) return;
            if (payload.all || presenceInfo().responderId === myId) {
                sendToRoom({ type: 'INIT', to: payload.from, data: roomData, xData: xMarkData });
            }
            break;
        case 'INIT':
            // 只接受給自己的第一份盤面
            if (payload.to !== myId || !awaitingSync) return;
            awaitingSync = false;
            clearTimeout(syncRetryTimer);
            roomData = [...payload.data];
            if (payload.xData) xMarkData = [...payload.xData];
            renderPlatforms();
            notifyOverwrites(before);
            break;
        case 'UPDATE':
            RJPQ.applyRemoteUpdate(state, payload.index, payload.value, payload.xValue);
            renderPlatforms();
            notifyOverwrites(before);
            break;
        case 'RESET':
            RJPQ.resetBoard(state);
            renderPlatforms();
            break;
    }
}

/* ---------- 送出節流 ---------- */

// 每秒 100 則的專案上限會把每位接收者都算進去（8 人房送 1 則 = 8 則），
// 所以限制每個連線的送出速度，避免一人連點拖垮全站。超過的訊息排隊依序送出，不丟棄。
const sendLimiter = RJPQ.createRateLimiter(
    { rate: RJPQ.LIMITS.sendRate, burst: RJPQ.LIMITS.sendBurst }, Date.now());
const sendQueue = [];
let sendTimer = null;

function clearSendQueue() {
    sendQueue.length = 0;
    clearTimeout(sendTimer);
    sendTimer = null;
}

/** 將本機產生的變更送給房間內其他人 */
function sendToRoom(payload) {
    if (!roomChannel || !roomReady) return;
    markActivity();
    // 重設會清空盤面，排在它前面還沒送出的單格更新不必再送
    if (payload.type === 'RESET') {
        for (let i = sendQueue.length - 1; i >= 0; i--) {
            if (sendQueue[i].type === 'UPDATE') sendQueue.splice(i, 1);
        }
    }
    sendQueue.push(payload);
    flushSendQueue();
}

function flushSendQueue() {
    if (sendTimer) return;
    while (sendQueue.length) {
        if (!roomChannel || !roomReady) {
            clearSendQueue();
            return;
        }
        const wait = sendLimiter.take(Date.now());
        if (wait > 0) {
            sendTimer = setTimeout(() => {
                sendTimer = null;
                flushSendQueue();
            }, wait);
            return;
        }
        roomChannel.send({ type: 'broadcast', event: 'msg', payload: sendQueue.shift() });
    }
}
