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

    test('合法的 INIT / FULL_SYNC', () => {
        const { roomData, xMarkData } = board();
        assert.ok(RJPQ.isValidMessage({ type: 'INIT', data: roomData, xData: xMarkData }));
        assert.ok(RJPQ.isValidMessage({ type: 'FULL_SYNC', data: roomData, xData: xMarkData }));
        assert.ok(RJPQ.isValidMessage({ type: 'INIT', data: roomData }), 'xData 可省略');
    });

    test('INIT / FULL_SYNC 盤面長度或數值錯誤時拒絕', () => {
        const { roomData, xMarkData } = board();
        assert.ok(!RJPQ.isValidMessage({ type: 'INIT', data: roomData.slice(1) }));
        assert.ok(!RJPQ.isValidMessage({ type: 'FULL_SYNC', data: [...roomData.slice(1), 5] }));
        assert.ok(!RJPQ.isValidMessage({ type: 'FULL_SYNC', data: [...roomData.slice(1), '1'] }));
        assert.ok(!RJPQ.isValidMessage({ type: 'FULL_SYNC', data: roomData, xData: [...xMarkData.slice(1), 16] }));
        assert.ok(!RJPQ.isValidMessage({ type: 'FULL_SYNC', data: roomData, xData: [] }));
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

    test('RESET / WRONG_PWD 合法，未知類型與非物件拒絕', () => {
        assert.ok(RJPQ.isValidMessage({ type: 'RESET' }));
        assert.ok(RJPQ.isValidMessage({ type: 'WRONG_PWD' }));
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
    test('只保留英數字與 -', () => {
        assert.equal(RJPQ.filterRoomCode('ab c-12_?&'), 'abc-12');
        assert.equal(RJPQ.filterRoomCode('房號'), '');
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

describe('語音指令 parseVoiceCommand', () => {
    const cmd = (layer, platform, action = 'o') => ({ layer, platform, action });
    const cases = [
        [['一一', '11', 'one one', '１１', '一 一', '1, 1'], [cmd(1, 1)]],
        [['十一', '101', 'ten one', '第十層一號', '10層1', '10 1', '十層一', '零一', '01', '0 1', '〇一', 'zero one'], [cmd(10, 1)]],
        [['十四', '104', 'Ten Four', '零四', '04'], [cmd(10, 4)]],
        [['零二 叉 03 消', '02x 03 取消'], [cmd(10, 2, 'x'), cmd(10, 3, 'clear')]],
        [['一一 叉', '一一叉', '11 x', '11x', 'one one cross'], [cmd(1, 1, 'x')]],
        [['一一 消', '11 取消', 'one one clear', '一一清除', '11 cancel'], [cmd(1, 1, 'clear')]],
        [['一一 二三 叉 三四', '11 23x 34'], [cmd(1, 1), cmd(2, 3, 'x'), cmd(3, 4)]],
        [['十四 消 九二', '104 消 92'], [cmd(10, 4, 'clear'), cmd(9, 2)]],
        [['兩參', 'two three'], [cmd(2, 3)]],
        [['1121'], [cmd(1, 1), cmd(2, 1)]],
        [['第五層第二平台'], [cmd(5, 2)]]
    ];
    for (const [inputs, expected] of cases) {
        for (const input of inputs) {
            test(`「${input}」`, () => {
                assert.deepEqual(RJPQ.parseVoiceCommand(input), { ok: true, commands: expected });
            });
        }
    }

    const rejects = ['一五', '一十', '一', '叉', '一一一', '你好', '', '   ', '一零', '00', '零', '一一 叉 叉', '二十一', '11 hello', null];
    for (const input of rejects) {
        test(`拒絕「${input}」`, () => {
            const r = RJPQ.parseVoiceCommand(input);
            assert.equal(r.ok, false);
            assert.match(r.reason, /^無法辨識：/);
        });
    }

    test('Chrome 實測的轉換結果：「十一」→「11」只能視為第 1 層 1 號', () => {
        assert.deepEqual(RJPQ.parseVoiceCommand('11').commands, [cmd(1, 1)]);
        assert.deepEqual(RJPQ.parseVoiceCommand('14').commands, [cmd(1, 4)]);
    });

    test('拒絕訊息包含原文', () => {
        assert.match(RJPQ.parseVoiceCommand('一五').reason, /一五/);
    });

    // 讀音比對：同音字只在 fuzzy 時接受
    const fuzzyCases = [
        [['巴士', '吧是', '八事'], [cmd(8, 4)]],
        [['一一 差', '11 查', '一一茶', '衣衣 插'], [cmd(1, 1, 'x')]],
        [['11 小', '11笑', '一一 校', '一一 銷'], [cmd(1, 1, 'clear')]],
        [['to tree', '兒山'], [cmd(2, 3)]],
        [['酒衣 叉'], [cmd(9, 1, 'x')]],
        [['舞山 小'], [cmd(5, 3, 'clear')]],
        [['領一'], [cmd(10, 1)]],
        [['另四'], [cmd(10, 4)]]
    ];
    for (const [inputs, expected] of fuzzyCases) {
        for (const input of inputs) {
            test(`讀音比對「${input}」`, () => {
                assert.deepEqual(RJPQ.parseVoiceCommand(input, { fuzzy: true }), { ok: true, commands: expected });
                assert.equal(RJPQ.parseVoiceCommand(input).ok, false, '嚴格比對不接受同音字');
            });
        }
    }

    test('讀音比對：s/sh 不分，二聲歸 10、其餘歸 4', () => {
        assert.deepEqual(RJPQ.parseVoiceCommand('時一', { fuzzy: true }).commands, [cmd(10, 1)]);
        assert.deepEqual(RJPQ.parseVoiceCommand('七是', { fuzzy: true }).commands, [cmd(7, 4)]);
        assert.deepEqual(RJPQ.parseVoiceCommand('期死', { fuzzy: true }).commands, [cmd(7, 4)]);
    });

    test('讀音比對仍維持整句嚴格結構', () => {
        assert.equal(RJPQ.parseVoiceCommand('你好', { fuzzy: true }).ok, false);
        assert.equal(RJPQ.parseVoiceCommand('其實', { fuzzy: true }).ok, false, '7, 10 → 平台不合法');
    });
});

describe('語音候選 voiceCandidates / chooseVoiceCommand', () => {
    const cmd = (layer, platform, action = 'o') => ({ layer, platform, action });

    test('依名次總和排序組合多段候選', () => {
        assert.deepEqual(RJPQ.voiceCandidates([['一一', '依依'], ['叉', '差']]),
            ['一一 叉', '一一 差', '依依 叉', '依依 差']);
        assert.deepEqual(RJPQ.voiceCandidates([['a']]), ['a']);
        assert.deepEqual(RJPQ.voiceCandidates([]), ['']);
    });

    test('去除重複並限制數量', () => {
        assert.deepEqual(RJPQ.voiceCandidates([['11', '11 ']]), ['11']);
        const many = RJPQ.voiceCandidates([['1', '2', '3', '4', '5'], ['1', '2', '3', '4', '5'], ['1', '2', '3', '4', '5']], 10);
        assert.equal(many.length, 10);
        assert.equal(many[0], '1 1 1');
    });

    test('先用嚴格比對試完所有候選，才用讀音比對', () => {
        const r = RJPQ.chooseVoiceCommand(['巴士', '八四']);
        assert.equal(r.ok, true);
        assert.equal(r.text, '八四');
        assert.equal(r.fuzzy, false);
        assert.deepEqual(r.commands, [cmd(8, 4)]);
    });

    test('所有候選都只能靠讀音時採用讀音比對', () => {
        const r = RJPQ.chooseVoiceCommand(['巴士', '巴是嗎']);
        assert.deepEqual([r.ok, r.text, r.fuzzy], [true, '巴士', true]);
    });

    test('跳過無法解析的第一候選', () => {
        const r = RJPQ.chooseVoiceCommand(['一五', '一四']);
        assert.deepEqual([r.ok, r.text], [true, '一四']);
    });

    test('全部失敗時回傳第一候選的原因', () => {
        const r = RJPQ.chooseVoiceCommand(['你好', '一五']);
        assert.equal(r.ok, false);
        assert.match(r.reason, /你好/);
    });

    test('喚醒詞：排除沒以喚醒詞開頭的候選', () => {
        const r = RJPQ.chooseVoiceCommand(['一一', '標記 一二'], { wakeWord: '標記' });
        assert.deepEqual([r.ok, r.text, r.commands], [true, '標記 一二', [cmd(1, 2)]]);
        const miss = RJPQ.chooseVoiceCommand(['一一'], { wakeWord: '標記' });
        assert.deepEqual([miss.ok, miss.wakeMissing], [false, true]);
    });
});

describe('語音寫入 applyVoiceMark', () => {
    const i11 = RJPQ.cellIndex(1, 1);

    test('o：設為正解並清除該格 X、同層自己的其他正解', () => {
        const s = RJPQ.createBoard();
        s.roomData[RJPQ.cellIndex(1, 3)] = P1;
        s.xMarkData[i11] = 0b0110;
        assert.deepEqual(RJPQ.applyVoiceMark(s, i11, P1, 'o'), { changed: true, overwrote: null });
        assert.equal(at(s, 1, 1), P1);
        assert.equal(at(s, 1, 3), EMPTY);
        assert.equal(xAt(s, 1, 1), 0);
    });

    test('o：重複執行結果不變（不會變成取消）', () => {
        const s = RJPQ.createBoard();
        RJPQ.applyVoiceMark(s, i11, P1, 'o');
        assert.deepEqual(RJPQ.applyVoiceMark(s, i11, P1, 'o'), { changed: false, overwrote: null });
        assert.equal(at(s, 1, 1), P1);
    });

    test('o：直接覆蓋他人正解並回報', () => {
        const s = RJPQ.createBoard();
        s.roomData[i11] = P3;
        assert.deepEqual(RJPQ.applyVoiceMark(s, i11, P1, 'o'), { changed: true, overwrote: P3 });
        assert.equal(at(s, 1, 1), P1);
    });

    test('x：清除任何人的正解並設定自己的 X，保留他人 X', () => {
        const s = RJPQ.createBoard();
        s.roomData[i11] = P2;
        s.xMarkData[i11] = 0b1000;
        assert.deepEqual(RJPQ.applyVoiceMark(s, i11, P1, 'x'), { changed: true, overwrote: P2 });
        assert.equal(at(s, 1, 1), EMPTY);
        assert.equal(xAt(s, 1, 1), 0b1001);
        assert.deepEqual(RJPQ.applyVoiceMark(s, i11, P1, 'x'), { changed: false, overwrote: null }, '重複執行不切換');
        assert.equal(xAt(s, 1, 1), 0b1001);
    });

    test('x：在自己的正解上打 X 不算覆蓋他人', () => {
        const s = RJPQ.createBoard();
        s.roomData[i11] = P1;
        assert.deepEqual(RJPQ.applyVoiceMark(s, i11, P1, 'x'), { changed: true, overwrote: null });
        assert.equal(at(s, 1, 1), EMPTY);
    });

    test('clear：只清除自己的正解與 X', () => {
        const s = RJPQ.createBoard();
        s.roomData[i11] = P1;
        assert.deepEqual(RJPQ.applyVoiceMark(s, i11, P1, 'clear'), { changed: true, overwrote: null });
        assert.equal(at(s, 1, 1), EMPTY);

        s.xMarkData[i11] = 0b0011;
        RJPQ.applyVoiceMark(s, i11, P1, 'clear');
        assert.equal(xAt(s, 1, 1), 0b0010);

        s.roomData[i11] = P2;
        assert.deepEqual(RJPQ.applyVoiceMark(s, i11, P1, 'clear'), { changed: false, overwrote: null });
        assert.equal(at(s, 1, 1), P2, '別人的正解不動');
    });

    test('非法參數不變動盤面', () => {
        const s = RJPQ.createBoard();
        assert.deepEqual(RJPQ.applyVoiceMark(s, 40, P1, 'o'), { changed: false, overwrote: null });
        assert.deepEqual(RJPQ.applyVoiceMark(s, 0, -1, 'o'), { changed: false, overwrote: null });
        assert.deepEqual(RJPQ.applyVoiceMark(s, 0, P1, 'toggle'), { changed: false, overwrote: null });
        assert.ok(s.roomData.every(v => v === EMPTY));
    });
});

describe('喚醒詞 stripWakeWord', () => {
    test('以喚醒詞開頭時去掉喚醒詞', () => {
        assert.equal(RJPQ.stripWakeWord('標記一一', '標記'), '一一');
        assert.equal(RJPQ.stripWakeWord('標記，一一 叉', '標記'), '一一 叉');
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
