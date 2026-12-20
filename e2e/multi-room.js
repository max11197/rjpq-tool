const { chromium } = require('playwright');
const fs = require('fs');
const URL = process.env.E2E_URL || 'https://max11197.github.io/rjpq-tool/';
fs.mkdirSync('output', { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ROOMS = 4;
(async () => {
  const browser = await chromium.launch();
  const rooms = [];
  const tag = Math.random().toString(36).slice(2, 5).toUpperCase();
  for (let r = 0; r < ROOMS; r++) {
    const code = `M${tag}${r}`;
    const peers = [];
    for (let p = 0; p < 4; p++) {
      const ctx = await browser.newContext({ viewport: { width: 700, height: 900 } });
      const page = await ctx.newPage();
      await page.goto(`${URL}?code=${code}`);
      await page.waitForSelector('#platforms .platform-cell');
      await page.locator(`#btn${p}`).click();
      peers.push(page);
    }
    rooms.push({ code, peers });
  }
  await sleep(4000);
  let pass = 0, total = 0;
  const check = (n, ok, x = '') => { total++; if (ok) pass++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n} ${x}`); };
  for (const r of rooms) {
    const t = await r.peers[0].locator('#peer-count').innerText();
    check(`房 ${r.code} 人數`, /4 位玩家/.test(t), t);
  }
  // 各房同時、各自不同的答案
  const expected = rooms.map(() => new Array(40).fill(4));
  const perms = rooms.map(() => Array.from({ length: 10 }, () => { const a = [0,1,2,3]; for (let i=3;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];} return a; }));
  const t0 = Date.now();
  await Promise.all(rooms.map(async (r, ri) => {
    for (let layer = 0; layer < 10; layer++) {
      for (const [p, pg] of r.peers.entries()) {
        const idx = (9 - layer) * 4 + perms[ri][layer][p];
        const c = pg.locator(`#platforms .platform-cell[data-index="${idx}"]`);
        for (let k=0;k<4;k++){ try { await c.scrollIntoViewIfNeeded(); await c.click({timeout:3000}); break; } catch(e){ if(k==3) throw e; await sleep(200);} }
        expected[ri][idx] = p; await sleep(80);
      }
    }
  }));
  console.log(`同時填完 ${ROOMS} 房 × 4 人 × 10 層，耗時 ${Date.now() - t0}ms`);
  await sleep(4000);
  for (let ri = 0; ri < ROOMS; ri++) {
    const datas = await Promise.all(rooms[ri].peers.map(pg => pg.evaluate(() => roomData.slice())));
    check(`房 ${rooms[ri].code} 4 端皆等於該房預期 (無串房)`, datas.every(d => JSON.stringify(d) === JSON.stringify(expected[ri])));
  }
  // 一房重設不影響他房
  rooms[0].peers[0].on('dialog', d => d.accept());
  await rooms[0].peers[0].getByText('重設').first().click();
  await sleep(2500);
  const known = await Promise.all(rooms.map(r => r.peers[1].evaluate(() => roomData.filter(v => v !== 4).length)));
  check('房 0 重設後清空、其他房保持 40 格', known[0] === 0 && known.slice(1).every(k => k === 40), JSON.stringify(known));
  console.log(`\n通過 ${pass}/${total}（共 ${ROOMS * 4} 個連線）`);
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
