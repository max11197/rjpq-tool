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

    // --- 語音指令 ---

    // 數字詞（不做「十一 = 11」的十進位換算：「十」就是 10 這個 token）。
    // 「零」放在層數位置代表第 10 層（同快捷鍵的 0）。
    // 實測：Chrome 中文辨識會把「一一」與「十一」都轉成「11」，「十四」→「14」、「二十一」→「21」，
    // 因此第 10 層只能用「零一」「十層一」"ten one" 這類不會被轉成兩位數的說法。
    // 這裡只放「真正的數字字」；同音字放在 VOICE_SOUND_GROUPS，只在讀音比對（fuzzy）時使用。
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

    // 動作詞（只放正式說法；同音字在 VOICE_SOUND_GROUPS）
    const VOICE_ACTION_WORDS = {
        '叉': 'x', 'x': 'x', 'ex': 'x', 'cross': 'x',
        '消': 'clear', '取消': 'clear', '清除': 'clear',
        'clear': 'clear', 'cancel': 'clear', 'delete': 'clear'
    };

    // 英文同音字（讀音比對時使用）
    const VOICE_SOUND_WORDS_EN = {
        'won': 1, 'to': 2, 'too': 2, 'tree': 3, 'for': 4, 'fore': 4
    };

    // 讀音像數字或動作的常用字（讀音比對時使用），由 tools/gen_voice_sounds.py 產生，請勿手改。
    // 規則：Big5 常用字的主要讀音；yi→1、er→2、san/shan→3、si/shi 非二聲→4、wu→5、liu→6、qi→7、
    // ba→8、jiu→9、shi/si 二聲→10、ling→0、cha→X、xiao→清除（台灣口音 s/sh 不分，所以「巴士」→ 八四）。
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
        10: "石食時塒實蝕識",
        'x': "岔查差茶插搽詫察",
        'clear': "小孝肖哮宵效校笑崤梟淆逍傚硝詨嘐嘯銷霄曉蕭篠簫瀟囂驍"
    };
    // <voice-sounds:end>

    const VOICE_SOUND_CHARS = {};
    for (const [value, chars] of Object.entries(VOICE_SOUND_GROUPS)) {
        const v = /^\d+$/.test(value) ? Number(value) : value;
        for (const ch of chars) VOICE_SOUND_CHARS[ch] = v;
    }

    // 可省略的修飾字，視為分隔符號（長的放前面）
    const VOICE_FILLERS = ['平台', '第', '層', '层', '號', '号', '格'];

    // 中文多字詞（需優先於單字比對），由長到短
    const VOICE_CJK_PHRASES = Object.keys({ ...VOICE_NUMBER_WORDS, ...VOICE_ACTION_WORDS })
        .filter(w => !/^[a-z]+$/.test(w))
        .sort((a, b) => b.length - a.length);

    /** 正規化：全形轉半形、轉小寫、標點與修飾字改為空白 */
    function normalizeVoiceText(text) {
        let s = String(text).normalize('NFKC').toLowerCase();
        for (const w of VOICE_FILLERS) s = s.split(w).join(' ');
        return s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    }

    /** 阿拉伯數字字串切成數字 token：「10」後接 1~4 或結尾視為 10，其餘逐位切開 */
    function splitDigitRun(run) {
        const nums = [];
        for (let i = 0; i < run.length; i++) {
            const next = run[i + 2];
            if (run[i] === '1' && run[i + 1] === '0' && (next === undefined || /[1-4]/.test(next))) {
                nums.push(10);
                i++;
            } else {
                nums.push(Number(run[i]));
            }
        }
        return nums;
    }

    /** 詞 → token（數字或動作），找不到回傳 null */
    function wordToken(word, fuzzy) {
        if (word in VOICE_NUMBER_WORDS) return { type: 'num', value: VOICE_NUMBER_WORDS[word] };
        if (word in VOICE_ACTION_WORDS) return { type: 'act', value: VOICE_ACTION_WORDS[word] };
        if (!fuzzy) return null;
        const v = word in VOICE_SOUND_WORDS_EN ? VOICE_SOUND_WORDS_EN[word] : VOICE_SOUND_CHARS[word];
        if (v === undefined) return null;
        return typeof v === 'number' ? { type: 'num', value: v } : { type: 'act', value: v };
    }

    /** 斷詞：回傳 token 陣列，遇到無法辨識的字回傳 { error }；fuzzy 時同音字也算 */
    function tokenizeVoice(text, fuzzy) {
        const s = normalizeVoiceText(text);
        const tokens = [];
        let i = 0;
        while (i < s.length) {
            const ch = s[i];
            if (ch === ' ') { i++; continue; }

            if (/[0-9]/.test(ch)) {
                const run = s.slice(i).match(/^[0-9]+/)[0];
                for (const n of splitDigitRun(run)) tokens.push({ type: 'num', value: n });
                i += run.length;
                continue;
            }

            if (/[a-z]/.test(ch)) {
                const word = s.slice(i).match(/^[a-z]+/)[0];
                const tok = wordToken(word, fuzzy);
                if (!tok) return { error: `不認得「${word}」` };
                tokens.push(tok);
                i += word.length;
                continue;
            }

            const phrase = VOICE_CJK_PHRASES.find(w => s.startsWith(w, i)) || ch;
            const tok = wordToken(phrase, fuzzy);
            if (!tok) return { error: `不認得「${ch}」` };
            tokens.push(tok);
            i += phrase.length;
        }
        return { tokens };
    }

    /**
     * 解析語音指令：「層數 平台 [動作]」可重複，例如「一一 二三 叉 三四」。
     * 任何一處不合法就整句拒絕，避免誤標。
     * @param {{ fuzzy?: boolean }} options fuzzy：同音字也當成數字／動作（讀音比對）
     * @returns {{ ok: true, commands: { layer: number, platform: number, action: 'o'|'x'|'clear' }[] }
     *         | { ok: false, reason: string }}
     */
    function parseVoiceCommand(transcript, { fuzzy = false } = {}) {
        const shown = String(transcript ?? '').trim();
        const fail = (why) => ({ ok: false, reason: `無法辨識：${shown || '（空白）'}${why ? `（${why}）` : ''}` });

        const { tokens, error } = tokenizeVoice(shown, fuzzy);
        if (error) return fail(error);
        if (tokens.length === 0) return fail('');

        const commands = [];
        let k = 0;
        while (k < tokens.length) {
            const layerTok = tokens[k];
            const platformTok = tokens[k + 1];
            if (layerTok.type !== 'num') return fail('動作前面要先說層數與平台');
            const layer = layerTok.value === 0 ? LAYERS : layerTok.value;
            if (layer < 1 || layer > LAYERS) return fail(`層數必須是 1～${LAYERS}`);
            if (!platformTok) return fail('缺少平台');
            if (platformTok.type !== 'num') return fail('動作前面要先說層數與平台');
            if (platformTok.value < 1 || platformTok.value > PLATFORMS) return fail(`平台必須是 1～${PLATFORMS}`);
            k += 2;

            let action = 'o';
            if (tokens[k] && tokens[k].type === 'act') {
                action = tokens[k].value;
                k++;
            }
            commands.push({ layer, platform: platformTok.value, action });
        }
        return { ok: true, commands };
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
     * 從候選句子挑出要執行的指令：先用嚴格比對試過所有候選，都不行才用讀音比對。
     * 有喚醒詞時，沒以喚醒詞開頭的候選會被排除。
     * @returns {{ ok: boolean, commands?: any[], reason?: string, text: string, fuzzy?: boolean, wakeMissing?: boolean }}
     *   text 為採用的原始候選句
     */
    function chooseVoiceCommand(texts, { wakeWord = '' } = {}) {
        const items = texts
            .map(text => ({ text, command: wakeWord ? stripWakeWord(text, wakeWord) : text }))
            .filter(item => item.command !== null);
        if (items.length === 0) return { ok: false, wakeMissing: !!wakeWord, reason: '無法辨識：（空白）', text: texts[0] ?? '' };
        for (const fuzzy of [false, true]) {
            for (const item of items) {
                const result = parseVoiceCommand(item.command, { fuzzy });
                if (result.ok) return { ...result, text: item.text, fuzzy };
            }
        }
        return { ...parseVoiceCommand(items[0].command, { fuzzy: true }), text: items[0].text };
    }

    /**
     * 語音專用的直接寫入（不確認、結果與執行次數無關）。
     * - 'o'    ：設為 player 的正解，清除該格所有 X，並維持同層唯一（可覆蓋他人）
     * - 'x'    ：清除該格正解（不論是誰的），設定 player 的 X
     * - 'clear'：清除 player 在該格的正解與 X，他人標記不動
     * @returns {{ changed: boolean, overwrote: number|null }} overwrote 為被覆蓋正解的其他玩家
     */
    function applyVoiceMark(state, index, player, action) {
        const none = { changed: false, overwrote: null };
        if (!isValidIndex(index) || !isValidPlayer(player)) return none;

        const rowStart = Math.floor(index / PLATFORMS) * PLATFORMS;
        const snapshot = () => [...state.roomData.slice(rowStart, rowStart + PLATFORMS), state.xMarkData[index]].join();
        const before = snapshot();
        const owner = state.roomData[index];
        const bit = playerBit(player);
        let overwrote = null;

        switch (action) {
            case 'o':
                if (owner !== EMPTY && owner !== player) overwrote = owner;
                state.roomData[index] = player;
                state.xMarkData[index] = 0;
                enforceOnePerRow(state, index, player);
                break;
            case 'x':
                if (owner !== EMPTY && owner !== player) overwrote = owner;
                state.roomData[index] = EMPTY;
                state.xMarkData[index] |= bit;
                break;
            case 'clear':
                if (owner === player) state.roomData[index] = EMPTY;
                state.xMarkData[index] &= ~bit;
                break;
            default:
                return none;
        }
        return { changed: snapshot() !== before, overwrote };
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
        enforceOnePerRow, overwriteWarning, toggleCell, applyRemoteUpdate,
        getPlayerPath, formatPath,
        analyzeRow, analyzeBoard, getPlayerRoute, routeProgress, findOverwrites,
        shortcutLayer, shortcutIndex,
        parseVoiceCommand, stripWakeWord, voiceCandidates, chooseVoiceCommand, applyVoiceMark,
        filterRoomCode
    };
});
