// The window with saved orders and no Amazon to reach: months not scanned yet, what the
// Update button says on each tab, opening a month from Trends, gift cards in Prices.
const { chromium, EXT, OUT } = require('./setup'),
  fs = require('fs'),
  assert = require('assert');
const now = new Date();
const ym = m => {
  const d = new Date(now.getFullYear(), now.getMonth() - m, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
// As the button writes it: "November", or "Nov 2025" in another year.
const name = m => {
  const d = new Date(now.getFullYear(), now.getMonth() - m, 1);
  return d.toLocaleDateString('en-US', d.getFullYear() === now.getFullYear() ? { month: 'long' } : { month: 'short', year: 'numeric' });
};
const SITE = 'https://www.amazon.com';
let n = 0;
const order = (month, amount, title, x = {}) => ({ id: `111-${++n}`, date: `${ym(month)}-01`, amount, productNames: [title], productName: title, asins: [], origin: SITE, refundedAmount: 0, ...x });

(async () => {
  const prof = OUT + '/profile-mo';
  fs.rmSync(prof, { recursive: true, force: true });
  const c = await chromium.launchPersistentContext(prof, {
    channel: 'chromium',
    headless: true,
    viewport: { width: 420, height: 680 },
    deviceScaleFactor: 2,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--host-resolver-rules=MAP * ~NOTFOUND', '--no-proxy-server'],
  });
  const sw = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'));
  await sw.evaluate(() => { beginScan = async () => {}; });
  const set = o => sw.evaluate(o => chrome.storage.local.set(o), o);
  const list = [
    order(0, 120, 'Acme Lamp'), order(0, 17.96, '$10 Acme Gift Card [Digital Code]'), order(0, 17.96, '$10 Acme Gift Card [Digital Code]'),
    order(1, 1470.37, 'Acme Desk'), order(1, 5, 'Acme Tea'), order(0, 8, 'Acme Tea'),
    order(1, 9.99, 'Acme Reading Glasses', { refundedAmount: 9.99, refundComplete: true }),
  ];
  await set({
    budget: 1000, amazonOrigin: SITE, lastScan: Date.now(),
    orders: Object.fromEntries(list.map(o => [o.id, o])),
    // Three months back was read and had nothing. Two months back never was.
    completedMonths: Object.fromEntries([0, 1, 3].map(m => [`${SITE}|${ym(m)}`, { at: Date.now(), total: 9, full: true }])),
  });
  const p = await c.newPage(),
    errs = [];
  p.setDefaultTimeout(6000);
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(`chrome-extension://${sw.url().split('/')[2]}/popup.html`);
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('#orders-list .item');
  const text = s => p.innerText(s);
  const shot = s => p.screenshot({ path: OUT + `/months-${s}.png` });
  const label = () => text('#scan-label');
  const ok = m => console.log('ok  ', m);

  assert.equal(await text('#orders-headline'), 'You spent $163.92');
  assert.match(await text('#orders-sub'), /^\$836\.08 left with \d+ days? to go$/);
  assert.equal(await label(), `Update ${name(0)}`);
  assert.match(await text('#last-scan'), /Updated\n\d+:\d\d [AP]M/);
  await shot('now');
  await p.selectOption('#orders-sort', 'name-asc');
  assert.deepEqual(await p.locator('#orders-list .item-name').allInnerTexts(), ['$10 Acme Gift Card [Digital Code]', '$10 Acme Gift Card [Digital Code]', 'Acme Lamp', 'Acme Tea']);
  assert.equal(await p.locator('#orders-list .day').count(), 0);
  assert.equal(await p.locator('#orders-list .item-note').count(), 4, 'each row says its date');
  await shot('by-name');
  await p.selectOption('#orders-sort', 'date-desc');
  ok('orders can be sorted by name');

  await p.click('#prev-month');
  assert.equal(await text('#orders-headline'), 'You spent $1,475.37');
  assert.equal(await text('#orders-sub'), '$475.37 over');
  assert.equal(await label(), `Update ${name(1)}`);
  await shot('over');
  ok('what was spent comes first, then how that compares with the budget');

  await p.click('#prev-month');
  assert.equal(await text('#orders-headline'), 'Not scanned yet');
  assert((await text('#orders-list')).includes(`hasn't been scanned yet. Click "Update ${name(2)}" below`));
  assert(await p.isHidden('#orders-toolbar'));
  assert(!/\$/.test(await text('#tab-orders .head-row ~ *')));
  await shot('unscanned');
  await set({ scanStatus: { scanning: true, startedAt: Date.now(), startMonth: ym(2), targetMonth: ym(2), pages: 0, step: 'opening', progress: { month: 1, of: 1, pct: 0 } } });
  await p.waitForFunction(() => document.querySelector('#scan-label').textContent === 'Opening Amazon');
  assert.equal(await text('#orders-headline'), 'Reading your orders');
  await set({ scanStatus: { scanning: true, startedAt: Date.now(), startMonth: ym(2), targetMonth: ym(2), pages: 2, step: 'finding', progress: { month: 1, of: 1, pct: 0 } } });
  await p.waitForFunction(t => document.querySelector('#scan-label').textContent === t, `Finding ${name(2)}`);
  assert((await text('#last-scan')).includes('2 pages checked'));
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await shot('finding');
  await set({ scanStatus: null });
  await p.waitForFunction(() => document.querySelector('#orders-headline').textContent === 'Not scanned yet');
  await p.click('#prev-month');
  assert.equal(await text('#orders-headline'), 'You spent $0.00');
  assert.equal(await text('#orders-list'), 'No orders found for this month.');
  ok('a month never scanned says so, and an empty one that was scanned says that');

  await p.click('[data-tab=trends]');
  assert.equal(await label(), 'Update 3 months');
  await p.click('[data-months="6"]');
  assert.equal(await label(), 'Update 6 months');
  await p.locator('#trends-tbody tr').first().locator('td').last().click();
  assert(await p.isVisible('#tab-orders'));
  assert.equal(await text('#orders-headline'), 'You spent $1,475.37');
  await p.click('[data-tab=trends]');
  await p.locator('#trends-tbody button').first().focus();
  await p.keyboard.press('Enter');
  assert(await p.isVisible('#tab-orders'));
  ok('Trends: a click anywhere on a row, or Enter, opens that month');

  await p.click('[data-tab=holds]');
  assert(await p.isHidden('#scan-btn'));
  await p.click('[data-tab=returns]');
  assert.equal(await label(), 'Update returns');
  await p.waitForSelector('#returns-list .item');
  assert.equal(await p.locator('#returns-list a.item, #orders-list a.item').count(), 0, 'a row is not a link');
  assert.deepEqual(await p.locator('#returns-list .entry').first().locator('.row-links > *').allInnerTexts(), ['Open Order']); // no product link was saved
  await shot('returns');
  await p.click('[data-tab=prices]');
  assert(await p.isHidden('#scan-btn'));
  assert.deepEqual(await p.locator('#prices-scan button').evaluateAll(bs => bs.map(b => b.getAttribute('aria-label'))), ['Scan last 3 months', 'Scan last 6 months', 'Scan last 12 months']);
  await p.waitForSelector('#prices-list .price');
  assert.deepEqual(await p.locator('#prices-list .item-name').allInnerTexts(), ['Acme Tea']);
  assert(await p.isHidden('#prices-aside'));
  await p.fill('#prices-search', 'gift card');
  await p.waitForFunction(() => document.querySelector('#prices-list').innerText.includes('Gift Card'));
  assert.equal(await p.locator('#prices-list .sub-toggle').count(), 0);
  ok('the button names what it reads, and gift cards show in Prices only when searched for');

  // The three buttons: what each one reads, and what an empty tab says before and after.
  await p.fill('#prices-search', '');
  await sw.evaluate(() => { globalThis.asked = []; beginScan = async (...a) => { asked.push(a.slice(1, 3)); }; });
  for (const n of [3, 6, 12]) {
    await p.click(`[data-scan-months="${n}"]`);
    await p.waitForTimeout(200);
  }
  assert.deepEqual(await sw.evaluate(() => asked), [[ym(0), ym(2)], [ym(0), ym(5)], [ym(0), ym(11)]]);
  await p.mouse.move(200, 480);
  await p.setViewportSize({ width: 404, height: 680 });
  await p.waitForTimeout(100);
  await shot('prices');
  const empty = async (n, re) => {
    await set({ orders: {}, completedMonths: Object.fromEntries([...Array(n).keys()].map(m => [`${SITE}|${ym(m)}`, { at: Date.now(), total: 9, full: true }])) });
    await p.waitForFunction(re => new RegExp(re).test(document.querySelector('#prices-list').innerText), re);
    await shot('prices-empty-' + n);
  };
  await empty(1, 'Choose how far back to scan');
  await empty(3, 'last 3 months. Click 6 months or 12 months');
  await empty(6, 'last 6 months. Click 12 months');
  await empty(12, 'Nothing to compare in the last 12 months');
  // While scanning, one button takes the row. Everything fits in a narrow window too.
  await set({ scanStatus: { scanning: true, startedAt: Date.now(), monthFound: 12, currentScanMonth: ym(3), targetMonth: ym(0), startMonth: ym(5), progress: { month: 4, of: 6, pct: 50 } } });
  await p.waitForFunction(() => document.querySelector('#scan-label').textContent === 'Month 4 of 6');
  assert(await p.isHidden('#prices-scan'));
  assert.match(await text('#prices-list'), /^Reading your orders/);
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await shot('prices-scanning');
  await set({ scanStatus: null });
  await p.waitForSelector('#prices-scan', { state: 'visible' });
  await p.setViewportSize({ width: 320, height: 680 });
  await p.waitForTimeout(100);
  await shot('prices-narrow');
  assert(await p.evaluate(() => [...document.querySelectorAll('.scan-last button')].every(b => b.scrollWidth <= b.clientWidth && b.getBoundingClientRect().right <= innerWidth)));

  await p.click('[data-tab=orders]');
  assert(await p.isHidden('#prices-scan'));
  assert.equal(await label(), `Update ${name(1)}`); // the month being looked at
  ok('Prices: Scan last 3, 6 or 12 months, and an empty tab says what to click');

  console.log('errors:', errs.length ? errs : 'none');
  await c.close();
  process.exit(errs.length ? 1 : 0);
})().catch(e => {
  console.error('FAIL', e);
  process.exit(1);
});
