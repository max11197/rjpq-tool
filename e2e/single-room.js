const { chromium, devices } = require('playwright');
const fs = require('fs');
const URL = process.env.E2E_URL || 'https://max11197.github.io/rjpq-tool/';
fs.mkdirSync('output', { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };

(async () => {
  const browser = await chromium.launch();
  const room = 'PW' + Math.random().toString(36).slice(2, 6).toUpperCase();
  const specs = [
    { name: 'P1 桌機', player: 0, ctx: { viewport: { width: 1280, height: 800 } } },
    { name: 'P2 桌機', player: 1, ctx: { viewport: { width: 1280, height: 800 } } },
    { name: 'P3 手機(Pixel 7)', player: 2, ctx: { ...devices['Pixel 7'] }, mobile: true },
    { name: 'P4 手機(iPhone 14)', player: 3, ctx: { ...devices['iPhone 14'] }, mobile: true },
    { name: 'OBS 觀察者', player: -1, ctx: { viewport: { width: 1280, height: 800 } } },
  ];
  const peers = [];
  const errors = [];
  for (const s of specs) {
    const ctx = await browser.newContext(s.ctx);
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(`${s.name}: ${e.message}`));
    page.on('console', m => { if (m.type() === 'error') errors.push(`${s.name} console: ${m.text()}`); });
    await page.goto(`${URL}?code=${room}${s.player < 0 ? '&obs=1' : ''}`);
    await page.waitForSelector('#platforms .platform-cell', { timeout: 20000 });
    peers.push({ ...s, page });
    await sleep(800);
  }
  console.log('房號', room);
  await sleep(3000);
  for (const p of peers) {
    console.log(p.name, '|', await p.page.locator('#peer-count').innerText(), '|', await p.page.locator('#status-text').innerText());
  }

  const tap = async (p, sel) => {
    const c = p.page.locator(sel);
    await c.scrollIntoViewIfNeeded();
    if (p.mobile) await c.tap(); else await c.click();
  };
  const cellSel = idx => `#platforms .platform-cell[data-index="${idx}"]`;

  for (const p of peers) {
    if (p.player < 0) { check(`${p.name} 無玩家按鈕`, !(await p.page.locator('#btn0').isVisible())); continue; }
    await tap(p, `#btn${p.player}`);
  }

  const perm = [];
  for (let layer = 0; layer < 10; layer++) {
    const a = [0, 1, 2, 3];
    for (let i = 3; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    perm.push(a);
  }
  const expected = new Array(40).fill(4);
  for (let layer = 0; layer < 10; layer++) {
    const row = 9 - layer;
    for (const p of peers) {
      if (p.player < 0) continue;
      if (p.player === 3 && layer === 9) continue; // P4 第 10 層留給推算
      const idx = row * 4 + perm[layer][p.player];
      await tap(p, cellSel(idx));
      expected[idx] = p.player;
      await sleep(120);
    }
  }
  await sleep(2500);

  for (const p of peers) {
    const data = await p.page.evaluate(() => roomData.slice());
    const same = JSON.stringify(data) === JSON.stringify(expected);
    check(`${p.name} 盤面與預期一致`, same, same ? '' : `\n  got ${data}\n  exp ${expected}`);
  }
  const want = perm[9][3];
  const infer = await peers[4].page.evaluate(() => boardAnalysis.inferred.slice(0, 4));
  check('觀察者看到第 10 層 P4 推算', infer[want] === 3, JSON.stringify(infer));

  const pathTxt = await Promise.all(peers.map(p => p.page.locator('#path').innerText()));
  peers.forEach((p, i) => {
    if (p.player < 0) { check(`${p.name} 路線未選玩家顯示 ?`, /^\?+ \?+$/.test(pathTxt[i]), pathTxt[i]); return; }
    const exp = perm.map(a => a[p.player] + 1);
    const e = exp.slice(0, 5).join('') + ' ' + exp.slice(5).join('');
    check(`${p.name} 路線字串`, pathTxt[i] === e, `${pathTxt[i]} vs ${e}`);
  });

  // P4 手機點推算格 → 轉正解並同步
  await tap(peers[3], cellSel(want));
  await sleep(2000);
  const owners = await Promise.all(peers.map(p => p.page.evaluate(i => roomData[i], want)));
  check('P4 點推算格後各端同步為 P4 正解', owners.every(v => v === 3), JSON.stringify(owners));

  // 觀察者點擊不應改動盤面
  const snap = await peers[0].page.evaluate(() => roomData.slice());
  await peers[4].page.locator(cellSel(1)).click({ force: true }).catch(() => {});
  await sleep(1500);
  const snaps = await Promise.all(peers.map(p => p.page.evaluate(() => roomData.slice())));
  check('觀察者點擊不改動盤面', snaps.every(s => JSON.stringify(s) === JSON.stringify(snap)));

  // P3 手機打 X（開 X 模式後點非正解格），各端同步
  await peers[2].page.evaluate(() => document.getElementById('chkXMode2').click());
  const xIdx = 4 * 4 + ((perm[5][2] + 1) % 4);
  const hadOwner = expected[xIdx] !== 4;
  await tap(peers[2], cellSel(xIdx));
  await sleep(1500);
  const xs = await Promise.all(peers.map(p => p.page.evaluate(i => xMarkData[i], xIdx)));
  console.log('X 遮罩各端:', xs, '(該格原本有正解:', hadOwner, ')');
  check('X 標記各端一致（該格已有他人正解時會被確認框擋下，詳見 x-mark-reset.js）', xs.every(v => v === xs[0]));

  await peers[2].page.screenshot({ path: 'output/mobile_p3.png' });
  await peers[4].page.screenshot({ path: 'output/obs.png' });

  // 重設（原生 confirm 對話框）
  peers[0].page.on('dialog', d => d.accept());
  await peers[0].page.getByText('重設').first().click();
  await sleep(2500);
  const left = await Promise.all(peers.map(p => p.page.evaluate(() => roomData.filter(v => v !== 4).length + xMarkData.filter(v => v).length)));
  check('重設後各端盤面清空', left.every(v => v === 0), JSON.stringify(left));

  console.log('頁面錯誤:', errors.length ? errors : '無');
  console.log(`\n通過 ${results.filter(Boolean).length}/${results.length}`);
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
