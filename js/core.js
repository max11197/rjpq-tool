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

    function isMemberId(v) {
        return typeof v === 'string' && v.length > 0 && v.length <= 64;
    }

    /** 驗證收到的同步訊息格式，不合法回傳 false */
    function isValidMessage(payload) {
        if (!payload || typeof payload !== 'object') return false;
        switch (payload.type) {
            case 'INIT':
                return isValidRoomData(payload.data) &&
                    (payload.xData === undefined || isValidXMarkData(payload.xData)) &&
                    (payload.to === undefined || isMemberId(payload.to));
            case 'SYNC_REQUEST':
                return isMemberId(payload.from) &&
                    (payload.all === undefined || typeof payload.all === 'boolean');
            case 'UPDATE':
                return isValidIndex(payload.index) &&
                    isIntInRange(payload.value, 0, EMPTY) &&
                    (payload.xValue === undefined || isIntInRange(payload.xValue, 0, X_MASK_MAX));
            case 'RESET':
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

    // --- 語音輸入（依序模式：只說 1~4，填入自己的下一個未知層） ---

    // 數字詞：只有 1~4 是合法答案；其他數字也收錄，是為了能明確回報「只接受 1～4」。
    // 這裡只放「真正的數字字」；同音字在 VOICE_SOUND_GROUPS，只在讀音比對（fuzzy）時使用。
    const VOICE_NUMBER_WORDS = {
        '零': 0, '〇': 0, 'zero': 0,
        '一': 1, '壹': 1, '幺': 1, '么': 1,
        '二': 2, '兩': 2, '两': 2, '貳': 2, '贰': 2,
        '三': 3, '參': 3, '参': 3, '叁': 3,
        '四': 4, '肆': 4,
        '五': 5, '六': 6, '七': 7, '八': 8, '九': 9,
        '十': 10, '拾': 10,
        'one': 1, 'two': 2, 'three': 3, 'four': 4,
        'five': 5, 'six': 6, 'seven': 7, 'eight': 8, 'nine': 9,
        'ten': 10
    };

    // 英文同音字（讀音比對時使用）
    const VOICE_SOUND_WORDS_EN = {
        'won': 1, 'to': 2, 'too': 2, 'tree': 3, 'for': 4, 'fore': 4
    };

    // 讀音像數字的常用字（讀音比對時使用），由 tools/gen_voice_sounds.py 產生，請勿手改。
    // 規則：Big5 常用字的主要讀音；yi→1、er→2、san/shan→3、si/shi 非二聲→4、wu→5、liu→6、qi→7、
    // ba→8、jiu→9、shi/si 二聲→10、ling→0（台灣口音 s/sh 不分，所以「士」「是」→ 4）。
    // <voice-sounds:begin>
    const VOICE_SOUND_GROUPS = {
        0: "令另伶泠昤玲苓凌羚翎聆蛉陵菱鈴綾領蔆鴒嶺齡櫺靈",
        1: "乙已弋刈以亦伊圯夷屹衣佚役抑沂矣迆邑依佾宜怡易咦咿奕姨帟弈疫羿迤倚栘浥益胰訑偯異痍移翌揖椅貽軼逸意溢睪義肄裔詣飴旖漪疑蜴億儀毅誼劓噫憶縊遺頤翳翼臆彝醫鎰繹藝蟻議譯囈懿驛",
        2: "儿而耳兒洱爾餌邇",
        3: "山汕刪杉姍疝芟柵珊舢衫扇訕閃陝傘散善跚煽潸擅膳糝縿繕羶贍鱔",
        4: "士尸巳氏世仕司史失市矢示寺式死似私豕事侍使兕始姒泗祀虱室屎屍思恃拭施是柿師舐匙耜豉逝斯絲視勢嗜嗣弒溼獅筮試詩軾飼飾誓嘶奭廝撕蝨適駟駛噬濕螫釋鷥",
        5: "兀勿午毋戊伍圬汙污吾吳巫武物侮屋唔悟捂烏務晤梧無嗚塢蜈寤舞誣誤嫵憮蕪鎢霧騖鵡鼯",
        6: "柳流琉留硫溜榴遛劉瘤瀏霤餾",
        7: "乞企圻岐杞汽迄其奇妻歧泣祁俟契柒砌祈祇氣耆訖豈起崎悽戚啟棄淇淒畦期棲棋欺琪琦萋祺旗漆綺齊慼槭器憩磧錡蹊臍騎麒鰭",
        8: "巴叭扒吧把拔爸芭疤捌笆耙跋靶罷霸壩灞",
        9: "久臼灸玖究咎疚糾柩赳韭酒救啾就廄揪舅鳩舊",
        10: "石食時塒實蝕識"
    };
    // <voice-sounds:end>

    const VOICE_SOUND_CHARS = {};
    for (const [value, chars] of Object.entries(VOICE_SOUND_GROUPS)) {
        for (const ch of chars) VOICE_SOUND_CHARS[ch] = Number(value);
    }

    // 可省略的修飾字，視為分隔符號（例如「三號」「第三」）
    const VOICE_FILLERS = ['平台', '第', '層', '层', '號', '号', '格'];

    /** 正規化：全形轉半形、轉小寫、標點與修飾字改為空白 */
    function normalizeVoiceText(text) {
        let s = String(text).normalize('NFKC').toLowerCase();
        for (const w of VOICE_FILLERS) s = s.split(w).join(' ');
        return s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    }

    /** 詞 → 數字，找不到回傳 null；fuzzy 時同音字也算 */
    function voiceWordNumber(word, fuzzy) {
        if (word in VOICE_NUMBER_WORDS) return VOICE_NUMBER_WORDS[word];
        if (!fuzzy) return null;
        if (word in VOICE_SOUND_WORDS_EN) return VOICE_SOUND_WORDS_EN[word];
        return word in VOICE_SOUND_CHARS ? VOICE_SOUND_CHARS[word] : null;
    }

    /** 斷詞成數字陣列；阿拉伯數字逐位切開（「23」→ 2, 3），遇到不認得的字回傳 { error } */
    function tokenizeVoiceNumbers(text, fuzzy) {
        const s = normalizeVoiceText(text);
        const numbers = [];
        let i = 0;
        while (i < s.length) {
            const ch = s[i];
            if (ch === ' ') { i++; continue; }
            if (/[0-9]/.test(ch)) {
                numbers.push(Number(ch));
                i++;
                continue;
            }
            const word = /[a-z]/.test(ch) ? s.slice(i).match(/^[a-z]+/)[0] : ch;
            const n = voiceWordNumber(word, fuzzy);
            if (n === null) return { error: `不認得「${word}」` };
            numbers.push(n);
            i += word.length;
        }
        return { numbers };
    }

    /**
     * 解析語音答案：只接受 1~4，可一次說多個（依序填入之後的未知層）。
     * 任何一個不是 1~4 就整句拒絕，避免誤標。
     * @param {{ fuzzy?: boolean }} options fuzzy：同音字也當成數字（讀音比對）
     * @returns {{ ok: true, platforms: number[] } | { ok: false, reason: string }}
     */
    function parseVoiceAnswers(transcript, { fuzzy = false } = {}) {
        const shown = String(transcript ?? '').trim();
        const fail = (why) => ({ ok: false, reason: `無法辨識：${shown || '（空白）'}${why ? `（${why}）` : ''}` });
        const { numbers, error } = tokenizeVoiceNumbers(shown, fuzzy);
        if (error) return fail(error);
        if (numbers.length === 0) return fail('');
        if (numbers.some(n => n < 1 || n > PLATFORMS)) return fail(`只接受 1～${PLATFORMS}`);
        return { ok: true, platforms: numbers };
    }

    /**
     * 喚醒詞：text 以 word 開頭（忽略大小寫、全半形、空白與標點）則回傳去掉喚醒詞後的文字，否則回傳 null。
     */
    function stripWakeWord(text, word) {
        const isSkippable = ch => !/[\p{L}\p{N}]/u.test(ch);
        const t = String(text ?? '').normalize('NFKC').toLowerCase();
        const w = [...String(word ?? '').normalize('NFKC').toLowerCase()].filter(ch => !isSkippable(ch));
        if (w.length === 0) return null;
        let i = 0;
        for (const ch of w) {
            while (i < t.length && isSkippable(t[i])) i++;
            if (t[i] !== ch) return null;
            i++;
        }
        return t.slice(i).replace(/^[^\p{L}\p{N}]+/u, '');
    }

    /**
     * 多段辨識結果的候選組合：segments[i] 為第 i 段的候選文字（依可信度排序），
     * 回傳依「名次總和」排序的完整句子，最多 limit 句。
     */
    function voiceCandidates(segments, limit = 30) {
        let combos = [{ parts: [], rank: 0 }];
        for (const alts of segments) {
            const list = (alts.length ? alts : ['']).slice(0, 5);
            const next = [];
            for (const c of combos) {
                list.forEach((alt, r) => next.push({ parts: [...c.parts, alt], rank: c.rank + r }));
            }
            next.sort((a, b) => a.rank - b.rank);
            combos = next.slice(0, limit);
        }
        const seen = new Set();
        const result = [];
        for (const c of combos) {
            const text = c.parts.map(t => String(t).trim()).filter(Boolean).join(' ');
            if (!seen.has(text)) { seen.add(text); result.push(text); }
        }
        return result;
    }

    /**
     * 從候選句子挑出答案：先用嚴格比對試過所有候選，都不行才用讀音比對。
     * 有喚醒詞時，沒以喚醒詞開頭的候選會被排除。
     * @returns {{ ok: boolean, platforms?: number[], reason?: string, text: string, fuzzy?: boolean, wakeMissing?: boolean }}
     *   text 為採用的原始候選句
     */
    function chooseVoiceAnswer(texts, { wakeWord = '' } = {}) {
        const items = texts
            .map(text => ({ text, answer: wakeWord ? stripWakeWord(text, wakeWord) : text }))
            .filter(item => item.answer !== null);
        if (items.length === 0) return { ok: false, wakeMissing: !!wakeWord, reason: '無法辨識：（空白）', text: texts[0] ?? '' };
        for (const fuzzy of [false, true]) {
            for (const item of items) {
                const result = parseVoiceAnswers(item.answer, { fuzzy });
                if (result.ok) return { ...result, text: item.text, fuzzy };
            }
        }
        return { ...parseVoiceAnswers(items[0].answer, { fuzzy: true }), text: items[0].text };
    }

    /**
     * 語音答案要填在哪一層：由第 1 層往上找 player 還沒有正解的層。
     * 該層若已推算出 player 的平台：答案相同 → 視為確認這層；不同 → 表示玩家跳過沒說，繼續往上找。
     * @returns {{ layer: number, confirmed: boolean } | null} 全部已知回傳 null
     */
    function findAnswerLayer(state, player, platform) {
        if (!isValidPlayer(player)) return null;
        const analysis = analyzeBoard(state);
        for (let layer = 1; layer <= LAYERS; layer++) {
            const row = LAYERS - layer;
            const base = row * PLATFORMS;
            if (state.roomData.slice(base, base + PLATFORMS).includes(player)) continue;
            const r = analysis.rows[row];
            if (r.inferred[player]) {
                if (r.cols[player] === platform - 1) return { layer, confirmed: true };
                continue;
            }
            return { layer, confirmed: false };
        }
        return null;
    }

    /**
     * 依序把語音答案寫入 player 的未知層（直接寫入、可覆蓋他人，不確認）。
     * @returns {{ results: { platform: number, layer: number|null, index: number, confirmed: boolean, overwrote: number|null }[],
     *             changed: number[] }} layer 為 null 表示已沒有未知層；changed 為有變動的格子
     */
    function applyVoiceAnswers(state, player, platforms) {
        const results = [];
        const changed = new Set();
        for (const platform of platforms) {
            const target = isIntInRange(platform, 1, PLATFORMS) ? findAnswerLayer(state, player, platform) : null;
            if (!target) {
                results.push({ platform, layer: null, index: -1, confirmed: false, overwrote: null });
                continue;
            }
            const index = cellIndex(target.layer, platform);
            const owner = state.roomData[index];
            const overwrote = owner !== EMPTY && owner !== player ? owner : null;
            state.roomData[index] = player;
            state.xMarkData[index] = 0;
            enforceOnePerRow(state, index, player);
            changed.add(index);
            results.push({ platform, layer: target.layer, index, confirmed: target.confirmed, overwrote });
        }
        return { results, changed: [...changed] };
    }

    // --- 房間成員（Presence） ---

    /**
     * 分析房間成員列表。members: [{ id, v, t, obs }]
     *   id = 成員代號、v = 密碼驗證碼、t = 進房時間 (ms)、obs = 是否觀察者
     * 回傳：
     *   self          : 列表中是否已有自己（沒有時其他欄位不可信）
     *   wrongPassword : 最早進房者的驗證碼與自己不同 → 自己密碼錯誤
     *   responderId   : 同密碼成員中最早進房者，負責回應新成員的同步請求
     *   players / observers : 同密碼的玩家數、觀察者數（含自己）
     *   total         : 大廳全部連線數（不分密碼，含自己）
     *   rank          : 自己在進房順序中的名次（0 起算），超過每房上限即視為房間已滿
     *   isRepresentative : 自己是大廳最早進房者，負責向全站統計回報本房人數
     */
    function analyzePresence(members, myId, myVerifier) {
        const list = (Array.isArray(members) ? members : [])
            .filter(m => m && isMemberId(m.id))
            .map(m => ({ id: m.id, v: m.v, obs: !!m.obs, t: Number.isFinite(m.t) ? m.t : Infinity }))
            .sort((a, b) => (a.t - b.t) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        const same = list.filter(m => m.v === myVerifier);
        if (!list.some(m => m.id === myId)) {
            return {
                self: false, wrongPassword: false, responderId: null, players: 0, observers: 0,
                total: list.length, rank: -1, isRepresentative: false
            };
        }
        const rank = list.findIndex(m => m.id === myId);
        return {
            self: true,
            wrongPassword: list[0].v !== myVerifier,
            responderId: same[0].id,
            players: same.filter(m => !m.obs).length,
            observers: same.filter(m => m.obs).length,
            total: list.length,
            rank,
            isRepresentative: rank === 0
        };
    }

    // --- 容量上限與節流 ---

    /**
     * 全站上限。Supabase 免費方案：同時連線 200、每秒 100 則（含每位接收者）、每月 200 萬則。
     * 上限刻意不設滿：全站 40 連線（公會 5 隊 × 8，約免費方案的 1/5），房間數 8 間；
     * 兩者都只擋開新房間，已存在的房間只受每房連線數限制。計算見 docs/capacity.md。
     */
    const LIMITS = {
        maxRooms: 8,               // 同時進行的房間數（以房號計）
        maxUsers: 40,              // 全站連線數，達到後不能再開新房間
        maxRoomMembers: 8,         // 每房連線數：玩家 + 觀察者，同一人電腦 + 手機算 2
        sendRate: 2,               // 每個連線每秒可送出的訊息數（持續）
        sendBurst: 6,              // 可瞬間送出的訊息數（語音一次報多層、連點）；8 人房 = 48 則，低於每秒 100
        idleMs: 30 * 60 * 1000     // 房內沒有任何操作或訊息多久後自動斷線，釋出名額
    };

    /**
     * 彙整全站統計。entries 為各房代表回報的 [{ r: 房間標記, n: 該房連線數 }]；
     * 代表交接期間同一房可能有兩筆，取較大者。
     * 回傳 { rooms, users, sizes: Map<房間標記, 連線數> }
     */
    function summarizeRooms(entries) {
        const sizes = new Map();
        for (const e of Array.isArray(entries) ? entries : []) {
            if (!e || typeof e.r !== 'string' || !e.r || e.r.length > 64) continue;
            const n = Number.isInteger(e.n) && e.n > 0 ? Math.min(e.n, 1000) : 1;
            sizes.set(e.r, Math.max(sizes.get(e.r) || 0, n));
        }
        let users = 0;
        for (const n of sizes.values()) users += n;
        return { rooms: sizes.size, users, sizes };
    }

    /** 全站是否已滿、不能再開新房間：回傳 'rooms' / 'users' / null */
    function serverFullReason(summary, limits = LIMITS) {
        if (!summary) return null;
        if (summary.rooms >= limits.maxRooms) return 'rooms';
        if (summary.users >= limits.maxUsers) return 'users';
        return null;
    }

    /** 全站已滿的提示文字；未滿回傳空字串 */
    function serverFullText(summary, limits = LIMITS) {
        switch (serverFullReason(summary, limits)) {
            case 'rooms': return `目前同時進行的房間已達上限（${summary.rooms} / ${limits.maxRooms} 間），暫時無法建立新房間，請稍後再試。`;
            case 'users': return `目前在線人數已達上限（${summary.users} / ${limits.maxUsers} 人），暫時無法建立新房間，請稍後再試。`;
            default: return '';
        }
    }

    /**
     * 進房前的全站檢查：已存在的房間一律放行（房內人數由大廳 Presence 的 rank 檢查），
     * 新房間要看房間數與全站連線數是否已達上限。讀不到統計時放行。
     * resumed：剛重新整理、沿用原本身分的人一律放行（獨自一人時房間會暫時從統計消失）。
     */
    function checkRoomAdmission(summary, roomTag, limits = LIMITS, { resumed = false } = {}) {
        if (!summary) return { ok: true, existing: false };
        if (summary.sizes.has(roomTag) || resumed) return { ok: true, existing: true };
        const reason = serverFullReason(summary, limits);
        if (reason) return { ok: false, existing: false, reason };
        return { ok: true, existing: false };
    }

    // --- 重新整理沿用身分 ---

    const RESUME_WINDOW_MS = 5 * 60 * 1000;

    /**
     * 重新整理時沿用原本的成員代號與進房時間，避免被算成新成員（多算 1 人、排到最後被當成超額）。
     * saved 為存在 sessionStorage 的 { code, v, id, t, at }：
     *   code = 房號、v = 密碼驗證碼、id = 成員代號、t = 進房時間、at = 最後一次在線時間
     * 同房號、同密碼，且最後在線不超過 windowMs 才沿用，回傳 { id, t }；否則 null。
     */
    function resumeSession(saved, { code, v, now, windowMs = RESUME_WINDOW_MS }) {
        if (!saved || typeof saved !== 'object') return null;
        if (saved.code !== code || saved.v !== v) return null;
        if (!isMemberId(saved.id) || !Number.isFinite(saved.t) || !Number.isFinite(saved.at)) return null;
        if (saved.t > saved.at || saved.at > now || now - saved.at > windowMs) return null;
        return { id: saved.id, t: saved.t };
    }

    /**
     * Token bucket 節流器。take(now) 可送出時回傳 0 並扣一個額度，否則回傳還要等幾 ms。
     * now 由呼叫端傳入（毫秒），方便測試。
     */
    function createRateLimiter({ rate, burst }, now = 0) {
        let tokens = burst;
        let last = now;
        return {
            take(t) {
                tokens = Math.min(burst, tokens + Math.max(0, t - last) * rate / 1000);
                last = Math.max(last, t);
                if (tokens >= 1) {
                    tokens -= 1;
                    return 0;
                }
                return Math.max(1, Math.ceil((1 - tokens) * 1000 / rate));
            }
        };
    }

    // --- 房號 ---

    /** 只保留英數字與 -，並轉為大寫（房號不分大小寫） */
    function filterRoomCode(code) {
        return String(code).replace(/[^A-Za-z0-9\-]/g, "").toUpperCase();
    }

    // 短房號字元：排除易混淆的 0/O、1/I/L
    const ROOM_CODE_CHARS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
    const ROOM_CODE_LENGTH = 6;

    /**
     * 產生隨機短房號（例如 K7P3QX）。
     * randomBytes(n) 回傳 n 個 0~255 的亂數，預設用 crypto.getRandomValues；
     * 以拒絕取樣避免取餘數造成的分布不均。
     */
    function generateRoomCode(randomBytes) {
        const getBytes = randomBytes || (n => globalThis.crypto.getRandomValues(new Uint8Array(n)));
        const n = ROOM_CODE_CHARS.length;
        const limit = 256 - (256 % n);
        let code = "";
        while (code.length < ROOM_CODE_LENGTH) {
            for (const b of getBytes(ROOM_CODE_LENGTH)) {
                if (b < limit && code.length < ROOM_CODE_LENGTH) code += ROOM_CODE_CHARS[b % n];
            }
        }
        return code;
    }

    return {
        LAYERS, PLATFORMS, PLAYERS, CELLS, EMPTY, X_MASK_MAX,
        cellIndex, cellPosition,
        createBoard, resetBoard,
        isValidIndex, isValidPlayer, isValidRoomData, isValidXMarkData, isValidMessage,
        playerBit, playersInMask, describeCell,
        enforceOnePerRow, overwriteWarning, toggleCell, applyRemoteUpdate,
        getPlayerPath, formatPath,
        analyzeRow, analyzeBoard, getPlayerRoute, routeProgress, findOverwrites,
        shortcutLayer, shortcutIndex,
        parseVoiceAnswers, stripWakeWord, voiceCandidates, chooseVoiceAnswer, findAnswerLayer, applyVoiceAnswers,
        analyzePresence,
        LIMITS, summarizeRooms, serverFullReason, serverFullText, checkRoomAdmission, createRateLimiter,
        RESUME_WINDOW_MS, resumeSession,
        filterRoomCode, generateRoomCode, ROOM_CODE_CHARS, ROOM_CODE_LENGTH
    };
});
