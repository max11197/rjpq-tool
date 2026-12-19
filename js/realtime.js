/* =========================================================
   Supabase Realtime 連線
   - 房間頻道 (Broadcast)：名稱由「房號 + 密碼」雜湊而成，傳遞盤面變更
   - 大廳頻道 (Presence)：名稱只用房號，用來顯示在線人數、檢查密碼
   沒有 Host：新成員進房時廣播 SYNC_REQUEST，由最早進房者回傳 INIT。
   ========================================================= */

// Supabase 專案設定（publishable key 本來就是公開金鑰，可以放在前端）
const SUPABASE_URL = "https://wfqwafxslurqddyascfi.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_rqQSo2kY0ZHO030QcatW4g_u6ckiLwo";

const TOPIC_PREFIX = "rjpq-v1-";
const SYNC_RETRY_MS = 2000;
// Presence 列表會陸續補齊（可能先只看到自己），進房後這段時間內持續檢查密碼
const PASSWORD_CHECK_MS = 3000;

const myId = crypto.randomUUID();
const joinedAt = Date.now();
let sbClient = null;
let lobbyChannel = null;
let roomChannel = null;
let myVerifier = "";
let roomReady = false;
let awaitingSync = false;
let syncRetryTimer = null;
let passwordCheckDeadline = 0;

async function sha256Hex(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function initRealtime() {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
        updateStatus("offline", "尚未設定 Supabase 連線資訊");
        return;
    }
    updateStatus("connecting", "正在連線...");

    sbClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        realtime: { params: { eventsPerSecond: 20 } }
    });

    const pwd = roomPwd || "";
    const roomKey = (await sha256Hex(`room\n${roomCode}\n${pwd}`)).slice(0, 32);
    myVerifier = (await sha256Hex(`verify\n${roomCode}\n${pwd}`)).slice(0, 16);

    lobbyChannel = sbClient.channel(`${TOPIC_PREFIX}lobby-${roomCode}`, {
        config: { presence: { key: myId } }
    });
    lobbyChannel.on('presence', { event: 'sync' }, onPresenceSync);
    lobbyChannel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
            if (!passwordCheckDeadline) passwordCheckDeadline = Date.now() + PASSWORD_CHECK_MS;
            lobbyChannel.track({ v: myVerifier, t: joinedAt, obs: isObserver });
        }
    });

    roomChannel = sbClient.channel(`${TOPIC_PREFIX}room-${roomKey}`, {
        config: { broadcast: { self: false } }
    });
    roomChannel.on('broadcast', { event: 'msg' }, ({ payload }) => handleData(payload));
    roomChannel.subscribe((status) => {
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
    if (info.wrongPassword && Date.now() < passwordCheckDeadline) {
        onWrongPassword();
        return;
    }
    updatePeerCount(info);
}

function onWrongPassword() {
    updateStatus("offline", "❌ 密碼錯誤，拒絕連線");
    if (sbClient) sbClient.removeAllChannels();
    alert("房間密碼錯誤！");
    window.location.href = "?";
}

/**
 * 向房內要盤面。先只請最早進房者回應；SYNC_RETRY_MS 內沒收到就改請所有人回應
 * （例如自己剛好是最早進房者、斷線重連的情況）。
 */
function requestSync(all) {
    awaitingSync = true;
    clearTimeout(syncRetryTimer);
    sendToRoom({ type: 'SYNC_REQUEST', from: myId, all });
    syncRetryTimer = all ? null : setTimeout(() => {
        if (awaitingSync) requestSync(true);
    }, SYNC_RETRY_MS);
}

function handleData(payload) {
    if (!RJPQ.isValidMessage(payload)) return;
    const state = { roomData, xMarkData };
    const before = [...roomData];

    switch (payload.type) {
        case 'SYNC_REQUEST':
            if (payload.from === myId) return;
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

/** 將本機產生的變更送給房間內其他人 */
function sendToRoom(payload) {
    if (!roomChannel || !roomReady) return;
    roomChannel.send({ type: 'broadcast', event: 'msg', payload });
}
