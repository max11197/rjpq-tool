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

describe('applyPath', () => {
    test('依字串由第 1 層往上填入正解', () => {
        const s = RJPQ.createBoard();
        assert.equal(RJPQ.applyPath(s, P1, '4213', false), true);
        assert.equal(at(s, 1, 4), P1);
        assert.equal(at(s, 2, 2), P1);
        assert.equal(at(s, 3, 1), P1);
        assert.equal(at(s, 4, 3), P1);
        assert.deepEqual(RJPQ.getPlayerPath(s.roomData, P1).slice(0, 5), [4, 2, 1, 3, null]);
    });

    test('會先清除該玩家舊路線', () => {
        const s = RJPQ.createBoard();
        RJPQ.applyPath(s, P1, '1111111111', false);
        RJPQ.applyPath(s, P1, '22', false);
        assert.deepEqual(RJPQ.getPlayerPath(s.roomData, P1), [2, 2, null, null, null, null, null, null, null, null]);
    });

    test('不覆蓋他人正解，也不清除他人', () => {
        const s = RJPQ.createBoard();
        RJPQ.applyPath(s, P2, '1', false);
        RJPQ.applyPath(s, P1, '12', false);
        assert.equal(at(s, 1, 1), P2);
        assert.equal(at(s, 2, 2), P1);
    });

    test('X 模式只動自己的 X 位元，且不覆蓋正解格', () => {
        const s = RJPQ.createBoard();
        s.roomData[RJPQ.cellIndex(2, 3)] = P4;
        s.xMarkData[RJPQ.cellIndex(5, 1)] = 0b0011; // P1、P2 的舊 X
        RJPQ.applyPath(s, P1, '13', true);
        assert.equal(xAt(s, 1, 1), 0b0001);
        assert.equal(xAt(s, 2, 3), 0, '正解格不打 X');
        assert.equal(xAt(s, 5, 1), 0b0010, '只清除自己的舊 X');
        assert.equal(at(s, 2, 3), P4);
    });

    test('一般模式填入時清除該格 X', () => {
        const s = RJPQ.createBoard();
        s.xMarkData[RJPQ.cellIndex(1, 3)] = 0b1000;
        RJPQ.applyPath(s, P1, '3', false);
        assert.equal(xAt(s, 1, 3), 0);
    });

    test('非法輸入不變動盤面', () => {
        const s = RJPQ.createBoard();
        assert.equal(RJPQ.applyPath(s, P1, '', false), false);
        assert.equal(RJPQ.applyPath(s, P1, '1250', false), false);
        assert.equal(RJPQ.applyPath(s, P1, '12345678901', false), false);
        assert.equal(RJPQ.applyPath(s, -1, '12', false), false);
        assert.ok(s.roomData.every(v => v === EMPTY));
    });

    test('重複套用相同路線，盤面結果不變', () => {
        const s = RJPQ.createBoard();
        RJPQ.applyPath(s, P3, '44', false);
        const before = [...s.roomData];
        RJPQ.applyPath(s, P3, '44', false);
        assert.deepEqual(s.roomData, before);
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
