// Search by name on Orders, Buy later and Returns, and "Show them" on Prices.
// Runs on saved orders, with no Amazon to reach.
const { chromium, EXT, OUT } = require('./setup'),
  fs = require('fs'),
  assert = require('assert');
const SITE = 'https://www.amazon.com',
  DAY = 24 * 60 * 60 * 1000;
const now = new Date();
const first = m => {
  const d = new Date(now.getFullYear(), now.getMonth() - m, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
};
let n = 0;
const order = (month, amount, names, x = {}) => ({ id: `111-${++n}`, date: first(month), amount, productNames: names, productName: names[0], asins: [], origin: SITE, refundedAmount: 0, ...x });
const hold = (id, title, price) => ({ id, asin: id, title, price, symbol: '$', origin: SITE, url: `${SITE}/dp/${id}`, status: 'waiting', heldAt: Date.now(), dueAt: Date.now() + 7 * DAY });

(async () => {
  const prof = OUT + '/profile-se';
  fs.rmSync(prof, { recursive: true, force: true });
  const c = await chromium.launchPersistentContext(prof, {
    channel: 'chromium', headless: true, viewport: { width: 404, height: 620 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--host-resolver-rules=MAP * ~NOTFOUND', '--no-proxy-server'],
  });
  const sw = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'));
  await sw.evaluate(() => { beginScan = async () => {}; });
  const set = o => sw.evaluate(o => chrome.storage.local.set(o), o);
  const list = [
    order(0, 38.54, ['Acme Protein Bars, Caramel', 'Acme Protein Bars, Brownie', 'Acme Peanut Snack']), order(0, 20, ['Acme Lamp']), order(0, 30, ['Acme Tea']),
    order(1, 30, ['Acme Tea']), order(1, 50, ['Acme Soap']), order(2, 40, ['Acme Soap']),
    order(1, 8, ['Acme Sponge']), order(2, 8, ['Acme Sponge']), order(1, 9.99, ['$10 Acme Gift Card']), order(2, 9.99, ['$10 Acme Gift Card']),
    order(1, 60, ['Acme Boots', 'Acme Laces'], { returnStarted: true }), order(1, 12, ['Acme Mug'], { refundedAmount: 12, refundComplete: true }),
  ];
  await set({ budget: 1000, amazonOrigin: SITE, lastScan: Date.now(), orders: Object.fromEntries(list.map(o => [o.id, o])), holds: [hold('a', 'Acme Ski Mask', 17), hold('b', 'Acme Dog Food', 35)] });
  const p = await c.newPage(), errs = [];
  p.setDefaultTimeout(6000);
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(`chrome-extension://${sw.url().split('/')[2]}/popup.html`);
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('#orders-list .item');
  const names = s => p.locator(`${s} .item-name`).allInnerTexts(), text = s => p.innerText(s);
  const shot = s => p.screenshot({ path: OUT + `/search-${s}.png` });
  const until = (sel, count) => p.waitForFunction(([s, n]) => document.querySelectorAll(s).length === n, [sel, count]);
  const ok = m => console.log('ok  ', m);

  const spent = await text('#orders-headline');
  await shot('orders-all');
  await p.fill('#orders-search', 'bars ACME');
  assert.deepEqual(await names('#orders-list'), ['Acme Protein Bars, Caramel']);
  assert.equal(await p.locator('#orders-list .sub-items').count(), 0, 'the first item matches, so the order stays closed');
  await p.fill('#orders-search', 'peanut');
  assert.match(await text('#orders-list .sub-items'), /Acme Peanut Snack/);
  assert.equal(await text('#orders-headline'), spent, 'what was spent stays the same');
  await shot('orders');
  await p.click('#orders-list .expand-btn');
  assert.equal(await p.locator('#orders-list .sub-items').count(), 0, 'it can still be closed');
  await p.fill('#orders-search', 'zebra');
  assert.match(await text('#orders-list'), /^Nothing in \w+ \d+ matches "zebra"\.$/);
  await p.fill('#orders-search', '');
  assert.equal((await names('#orders-list')).length, 3);
  assert.equal(await p.locator('#orders-list .sub-items').count(), 0);
  ok('Orders: the list narrows, the order with the item opens, and spending stays');

  await p.click('[data-tab=holds]');
  await until('#holds-list .hold', 2);
  assert.equal(await text('#holds-headline'), '2 items to buy later, totaling $52.00');
  await p.fill('#holds-search', 'mask');
  await until('#holds-list .hold', 1);
  assert.equal(await text('#holds-headline'), '2 items to buy later, totaling $52.00');
  await shot('later');
  await p.fill('#holds-search', 'zebra');
  await p.waitForFunction(() => document.querySelector('#holds-list').innerText === 'Nothing in Buy later matches "zebra".');
  await set({ holds: [] });
  await p.waitForFunction(() => document.querySelector('#holds-headline').textContent === 'Nothing to buy later');
  assert(await p.isHidden('#holds-search'));
  assert.equal(await text('#holds-list'), '');
  ok('Buy later: search, nothing found, and nothing there');

  await p.click('[data-tab=returns]');
  await until('#returns-list .item', 2);
  const total = await text('#returns-headline');
  await p.fill('#returns-search', 'laces');
  await until('#returns-list .item', 1);
  assert.deepEqual(await names('#returns-list'), ['Acme Laces +1 more']);
  assert.equal(await text('#returns-headline'), total);
  assert.equal(await p.locator('#returns-list .day').count(), 1);
  await shot('returns');
  await p.fill('#returns-search', 'zebra');
  await p.waitForFunction(() => document.querySelector('#returns-list').innerText === 'No returns match "zebra".');
  ok('Returns: search finds any item of an order');

  await p.click('[data-tab=prices]');
  await until('#prices-list .price', 1);
  assert.equal(await text('#prices-hidden-text'), '2 items with little or no price change', 'gift cards are not counted');
  await shot('prices');
  await p.click('#prices-still-btn');
  await until('#prices-still .price', 2);
  assert.deepEqual((await names('#prices-still')).sort(), ['Acme Sponge', 'Acme Tea']);
  assert.equal(await text('#prices-still-btn'), 'Hide them');
  await shot('prices-shown');
  await p.fill('#prices-search', 'sponge');
  await until('#prices-still .price', 0);
  assert.deepEqual(await names('#prices-list'), ['Acme Sponge']);
  await p.fill('#prices-search', '');
  await until('#prices-still .price', 2);
  await p.click('#prices-still-btn');
  await until('#prices-still .price', 0);
  ok('Prices: items left out can be shown and hidden again');

  await p.setViewportSize({ width: 389, height: 620 });
  for (const tab of ['orders', 'holds', 'returns', 'prices']) {
    await p.click(`[data-tab=${tab}]`);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, tab);
  }
  assert.deepEqual(errs, []);
  await c.close();
  process.exit();
})().catch(e => { console.error('FAIL', e); process.exit(1); });
