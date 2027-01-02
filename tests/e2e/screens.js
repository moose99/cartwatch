const { chromium, EXT, OUT, tls } = require('./setup'),
  fs = require('fs'),
  assert = require('assert');
const E = EXT;
fs.mkdirSync(OUT, { recursive: true });
const now = new Date(),
  iso = (m, d) => {
    const x = new Date(now.getFullYear(), now.getMonth() - m, d);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };
let n = 0;
const orders = {};
const add = (date, amount, names, x = {}) => {
  names = [].concat(names);
  const id = '111-' + ++n;
  orders[id] = {
    id,
    date,
    amount,
    productNames: names,
    productName: names[0],
    asins: x.asins || [],
    shipTo: ['Pat Doe', 'Sam Doe', 'Alex Doe'][n % 3],
    refundedAmount: 0,
    origin: 'https://www.amazon.com',
    ...x,
  };
};
add(iso(0, 9), 6.35, 'Acme Kraft Bubble Mailers, 25 Pack');
add(iso(0, 9), 774.86, 'Acme Laptop 14 inch');
add(iso(0, 9), 16.95, 'Acme Snowflake Knit Mittens');
add(iso(0, 9), 0, 'Drywall Anchors Kit, 110 Pieces');
add(iso(0, 9), 0, 'Preordered Book', { totalMissing: true });
add(iso(0, 8), 31.49, 'Acme Collagen Peptides, Protein Powder');
add(iso(0, 8), 27.08, ['Acme Body Wash, 32 oz', 'Acme Bar Soap', 'USB-C Cable']);
add(iso(0, 8), 32.86, 'Acme Wet Dog Food');
add(iso(0, 6), 9.99, 'Acme Reading Glasses', { refundedAmount: 9.99, refundComplete: true });
add(iso(0, 5), 42.5, 'Acme Yoga Mat', { returnStarted: true });
add(iso(0, 6), 12.5, 'Acme Phone Stand', { refundedAmount: 12.5, refundComplete: true, refundToBalance: 12.5 });
add(iso(0, 4), 30, 'Mystery Gadget', { cancelled: true, refundedAmount: 30 });
add(iso(0, 3), 80, ['Wool Socks', 'Big TV Stand'], { refundUnknown: true });
add(iso(0, 3), 60, 'Desk Lamp', { refundedAmount: 25 });
for (let i = 0; i < 40; i++)
  add(
    iso(0, 1 + (i % 7)),
    22.6 + (i % 5),
    [
      'Paper Towels 12 Rolls',
      'Olive Oil',
      'Toy Bricks',
      'Car Wiper Blades',
      'Hardcover Novel',
      'Potting Soil',
      'Drill Bits',
      'Baby Wipes',
    ][i % 8],
  );
[
  [1, 49, 1352.72],
  [2, 42, 875.89],
  [3, 43, 1231.18],
  [4, 30, 640],
  [5, 38, 990],
  [6, 41, 1100],
  [7, 20, 410],
  [8, 33, 870],
  [9, 35, 930],
  [10, 40, 1210],
].forEach(([m, c, t]) => {
  for (let i = 0; i < c; i++) add(iso(m, 1 + (i % 27)), +(t / c).toFixed(2), 'Thing ' + m + '-' + i);
});
add(iso(1, 6), 117.65, ['Acme Black Shoes', 'Shoe Trees'], { refundedAmount: 117.65, refundComplete: true });
add(iso(2, 17), 14.83, 'Acme Small Camera Case', { refundedAmount: 14.83, refundComplete: true });
const rep = (name, asin, l, x = {}) => l.forEach(([m, a]) => add(iso(m, 14), a, name, { asins: [asin], ...x }));
rep(
  'Acme Sparkling Water, 8 Pack',
  'B0SPARKLE1',
  [
    [14, 3.46],
    [9, 5],
    [0, 8],
  ],
  { subscribeSave: true },
);
rep('Acme Mixed Nuts with Sea Salt, 27 oz, Resealable Jar', 'B0MIXDNUTS', [
  [12, 12.76],
  [5, 21.84],
]);
rep('Acme Mint Dental Chews for Dogs, 40 Count', 'B0DOGCHEW1', [
  [9, 5.68],
  [1, 8.96],
]);
rep('Acme Gift Bags', 'B0GIFTBAG1', [
  [8, 0.14],
  [2, 4.56],
]);
rep('Amazon Balance Reload', 'B0BALANCE1', [
  [4, 50],
  [0, 100],
]);
rep('Coffee Beans Dark Roast', 'B0COFFEE01', [
  [6, 18],
  [2, 16.5],
]);
rep('Sparkling Lemon Water, 8 Pack', 'B0LEMONWA1', [
  [13, 3.87],
  [12, 4],
  [10, 4.1],
  [9, 8.1],
  [7, 4.2],
  [6, 4.3],
  [4, 8.5],
  [3, 4.4],
  [1, 5.1],
  [0, 6.2],
]);
rep('Agave Nectar 18 oz', 'B0AGAVE001', [
  [12, 5.19],
  [6, 5.19],
  [1, 5.19],
]);
rep('Screen Protector', 'B0SCREEN01', [
  [7, 6.53],
  [1, 6.52],
]);
rep('Trash Bags', 'B0TRASHBAG', [
  [7, 10],
  [3, 20.1],
]);
const DAY = 864e5,
  h = o => ({
    asin: 'B0HOLD' + Math.random(),
    symbol: '$',
    origin: 'https://www.amazon.com',
    url: 'https://www.amazon.com/dp/B0X',
    addedAt: Date.now(),
    status: 'waiting',
    priceNow: null,
    checkedAt: null,
    ...o,
  });
const holds = [
  h({ id: 'a', title: 'Acme Extra Virgin Olive Oil, 51 Fl Oz', price: 10.78, dueAt: Date.now() + 2 * DAY }),
  h({
    id: 'b',
    title: "Acme Classic Chronograph Gold-Tone Stainless Steel Men's Watch (Model: AC1234)",
    price: 262.4,
    dueAt: Date.now() + 14 * DAY,
  }),
];
const cm = {};
for (let m = 0; m <= 10; m++) cm['https://www.amazon.com|' + iso(m, 1).slice(0, 7)] = { at: Date.now(), total: 9 };
(async () => {
  fs.rmSync(OUT + '/profile-lk', { recursive: true, force: true });
  const c = await chromium.launchPersistentContext(OUT + '/profile-lk', {
    channel: 'chromium',
    headless: true,
    deviceScaleFactor: 2,
    args: [
      `--disable-extensions-except=${E}`,
      `--load-extension=${E}`,
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--no-proxy-server',
    ],
  });
  const sw = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'));
  const errs = [];
  await sw.evaluate(() => {
    beginScan = async () => {};
  });
  const set = o => sw.evaluate(o => chrome.storage.local.set(o), o);
  await set({
    orders,
    holds,
    budget: 1000,
    completedMonths: cm,
    lastScan: new Date(2026, 11, 22, 19, 40).getTime(),
    amazonOrigin: 'https://www.amazon.com',
  });
  const p = await c.newPage();
  p.on('pageerror', e => errs.push(String(e)));
  p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const size = (w, h) => p.setViewportSize({ width: w, height: h });
  await size(420, 760);
  await p.goto(`chrome-extension://${sw.url().split('/')[2]}/popup.html`);
  await p.waitForTimeout(700);
  await p.evaluate(() => document.fonts.ready);
  const shot = async s => {
    await p.waitForTimeout(150);
    await p.screenshot({ path: OUT + `/${OUT}/${s}.png` });
    const o = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (o > 0) errs.push(s + ' overflows by ' + o);
  };
  const tab = t => p.click(`[data-tab=${t}]`);
  await shot('01-orders');
  await p.click('#more-btn');
  await shot('02-menu');
  await p.keyboard.press('Escape');
  for (const [i, t] of [
    ['03', 'trends'],
    ['04', 'holds'],
    ['05', 'returns'],
    ['06', 'prices'],
  ]) {
    await tab(t);
    await shot(i + '-' + t);
  }
  await p.click('#settings-btn');
  await shot('07-settings');
  await p.click('#settings-overlay .overlay-close');
  // other states
  await tab('orders');
  await p.click('#people-btn');
  await shot('10-people');
  await p.click('.menu-check:nth-child(3)');
  await p.keyboard.press('Escape');
  await p.click('#show-btn');
  await p.check('#hide-cancelled');
  await shot('11-show');
  await p.keyboard.press('Escape');
  await p.click('#people-btn');
  await p.click('.menu-check-all');
  await p.keyboard.press('Escape');
  // Refunds to the card are hidden; refunds to the Amazon balance still count, so they stay.
  await p.click('#show-btn');
  const listedNow = () => p.locator('#orders-list').innerText();
  assert((await listedNow()).includes('Acme Reading Glasses'), 'refund to card is listed at first');
  await p.check('#hide-refunded');
  await shot('11-show-refunded');
  const listed = await listedNow();
  assert(!listed.includes('Acme Reading Glasses'), 'refund to card is hidden');
  assert(listed.includes('Acme Phone Stand'), 'refund to balance stays');
  await p.uncheck('#hide-refunded');
  await p.keyboard.press('Escape');
  await p.evaluate(() => (document.querySelector('#orders-list').scrollTop = 330));
  await p.click('.expand-btn >> nth=0');
  await shot('12-states');
  await p.selectOption('#orders-sort', 'amount-desc');
  await p.evaluate(() => (document.querySelector('#orders-list').scrollTop = 0));
  await shot('13-amount');
  await p.click('#budget-edit');
  await shot('14-edit');
  await p.fill('#budget-input', '2500');
  await p.keyboard.press('Enter');
  await shot('15-under');
  await p.click('#prev-month');
  await shot('16-past');
  await p.click('#next-month');
  await set({ budget: 0 });
  await shot('17-nobudget');
  await set({ budget: 1000 });
  await tab('trends');
  await p.click('[data-months="6"]');
  await shot('20-t6');
  await p.click('[data-months="12"]');
  await shot('21-t12');
  await tab('returns');
  await p.click('#returns-people-btn');
  await shot('60-ret-menu');
  await p.click('#returns-people-menu .menu-check:nth-child(3)');
  await p.keyboard.press('Escape');
  await shot('61-ret-one');
  await tab('prices');
  await p.click('#tab-prices [data-months="12"]');
  await p.waitForTimeout(300);
  {
    const b = await p.locator('.price-chart').nth(0).boundingBox();
    await p.mouse.move(b.x + b.width * 0.98, b.y + b.height / 2);
    await shot('62-tip');
    await p.mouse.move(5, 5);
  }
  await p.fill('#prices-search', 'agave');
  await shot('63-hidden-found');
  await p.fill('#prices-search', '');
  await p.click('#prices-people-btn');
  await p.click('#prices-people-menu .menu-check:nth-child(4)');
  await p.keyboard.press('Escape');
  await shot('64-pr-one');
  await p.click('#prices-people-btn');
  await p.click('#prices-people-menu .menu-check-all');
  await p.keyboard.press('Escape');
  await p.click('#prices-review');
  await shot('22-review');
  await p.click('#prices-review');
  await p.click('#prices-subs');
  await shot('23-subs');
  await p.click('#prices-subs');
  await p.evaluate(() => {
    const s = document.querySelector('#prices-list').parentElement;
    s.scrollTop = 9999;
  });
  await shot('24-prices-end');
  await set({
    holds: [
      { ...holds[0], status: 'due', dueAt: Date.now() - DAY, priceNow: 8.99, checkedAt: Date.now() },
      holds[1],
      { ...holds[1], id: 'z', asin: 'q', status: 'skipped', price: 79.5 },
    ],
  });
  await tab('holds');
  await shot('25-due');
  await set({ holds: [] });
  await shot('26-nohold');
  await p.click('#more-btn');
  await p.click('#export-btn');
  await shot('27-export');
  await p.click('#export-overlay .overlay-close');
  await p.click('#more-btn');
  await p.click('#help-btn');
  await shot('28-help');
  await p.click('#help-overlay .overlay-close');
  await p.click('#settings-btn');
  await p.click('#clear-btn');
  await shot('29-clear');
  await p.click('#confirm-cancel');
  await p.click('#settings-overlay .overlay-close');
  await set({
    scanStatus: { scanning: true, startedAt: Date.now(), phase: 'orders', monthFound: 12, currentScanMonth: '2026-12' },
  });
  await tab('orders');
  await shot('30-scan');
  await set({ scanStatus: { scanning: false, info: 'Previous scan was interrupted.' } });
  await shot('31-note');
  await set({ scanStatus: null });
  await size(420, 620);
  await shot('40-orders-620');
  await tab('holds');
  await set({ holds });
  await shot('41-holds-620');
  await size(320, 600);
  for (const t of ['orders', 'trends', 'holds', 'returns', 'prices']) {
    await tab(t);
    await shot('5-' + t + '-320');
  }
  console.log('problems:', errs.length ? errs : 'none');
  await c.close();
})().catch(e => {
  console.error('FAIL', e);
  process.exit(1);
});
