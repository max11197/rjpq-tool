// 容量上限與節流：入口統計、每房連線上限、全站房間上限、送出節流、閒置斷線
// 會依目前全站已有的房間數，開到剛好滿 RJPQ.LIMITS.maxRooms 間來測試，結束後全部關閉。
const { chromium } = require('playwright');
const URL = process.env.E2E_URL || 'https://max11197.github.io/rjpq-tool/';
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ headless: process.env.E2E_HEADLESS !== '0' });
  const ctx = await browser.newContext({ viewport: { width: 700, height: 900 } });
  const tag = Math.random().toString(36).slice(2, 5).toUpperCase();
  let pass = 0, total = 0;
  const check = (n, ok, x = '') => { total++; if (ok) pass++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n} ${x}`); };
  const errors = [];

  /** 開一個分頁進房；回傳 page 與該頁跳出的 alert 文字 */
  async function openRoom(code, { wait = true } = {}) {
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.alerts = [];
    page.on('dialog', d => { page.alerts.push(d.message()); d.accept(); });
    await page.goto(`${URL}?code=${code}&pwd=`);
    if (wait) await page.waitForFunction(() => document.getElementById('status-text').innerText.includes('已連線'), null, { timeout: 15000 });
    return page;
  }
  /** 等入口統計符合條件（統計有 1.5 秒合併加上 Presence 離開的延遲） */
  async function waitEntryStats(page, cond, ms = 15000) {
    let st;
    for (const end = Date.now() + ms; Date.now() < end;) {
      st = await readEntryStats(page);
      if (cond(st)) return st;
      await sleep(500);
    }
    return st;
  }
  async function readEntryStats(page) {
    await page.waitForFunction(() => /目前 \d+ \/ \d+ 間房間/.test(document.getElementById('entry-stats').innerText), null, { timeout: 10000 });
    const t = await page.locator('#entry-stats').innerText();
    const [, rooms, max, users, maxUsers] = t.match(/目前 (\d+) \/ (\d+) 間房間・(\d+) \/ (\d+) 人在線/).map(Number);
    return { rooms, max, users, maxUsers, text: t };
  }

  // 1. 入口顯示統計
  const entry = await ctx.newPage();
  entry.on('pageerror', e => errors.push(e.message));
  await entry.goto(URL);
  const base = await readEntryStats(entry);
  check('入口顯示房間數與在線人數', true, base.text);

  // 2. 開一房 2 人，入口即時更新
  const roomA = `CAP${tag}A`;
  const a1 = await openRoom(roomA);
  const a2 = await openRoom(roomA);
  // 房內人數變動後合併約 1.5 秒才回報，最多等 10 秒
  let s2;
  for (let i = 0; i < 20; i++) {
    s2 = await readEntryStats(entry);
    if (s2.rooms === base.rooms + 1 && s2.users === base.users + 2) break;
    await sleep(500);
  }
  check('開房後入口房間數 +1、人數 +2', s2.rooms === base.rooms + 1 && s2.users === base.users + 2, s2.text);

  // 3. 送出節流：一次送 25 則，對方全部收到，且花費時間符合 burst 與每秒則數
  const lim = await a1.evaluate(() => RJPQ.LIMITS);
  const expectMs = (25 - lim.sendBurst) / lim.sendRate * 1000;
  const t0 = Date.now();
  await a1.evaluate(() => {
    for (let i = 0; i < 25; i++) {
      const v = i % 4;
      RJPQ.applyRemoteUpdate({ roomData, xMarkData }, i, v, 0);
      sendToRoom({ type: 'UPDATE', index: i, value: v, xValue: 0 });
    }
  });
  await a2.waitForFunction(() => roomData.slice(0, 25).every((v, i) => v === i % 4), null, { timeout: 15000 });
  const elapsed = Date.now() - t0;
  check('節流：25 則全部送達、不丟棄', true);
  check(`節流：超過 burst 的 ${25 - lim.sendBurst} 則約需 ${expectMs / 1000} 秒`,
    elapsed >= expectMs * 0.8 && elapsed < expectMs + 4000, `${elapsed}ms`);

  // 4. 每房連線上限：一房開到上限後，下一個人被拒絕
  const max = lim;
  const extra = [];
  for (let i = 2; i < max.maxRoomMembers; i++) extra.push(await openRoom(roomA));
  await sleep(2000);
  const over = await openRoom(roomA, { wait: false });
  await over.waitForURL(u => !u.search.includes('code='), { timeout: 15000 }).catch(() => { });
  check(`第 ${max.maxRoomMembers + 1} 個連線被拒絕`, over.alerts.some(t => t.includes('房間已有')), JSON.stringify(over.alerts));
  check('被拒絕後回到入口並帶入房號', await over.locator('#roomInput').inputValue() === roomA);
  await a1.waitForFunction(n => document.getElementById('peer-count').innerText.includes(`${n} 位玩家`),
    max.maxRoomMembers, { timeout: 8000 }).catch(() => { });
  const stillIn = await a1.evaluate(() => document.getElementById('peer-count').innerText);
  check('先進房的人不受影響', /8 位玩家/.test(stillIn), stillIn);

  // 4b. 滿房時重新整理：沿用原本身分，不被當成第 9 人、人數不多算、盤面由隊友傳回
  const idBefore = await a2.evaluate(() => myId);
  const counts = [];
  const sampler = setInterval(async () => {
    try { counts.push(await a1.evaluate(() => document.getElementById('peer-count').innerText)); } catch (e) { }
  }, 200);
  a2.alerts.length = 0;
  await a2.reload();
  await a2.waitForFunction(() => roomReady && !awaitingSync, null, { timeout: 15000 });
  await sleep(3000);
  clearInterval(sampler);
  check('滿房時重新整理不會被擋', a2.alerts.length === 0 && a2.url().includes('code='), JSON.stringify(a2.alerts));
  check('重新整理沿用同一個成員代號', await a2.evaluate(() => myId) === idBefore);
  const overCount = counts.filter(t => /(9|10) 位玩家/.test(t));
  check('重新整理期間人數不會多算', overCount.length === 0, `取樣 ${counts.length} 次，多算 ${overCount.length} 次`);
  const [d1, d2] = await Promise.all([a1, a2].map(p => p.evaluate(() => JSON.stringify(roomData))));
  check('重新整理後盤面由隊友傳回', d1 === d2 && JSON.parse(d2).some(v => v !== 4));
  for (const p of extra) await p.close();
  await over.close();

  // 5. 全站人數上限：另開一個把 maxUsers 調成「目前人數」的瀏覽器環境，不必真的開 40 個分頁
  const cur = await waitEntryStats(entry, st => st.users === base.users + 2);
  const small = await browser.newContext({ viewport: { width: 700, height: 900 } });
  await small.addInitScript(limit => {
    let api;
    Object.defineProperty(window, 'RJPQ', {
      configurable: true,
      get: () => api,
      set: v => { api = v; api.LIMITS.maxUsers = limit; }
    });
  }, cur.users);
  const sEntry = await small.newPage();
  sEntry.on('pageerror', e => errors.push(e.message));
  await sEntry.goto(URL);
  const sStats = await readEntryStats(sEntry);
  check('人數已滿時入口顯示已滿', sStats.text.includes('已滿') && sStats.maxUsers === cur.users, sStats.text);
  await sEntry.locator('#btnCreate').click();
  await sleep(500);
  check('人數已滿時入口建立新房間被擋下', !sEntry.url().includes('code='), await sEntry.locator('#setup-error').innerText());
  const sNew = await small.newPage();
  sNew.alerts = [];
  sNew.on('dialog', d => { sNew.alerts.push(d.message()); d.accept(); });
  await sNew.goto(`${URL}?code=CAP${tag}U&pwd=`);
  await sNew.waitForURL(u => !u.search.includes('code='), { timeout: 15000 }).catch(() => { });
  check('人數已滿時新房間被拒絕', sNew.alerts.some(t => t.includes('在線人數已達上限')), JSON.stringify(sNew.alerts));
  const sOld = await small.newPage();
  sOld.alerts = [];
  sOld.on('dialog', d => { sOld.alerts.push(d.message()); d.accept(); });
  await sOld.goto(`${URL}?code=${roomA}&pwd=`);
  await sOld.waitForFunction(() => document.getElementById('status-text').innerText.includes('已連線'), null, { timeout: 15000 });
  check('人數已滿時既有房間仍可加入', sOld.alerts.length === 0);
  await sOld.close();

  // 5b. 獨自一人、全站人數已滿時重新整理：沿用身分放行（房間可能已暫時從統計消失）
  await small.close();
  const small2 = await browser.newContext({ viewport: { width: 700, height: 900 } });
  await small2.addInitScript(limit => {
    let api;
    Object.defineProperty(window, 'RJPQ', {
      configurable: true, get: () => api, set: v => { api = v; api.LIMITS.maxUsers = limit; }
    });
  }, cur.users + 1);
  const solo2 = await small2.newPage();
  solo2.alerts = [];
  solo2.on('dialog', d => { solo2.alerts.push(d.message()); d.accept(); });
  await solo2.goto(`${URL}?code=CAP${tag}S&pwd=`);
  await solo2.waitForFunction(() => roomReady, null, { timeout: 15000 });
  await waitEntryStats(entry, st => st.users === cur.users + 1);
  await solo2.reload();
  await solo2.waitForFunction(() => roomReady, null, { timeout: 15000 }).catch(() => { });
  check('獨自一人、全站已滿時重新整理仍可回到房間', solo2.alerts.length === 0 && solo2.url().includes('code='),
    JSON.stringify(solo2.alerts));
  await small2.close();

  // 6. 全站房間上限：補滿到上限，新房間被拒絕、既有房間仍可加入
  await sleep(3000);
  const now = await readEntryStats(entry);
  const fillers = [];
  for (let i = now.rooms; i < max.maxRooms; i++) fillers.push(await openRoom(`CAP${tag}F${i}`));
  await sleep(4000);
  const full = await readEntryStats(entry);
  check('入口顯示房間已滿', full.rooms >= max.maxRooms && full.text.includes('已滿'), full.text);
  await entry.locator('#btnCreate').click();
  await sleep(500);
  check('入口建立新房間被擋下', entry.url() === URL || !entry.url().includes('code='),
    await entry.locator('#setup-error').innerText());
  const rejected = await openRoom(`CAP${tag}X`, { wait: false });
  await rejected.waitForURL(u => !u.search.includes('code='), { timeout: 15000 }).catch(() => { });
  check('房間數已滿時，新房間被拒絕', rejected.alerts.some(t => t.includes('房間已達上限')), JSON.stringify(rejected.alerts));
  const a3 = await openRoom(roomA);
  check('房間數已滿時，既有房間仍可加入', a3.alerts.length === 0);
  await a3.close();
  await rejected.close();
  for (const p of fillers) await p.close();

  // 7. 閒置斷線與重新連線（把閒置時間暫時改短）
  await a1.evaluate(() => { RJPQ.LIMITS.idleMs = 1000; });
  await a2.evaluate(() => { RJPQ.LIMITS.idleMs = 1000; });
  await sleep(1500);
  await a1.evaluate(() => checkIdle());
  await a2.evaluate(() => checkIdle());
  check('閒置後顯示斷線提示', await a1.locator('#idle-banner').isVisible());
  await a1.evaluate(() => { RJPQ.LIMITS.idleMs = 30 * 60 * 1000; });
  await a2.evaluate(() => { RJPQ.LIMITS.idleMs = 30 * 60 * 1000; });
  await a2.locator('#idle-banner button').click();
  await a2.waitForFunction(() => document.getElementById('status-text').innerText.includes('已連線'), null, { timeout: 15000 });
  await a1.locator('#idle-banner button').click();
  await a1.waitForFunction(() => document.getElementById('status-text').innerText.includes('已連線'), null, { timeout: 15000 });
  // 剛連上時會收到 INIT 覆蓋盤面，等同步完成再操作
  await a1.waitForFunction(() => !awaitingSync, null, { timeout: 10000 });
  await a2.waitForFunction(() => !awaitingSync, null, { timeout: 10000 });
  await a1.evaluate(() => { RJPQ.applyRemoteUpdate({ roomData, xMarkData }, 39, 2, 0); sendToRoom({ type: 'UPDATE', index: 39, value: 2, xValue: 0 }); });
  await sleep(2000);
  check('重新連線後可同步', await a2.evaluate(() => roomData[39] === 2));
  const pc = await a2.locator('#peer-count').innerText();
  check('重新連線後人數正確', /2 位玩家/.test(pc), pc);

  check('頁面無 JS 錯誤', errors.length === 0, errors.join(' | '));
  console.log(`\n通過 ${pass}/${total}`);
  await browser.close();
  process.exit(pass === total ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
