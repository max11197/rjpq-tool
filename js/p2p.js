let peer = null;
let connections = []; // 作為 Host 時維護所有連線
let hostConn = null;  // 作為 Client 時維護與 Host 的連線
let isIntentionalDisconnect = false;

const PEER_PREFIX = "rjpq-room-v1-";
// 注意：roomCode 來自 main.js

function initP2P() {
    updateStatus("connecting", "嘗試建立通訊管道...");

    peer = new Peer();

    peer.on('open', (id) => {
        console.log('我的 Peer ID:', id);
        tryToBeHost();
    });

    peer.on('error', (err) => {
        console.error('Peer 錯誤:', err.type);
        if (err.type === 'peer-unavailable') {
            updateStatus("offline", "找不到該房號的主持人...");
        }
    });
}

function tryToBeHost() {
    const hostPeerId = PEER_PREFIX + roomCode;
    const conn = peer.connect(hostPeerId, {
        metadata: {
            isObserver: isObserver,
            password: roomPwd
        }
    });

    let connectionTimeout = setTimeout(() => {
        if (!isHost && !hostConn) {
            console.log("未偵測到 Host，嘗試接管房間...");
            conn.close();
            setupAsHost(hostPeerId);
        }
    }, 2000);

    conn.on('open', () => {
        clearTimeout(connectionTimeout);
        console.log("連線到現有 Host 成功！");
        hostConn = conn;
        setupAsClient(conn);
    });
}

function setupAsHost(hostPeerId) {
    if (peer) peer.destroy();

    peer = new Peer(hostPeerId);

    peer.on('open', (id) => {
        isHost = true;
        updateStatus("online", "已成為房主 (等待參與者)");
        renderPlatforms();
    });

    peer.on('connection', (conn) => {
        const connPwd = (conn.metadata && conn.metadata.password) || "";
        const expectedPwd = roomPwd || "";
        if (connPwd !== expectedPwd) {
            console.log("連線被拒絕: 密碼錯誤");
            conn.on('open', () => {
                conn.send({ type: 'WRONG_PWD' });
                setTimeout(() => conn.close(), 500);
            });
            return;
        }

        const isConnObserver = conn.metadata && conn.metadata.isObserver;

        console.log(`新參加者加入: ${conn.peer} (觀察者: ${!!isConnObserver})`);
        connections.push(conn);
        updatePeerCount();

        conn.on('open', () => {
            conn.send({ type: 'INIT', data: roomData, xData: xMarkData });
        });

        conn.on('data', (data) => handleData(data, conn));

        conn.on('close', () => {
            connections = connections.filter(c => c !== conn);
            updatePeerCount();
        });
    });

    peer.on('error', (err) => {
        if (err.type === 'unavailable-id') {
            location.reload();
        }
    });
}

function setupAsClient(conn) {
    isHost = false;
    updateStatus("online", "已成功連接到房間");

    conn.on('data', (data) => handleData(data));

    conn.on('close', () => {
        // 密碼錯誤等主動斷線不 reload
        if (!isIntentionalDisconnect) {
            updateStatus("offline", "與連線中心斷開，請重新整理");
            location.reload();
        }
    });
}

function handleData(payload, fromConn = null) {
    if (!RJPQ.isValidMessage(payload)) return;
    const state = { roomData, xMarkData };
    const before = [...roomData];

    switch (payload.type) {
        case 'INIT':
        case 'FULL_SYNC':
            roomData = [...payload.data];
            if (payload.xData) xMarkData = [...payload.xData];
            renderPlatforms();
            if (payload.type === 'FULL_SYNC') notifyOverwrites(before);
            if (payload.type === 'FULL_SYNC' && isHost) {
                broadcast({ type: 'FULL_SYNC', data: roomData, xData: xMarkData }, fromConn);
            }
            break;
        case 'UPDATE':
            RJPQ.applyRemoteUpdate(state, payload.index, payload.value, payload.xValue);
            renderPlatforms();
            notifyOverwrites(before);
            if (isHost) {
                broadcast({ type: 'UPDATE', index: payload.index, value: payload.value, xValue: payload.xValue }, fromConn);
            }
            break;
        case 'RESET':
            RJPQ.resetBoard(state);
            renderPlatforms();
            if (isHost) broadcast({ type: 'RESET' }, fromConn);
            break;
        case 'WRONG_PWD':
            isIntentionalDisconnect = true;
            updateStatus("offline", "❌ 密碼錯誤，拒絕連線");
            alert("房間密碼錯誤！");
            window.location.href = "?";
            if (hostConn) hostConn.close();
            break;
    }
}

function broadcast(msg, excludeConn = null) {
    connections.forEach(conn => {
        if (conn !== excludeConn && conn.open) {
            conn.send(msg);
        }
    });
}

/** 將本機產生的變更送給房間內其他人（Host 廣播、Client 送往 Host） */
function sendToRoom(payload) {
    if (isHost) {
        broadcast(payload);
    } else if (hostConn && hostConn.open) {
        hostConn.send(payload);
    }
}

/** 送出本機整份盤面 */
function sendFullSync() {
    sendToRoom({ type: 'FULL_SYNC', data: roomData, xData: xMarkData });
}
