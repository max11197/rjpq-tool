const { chromium, devices } = require('playwright');
const fs = require('fs');
const URL = process.env.E2E_URL || 'https://max11197.github.io/rjpq-tool/';
fs.mkdirSync('output', { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch();
  const room = 'PX' + Math.random().toString(36).slice(2, 6).toUpperCase();
  const mk = async (opts, q = '') => {
    const ctx = await browser.newContext(opts); const page = await ctx.newPage();
    await page.goto(`${URL}?code=${room}${q}`); await page.waitForSelector('#platforms .platform-cell'); return page;
  };
  const desk = await mk({ viewport: { width: 1280, height: 800 } });
  const mob = await mk({ ...devices['Pixel 7'] });
  const obs = await mk({ viewport: { width: 1280, height: 800 } }, '&obs=1');
  await sleep(3000);
  await desk.locator('#btn0').click(); await mob.locator('#btn2').tap();
  const cell = i => `#platforms .platform-cell[data-index="${i}"]`;
  // 手機 P3 開 X 模式，點第 1 層(row 9)平台 1、2
  await mob.locator('#chkXMode2').evaluate(e => e.click());
  await mob.locator(cell(36)).tap(); await mob.locator(cell(37)).tap();
  // 桌機 P1 也在 36 打 X → 疊加
  await desk.locator('#chkXMode0').evaluate(e => e.click());
  await desk.locator(cell(36)).click();
  await sleep(2000);
  const xs = await Promise.all([desk, mob, obs].map(p => p.evaluate(() => [xMarkData[36], xMarkData[37]])));
  console.log('X 遮罩 [36,37] 桌機/手機/觀察者:', JSON.stringify(xs), '預期 [5,4]');
  // 重設（桌機）
  desk.on('dialog', d => d.accept()); await desk.getByText('重設').first().click(); await sleep(500);
  const ok = desk.locator('text=確定').last();
  console.log('確認框按鈕數:', await desk.locator('button:visible').allInnerTexts());
  await desk.locator('button:visible', { hasText: /確|是|OK/ }).last().click().catch(() => console.log('找不到確認鈕'));
  await sleep(2000);
  const after = await Promise.all([desk, mob, obs].map(p => p.evaluate(() => xMarkData.filter(v => v).length + roomData.filter(v => v !== 4).length)));
  console.log('重設後各端殘留標記數:', after, '預期 [0,0,0]');
  await browser.close();
})();
