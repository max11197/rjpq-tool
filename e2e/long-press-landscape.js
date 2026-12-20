const { chromium, devices } = require('playwright');
const fs = require('fs');
const URL = process.env.E2E_URL || 'https://max11197.github.io/rjpq-tool/';
fs.mkdirSync('output', { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, total = 0;
const check = (n, ok, x = '') => { total++; if (ok) pass++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n} ${x}`); };

(async () => {
  const browser = await chromium.launch({ headless: process.env.E2E_HEADLESS === '1', slowMo: 250, args: ['--window-size=1000,800'] });
  const room = 'PL' + Math.random().toString(36).slice(2, 6).toUpperCase();
  const dctx = await browser.newContext({ viewport: { width: 900, height: 700 } });
  const desk = await dctx.newPage();
  const mctx = await browser.newContext({ ...devices['Pixel 7'] });
  const mob = await mctx.newPage();
  for (const [p, q] of [[desk, ''], [mob, '']]) { await p.goto(`${URL}?code=${room}`); await p.waitForSelector('#platforms .platform-cell'); }
  await sleep(2500);
  const cdp = await mctx.newCDPSession(mob);
  const cell = i => `#platforms .platform-cell[data-index="${i}"]`;
  const center = async sel => { await mob.locator(sel).scrollIntoViewIfNeeded(); const b = await mob.locator(sel).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  const panelVisible = p => p.evaluate(() => getComputedStyle(document.getElementById('ox-panel')).display !== 'none');
  const val = (p, i) => p.evaluate(i => [roomData[i], xMarkData[i]], i);
  const center2 = async (p, sel) => { await p.locator(sel).scrollIntoViewIfNeeded(); const b = await p.locator(sel).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };

  await desk.locator('#btn0').click(); await mob.locator('#btn2').tap();

  // ===== 桌機：滑鼠長按 =====
  console.log('--- 桌機滑鼠長按 ---');
  let c = await center2(desk, cell(36)); // 第1層 平台1
  await desk.mouse.move(c.x, c.y); await desk.mouse.down(); await sleep(400);
  check('桌機長按 150ms 後出現 O/X 面板', await panelVisible(desk));
  const o = await center2(desk, '#ox-o'); await desk.mouse.move(o.x, o.y, { steps: 8 }); await sleep(300);
  await desk.mouse.up(); await sleep(1200);
  check('放開在 O → P1 設為正解並同步到手機', (await val(desk, 36))[0] === 0 && (await val(mob, 36))[0] === 0);
  check('放開後面板關閉', !(await panelVisible(desk)));

  c = await center2(desk, cell(38));
  await desk.mouse.move(c.x, c.y); await desk.mouse.down(); await sleep(400);
  const xb = await center2(desk, '#ox-x'); await desk.mouse.move(xb.x, xb.y, { steps: 8 }); await sleep(300);
  await desk.mouse.up(); await sleep(1200);
  check('放開在 X → P1 在該格打 X 並同步', (await val(desk, 38))[1] === 1 && (await val(mob, 38))[1] === 1);

  c = await center2(desk, cell(39));
  await desk.mouse.move(c.x, c.y); await desk.mouse.down(); await sleep(400);
  await desk.mouse.move(c.x + 5, c.y + 150, { steps: 6 }); await sleep(300); // 移到面板外放開
  await desk.mouse.up(); await sleep(800);
  check('滑鼠放在面板外 → 取消、不改動', JSON.stringify(await val(desk, 39)) === '[4,0]' && !(await panelVisible(desk)));

  // ===== 手機直向：觸控長按 =====
  console.log('--- 手機直向觸控長按 ---');
  await mob.screenshot({ path: 'output/m_portrait.png' });
  c = await center(cell(37));
  await touch('touchStart', c.x, c.y); await sleep(250);
  check('觸控 250ms 尚未出面板(門檻 400ms)', !(await panelVisible(mob)));
  await sleep(350);
  check('觸控 600ms 出現面板', await panelVisible(mob));
  await touch('touchEnd'); await sleep(600);
  check('原地放開 → 面板保留(sticky)', await panelVisible(mob));
  await mob.screenshot({ path: 'output/m_panel.png' });
  const xo = await center('#ox-x');
  await touch('touchStart', xo.x, xo.y); await touch('touchEnd'); await sleep(1500);
  check('點面板 X → P3 打 X 並同步到桌機', ((await val(desk, 37))[1] & 4) === 4, JSON.stringify(await val(desk, 37)));
  check('執行後面板關閉', !(await panelVisible(mob)));

  // 點其他地方只關閉面板
  c = await center(cell(32));
  await touch('touchStart', c.x, c.y); await sleep(600); await touch('touchEnd'); await sleep(400);
  const away = await center('#path');
  await touch('touchStart', away.x, away.y); await touch('touchEnd'); await sleep(800);
  check('點面板外 → 只關閉面板、不改盤面', !(await panelVisible(mob)) && JSON.stringify(await val(mob, 32)) === '[4,0]');

  // 觸控滑動超過 10px → 視為捲動，取消長按
  c = await center(cell(33));
  await touch('touchStart', c.x, c.y); await sleep(100); await touch('touchMove', c.x, c.y - 30); await sleep(600); await touch('touchEnd'); await sleep(500);
  check('觸控移動 >10px → 取消長按、無面板', !(await panelVisible(mob)));

  // 觸控滑到 O 放開
  c = await center(cell(34));
  await touch('touchStart', c.x, c.y); await sleep(600);
  const oo = await center('#ox-o');
  for (let i = 1; i <= 6; i++) await touch('touchMove', c.x + (oo.x - c.x) * i / 6, c.y + (oo.y - c.y) * i / 6);
  await sleep(300); await touch('touchEnd'); await sleep(1500);
  check('長按後滑到 O 放開 → P3 設為正解並同步', (await val(desk, 34))[0] === 2 && (await val(mob, 34))[0] === 2, JSON.stringify(await val(desk, 34)));

  // ===== 手機橫向 =====
  console.log('--- 手機橫向 ---');
  await mob.setViewportSize({ width: 915, height: 412 }); await sleep(1500);
  await mob.screenshot({ path: 'output/m_landscape.png' });
  const lay = await mob.evaluate(() => {
    const m = document.querySelector('.container-main'); const cs = getComputedStyle(m);
    const pl = document.getElementById('platforms').getBoundingClientRect();
    const hdr = document.querySelector('.header-section').getBoundingClientRect();
    return { display: cs.display, cols: cs.gridTemplateColumns, platformsLeft: Math.round(pl.left), platformsW: Math.round(pl.width), headerRight: Math.round(hdr.right), scrollW: document.documentElement.scrollWidth, vw: innerWidth };
  });
  console.log('橫向版面:', JSON.stringify(lay));
  check('橫向 .container-main 為 grid', lay.display === 'grid');
  check('橫向左控制、右平台(平台在標頭右側)', lay.platformsLeft >= lay.headerRight - 5, `${lay.platformsLeft} >= ${lay.headerRight}`);
  check('橫向無水平溢出', lay.scrollW <= lay.vw + 1);
  const rows = await mob.evaluate(() => { const r = [...document.querySelectorAll('#platforms .platform-cell')].map(e => e.getBoundingClientRect()); return { top: Math.round(Math.min(...r.map(x => x.top))), bottom: Math.round(Math.max(...r.map(x => x.bottom))), vh: innerHeight }; });
  console.log('橫向平台上下緣:', JSON.stringify(rows));

  // 橫向長按
  await mob.evaluate(() => document.getElementById('platforms').scrollIntoView());
  const target = await mob.evaluate(() => { const e = [...document.querySelectorAll('#platforms .platform-cell')].find(x => { const r = x.getBoundingClientRect(); return r.top > 40 && r.bottom < innerHeight - 40 && !x.className.match(/active|x-mark|inferred/); }); return e && +e.dataset.index; });
  c = await center(cell(target));
  await touch('touchStart', c.x, c.y); await sleep(600); await touch('touchEnd'); await sleep(500);
  check('橫向長按出現面板', await panelVisible(mob));
  await mob.screenshot({ path: 'output/m_landscape_panel.png' });
  const pr = await mob.evaluate(() => { const r = document.getElementById('ox-panel').getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; });
  check('橫向面板完整在畫面內', pr);
  const ox = await center('#ox-o'); await touch('touchStart', ox.x, ox.y); await touch('touchEnd'); await sleep(1500);
  check('橫向點 O → 設為正解並同步', (await val(desk, target))[0] === 2, `index ${target}`);

  console.log(`\n通過 ${pass}/${total}`);
  await sleep(8000);
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
