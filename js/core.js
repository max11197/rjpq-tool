/**
 * RJPQ 核心邏輯（純函式，不依賴 DOM / 網路）
 *
 * 瀏覽器：以全域 `RJPQ` 使用；Node（單元測試）：require('./js/core.js')。
 *
 * 盤面狀態 state = { roomData, xMarkData }
 *   roomData[i]  : 0~3 = 玩家 P1~P4 的正解，4 (EMPTY) = 無
 *   xMarkData[i] : X 標記位元遮罩，bit0=P1 … bit3=P4
 * 索引 index = row * 4 + col，row 0 為第 10 層、row 9 為第 1 層。
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    } else {
        root.RJPQ = api;
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const LAYERS = 10;
    const PLATFORMS = 4;
    const PLAYERS = 4;
    const CELLS = LAYERS * PLATFORMS;
    const EMPTY = 4;
    const X_MASK_MAX = (1 << PLAYERS) - 1;

    // --- 座標轉換 ---

    /** 第 layer 層 (1~10)、第 platform 個平台 (1~4) → 索引；超出範圍回傳 -1 */
    function cellIndex(layer, platform) {
        if (!Number.isInteger(layer) || layer < 1 || layer > LAYERS) return -1;
        if (!Number.isInteger(platform) || platform < 1 || platform > PLATFORMS) return -1;
        return (LAYERS - layer) * PLATFORMS + (platform - 1);
    }

    /** 索引 → { layer, platform, row, col } */
    function cellPosition(index) {
        const row = Math.floor(index / PLATFORMS);
        const col = index % PLATFORMS;
        return { row, col, layer: LAYERS - row, platform: col + 1 };
    }

    // --- 盤面建立與驗證 ---

    function createBoard() {
        return {
            roomData: new Array(CELLS).fill(EMPTY),
            xMarkData: new Array(CELLS).fill(0)
        };
    }

    function resetBoard(state) {
        state.roomData.fill(EMPTY);
        state.xMarkData.fill(0);
    }

    function isIntInRange(v, min, max) {
        return Number.isInteger(v) && v >= min && v <= max;
    }

    function isValidIndex(index) {
        return isIntInRange(index, 0, CELLS - 1);
    }

    function isValidPlayer(player) {
        return isIntInRange(player, 0, PLAYERS - 1);
    }

    function isValidRoomData(arr) {
        return Array.isArray(arr) && arr.length === CELLS && arr.every(v => isIntInRange(v, 0, EMPTY));
    }

    function isValidXMarkData(arr) {
        return Array.isArray(arr) && arr.length === CELLS && arr.every(v => isIntInRange(v, 0, X_MASK_MAX));
    }

    /** 驗證 P2P 收到的訊息格式，不合法回傳 false */
    function isValidMessage(payload) {
        if (!payload || typeof payload !== 'object') return false;
        switch (payload.type) {
            case 'INIT':
            case 'FULL_SYNC':
                return isValidRoomData(payload.data) &&
                    (payload.xData === undefined || isValidXMarkData(payload.xData));
            case 'UPDATE':
                return isValidIndex(payload.index) &&
                    isIntInRange(payload.value, 0, EMPTY) &&
                    (payload.xValue === undefined || isIntInRange(payload.xValue, 0, X_MASK_MAX));
            case 'RESET':
            case 'WRONG_PWD':
                return true;
            default:
                return false;
        }
    }

    // --- X 標記位元 ---

    function playerBit(player) {
        return 1 << player;
    }

    /** X 遮罩 → 玩家編號陣列，例如 0b0101 → [0, 2] */
    function playersInMask(mask) {
        const players = [];
        for (let p = 0; p < PLAYERS; p++) {
            if (mask & playerBit(p)) players.push(p);
        }
        return players;
    }

    /** 描述單格要如何顯示：owner 為正解玩家 (無則 null)，xPlayers 為打 X 的玩家 */
    function describeCell(state, index) {
        const value = state.roomData[index];
        return {
            owner: value === EMPTY ? null : value,
            xPlayers: value === EMPTY ? playersInMask(state.xMarkData[index] || 0) : []
        };
    }

    // --- 盤面操作 ---

    /** 同一層同一玩家只能有一個正解：清除 index 所在層中其他屬於 player 的格子 */
    function enforceOnePerRow(state, index, player) {
        if (!isValidPlayer(player)) return;
        const rowStart = Math.floor(index / PLATFORMS) * PLATFORMS;
        for (let i = rowStart; i < rowStart + PLATFORMS; i++) {
            if (i !== index && state.roomData[i] === player) {
                state.roomData[i] = EMPTY;
            }
        }
    }

    /**
     * 使用者點擊某格前是否需要覆蓋確認；需要則回傳提示文字，否則回傳 null。
     */
    function overwriteWarning(state, index, player, isX) {
        const owner = state.roomData[index];
        if (isX) {
            const hasMark = (state.xMarkData[index] & playerBit(player)) !== 0;
            if (!hasMark && owner !== EMPTY) return "此平台已經有一般模式的正解標記，確定要用X標記覆蓋嗎？";
            return null;
        }
        if (owner !== EMPTY && owner !== player) return "確定要覆蓋其他玩家的位置嗎？";
        return null;
    }

    /**
     * 切換某格的標記（點擊行為）。
     * - X 模式：切換該玩家的 X；新增 X 時會清除該格的正解
     * - 一般模式：已是自己的正解則取消，否則設為自己的正解並清除該格 X、同層自己的其他正解
     */
    function toggleCell(state, index, player, isX) {
        if (isX) {
            const bit = playerBit(player);
            if (state.xMarkData[index] & bit) {
                state.xMarkData[index] &= ~bit;
            } else {
                state.roomData[index] = EMPTY;
                state.xMarkData[index] |= bit;
            }
            return;
        }
        if (state.roomData[index] === player) {
            state.roomData[index] = EMPTY;
        } else {
            state.roomData[index] = player;
            state.xMarkData[index] = 0;
            enforceOnePerRow(state, index, player);
        }
    }

    /** 套用遠端單格更新 */
    function applyRemoteUpdate(state, index, value, xValue) {
        state.roomData[index] = value;
        if (xValue !== undefined) state.xMarkData[index] = xValue;
        enforceOnePerRow(state, index, value);
    }

    /**
     * 以路線字串整條覆寫某玩家的標記，字串第 1 位為第 1 層，例如 "4221".
     * 會先清除該玩家原有的所有（正解或 X）標記，不覆蓋其他玩家的正解。
     * 回傳盤面是否有變動。
     */
    function applyPath(state, player, pathStr, isX) {
        if (!isValidPlayer(player) || !/^[1-4]{1,10}$/.test(pathStr)) return false;

        let changed = false;
        const bit = playerBit(player);

        for (let i = 0; i < CELLS; i++) {
            if (isX && (state.xMarkData[i] & bit)) {
                state.xMarkData[i] &= ~bit;
                changed = true;
            } else if (!isX && state.roomData[i] === player) {
                state.roomData[i] = EMPTY;
                changed = true;
            }
        }

        for (let k = 0; k < pathStr.length; k++) {
            const index = cellIndex(k + 1, Number(pathStr[k]));
            if (state.roomData[index] !== EMPTY) continue;
            if (isX) {
                state.xMarkData[index] |= bit;
            } else {
                state.roomData[index] = player;
                state.xMarkData[index] = 0;
            }
            changed = true;
        }
        return changed;
    }

    // --- 路線顯示 ---

    /** 取得玩家每層的正解平台：陣列索引 0 為第 1 層，未知為 null */
    function getPlayerPath(roomData, player) {
        const path = new Array(LAYERS).fill(null);
        if (!isValidPlayer(player)) return path;
        for (let i = 0; i < CELLS; i++) {
            if (roomData[i] === player) {
                const { layer, platform } = cellPosition(i);
                path[layer - 1] = platform;
            }
        }
        return path;
    }

    /** [4,2,2,null,...] → "422?? ?????" */
    function formatPath(path) {
        const s = path.map(p => (p === null ? '?' : String(p))).join('');
        return s.slice(0, 5) + ' ' + s.slice(5);
    }

    // --- 推算（每層 4 位玩家的正解恰為 1~4 平台的一個排列） ---

    /** 0..n-1 的所有排列 */
    function permutations(n) {
        if (n === 0) return [[]];
        const result = [];
        for (const rest of permutations(n - 1)) {
            for (let pos = 0; pos <= rest.length; pos++) {
                result.push([...rest.slice(0, pos), n - 1, ...rest.slice(pos)]);
            }
        }
        return result;
    }

    // ALL_ASSIGNMENTS[k][player] = 該玩家所在的平台欄位 (0~3)
    const ALL_ASSIGNMENTS = permutations(PLATFORMS);

    /**
     * 分析單層：列舉所有與現有正解/X 標記相容的分配方式。
     * @returns {{
     *   cols: (number|null)[],   // 各玩家的平台欄位（已確認或可推得），未知為 null
     *   inferred: boolean[],     // 各玩家的欄位是否為推算而來
     *   complete: boolean,       // 4 位玩家皆已知
     *   conflict: boolean,       // 沒有任何相容分配
     *   reason: string|null      // 矛盾原因
     * }}
     */
    function analyzeRow(state, row) {
        const base = row * PLATFORMS;
        const owners = [];
        const xMasks = [];
        const knownCol = new Array(PLAYERS).fill(null);
        for (let col = 0; col < PLATFORMS; col++) {
            const v = state.roomData[base + col];
            owners.push(v === EMPTY ? null : v);
            // 有正解的格子不看 X（顯示上也是如此）
            xMasks.push(v === EMPTY ? (state.xMarkData[base + col] || 0) : 0);
            if (v !== EMPTY) knownCol[v] = col;
        }

        const consistent = ALL_ASSIGNMENTS.filter(assign => assign.every((col, player) => {
            if (knownCol[player] !== null) return col === knownCol[player];
            return owners[col] === null && !(xMasks[col] & playerBit(player));
        }));

        const cols = [...knownCol];
        const inferred = new Array(PLAYERS).fill(false);

        if (consistent.length === 0) {
            return { cols, inferred, complete: false, conflict: true, reason: rowConflictReason(knownCol, owners, xMasks) };
        }

        for (let player = 0; player < PLAYERS; player++) {
            if (knownCol[player] !== null) continue;
            const options = new Set(consistent.map(assign => assign[player]));
            if (options.size === 1) {
                cols[player] = consistent[0][player];
                inferred[player] = true;
            }
        }

        return { cols, inferred, complete: cols.every(c => c !== null), conflict: false, reason: null };
    }

    function rowConflictReason(knownCol, owners, xMasks) {
        for (let player = 0; player < PLAYERS; player++) {
            if (knownCol[player] !== null) continue;
            const hasOption = owners.some((owner, col) => owner === null && !(xMasks[col] & playerBit(player)));
            if (!hasOption) return `P${player + 1} 在此層已沒有可走的平台，請檢查 X 標記`;
        }
        return "此層的 X 標記互相矛盾，請檢查";
    }

    /**
     * 分析整個盤面。
     * @returns {{ rows: ReturnType<typeof analyzeRow>[], inferred: (number|null)[] }}
     *   rows 依 row 排列（row 0 = 第 10 層）；inferred[index] = 推算出屬於哪位玩家（僅限空格）
     */
    function analyzeBoard(state) {
        const rows = [];
        const inferred = new Array(CELLS).fill(null);
        for (let row = 0; row < LAYERS; row++) {
            const result = analyzeRow(state, row);
            result.inferred.forEach((isInferred, player) => {
                if (isInferred) inferred[row * PLATFORMS + result.cols[player]] = player;
            });
            rows.push(result);
        }
        return { rows, inferred };
    }

    /**
     * 玩家完整路線（含推算）：陣列索引 0 為第 1 層，
     * 每項為 { platform, inferred } 或 null（未知）
     */
    function getPlayerRoute(analysis, player) {
        const route = new Array(LAYERS).fill(null);
        if (!isValidPlayer(player)) return route;
        analysis.rows.forEach((r, row) => {
            if (r.cols[player] !== null) {
                route[LAYERS - 1 - row] = { platform: r.cols[player] + 1, inferred: r.inferred[player] };
            }
        });
        return route;
    }

    /** 路線進度：known 為已知層數，nextLayer 為由下往上第一個未知層（全知則 null） */
    function routeProgress(route) {
        const firstUnknown = route.findIndex(step => step === null);
        return {
            known: route.filter(step => step !== null).length,
            nextLayer: firstUnknown === -1 ? null : firstUnknown + 1
        };
    }

    /**
     * 比較更新前後，找出 player 的正解被其他玩家覆蓋的位置。
     * @returns {{ layer: number, platform: number, by: number }[]}
     */
    function findOverwrites(beforeRoomData, afterRoomData, player) {
        const result = [];
        if (!isValidPlayer(player)) return result;
        for (let i = 0; i < CELLS; i++) {
            const after = afterRoomData[i];
            if (beforeRoomData[i] === player && after !== player && after !== EMPTY) {
                const { layer, platform } = cellPosition(i);
                result.push({ layer, platform, by: after });
            }
        }
        return result;
    }

    // --- 快捷鍵 ---

    /** 快捷鍵第一位數字 → 層數（0 代表第 10 層） */
    function shortcutLayer(digit) {
        return digit === 0 ? LAYERS : digit;
    }

    /** 快捷鍵兩位數字 → 索引；平台不在 1~4 時回傳 -1 */
    function shortcutIndex(layerDigit, platformDigit) {
        return cellIndex(shortcutLayer(layerDigit), platformDigit);
    }

    // --- 房號 ---

    /** 只保留英數字與 - */
    function filterRoomCode(code) {
        return String(code).replace(/[^A-Za-z0-9\-]/g, "");
    }

    return {
        LAYERS, PLATFORMS, PLAYERS, CELLS, EMPTY, X_MASK_MAX,
        cellIndex, cellPosition,
        createBoard, resetBoard,
        isValidIndex, isValidPlayer, isValidRoomData, isValidXMarkData, isValidMessage,
        playerBit, playersInMask, describeCell,
        enforceOnePerRow, overwriteWarning, toggleCell, applyRemoteUpdate, applyPath,
        getPlayerPath, formatPath,
        analyzeRow, analyzeBoard, getPlayerRoute, routeProgress, findOverwrites,
        shortcutLayer, shortcutIndex,
        filterRoomCode
    };
});
