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
  // This month is in the graph and the table, but a part month would pull the average down.
  const month = m => new Date(now.getFullYear(), now.getMonth() - m, 1).toLocaleDateString('en-US', { month: 'long' });
  assert.deepEqual([await p.locator('#trends-tbody tr').count(), await p.locator('.chart-col').count(), await p.locator('.chart-col-now').count()], [6, 6, 1]);
  assert.match(await p.locator('#trends-tbody tr').first().innerText(), new RegExp(`^${month(0)} \\d+\\s*so far`));
  assert.match(await text('#trends-sub'), new RegExp(`${month(0)} isn't counted yet\\. \\d months? ha`));
  await shot('trends');
  await p.locator('#trends-tbody tr').nth(1).locator('td').last().click();
  assert(await p.isVisible('#tab-orders'));
  assert.equal(await text('#orders-headline'), 'You spent $1,475.37');
  await p.click('[data-tab=trends]');
  await p.locator('#trends-tbody button').nth(1).focus();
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
  const range = n => `#tab-prices [data-months="${n}"]`;
  assert.equal(await label(), 'Update 6 months'); // its own choice, not the one made on Trends
  assert.deepEqual(await p.locator('#tab-prices .range-btn').allInnerTexts(), ['3', '6 months', '12']);
  await p.waitForSelector('#prices-list .price');
  assert.deepEqual(await p.locator('#prices-list .item-name').allInnerTexts(), ['Acme Tea']);
  assert(await p.isHidden('#prices-aside'));
  await p.fill('#prices-search', 'gift card');
  await p.waitForFunction(() => document.querySelector('#prices-list').innerText.includes('Gift Card'));
  assert.equal(await p.locator('#prices-list .sub-toggle').count(), 0);
  ok('the button names what it reads, and gift cards show in Prices only when searched for');

  // The switch sets the months the list covers and the ones the button reads, this month included.
  await p.fill('#prices-search', '');
  const all = (await sw.evaluate(() => chrome.storage.local.get('orders'))).orders, sample = Object.values(all)[0];
  const buy = (m, amount) => ({ ...sample, id: `mug-${m}`, date: `${ym(m)}-01`, amount, refundedAmount: 0, status: 'delivered', shipTo: undefined, productName: 'Acme Mug', productNames: ['Acme Mug'], asins: ['B0ACMEMUG1'], itemAsins: ['B0ACMEMUG1'] });
  const mugs = [[0, 18], [2, 16], [3, 14], [5, 12], [6, 10], [11, 8], [12, 6]].map(a => buy(...a));
  await set({ orders: Object.fromEntries(mugs.map(o => [o.id, o])), completedMonths: {} });
  await sw.evaluate(() => { globalThis.asked = []; beginScan = async (...a) => { asked.push(a.slice(1, 3)); }; });
  for (const [n, count, first, gap] of [[3, 2, '$16.00', '1 month hasn\'t'], [6, 4, '$12.00', '2 months haven\'t'], [12, 6, '$8.00', '6 months haven\'t']]) {
    await p.click(range(n));
    await p.waitForFunction(c => document.querySelector('#prices-list').innerText.includes(`Bought ${c} times`), count);
    assert.equal(await p.locator('#prices-list .price-end strong').first().innerText(), first);
    assert.equal(await text('#prices-sub'), `Items you frequently purchase. ${gap} been scanned.`);
    assert.equal(await label(), `Update ${n} months`);
    await p.click('#scan-btn');
    await p.waitForTimeout(200);
  }
  assert.deepEqual(await sw.evaluate(() => asked), [[ym(0), ym(2)], [ym(0), ym(5)], [ym(0), ym(11)]]);
  assert.equal(await p.innerText('#tab-prices .range-active'), '12 months');
  await p.click('[data-tab=trends]');
  assert.equal(await label(), 'Update 6 months');
  const average = () => text('#trends-headline');
  assert.equal(await average(), '$14 a month'); // 16, 14 and 12, not this month's 18
  await p.click('#scan-btn');
  await p.waitForTimeout(200);
  assert.deepEqual(await sw.evaluate(() => asked.at(-1)), [ym(0), ym(5)]); // the months it shows
  // A new user, with only this month read, and a month that has just begun.
  await set({ orders: { m: mugs[0] }, budget: 100 });
  await p.waitForFunction(() => document.querySelector('#trends-headline').textContent === '$18 so far');
  assert.equal(await text('#trends-sub'), `Spent in ${month(0)}. There's no finished month to average yet. Click "Update 6 months" below to read earlier ones.`);
  assert.match(await p.locator('#trends-tbody tr').first().innerText(), /\$82 left$/);
  assert(await p.isHidden('#trends-stats'));
  await shot('trends-new');
  await set({ orders: { m: mugs[1] } });
  await p.waitForFunction(() => document.querySelector('#trends-headline').textContent === '$16 a month');
  assert.match(await p.locator('#trends-tbody tr').first().innerText(), /Not scanned/);
  await set({ orders: Object.fromEntries(mugs.map(o => [o.id, o])) });
  await p.click('[data-tab=prices]');
  assert.equal(await label(), 'Update 12 months');
  await p.mouse.move(200, 480);
  await p.setViewportSize({ width: 404, height: 680 });
  await p.waitForTimeout(100);
  await shot('prices');
  const empty = async (n, re) => {
    await set({ orders: {}, completedMonths: Object.fromEntries([...Array(n).keys()].map(m => [`${SITE}|${ym(m)}`, { at: Date.now(), total: 9, full: true }])) });
    await p.waitForFunction(re => new RegExp(re).test(document.querySelector('#prices-list').innerText), re);
    await shot('prices-empty-' + n);
  };
  await empty(1, 'Click "Update 12 months" below to read your orders');
  await empty(12, 'Nothing to compare in the last 12 months');
  await p.click(range(6));
  await empty(5, 'Click "Update 6 months" below');
  await empty(6, 'last 6 months. Choose 12 months above');
  await p.click(range(3));
  await empty(3, 'last 3 months. Choose 6 or 12 months above');
  assert.equal(await text('#prices-sub'), 'Items you frequently purchase.');
  // Everything fits in a narrow window too.
  await set({ scanStatus: { scanning: true, startedAt: Date.now(), monthFound: 12, currentScanMonth: ym(3), targetMonth: ym(0), startMonth: ym(5), progress: { month: 4, of: 6, pct: 50 } } });
  await p.waitForFunction(() => document.querySelector('#scan-label').textContent === 'Month 4 of 6');
  assert.match(await text('#prices-list'), /^Reading your orders/);
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await shot('prices-scanning');
  await set({ scanStatus: null });
  await p.waitForFunction(() => document.querySelector('#scan-label').textContent === 'Update 3 months');
  await p.setViewportSize({ width: 320, height: 680 });
  await p.waitForTimeout(100);
  await shot('prices-narrow');
  assert(await p.evaluate(() => [...document.querySelectorAll('#tab-prices .range-btn, #scan-btn')].every(b => b.scrollWidth <= b.clientWidth && b.getBoundingClientRect().right <= innerWidth)));

  await p.click('[data-tab=orders]');
  assert.equal(await label(), `Update ${name(1)}`); // the month being looked at
  ok('Prices: 3, 6 or 12 months sets the list and the button, and an empty tab says what to click');

  console.log('errors:', errs.length ? errs : 'none');
  await c.close();
  process.exit(errs.length ? 1 : 0);
})().catch(e => {
  console.error('FAIL', e);
  process.exit(1);
});
