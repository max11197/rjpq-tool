const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const RJPQ = require('../js/core.js');

const { EMPTY, CELLS } = RJPQ;
const P1 = 0, P2 = 1, P3 = 2, P4 = 3;

/** 以「第 layer 層第 platform 平台」取得格子值，讓測試貼近遊戲用語 */
const at = (state, layer, platform) => state.roomData[RJPQ.cellIndex(layer, platform)];
const xAt = (state, layer, platform) => state.xMarkData[RJPQ.cellIndex(layer, platform)];

describe('座標轉換', () => {
    test('第 10 層在 row 0，第 1 層在 row 9', () => {
        assert.equal(RJPQ.cellIndex(10, 1), 0);
        assert.equal(RJPQ.cellIndex(10, 4), 3);
        assert.equal(RJPQ.cellIndex(1, 1), 36);
        assert.equal(RJPQ.cellIndex(1, 4), 39);
    });

    test('超出範圍回傳 -1', () => {
        assert.equal(RJPQ.cellIndex(0, 1), -1);
        assert.equal(RJPQ.cellIndex(11, 1), -1);
        assert.equal(RJPQ.cellIndex(5, 0), -1);
        assert.equal(RJPQ.cellIndex(5, 5), -1);
        assert.equal(RJPQ.cellIndex(1.5, 1), -1);
    });

    test('cellPosition 與 cellIndex 互為反函數', () => {
        for (let i = 0; i < CELLS; i++) {
            const { layer, platform } = RJPQ.cellPosition(i);
            assert.equal(RJPQ.cellIndex(layer, platform), i);
        }
    });
});

describe('盤面建立與重設', () => {
    test('createBoard 產生全空盤面', () => {
        const s = RJPQ.createBoard();
        assert.equal(s.roomData.length, CELLS);
        assert.ok(s.roomData.every(v => v === EMPTY));
        assert.ok(s.xMarkData.every(v => v === 0));
    });

    test('resetBoard 就地清空（保留陣列參照）', () => {
        const s = RJPQ.createBoard();
        const ref = s.roomData;
        s.roomData[5] = P2;
        s.xMarkData[7] = 0b1010;
        RJPQ.resetBoard(s);
        assert.equal(s.roomData, ref);
        assert.ok(s.roomData.every(v => v === EMPTY));
        assert.ok(s.xMarkData.every(v => v === 0));
    });
});

describe('訊息驗證 isValidMessage', () => {
    const board = () => RJPQ.createBoard();

    test('合法的 INIT', () => {
        const { roomData, xMarkData } = board();
        assert.ok(RJPQ.isValidMessage({ type: 'INIT', data: roomData, xData: xMarkData }));
        assert.ok(RJPQ.isValidMessage({ type: 'INIT', data: roomData }), 'xData 可省略');
    });

    test('INIT 盤面長度或數值錯誤時拒絕', () => {
        const { roomData, xMarkData } = board();
        assert.ok(!RJPQ.isValidMessage({ type: 'INIT', data: roomData.slice(1) }));
        assert.ok(!RJPQ.isValidMessage({ type: 'INIT', data: [...roomData.slice(1), 5] }));
        assert.ok(!RJPQ.isValidMessage({ type: 'INIT', data: [...roomData.slice(1), '1'] }));
        assert.ok(!RJPQ.isValidMessage({ type: 'INIT', data: roomData, xData: [...xMarkData.slice(1), 16] }));
        assert.ok(!RJPQ.isValidMessage({ type: 'INIT', data: roomData, xData: [] }));
    });

    test('UPDATE 檢查 index / value / xValue', () => {
        assert.ok(RJPQ.isValidMessage({ type: 'UPDATE', index: 0, value: 4, xValue: 15 }));
        assert.ok(RJPQ.isValidMessage({ type: 'UPDATE', index: 39, value: 0 }));
        assert.ok(!RJPQ.isValidMessage({ type: 'UPDATE', index: 40, value: 0 }));
        assert.ok(!RJPQ.isValidMessage({ type: 'UPDATE', index: -1, value: 0 }));
        assert.ok(!RJPQ.isValidMessage({ type: 'UPDATE', index: 0, value: 5 }));
        assert.ok(!RJPQ.isValidMessage({ type: 'UPDATE', index: 0, value: 1, xValue: 16 }));
        assert.ok(!RJPQ.isValidMessage({ type: 'UPDATE', index: '3', value: 1 }));
    });

    test('INIT 的 to 必須是字串', () => {
        const { roomData } = board();
        assert.ok(RJPQ.isValidMessage({ type: 'INIT', data: roomData, to: 'abc' }));
        assert.ok(!RJPQ.isValidMessage({ type: 'INIT', data: roomData, to: 3 }));
        assert.ok(!RJPQ.isValidMessage({ type: 'INIT', data: roomData, to: '' }));
    });

    test('SYNC_REQUEST 檢查 from / all', () => {
        assert.ok(RJPQ.isValidMessage({ type: 'SYNC_REQUEST', from: 'abc' }));
        assert.ok(RJPQ.isValidMessage({ type: 'SYNC_REQUEST', from: 'abc', all: true }));
        assert.ok(!RJPQ.isValidMessage({ type: 'SYNC_REQUEST' }));
        assert.ok(!RJPQ.isValidMessage({ type: 'SYNC_REQUEST', from: 'x'.repeat(65) }));
        assert.ok(!RJPQ.isValidMessage({ type: 'SYNC_REQUEST', from: 'abc', all: 'yes' }));
    });

    test('RESET 合法，已移除的舊類型、未知類型與非物件拒絕', () => {
        assert.ok(RJPQ.isValidMessage({ type: 'RESET' }));
        assert.ok(!RJPQ.isValidMessage({ type: 'WRONG_PWD' }));
        assert.ok(!RJPQ.isValidMessage({ type: 'FULL_SYNC', data: RJPQ.createBoard().roomData }));
        assert.ok(!RJPQ.isValidMessage({ type: 'FULL' }));
        assert.ok(!RJPQ.isValidMessage({ type: 'HACK' }));
        assert.ok(!RJPQ.isValidMessage(null));
        assert.ok(!RJPQ.isValidMessage('RESET'));
    });
});

describe('X 標記位元', () => {
    test('playersInMask', () => {
        assert.deepEqual(RJPQ.playersInMask(0), []);
        assert.deepEqual(RJPQ.playersInMask(0b0101), [P1, P3]);
        assert.deepEqual(RJPQ.playersInMask(0b1111), [P1, P2, P3, P4]);
    });

    test('describeCell：有正解時忽略 X', () => {
        const s = RJPQ.createBoard();
        s.roomData[0] = P2;
        s.xMarkData[0] = 0b0001;
        assert.deepEqual(RJPQ.describeCell(s, 0), { owner: P2, xPlayers: [] });
        s.xMarkData[1] = 0b1001;
        assert.deepEqual(RJPQ.describeCell(s, 1), { owner: null, xPlayers: [P1, P4] });
        assert.deepEqual(RJPQ.describeCell(s, 2), { owner: null, xPlayers: [] });
    });
});

describe('toggleCell 一般模式', () => {
    test('點空格設為自己的正解，再點一次取消', () => {
        const s = RJPQ.createBoard();
        const i = RJPQ.cellIndex(3, 2);
        RJPQ.toggleCell(s, i, P1, false);
        assert.equal(s.roomData[i], P1);
        RJPQ.toggleCell(s, i, P1, false);
        assert.equal(s.roomData[i], EMPTY);
    });

    test('同一層同一玩家只保留最後一個正解', () => {
        const s = RJPQ.createBoard();
        RJPQ.toggleCell(s, RJPQ.cellIndex(5, 1), P2, false);
        RJPQ.toggleCell(s, RJPQ.cellIndex(5, 3), P2, false);
        assert.equal(at(s, 5, 1), EMPTY);
        assert.equal(at(s, 5, 3), P2);
    });

    test('不影響同層其他玩家與其他層', () => {
        const s = RJPQ.createBoard();
        RJPQ.toggleCell(s, RJPQ.cellIndex(5, 1), P1, false);
        RJPQ.toggleCell(s, RJPQ.cellIndex(6, 1), P2, false);
        RJPQ.toggleCell(s, RJPQ.cellIndex(5, 2), P2, false);
        assert.equal(at(s, 5, 1), P1);
        assert.equal(at(s, 6, 1), P2);
        assert.equal(at(s, 5, 2), P2);
    });

    test('設為正解時清除該格所有 X', () => {
        const s = RJPQ.createBoard();
        const i = RJPQ.cellIndex(2, 4);
        s.xMarkData[i] = 0b0110;
        RJPQ.toggleCell(s, i, P1, false);
        assert.equal(s.xMarkData[i], 0);
    });

    test('覆蓋他人正解', () => {
        const s = RJPQ.createBoard();
        const i = RJPQ.cellIndex(1, 1);
        RJPQ.toggleCell(s, i, P1, false);
        RJPQ.toggleCell(s, i, P2, false);
        assert.equal(s.roomData[i], P2);
    });
});

describe('toggleCell X 模式', () => {
    test('切換自己的 X 位元，不影響他人', () => {
        const s = RJPQ.createBoard();
        const i = RJPQ.cellIndex(4, 4);
        RJPQ.toggleCell(s, i, P3, true);
        RJPQ.toggleCell(s, i, P1, true);
        assert.equal(s.xMarkData[i], 0b0101);
        RJPQ.toggleCell(s, i, P3, true);
        assert.equal(s.xMarkData[i], 0b0001);
    });

    test('在有正解的格子打 X 會清除正解', () => {
        const s = RJPQ.createBoard();
        const i = RJPQ.cellIndex(4, 4);
        RJPQ.toggleCell(s, i, P2, false);
        RJPQ.toggleCell(s, i, P1, true);
        assert.equal(s.roomData[i], EMPTY);
        assert.equal(s.xMarkData[i], 0b0001);
    });
});

describe('overwriteWarning', () => {
    test('一般模式：只有覆蓋他人正解才需確認', () => {
        const s = RJPQ.createBoard();
        assert.equal(RJPQ.overwriteWarning(s, 0, P1, false), null);
        s.roomData[0] = P1;
        assert.equal(RJPQ.overwriteWarning(s, 0, P1, false), null, '取消自己的不需確認');
        assert.match(RJPQ.overwriteWarning(s, 0, P2, false), /覆蓋其他玩家/);
    });

    test('X 模式：在有正解的格子新增 X 需確認，移除自己的 X 不需', () => {
        const s = RJPQ.createBoard();
        assert.equal(RJPQ.overwriteWarning(s, 0, P1, true), null);
        s.roomData[0] = P2;
        assert.match(RJPQ.overwriteWarning(s, 0, P1, true), /X標記覆蓋/);
        s.xMarkData[0] = 0b0001;
        assert.equal(RJPQ.overwriteWarning(s, 0, P1, true), null);
    });
});

describe('applyRemoteUpdate', () => {
    test('套用值與 X，並維持同層唯一', () => {
        const s = RJPQ.createBoard();
        s.roomData[RJPQ.cellIndex(7, 1)] = P4;
        RJPQ.applyRemoteUpdate(s, RJPQ.cellIndex(7, 2), P4, 0);
        assert.equal(at(s, 7, 1), EMPTY);
        assert.equal(at(s, 7, 2), P4);
    });

    test('值為 EMPTY 時不動其他格；xValue 省略時保留原 X', () => {
        const s = RJPQ.createBoard();
        s.roomData[0] = P1;
        s.xMarkData[1] = 0b0010;
        RJPQ.applyRemoteUpdate(s, 1, EMPTY);
        assert.equal(s.roomData[0], P1);
        assert.equal(s.xMarkData[1], 0b0010);
    });
});

describe('路線顯示', () => {
    test('formatPath 於第 5、6 位之間插入空格', () => {
        assert.equal(RJPQ.formatPath([4, 2, 2, null, null, null, null, null, null, null]), '422?? ?????');
        assert.equal(RJPQ.formatPath([1, 2, 3, 4, 1, 2, 3, 4, 1, 2]), '12341 23412');
    });

    test('getPlayerPath 未選玩家時全為 null', () => {
        const s = RJPQ.createBoard();
        assert.deepEqual(RJPQ.getPlayerPath(s.roomData, -1), new Array(10).fill(null));
    });
});

describe('快捷鍵', () => {
    test('0 代表第 10 層', () => {
        assert.equal(RJPQ.shortcutLayer(0), 10);
        assert.equal(RJPQ.shortcutLayer(3), 3);
    });

    test('兩位數字轉為索引', () => {
        assert.equal(RJPQ.shortcutIndex(1, 1), RJPQ.cellIndex(1, 1));
        assert.equal(RJPQ.shortcutIndex(0, 4), RJPQ.cellIndex(10, 4));
        assert.equal(RJPQ.shortcutIndex(5, 0), -1);
        assert.equal(RJPQ.shortcutIndex(5, 7), -1);
    });
});

describe('房號過濾', () => {
    test('只保留英數字與 -，並轉為大寫', () => {
        assert.equal(RJPQ.filterRoomCode('ab c-12_?&'), 'ABC-12');
        assert.equal(RJPQ.filterRoomCode('房號'), '');
        assert.equal(RJPQ.filterRoomCode('k7p3qx'), RJPQ.filterRoomCode('K7P3QX'));
    });
});

describe('短房號 generateRoomCode', () => {
    test('預設亂數：6 碼且只含允許字元', () => {
        for (let i = 0; i < 200; i++) {
            const code = RJPQ.generateRoomCode();
            assert.equal(code.length, RJPQ.ROOM_CODE_LENGTH);
            assert.match(code, /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]+$/);
            assert.equal(RJPQ.filterRoomCode(code), code);
        }
    });

    test('不含易混淆字元', () => {
        assert.doesNotMatch(RJPQ.ROOM_CODE_CHARS, /[01OIL]/);
    });

    test('依亂數取字元，超出範圍的位元組會被丟棄重抽', () => {
        const n = RJPQ.ROOM_CODE_CHARS.length;
        const limit = 256 - (256 % n);
        const batches = [[0, 1, limit, 255, 2, 3], [4, 5, 6, 7, 8, 9]];
        const code = RJPQ.generateRoomCode(() => batches.shift());
        const C = RJPQ.ROOM_CODE_CHARS;
        assert.equal(code, C[0] + C[1] + C[2] + C[3] + C[4] + C[5]);
    });
});

describe('推算 analyzeRow / analyzeBoard', () => {
    const row1 = 9; // 第 1 層
    const set = (s, layer, platform, player) => { s.roomData[RJPQ.cellIndex(layer, platform)] = player; };
    const x = (s, layer, platform, ...players) => {
        for (const p of players) s.xMarkData[RJPQ.cellIndex(layer, platform)] |= RJPQ.playerBit(p);
    };

    test('空層無任何推算', () => {
        const r = RJPQ.analyzeRow(RJPQ.createBoard(), row1);
        assert.deepEqual(r.cols, [null, null, null, null]);
        assert.equal(r.complete, false);
        assert.equal(r.conflict, false);
    });

    test('同層 3 人已知 → 推得最後一人', () => {
        const s = RJPQ.createBoard();
        set(s, 1, 2, P1); set(s, 1, 3, P2); set(s, 1, 4, P3);
        const r = RJPQ.analyzeRow(s, row1);
        assert.deepEqual(r.cols, [1, 2, 3, 0]);
        assert.deepEqual(r.inferred, [false, false, false, true]);
        assert.equal(r.complete, true);
    });

    test('同層 2 人已知 → 無法推算', () => {
        const s = RJPQ.createBoard();
        set(s, 1, 1, P1); set(s, 1, 2, P2);
        const r = RJPQ.analyzeRow(s, row1);
        assert.deepEqual(r.cols, [0, 1, null, null]);
        assert.equal(r.complete, false);
    });

    test('X 排除：某人 3 格打 X → 剩下那格是他的', () => {
        const s = RJPQ.createBoard();
        x(s, 1, 1, P1); x(s, 1, 2, P1); x(s, 1, 4, P1);
        const r = RJPQ.analyzeRow(s, row1);
        assert.equal(r.cols[P1], 2);
        assert.equal(r.inferred[P1], true);
    });

    test('X 排除：被他人佔走的格子也算排除', () => {
        const s = RJPQ.createBoard();
        set(s, 1, 1, P2);
        x(s, 1, 2, P1); x(s, 1, 3, P1);
        const r = RJPQ.analyzeRow(s, row1);
        assert.equal(r.cols[P1], 3);
    });

    test('交叉推論：某格只剩一人能走', () => {
        // 第 4 格：P1、P2、P3 都打 X → 只有 P4 能走第 4 格
        const s = RJPQ.createBoard();
        x(s, 1, 4, P1, P2, P3);
        const r = RJPQ.analyzeRow(s, row1);
        assert.equal(r.cols[P4], 3);
        assert.equal(r.inferred[P4], true);
        assert.deepEqual(r.cols.slice(0, 3), [null, null, null]);
    });

    test('連鎖推論：推得一人後再推得下一人', () => {
        // P1 已知第 1 格；P2 在第 2、3 格打 X → P2 = 第 4 格；P3 在第 2 格打 X → P3 = 第 3 格；P4 = 第 2 格
        const s = RJPQ.createBoard();
        set(s, 1, 1, P1);
        x(s, 1, 2, P2); x(s, 1, 3, P2);
        x(s, 1, 2, P3);
        const r = RJPQ.analyzeRow(s, row1);
        assert.deepEqual(r.cols, [0, 3, 2, 1]);
        assert.deepEqual(r.inferred, [false, true, true, true]);
    });

    test('矛盾：某人 4 格都打 X', () => {
        const s = RJPQ.createBoard();
        x(s, 1, 1, P2); x(s, 1, 2, P2); x(s, 1, 3, P2); x(s, 1, 4, P2);
        const r = RJPQ.analyzeRow(s, row1);
        assert.equal(r.conflict, true);
        assert.match(r.reason, /P2/);
        assert.ok(r.inferred.every(v => !v), '矛盾時不推算');
    });

    test('矛盾：唯一剩下的格子被自己打 X', () => {
        const s = RJPQ.createBoard();
        set(s, 1, 1, P1); set(s, 1, 2, P2); set(s, 1, 3, P3);
        x(s, 1, 4, P4);
        const r = RJPQ.analyzeRow(s, row1);
        assert.equal(r.conflict, true);
        assert.match(r.reason, /P4/);
    });

    test('矛盾：兩人都只能走同一格', () => {
        const s = RJPQ.createBoard();
        x(s, 1, 1, P1, P2); x(s, 1, 2, P1, P2); x(s, 1, 3, P1, P2);
        const r = RJPQ.analyzeRow(s, row1);
        assert.equal(r.conflict, true);
        assert.match(r.reason, /互相矛盾/);
    });

    test('有正解的格子忽略殘留的 X', () => {
        const s = RJPQ.createBoard();
        set(s, 1, 1, P1);
        x(s, 1, 1, P1);
        assert.equal(RJPQ.analyzeRow(s, row1).conflict, false);
    });

    test('analyzeBoard 的 inferred 對應到格子索引', () => {
        const s = RJPQ.createBoard();
        set(s, 10, 1, P1); set(s, 10, 2, P2); set(s, 10, 3, P3);
        const a = RJPQ.analyzeBoard(s);
        assert.equal(a.inferred[RJPQ.cellIndex(10, 4)], P4);
        assert.equal(a.inferred.filter(v => v !== null).length, 1);
        assert.equal(a.rows[0].complete, true);
        assert.equal(a.rows[9].complete, false);
    });
});

describe('路線與進度', () => {
    test('getPlayerRoute 包含推算值並標記', () => {
        const s = RJPQ.createBoard();
        s.roomData[RJPQ.cellIndex(1, 4)] = P1;
        s.roomData[RJPQ.cellIndex(2, 1)] = P2;
        s.roomData[RJPQ.cellIndex(2, 2)] = P3;
        s.roomData[RJPQ.cellIndex(2, 3)] = P4;
        const route = RJPQ.getPlayerRoute(RJPQ.analyzeBoard(s), P1);
        assert.deepEqual(route[0], { platform: 4, inferred: false });
        assert.deepEqual(route[1], { platform: 4, inferred: true });
        assert.equal(route[2], null);
    });

    test('routeProgress', () => {
        const step = { platform: 1, inferred: false };
        assert.deepEqual(RJPQ.routeProgress(new Array(10).fill(null)), { known: 0, nextLayer: 1 });
        assert.deepEqual(RJPQ.routeProgress([step, step, null, step, null, null, null, null, null, null]), { known: 3, nextLayer: 3 });
        assert.deepEqual(RJPQ.routeProgress(new Array(10).fill(step)), { known: 10, nextLayer: null });
    });

    test('未選玩家時路線全為 null', () => {
        const route = RJPQ.getPlayerRoute(RJPQ.analyzeBoard(RJPQ.createBoard()), -1);
        assert.ok(route.every(v => v === null));
    });
});

describe('findOverwrites', () => {
    test('只回報被「其他玩家」覆蓋的自己的格子', () => {
        const before = RJPQ.createBoard().roomData;
        before[RJPQ.cellIndex(3, 1)] = P1;
        before[RJPQ.cellIndex(4, 2)] = P1;
        before[RJPQ.cellIndex(5, 3)] = P1;
        before[RJPQ.cellIndex(6, 4)] = P2;
        const after = [...before];
        after[RJPQ.cellIndex(3, 1)] = P2;      // 被 P2 覆蓋
        after[RJPQ.cellIndex(4, 2)] = EMPTY;   // 被清除（不算覆蓋）
        after[RJPQ.cellIndex(6, 4)] = P3;      // 別人的格子
        assert.deepEqual(RJPQ.findOverwrites(before, after, P1), [{ layer: 3, platform: 1, by: P2 }]);
        assert.deepEqual(RJPQ.findOverwrites(before, after, -1), []);
    });
});

describe('語音答案 parseVoiceAnswers', () => {
    const cases = [
        [['一', '1', 'one', '１', '一號', '第一', '平台一'], [1]],
        [['四', '4', 'four', '肆'], [4]],
        [['二三', '23', '2, 3', 'two three', '兩 參'], [2, 3]],
        [['1234', '一二三四'], [1, 2, 3, 4]],
        [['11', '一一'], [1, 1]]
    ];
    for (const [inputs, expected] of cases) {
        for (const input of inputs) {
            test(`「${input}」`, () => {
                assert.deepEqual(RJPQ.parseVoiceAnswers(input), { ok: true, platforms: expected });
            });
        }
    }

    const rejects = ['五', '0', '零', '10', '十', '一五', '叉', '消', '你好', '', '   ', null, 'hello'];
    for (const input of rejects) {
        test(`拒絕「${input}」`, () => {
            const r = RJPQ.parseVoiceAnswers(input);
            assert.equal(r.ok, false);
            assert.match(r.reason, /^無法辨識：/);
        });
    }

    test('非 1～4 的數字回報原因', () => {
        assert.match(RJPQ.parseVoiceAnswers('五').reason, /只接受 1～4/);
        assert.match(RJPQ.parseVoiceAnswers('一五').reason, /一五/);
    });

    // 讀音比對：同音字只在 fuzzy 時接受
    const fuzzyCases = [
        [['衣', '依', 'won'], [1]],
        [['兒', '耳', 'to', 'too'], [2]],
        [['山', '衫', 'tree'], [3]],
        [['是', '士', '死', '事', 'for'], [4]],
        [['衣山'], [1, 3]]
    ];
    for (const [inputs, expected] of fuzzyCases) {
        for (const input of inputs) {
            test(`讀音比對「${input}」`, () => {
                assert.deepEqual(RJPQ.parseVoiceAnswers(input, { fuzzy: true }), { ok: true, platforms: expected });
                assert.equal(RJPQ.parseVoiceAnswers(input).ok, false, '嚴格比對不接受同音字');
            });
        }
    }

    test('讀音比對：s/sh 二聲歸 10，因此被拒絕；常見閒聊也被拒絕', () => {
        assert.equal(RJPQ.parseVoiceAnswers('時', { fuzzy: true }).ok, false);
        assert.equal(RJPQ.parseVoiceAnswers('就是', { fuzzy: true }).ok, false, '9 不是合法答案');
        assert.equal(RJPQ.parseVoiceAnswers('巴士', { fuzzy: true }).ok, false, '8 不是合法答案');
        assert.equal(RJPQ.parseVoiceAnswers('你好', { fuzzy: true }).ok, false);
    });
});

describe('語音候選 voiceCandidates / chooseVoiceAnswer', () => {
    test('依名次總和排序組合多段候選', () => {
        assert.deepEqual(RJPQ.voiceCandidates([['一', '衣'], ['三', '山']]), ['一 三', '一 山', '衣 三', '衣 山']);
        assert.deepEqual(RJPQ.voiceCandidates([['a']]), ['a']);
        assert.deepEqual(RJPQ.voiceCandidates([]), ['']);
    });

    test('去除重複並限制數量', () => {
        assert.deepEqual(RJPQ.voiceCandidates([['1', '1 ']]), ['1']);
        const many = RJPQ.voiceCandidates([['1', '2', '3', '4', '5'], ['1', '2', '3', '4', '5'], ['1', '2', '3', '4', '5']], 10);
        assert.equal(many.length, 10);
        assert.equal(many[0], '1 1 1');
    });

    test('先用嚴格比對試完所有候選，才用讀音比對', () => {
        assert.deepEqual(RJPQ.chooseVoiceAnswer(['山', '三']), { ok: true, platforms: [3], text: '三', fuzzy: false });
        assert.deepEqual(RJPQ.chooseVoiceAnswer(['山', '山嗎']), { ok: true, platforms: [3], text: '山', fuzzy: true });
    });

    test('跳過無法解析的第一候選；全部失敗時回傳第一候選的原因', () => {
        assert.deepEqual(RJPQ.chooseVoiceAnswer(['五', '二']).platforms, [2]);
        const r = RJPQ.chooseVoiceAnswer(['你好', '五']);
        assert.equal(r.ok, false);
        assert.match(r.reason, /你好/);
    });

    test('喚醒詞：排除沒以喚醒詞開頭的候選', () => {
        const r = RJPQ.chooseVoiceAnswer(['三', '標記 二'], { wakeWord: '標記' });
        assert.deepEqual([r.ok, r.text, r.platforms], [true, '標記 二', [2]]);
        const miss = RJPQ.chooseVoiceAnswer(['三'], { wakeWord: '標記' });
        assert.deepEqual([miss.ok, miss.wakeMissing], [false, true]);
    });
});

describe('語音依序填入 findAnswerLayer / applyVoiceAnswers', () => {
    const set = (s, layer, platform, player) => { s.roomData[RJPQ.cellIndex(layer, platform)] = player; };

    test('填入自己的下一個未知層（由第 1 層往上）', () => {
        const s = RJPQ.createBoard();
        assert.deepEqual(RJPQ.findAnswerLayer(s, P1, 3), { layer: 1, confirmed: false });
        set(s, 1, 2, P1); set(s, 2, 4, P1);
        assert.deepEqual(RJPQ.findAnswerLayer(s, P1, 3), { layer: 3, confirmed: false });
        assert.deepEqual(RJPQ.findAnswerLayer(s, P2, 3), { layer: 1, confirmed: false }, '各玩家各自計算');
    });

    test('中間有空層時先填最低的空層', () => {
        const s = RJPQ.createBoard();
        set(s, 1, 1, P1); set(s, 3, 1, P1);
        assert.equal(RJPQ.findAnswerLayer(s, P1, 2).layer, 2);
    });

    test('推算層：答案相同視為確認，不同則跳過', () => {
        const s = RJPQ.createBoard();
        set(s, 1, 1, P2); set(s, 1, 2, P3); set(s, 1, 3, P4); // 第 1 層推算 P1 = 4 號
        assert.deepEqual(RJPQ.findAnswerLayer(s, P1, 4), { layer: 1, confirmed: true });
        assert.deepEqual(RJPQ.findAnswerLayer(s, P1, 2), { layer: 2, confirmed: false });
    });

    test('全部已知回傳 null', () => {
        const s = RJPQ.createBoard();
        for (let layer = 1; layer <= 10; layer++) set(s, layer, 1, P1);
        assert.equal(RJPQ.findAnswerLayer(s, P1, 2), null);
    });

    test('applyVoiceAnswers 依序填入多個答案並回報', () => {
        const s = RJPQ.createBoard();
        set(s, 1, 3, P1);
        const { results, changed } = RJPQ.applyVoiceAnswers(s, P1, [2, 4]);
        assert.deepEqual(results.map(r => [r.layer, r.platform]), [[2, 2], [3, 4]]);
        assert.equal(at(s, 2, 2), P1);
        assert.equal(at(s, 3, 4), P1);
        assert.deepEqual(changed, [RJPQ.cellIndex(2, 2), RJPQ.cellIndex(3, 4)]);
    });

    test('直接覆蓋他人正解並清除該格 X', () => {
        const s = RJPQ.createBoard();
        set(s, 1, 2, P3);
        s.xMarkData[RJPQ.cellIndex(1, 2)] = 0b0001;
        const { results } = RJPQ.applyVoiceAnswers(s, P1, [2]);
        assert.equal(results[0].overwrote, P3);
        assert.equal(at(s, 1, 2), P1);
        assert.equal(xAt(s, 1, 2), 0);
    });

    test('確認推算層會轉為正解', () => {
        const s = RJPQ.createBoard();
        set(s, 1, 1, P2); set(s, 1, 2, P3); set(s, 1, 3, P4);
        const { results } = RJPQ.applyVoiceAnswers(s, P1, [4]);
        assert.deepEqual([results[0].layer, results[0].confirmed], [1, true]);
        assert.equal(at(s, 1, 4), P1);
    });

    test('沒有未知層或非法輸入時不變動', () => {
        const s = RJPQ.createBoard();
        for (let layer = 1; layer <= 10; layer++) set(s, layer, 1, P1);
        const before = [...s.roomData];
        const { results, changed } = RJPQ.applyVoiceAnswers(s, P1, [2, 5]);
        assert.deepEqual(results.map(r => r.layer), [null, null]);
        assert.deepEqual(changed, []);
        assert.deepEqual(s.roomData, before);
        assert.deepEqual(RJPQ.applyVoiceAnswers(RJPQ.createBoard(), -1, [1]).changed, []);
    });
});

describe('喚醒詞 stripWakeWord', () => {
    test('以喚醒詞開頭時去掉喚醒詞', () => {
        assert.equal(RJPQ.stripWakeWord('標記一一', '標記'), '一一');
        assert.equal(RJPQ.stripWakeWord('標記，三', '標記'), '三');
        assert.equal(RJPQ.stripWakeWord(' Mark one one', 'mark'), 'one one');
        assert.equal(RJPQ.stripWakeWord('hey tool 11', 'Hey, Tool'), '11');
    });

    test('沒有以喚醒詞開頭回傳 null', () => {
        assert.equal(RJPQ.stripWakeWord('一一', '標記'), null);
        assert.equal(RJPQ.stripWakeWord('一一 標記', '標記'), null);
        assert.equal(RJPQ.stripWakeWord('標', '標記'), null);
        assert.equal(RJPQ.stripWakeWord('一一', ''), null, '空的喚醒詞視為不符');
    });
});

describe('房間成員 analyzePresence', () => {
    const m = (id, v, t, obs = false) => ({ id, v, t, obs });

    test('列表還沒有自己時 self 為 false', () => {
        const r = RJPQ.analyzePresence([m('a', 'k', 1)], 'me', 'k');
        assert.equal(r.self, false);
        assert.equal(r.wrongPassword, false);
    });

    test('最早進房者負責回應，並分開計算玩家與觀察者', () => {
        const r = RJPQ.analyzePresence([m('me', 'k', 30), m('b', 'k', 10), m('c', 'k', 20, true)], 'me', 'k');
        assert.deepEqual(r, {
            self: true, wrongPassword: false, responderId: 'b', players: 2, observers: 1,
            total: 3, rank: 2, isRepresentative: false
        });
    });

    test('rank 為進房名次，最早進房者是全站統計的代表', () => {
        const r = RJPQ.analyzePresence([m('b', 'k', 20), m('me', 'k', 10)], 'me', 'k');
        assert.equal(r.rank, 0);
        assert.equal(r.isRepresentative, true);
        assert.equal(r.total, 2);
    });

    test('total 與 rank 不分密碼（錯誤密碼者也佔名額）', () => {
        const r = RJPQ.analyzePresence([m('a', 'other', 1), m('me', 'k', 2)], 'me', 'k');
        assert.equal(r.total, 2);
        assert.equal(r.rank, 1);
    });

    test('進房時間相同時以 id 決定', () => {
        assert.equal(RJPQ.analyzePresence([m('z', 'k', 5), m('me', 'k', 5)], 'me', 'k').responderId, 'me');
    });

    test('最早進房者驗證碼不同 → 自己密碼錯誤', () => {
        const r = RJPQ.analyzePresence([m('a', 'other', 1), m('me', 'k', 2)], 'me', 'k');
        assert.equal(r.wrongPassword, true);
        assert.equal(r.players, 1, '只計算同密碼成員');
    });

    test('之後才進來的錯誤密碼者不影響自己', () => {
        const r = RJPQ.analyzePresence([m('me', 'k', 1), m('a', 'other', 2)], 'me', 'k');
        assert.equal(r.wrongPassword, false);
        assert.equal(r.responderId, 'me');
    });

    test('t 不合法時排在最後，非法成員忽略', () => {
        const r = RJPQ.analyzePresence([m('a', 'k', 'x'), m('me', 'k', 9), null, { v: 'k', t: 0 }], 'me', 'k');
        assert.equal(r.responderId, 'me');
        assert.equal(r.players, 2);
    });
});

describe('全站統計 summarizeRooms', () => {
    test('彙整房間數與連線數', () => {
        const s = RJPQ.summarizeRooms([{ r: 'a', n: 4 }, { r: 'b', n: 5 }]);
        assert.equal(s.rooms, 2);
        assert.equal(s.users, 9);
        assert.equal(s.sizes.get('b'), 5);
    });

    test('代表交接時同一房兩筆，取較大者', () => {
        const s = RJPQ.summarizeRooms([{ r: 'a', n: 4 }, { r: 'a', n: 3 }]);
        assert.equal(s.rooms, 1);
        assert.equal(s.users, 4);
    });

    test('格式不合法的項目忽略，n 不合法時算 1 人', () => {
        const s = RJPQ.summarizeRooms([null, { n: 3 }, { r: '', n: 2 }, { r: 'a', n: 'x' }, { r: 'b', n: -1 }]);
        assert.equal(s.rooms, 2);
        assert.equal(s.users, 2);
    });

    test('非陣列視為空', () => {
        assert.deepEqual(
            { rooms: RJPQ.summarizeRooms(undefined).rooms, users: RJPQ.summarizeRooms(undefined).users },
            { rooms: 0, users: 0 }
        );
    });
});

describe('進房檢查 checkRoomAdmission', () => {
    const summary = RJPQ.summarizeRooms([{ r: 'a', n: 4 }, { r: 'b', n: 4 }]);
    const limits = (maxRooms, maxUsers) => ({ maxRooms, maxUsers });

    test('房間數與人數都未滿可開新房', () => {
        assert.deepEqual(RJPQ.checkRoomAdmission(summary, 'c', limits(3, 9)), { ok: true, existing: false });
    });

    test('房間數已滿不能開新房', () => {
        const r = RJPQ.checkRoomAdmission(summary, 'c', limits(2, 100));
        assert.equal(r.ok, false);
        assert.equal(r.reason, 'rooms');
    });

    test('全站人數已滿不能開新房', () => {
        const r = RJPQ.checkRoomAdmission(summary, 'c', limits(10, 8));
        assert.equal(r.ok, false);
        assert.equal(r.reason, 'users');
    });

    test('重新整理沿用身分的人即使房間已從統計消失、全站已滿也放行', () => {
        assert.equal(RJPQ.checkRoomAdmission(summary, 'c', limits(2, 8), { resumed: true }).ok, true);
    });

    test('已存在的房間即使全站已滿也放行', () => {
        assert.deepEqual(RJPQ.checkRoomAdmission(summary, 'a', limits(2, 8)), { ok: true, existing: true });
    });

    test('取不到統計時放行（不因統計故障擋人）', () => {
        assert.equal(RJPQ.checkRoomAdmission(null, 'a', limits(0, 0)).ok, true);
    });

    test('serverFullText 依原因產生提示，未滿為空字串', () => {
        assert.match(RJPQ.serverFullText(summary, limits(2, 100)), /房間已達上限（2 \/ 2 間）/);
        assert.match(RJPQ.serverFullText(summary, limits(10, 8)), /在線人數已達上限（8 \/ 8 人）/);
        assert.equal(RJPQ.serverFullText(summary, limits(10, 100)), '');
        assert.equal(RJPQ.serverFullText(null), '');
    });

    test('預設上限留有餘裕：容納公會 5 隊，全站連線不超過免費方案 200 的一半', () => {
        const { maxRooms, maxRoomMembers, maxUsers } = RJPQ.LIMITS;
        assert.ok(maxRooms >= 5, '至少 5 間房');
        assert.ok(maxUsers >= 5 * 4, '至少 5 隊 × 4 人');
        assert.ok(maxUsers + maxRoomMembers <= 100, '已滿後既有房間仍可補到每房上限');
    });
});

describe('節流 createRateLimiter', () => {
    test('瞬間可送出 burst 則，之後要等待', () => {
        const lim = RJPQ.createRateLimiter({ rate: 2, burst: 3 }, 0);
        assert.equal(lim.take(0), 0);
        assert.equal(lim.take(0), 0);
        assert.equal(lim.take(0), 0);
        assert.equal(lim.take(0), 500);
    });

    test('額度依時間回復，不超過 burst', () => {
        const lim = RJPQ.createRateLimiter({ rate: 2, burst: 2 }, 0);
        lim.take(0); lim.take(0);
        assert.equal(lim.take(250), 250, '回復半個額度，還要再等 250ms');
        assert.equal(lim.take(500), 0);
        assert.equal(lim.take(100000), 0);
        assert.equal(lim.take(100000), 0);
        assert.ok(lim.take(100000) > 0, '閒置很久也只回復到 burst');
    });

    test('時間倒退不會增加額度', () => {
        const lim = RJPQ.createRateLimiter({ rate: 1, burst: 1 }, 1000);
        assert.equal(lim.take(1000), 0);
        assert.ok(lim.take(0) > 0);
    });
});

describe('重新整理沿用身分 resumeSession', () => {
    const now = 1_000_000;
    const saved = { code: 'ABC', v: 'k', id: 'me', t: now - 60_000, at: now - 1_000 };
    const opts = { code: 'ABC', v: 'k', now };

    test('同房號、同密碼且剛離開 → 沿用代號與進房時間', () => {
        assert.deepEqual(RJPQ.resumeSession(saved, opts), { id: 'me', t: now - 60_000 });
    });

    test('換房號或密碼不沿用', () => {
        assert.equal(RJPQ.resumeSession(saved, { ...opts, code: 'XYZ' }), null);
        assert.equal(RJPQ.resumeSession(saved, { ...opts, v: 'other' }), null);
    });

    test('離開太久不沿用', () => {
        const old = { ...saved, at: now - RJPQ.RESUME_WINDOW_MS - 1 };
        assert.equal(RJPQ.resumeSession(old, opts), null);
    });

    test('資料不合法不沿用', () => {
        assert.equal(RJPQ.resumeSession(null, opts), null);
        assert.equal(RJPQ.resumeSession('x', opts), null);
        assert.equal(RJPQ.resumeSession({ ...saved, id: '' }, opts), null);
        assert.equal(RJPQ.resumeSession({ ...saved, t: 'x' }, opts), null);
        assert.equal(RJPQ.resumeSession({ ...saved, at: now + 5_000 }, opts), null, '時間在未來');
        assert.equal(RJPQ.resumeSession({ ...saved, t: saved.at + 1 }, opts), null, '進房時間晚於最後在線');
    });
});
