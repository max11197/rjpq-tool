const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

// index.html 內本站 JS / CSS 都要帶同一個版本號（npm run bump 產生），避免改版後新舊檔案混用
test('index.html 的本站 JS / CSS 都帶相同的 ?v= 版本號', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const refs = [...html.matchAll(/(?:src|href)="((?:\.\/)?(?:js|css)\/[^"]+)"/g)].map(m => m[1]);
    assert.ok(refs.length >= 6, `找到 ${refs.length} 個本站檔案`);
    const versions = new Set(refs.map(r => (r.match(/\?v=([\w.-]+)$/) || [])[1]));
    assert.ok(!versions.has(undefined), `有檔案沒帶版本號：${refs.join(', ')}`);
    assert.equal(versions.size, 1, `版本號不一致：${[...versions].join(', ')}`);
});
