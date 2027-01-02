// "Update returns" against a made-up Amazon: the Your Returns page is read after the
// orders, refunds to the card lower spending and ones to the balance don't, other updates
// leave that page alone, and the update still finishes when the page is missing.
const { chromium, EXT, OUT, tls } = require('./setup'),
  https = require('https'),
  fs = require('fs'),
  assert = require('assert');
const PORT = 8499,
  SITE = 'https://www.amazon.com';
const now = new Date(),
  first = new Date(now.getFullYear(), now.getMonth(), 1);
const long = d => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
  short = d => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
  days = n => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
const id = n => `112-000000${n}-000000${n}`;
let hits = [],
  mode = 'ok';
const orders = [
  { n: 1, t: 100, name: 'Acme Lamp' },
  { n: 2, t: 60, name: 'Acme Boots', x: '<p>Return complete</p><p>Your refund has been issued</p>' },
  { n: 3, t: 40, name: 'Acme Case' },
  { n: 4, t: 14, name: 'Acme Book' },
  { n: 5, t: 25, name: 'Acme Heater', x: '<p>Refund issued: $25.00</p>' },
];
const card = ({ n, status, detail, name, price }) => `<div class="a-box item-return-history-card"><div class="a-section">
  <span class="a-size-medium a-color-base a-text-bold"> ${status} </span></div><div><span class="a-size-base-plus a-color-base">${detail}</span></div>
  <img><a class="a-size-base a-link-normal" href="/Acme-Thing/dp/B0ACME000${n}">${name}</a><br><span class="a-size-small">Item price:</span><span class="a-size-small">${price}</span><br>
  <span class="rex-call-to-action-button"><a href="/spr/returns/status?contractId=c&orderId=${id(n)}&itemId=item${n}&ref_=x">View return status</a></span>
  <a href="/gp/buyagain?ref_=x">Buy it again</a></div>`;
let returned = [
  { n: 1, status: 'Refund issued', detail: `$21.50 will be credited to your Visa by ${short(days(3))}`, name: 'Acme Lamp Shade', price: '$20.00' },
  { n: 2, status: 'Return complete', detail: `$60.00 is credited to your Amazon Balance on ${short(days(-2))}`, name: 'Acme Boots', price: '$60.00' },
  { n: 3, status: 'Return started', detail: `Drop off by ${short(days(9))}`, name: 'Acme Case', price: '$40.00' },
  { n: 4, status: 'Refund issued', detail: "You don't need to return the item", name: 'Acme Book', price: '$14.00' },
  { n: 9, status: 'Return complete', detail: `$33.00 is credited to your Visa on ${short(days(-40))}`, name: 'Acme Older Thing', price: '$33.00' },
];
https.createServer(tls(), (q, r) => {
  const u = new URL(q.url, SITE);
  hits.push(u.pathname);
  r.setHeader('content-type', 'text/html; charset=utf-8');
  if (u.pathname === '/your-orders/orders') {
    const list = +u.searchParams.get('timeFilter').slice(5) === first.getFullYear() ? orders : [];
    return r.end(`<html lang="en-us"><select name="timeFilter"></select><span>${list.length} orders placed</span>${list.map(o => `<div class="order-card"><ul>
      <li class="order-header__header-list-item"><div class="a-row">Order placed</div><div class="a-row">${long(first)}</div></li>
      <li class="order-header__header-list-item"><div class="a-row">Total</div><div class="a-row">$${o.t.toFixed(2)}</div></li></ul>
      <div class="yohtmlc-order-id"><span dir="ltr">${id(o.n)}</span></div><div class="yohtmlc-product-title"><a href="/x/dp/B0ACME000${o.n}">${o.name}</a></div>${o.x || ''}</div>`).join('')}`);
  }
  if (u.pathname === '/your-returns') {
    if (mode === 'signin') { r.writeHead(302, { location: '/ap/signin' }); return r.end(); }
    const list = mode === 'gone' ? '<p>Something else</p>' : `<div id="returns-history-section-content">${mode === 'late' ? '' : returned.map(card).join('')}</div>`;
    return r.end(`<html lang="en-us"><h1>Your Returns</h1>${list}<div class="recommendations"><a href="/x/dp/B0OTHER001">Acme Advert</a><span>$9.99</span></div>
      ${mode === 'late' ? `<script>setTimeout(() => { document.querySelector('#returns-history-section-content').innerHTML = ${JSON.stringify(returned.map(card).join('')).replace(/</g, '\\u003c')}; }, 1200)</script>` : ''}`);
  }
  if (u.pathname === '/gc/balance') return r.end('<table id="gc-balance-ledger-table"><tr><th>Date</th></tr></table>');
  r.end('<html lang="en-us">ok');
}).listen(PORT);

(async () => {
  const prof = OUT + '/profile-ret';
  fs.rmSync(prof, { recursive: true, force: true });
  const c = await chromium.launchPersistentContext(prof, {
    channel: 'chromium', headless: true, ignoreHTTPSErrors: true, viewport: { width: 420, height: 760 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`,
      `--host-resolver-rules=MAP *.amazon.com 127.0.0.1:${PORT}`, '--ignore-certificate-errors', '--no-proxy-server'],
  });
  const sw = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'));
  await sw.evaluate(O => chrome.storage.local.set({ budget: 1000, budgetAsked: true, amazonOrigin: O }), SITE);
  const get = () => sw.evaluate(() => chrome.storage.local.get(null));
  const idle = async () => {
    for (const end = Date.now() + 60000; ; await new Promise(r => setTimeout(r, 100))) {
      if (await sw.evaluate(() => scanState === null && pendingScan === null)) return;
      if (Date.now() > end) throw Error('stuck');
    }
  };
  const p = await c.newPage(), errs = [];
  p.setDefaultTimeout(8000);
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(`chrome-extension://${sw.url().split('/')[2]}/popup.html`);
  await new Promise(r => setTimeout(r, 500));
  await idle();
  const text = s => p.innerText(s), ok = m => console.log('ok  ', m);
  const update = async () => {
    hits = [];
    await p.waitForFunction(() => !document.querySelector('#scan-btn').disabled);
    await p.click('#scan-btn');
    await p.waitForFunction(() => document.querySelector('#scan-btn').disabled);
    await idle();
    await p.waitForFunction(() => !document.querySelector('#scan-btn').disabled);
  };
  const spent = () => p.evaluate(async () => {
    const { orders } = await chrome.storage.local.get('orders');
    return Object.values(orders).reduce((s, o) => s + CartWatchLib.netAmount(o), 0);
  });

  // The order list alone calls the boots refund money back, and can't say how much for the rest.
  assert(!hits.includes('/your-returns'));
  await update();
  assert(!hits.includes('/your-returns'), 'only Update returns reads that page');
  assert.equal(await spent(), 154);
  ok("a month's update leaves the returns page alone");

  await p.click('[data-tab=returns]');
  await update();
  assert.equal(hits.filter(h => h === '/your-returns').length, 1);
  assert(hits.indexOf('/your-returns') > hits.lastIndexOf('/your-orders/orders'), 'the orders come first');
  // 100 - 21.50, 60 to the balance, 40 waiting, 14 with no amount, 25 refunded.
  assert.equal(await spent(), 192.5);
  assert.equal(await text('#returns-headline'), '$40.00 due back');
  assert.equal(await text('#returns-refunded-total'), '$139.50');
  const rows = (await p.locator('#returns-list > *').allInnerTexts()).map(t => t.replace(/\s*\n\s*/g, ' | '));
  console.log(rows);
  assert.deepEqual(rows.map(t => t.replace(/ \| Open Order \| Open Item$/, '')), [
    'Waiting for a refund', 'Acme Case | Return started | $40.00',
    "Refunded, from Amazon's last 3 months",
    `Acme Lamp Shade | Refund on its way to your card, by ${short(days(3))} | $21.50`,
    `Acme Boots | Refunded to your balance, ${short(days(-2))} | $60.00`,
    'Acme Book | Refunded, amount not shown by Amazon',
    `Acme Older Thing | Refunded to your card, ${short(days(-40))} | $33.00`,
    `Other refunds, ordered in ${first.toLocaleDateString('en-US', { month: 'long' })}`, `Acme Heater | ${short(first)}, fully refunded | $25.00`,
  ]);
  assert(!JSON.stringify((await get()).returns).includes('Advert'));
  const links = await p.locator('#returns-list .entry').first().locator('.row-links a').evaluateAll(as => as.map(a => a.href));
  assert.equal(links.length, 2);
  assert(links[0].includes(id(3)) && links[1].endsWith('/dp/B0ACME0003'), links.join());
  await p.screenshot({ path: OUT + '/returns.png' });
  ok('the list matches Amazon, item by item, and refunds to the card lower spending');

  await p.click('[data-tab=orders]');
  await update();
  assert.equal(await spent(), 192.5, 'reading the orders again keeps what the returns page said');
  ok('another update keeps it');

  // One dropped off the page, and one was paid back.
  mode = 'late';
  returned = returned.slice(0, 4).map(r => (r.n === 3 ? { ...r, status: 'Return complete', detail: `$40.00 is credited to your Visa on ${short(days(0))}` } : r));
  await p.click('[data-tab=returns]');
  await update();
  assert.equal(await text('#returns-headline'), 'No refunds due');
  assert.equal(await text('#returns-refunded-total'), '$179.50');
  assert.match(await text('#returns-list'), /Refunded earlier\s+Acme Older Thing/);
  assert.equal(await spent(), 152.5);
  ok('a list that fills in late is read, and an older refund is kept');

  for (mode of ['gone', 'signin']) {
    const before = (await get()).returns;
    await update();
    const d = await get();
    assert(d.scanStatus.info.includes("Couldn't read Amazon's returns page") && !d.scanStatus.needsAttention);
    assert.deepEqual(d.returns, before);
    assert.equal(await spent(), 152.5);
  }
  ok('a missing page or a sign-in keeps what was saved and says so');

  assert.equal(c.pages().filter(x => x.url().includes('amazon.com')).length, 0);
  assert.deepEqual(errs, []);
  await c.close();
  process.exit();
})().catch(e => { console.error('FAIL', e); process.exit(1); });
