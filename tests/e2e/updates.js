// Pages left open during an update, partly cancelled orders, clearing data during a scan,
// and correcting older months after an update from 1.3.3.
const https = require('https'),
  fs = require('fs'),
  assert = require('assert');
const { chromium, EXT, OUT, tls } = require('./setup');
const PORT = 8491,
  SITE = 'https://www.amazon.com';
const now = new Date(),
  D = (m, d) => new Date(now.getFullYear(), now.getMonth() - m, d);
const long = d => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const YM = m => `${D(m, 1).getFullYear()}-${String(D(m, 1).getMonth() + 1).padStart(2, '0')}`;
const T = (t, a) => `<div class="yohtmlc-product-title"><a href="/x/dp/${a}">${t}</a></div>`;
const ship = (status, ...items) => `<div class="ship">${status}${items.join('')}</div>`;
const GONE = '<h4>Cancelled</h4><p>You have not been charged for this item.</p>';
const MUG = T('Acme Mug', 'B0MUG00001'),
  TV = T('Acme TV', 'B0TV000001');
const O = (id, d, total, html) => ({ id, d, total, html });
const row = (a, b) => `<li class="order-header__header-list-item"><div class="a-row">${a}</div><div class="a-row">${b}</div></li>`;
let orders = [],
  delay = 0;
const srv = https
  .createServer(tls(), (q, r) => {
    const u = new URL(q.url, SITE);
    r.setHeader('content-type', 'text/html; charset=utf-8');
    if (u.pathname.includes('/dp/'))
      return r.end(
        `<!doctype html><h1 id="productTitle">Acme Lamp</h1><div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">$500.00</span></span></div><form action="/bought"><input id="buy-now-button" type="submit" value="Buy Now"></form>`,
      );
    if (u.pathname === '/gc/balance') return void setTimeout(() => r.end('<!doctype html><table id="gc-balance-ledger-table"></table>'), delay);
    if (u.pathname !== '/your-orders/orders') return r.end(`<!doctype html><h1>${u.pathname}</h1>`);
    const y = +u.searchParams.get('timeFilter').split('-')[1],
      s = +u.searchParams.get('startIndex');
    const l = orders.filter(o => o.d.getFullYear() === y).sort((a, b) => b.d - a.d);
    const cards = l
      .slice(s, s + 10)
      .map(
        o =>
          `<div class="order-card"><ul>${row('Order placed', long(o.d))}${row('Total', `$${o.total.toFixed(2)}`)}</ul><div class="yohtmlc-order-id"><span dir="ltr">${o.id}</span></div>${o.html}</div>`,
      );
    setTimeout(() => r.end(`<!doctype html><select name="timeFilter"></select><span>${l.length} orders placed</span>${cards.join('')}`), delay);
  })
  .listen(PORT);

(async () => {
  const prof = OUT + '/profile-up';
  fs.rmSync(prof, { recursive: true, force: true });
  const c = await chromium.launchPersistentContext(prof, {
    channel: 'chromium',
    headless: true,
    ignoreHTTPSErrors: true,
    args: [
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      `--host-resolver-rules=MAP *.amazon.com 127.0.0.1:${PORT}`,
      '--ignore-certificate-errors',
      '--no-proxy-server',
    ],
  });
  const errs = [];
  c.on('page', p => p.on('pageerror', e => errs.push(String(e))));
  const sw = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'));
  sw.on('console', m => m.type() === 'error' && errs.push('SW ' + m.text()));
  const S = ms => new Promise(r => setTimeout(r, ms));
  const get = () => sw.evaluate(() => chrome.storage.local.get(null)),
    set = o => sw.evaluate(o => chrome.storage.local.set(o), o);
  const until = async (f, what) => {
    for (const end = Date.now() + 60000; !(await f()); await S(100)) if (Date.now() > end) throw Error('timed out: ' + what);
  };
  const idle = () => until(() => sw.evaluate(() => scanState === null && pendingScan === null), 'scan');
  const scan = async (from, to) => {
    await sw.evaluate(([s, t, f]) => beginScan(s, t, f, { force: true }), [SITE, YM(to), YM(from)]);
    await idle();
    return get();
  };
  const net = o => sw.evaluate(o => L.netAmount(o), o);

  // Cancelled items
  orders = [
    O('part', D(0, 1), 200, ship(GONE, MUG) + ship('<h4>Delivered</h4>', TV)),
    O('one', D(0, 1), 30, ship(GONE, MUG)),
    O('both', D(0, 1), 40, ship(GONE, MUG) + ship(GONE, TV)),
    O('top', D(0, 1), 50, GONE + ship('', MUG) + ship('', TV)),
    O('split', D(0, 1), 60, ship('<h4>Order <i>Cancelled</i></h4><p>You have <b>not</b> been charged.</p>', MUG) + ship('', TV)),
  ];
  let d = await scan(0, 0);
  const counted = {};
  for (const [k, o] of Object.entries(d.orders)) counted[k] = [o.cancelled, await net(o)];
  assert.deepEqual(counted.part, [false, 200]);
  assert.deepEqual([counted.one, counted.both, counted.top], [[true, 0], [true, 0], [true, 0]]);
  console.log('ok   an order counts when only one of its items was cancelled; fully cancelled ones are $0', JSON.stringify(counted));

  // Clearing data at each stage of a scan, through the real window
  orders = [];
  for (let m = 0; m <= 3; m++) for (let i = 0; i < 12; i++) orders.push(O(`${m}-${i}`, D(m, 1 + i), i ? 10 : 0, MUG));
  const id = sw.url().split('/')[2];
  const pop = await c.newPage();
  await pop.goto(`chrome-extension://${id}/popup.html`);
  await S(500);
  await idle();
  delay = 300;
  const stages = {
    'looking for the month': () => sw.evaluate(() => scanState?.phase === 'discover' && scanState.tabId !== null),
    'reading orders': () => sw.evaluate(() => scanState?.phase === 'collect' && scanState.scanned >= 20),
    'reading the balance page': () => sw.evaluate(() => scanState?.phase === 'balance'),
  };
  for (const [name, reached] of Object.entries(stages)) {
    await sw.evaluate(([s, t, f]) => void beginScan(s, t, f, { force: true }), [SITE, YM(0), YM(3)]);
    await until(reached, name);
    // Set here and not sooner, so the check below also proves that the clear itself worked.
    await set({ budget: 500 });
    await pop.evaluate(() => ['settings-btn', 'clear-btn', 'confirm-ok'].forEach(b => document.getElementById(b).click()));
    await S(3000);
    d = await get();
    assert.deepEqual([Object.keys(d.orders || {}).length, d.budget, d.scanStatus, d.balance], [0, undefined, undefined, undefined], name);
    assert(!c.pages().some(p => /your-orders|gc\/balance/.test(p.url())), 'the scan tab is closed');
    console.log('ok   nothing comes back after clearing while', name);
  }
  delay = 0;
  d = await scan(1, 0);
  assert.equal(Object.keys(d.orders).length, 24);
  console.log('ok   scanning works again after clearing');

  // Saved by 1.3.3, which marked these $200 orders as fully refunded
  const half = ship('<h4>Return complete</h4><p>Your refund has been issued</p>', MUG) + ship('<h4>Delivered</h4>', TV);
  orders = [0, 1, 2, 3, 4].map(m => O('r' + m, D(m, 1), 200, half));
  const old = Object.fromEntries(
    orders.map((o, m) => [o.id, { id: o.id, date: YM(m) + '-01', amount: 200, refundedAmount: 200, refundComplete: true, productNames: ['Acme Mug', 'Acme TV'] }]),
  );
  await sw.evaluate(() => chrome.storage.local.clear());
  await set({ orders: old, amazonOrigin: SITE, lastScan: Date.now(), completedMonths: { [YM(1)]: 1 }, yearTotals: {} });
  await sw.evaluate(() => afterUpdate('1.3.3'));
  assert.deepEqual((await get()).recheck, { origin: SITE, from: YM(4) });
  // Cut short the first time: it has to try again.
  delay = 1500;
  await pop.reload();
  await until(() => sw.evaluate(() => scanState?.tabId), 'the scan tab');
  await until(async () => (await pop.innerText('#scan-progress')).includes('older months'), 'the note in the window');
  await sw.evaluate(() => chrome.tabs.remove(scanState.tabId));
  await S(500);
  assert((await get()).recheck);
  delay = 0;
  await pop.reload();
  await S(500);
  await idle();
  d = await get();
  for (const o of Object.values(d.orders)) assert.equal(await net(o), 200);
  assert.equal(d.recheck, null);
  await set({ budgetAsked: true });
  await pop.reload();
  await S(500);
  await pop.click('[data-tab=trends]');
  assert((await pop.innerText('#trends-headline')).startsWith('$200'));
  await idle();
  await sw.evaluate(([s, t]) => beginScan(s, t, t), [SITE, YM(0)]);
  await idle();
  assert.equal((await get()).scanStatus.upToDate, true);
  await sw.evaluate(() => afterUpdate('2.0'));
  assert.equal((await get()).recheck, null);
  console.log('ok   older months are corrected once after updating from 1.3.3, even if the first try is cut short');

  // A page left open while CartWatch updates. Last, because it restarts the extension.
  await sw.evaluate(() => chrome.storage.local.clear());
  await set({ settings: { pauseSeconds: 0 }, budget: 500, amazonOrigin: SITE });
  const open = async () => {
    const p = await c.newPage();
    await p.goto(SITE + '/x/dp/B0LAMP0001');
    await p.click('#buy-now-button');
    await p.waitForSelector('.dlg');
    return p;
  };
  const pages = [await open(), await open(), await open()];
  await sw.evaluate(() => chrome.runtime.reload()).catch(() => {});
  await S(2000);
  const [buy, skip, hold] = pages;
  await buy.click('.any');
  await buy.waitForURL('**/bought*', { timeout: 5000 });
  await skip.click('.skip');
  assert.equal(await skip.locator('.dlg').count(), 0);
  await skip.click('.x');
  assert.equal(await skip.locator('.strip.min').count(), 1);
  await skip.click('.strip.min button');
  assert.equal(await skip.locator('.strip.min').count(), 0);
  await skip.click('#buy-now-button');
  await skip.waitForSelector('.dlg');
  // Opened after the update: waiting times that can't be saved are not offered.
  assert.equal(await skip.locator('.days').count(), 0);
  assert((await skip.innerText('.dlg')).includes('Refresh this page'));
  await skip.keyboard.press('Escape');
  await skip.click('.strip .hold');
  assert((await skip.innerText('.dlg')).includes('Refresh this page'));
  await hold.click('.days button >> nth=0');
  assert((await hold.innerText('.dlg')).includes('Refresh this page'));
  await hold.click('.any');
  await hold.waitForURL('**/bought*', { timeout: 5000 });
  console.log('ok   the pause still works on pages left open during an update');

  console.log('problems:', errs.length ? errs : 'none');
  await c.close();
  srv.closeAllConnections?.();
  srv.close();
})().catch(e => {
  console.error('FAIL', e);
  process.exit(1);
});
