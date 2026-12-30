// Checks for the code review findings and the new UI, against a mock Amazon on any supported site.
const https = require('https'),
  fs = require('fs'),
  assert = require('assert');
const { chromium, EXT, OUT, tls } = require('./setup');
const E = EXT;
const now = new Date(),
  D = (m, d) => new Date(now.getFullYear(), now.getMonth() - m, d),
  long = d => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const YM = (m = 0) => {
  const d = D(m, 1);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
};
let n = 0;
const O = (site, d, total, html, extra = '') => ({ site, id: `111-${++n}`, d, total, html, extra });
const T = (t, a) => `<div class="yohtmlc-product-title"><a href="/x/dp/${a}?r=1">${t}</a></div>`;
let orders = [
  O(
    'www.amazon.com',
    D(0, 2),
    200,
    `<div class="ship"><h4>Return complete</h4><p>Your refund has been issued</p>${T('Wool Socks', 'B0SOCKS001')}</div><div class="ship"><h4>Delivered</h4>${T('Big TV', 'B0BIGTV001')}</div>`,
  ),
  O('www.amazon.com', D(0, 3), 40, `<div class="ship"><h4>Return complete</h4>${T('Blue Mug', 'B0MUG00001')}</div>`),
  O(
    'www.amazon.com',
    D(0, 4),
    60,
    `<div class="ship"><h4>Return complete</h4>${T('Hat', 'B0HAT00001')}</div><div class="ship"><h4>Refund issued</h4>${T('Scarf', 'B0SCARF001')}</div>`,
  ),
  O('www.amazon.co.uk', D(0, 5), 70, T('Kettle', 'B0KETTLE01')),
];
for (let m = 1; m <= 5; m++) {
  orders.push(
    O(
      'www.amazon.com',
      D(m, 9),
      20 + (5 - m) * 2,
      T('Zesty Dog Food 18 lb', 'B0DOGFOOD1') + (m < 4 ? '<span>Auto-delivered: Every 1 month</span>' : ''),
    ),
  );
  orders.push(O('www.amazon.com', D(m, 11), 9 + (5 - m) * 0.25, T('apple Tea bags', 'B0TEABAGS1')));
}
let broken = false,
  delay = 0,
  hits = [],
  cart = 'full';
const srv = https
  .createServer(tls(), async (q, r) => {
    const h = q.headers.host,
      u = new URL(q.url, 'https://' + h),
      c = h.includes('.uk') ? '£' : '$';
    hits.push(h + u.pathname + u.search);
    r.setHeader('content-type', 'text/html; charset=utf-8');
    const page = b => r.end(`<!doctype html><title>t</title><style>body{font-family:Arial;margin:40px}</style>${b}`);
    if (u.pathname === '/your-orders/orders') {
      if (delay) await new Promise(x => setTimeout(x, delay));
      const y = +u.searchParams.get('timeFilter').split('-')[1],
        s = +u.searchParams.get('startIndex'),
        l = orders.filter(o => o.site === h && o.d.getFullYear() === y).sort((a, b) => b.d - a.d);
      return page(
        `<span>${l.length} orders placed</span>` +
          (broken
            ? ''
            : l
                .slice(s, s + 10)
                .map(
                  o =>
                    `<div class="order-card"><ul><li class="order-header__header-list-item"><div class="a-row">Order placed</div><div class="a-row">${long(o.d)}</div></li><li class="order-header__header-list-item"><div class="a-row">Total</div><div class="a-row">${c}${o.total.toFixed(2)}</div></li></ul><div class="yohtmlc-order-id"><span dir="ltr">${o.id}</span></div>${o.html}${o.extra}</div>`,
                )
                .join('')),
      );
    }
    let m;
    if ((m = u.pathname.match(/\/dp\/(\w+)/)))
      return page(
        `<h1 id="productTitle">Walnut Lamp</h1><div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">$500.00</span></span></div><input type="hidden" id="ASIN" value="${m[1]}"><form action="/bought"><input id="buy-now-button" type="submit" value="Buy Now"></form>`,
      );
    if (['/cart', '/cart/smart-wagon', '/gp/cart/view.html'].includes(u.pathname))
      return page(
        (cart === 'full'
          ? `<div data-asin="B0CARTAAA1" data-itemtype="active" data-price="99.99" data-quantity="1"><span class="sc-product-title">Acme Whey Protein, Unflavored, 5 lb</span></div><div data-asin="B0CARTBBB2" data-itemtype="active" data-price="24.50" data-quantity="2"><span class="sc-product-title"><span class="a-truncate"><span class="a-truncate-full">Pure Maple Syrup, 32 oz</span><span class="a-truncate-cut">Pure Maple Syr...</span></span>   <span>Opens in a new tab</span></span></div><div data-asin="B0SAVED003" data-itemtype="saved" data-price="5"><span class="sc-product-title">Saved thing</span></div>`
          : '') +
          `<div class="side"><div>Subtotal (3 items): <span class="a-price"><span class="a-offscreen">$148.99</span><span aria-hidden="true">$148<sup>99</sup></span></span></div><form action="/checkout"><input name="proceedToRetailCheckout" type="submit" value="Proceed to checkout"></form></div>`,
      );
    page('<h1>' + u.pathname + '</h1>');
  })
  .listen(8444);
(async () => {
  fs.rmSync(OUT + '/profile-rv', { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(OUT + '/profile-rv', {
    timeout: 30000,
    channel: 'chromium',
    headless: true,
    ignoreHTTPSErrors: true,
    viewport: { width: 1200, height: 850 },
    args: [
      `--disable-extensions-except=${E}`,
      `--load-extension=${E}`,
      '--host-resolver-rules=MAP *.amazon.com 127.0.0.1:8444,MAP *.amazon.co.uk 127.0.0.1:8444',
      '--ignore-certificate-errors',
      '--no-proxy-server',
    ],
  });
  await ctx.addInitScript(() => {
    delete window.showSaveFilePicker;
  });
  const errs = [];
  ctx.on('page', p => p.on('pageerror', e => errs.push(p.url() + ' ' + e)));
  let sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
  const id = sw.url().split('/')[2];
  const get = k => sw.evaluate(k => chrome.storage.local.get(k), k),
    set = o => sw.evaluate(o => chrome.storage.local.set(o), o),
    S = ms => new Promise(r => setTimeout(r, ms));
  const wait = async (f, what, t = 45000) => {
    const e = Date.now() + t;
    for (;;) {
      const v = await f();
      if (v) return v;
      if (Date.now() > e) throw Error('timeout ' + what);
      await S(150);
    }
  };
  const idle = () => wait(() => sw.evaluate(() => scanState === null && pendingScan === null), 'idle');
  let pass = 0;
  const ok = m => {
    pass++;
    console.log('ok  ', m);
  };
  const pop = await ctx.newPage();
  await pop.setViewportSize({ width: 420, height: 680 });
  const load = async () => {
    await pop.goto(`chrome-extension://${id}/popup.html`);
    await S(700);
  };
  await load();
  await idle();
  await S(200);
  await pop.click('#welcome-later');
  await pop.click('#budget-edit');
  await pop.fill('#budget-input', '400');
  await pop.press('#budget-input', 'Enter');
  const byName = async () =>
    Object.fromEntries(Object.values((await get('orders')).orders).map(o => [o.productNames.join('+'), o]));
  let b = await byName();
  assert.equal(b['Wool Socks+Big TV'].refundedAmount, 0);
  assert.equal(b['Wool Socks+Big TV'].refundUnknown, true);
  assert.equal(b['Blue Mug'].refundedAmount, 40);
  assert.equal(b['Hat+Scarf'].refundedAmount, 60);
  assert.equal(((await pop.textContent('#orders-headline')).match(/spent (\S+?\.\d\d)/) || [])[1], '$200.00');
  assert((await pop.textContent('#orders-list')).includes('Partly refunded'));
  ok('#3 one returned item no longer refunds the whole order');
  await pop.screenshot({ path: OUT + '/r1.png' });
  // 1
  await pop.click('#settings-btn');
  await pop.click('#clear-btn');
  const ask = await pop.textContent('#confirm-message');
  await set({
    scanStatus: { scanning: false, info: 'Scan timed out. Try again in a moment.', needsAttention: true, errorAt: Date.now() },
  });
  await S(400);
  assert.equal(await pop.textContent('#confirm-message'), ask);
  assert(await pop.isVisible('#confirm-cancel'));
  await pop.click('#confirm-cancel');
  await S(100);
  assert((await pop.textContent('#confirm-message')).includes('timed out'));
  assert(!(await pop.isVisible('#confirm-cancel')));
  await pop.click('#confirm-ok');
  await S(300);
  assert(Object.keys((await get('orders')).orders).length > 0);
  assert(!(await pop.isVisible('#confirm-overlay')));
  await pop.click('#settings-overlay .overlay-close');
  ok('#1 an alert waits its turn; OK on it deletes nothing');
  await pop.click('#settings-btn');
  await pop.click('#clear-btn');
  await pop.click('#confirm-ok');
  await S(400);
  assert.equal(Object.keys((await get({ orders: {} })).orders).length, 0);
  ok('#1 Clear data still works when confirmed');
  // 2 + 7
  await set({ amazonOrigin: 'https://www.amazon.co.uk', budget: 400 });
  await load();
  await idle();
  await S(200);
  assert.equal((await get('amazonOrigin')).amazonOrigin, 'https://www.amazon.co.uk');
  assert.equal(((await pop.textContent('#orders-headline')).match(/spent (\S+?\.\d\d)/) || [])[1], '£70.00');
  ok('#2 stays on amazon.co.uk with no Amazon tab open');
  const a = await ctx.newPage();
  await a.goto('https://www.amazon.com/');
  await load();
  await idle();
  await S(200);
  assert.equal(((await pop.textContent('#orders-headline')).match(/spent (\S+?\.\d\d)/) || [])[1], '$200.00');
  assert.equal(Object.values((await get('orders')).orders).filter(o => o.origin.includes('.uk')).length, 1);
  ok('#7 pounds and dollars are kept apart');
  // 4
  orders.push(O('www.amazon.com', D(0, 1), 15, T('New Book', 'B0BOOK0001')));
  await pop.click('#prev-month');
  await pop.click('#scan-btn');
  await S(500);
  await idle();
  await load();
  await idle();
  await S(200);
  assert.equal(((await pop.textContent('#orders-headline')).match(/spent (\S+?\.\d\d)/) || [])[1], '$215.00');
  ok('#4 a new order is found after scanning an older month');
  hits = [];
  await load();
  await idle();
  assert.equal(hits.filter(h => h.includes('orders')).length, 1);
  ok('   and an unchanged month is still a one page check');
  // 5
  broken = true;
  await sw.evaluate(() => chrome.storage.local.remove('completedMonths'));
  await pop.click('#scan-btn');
  await S(500);
  await idle();
  await S(300);
  assert((await pop.textContent('#confirm-message')).includes("didn't show your orders"));
  assert.equal(Object.keys((await get({ completedMonths: {} })).completedMonths).length, 0);
  broken = false;
  await pop.click('#confirm-ok');
  ok('#5 an empty page is a failed scan, not a finished month');
  // 9
  delay = 3000;
  await pop.click('#scan-btn');
  await S(300);
  await pop.click('[data-tab=prices]');
  assert(await pop.isHidden('#prices-scan')); // one button shows the progress of the scan that is running
  await pop.evaluate(() => {
    const month = L => L.ymd(new Date()).slice(0, 7), L = CartWatchLib;
    return chrome.runtime.sendMessage({ type: 'startScan', baseUrl: 'https://www.amazon.com', targetMonth: month(L), startMonth: L.offsetMonth(month(L), -12), force: true });
  });
  await S(300);
  assert(await sw.evaluate(() => pendingScan !== null));
  delay = 300;
  await wait(async () => Object.keys((await get({ completedMonths: {} })).completedMonths).length >= 13, '12 month scan', 90000);
  await idle();
  delay = 0;
  ok('#9 a scan asked for while busy runs next');
  // prices tab
  await S(300);
  const names = () => pop.locator('#prices-list .item-name').allTextContents();
  assert.deepEqual(await names(), ['Zesty Dog Food 18 lb', 'apple Tea bags']);
  await pop.screenshot({ path: OUT + '/r2.png' });
  await pop.selectOption('#prices-sort', 'name');
  await S(150);
  assert.deepEqual(await names(), ['apple Tea bags', 'Zesty Dog Food 18 lb']);
  await pop.locator('#prices-search').pressSequentially('dog z');
  await S(200);
  assert.deepEqual(await names(), ['Zesty Dog Food 18 lb']);
  assert(await pop.evaluate(() => document.activeElement.id === 'prices-search'));
  await pop.fill('#prices-search', '');
  await pop.click('#prices-subs');
  await S(200);
  assert.deepEqual(await names(), ['Zesty Dog Food 18 lb']);
  await pop.click('#prices-subs');
  await S(150);
  await pop.locator('.price', { hasText: 'apple Tea' }).locator('.sub-toggle').click();
  await pop.click('#prices-subs');
  await S(300);
  assert.equal((await names()).length, 2);
  ok('Prices: sort, search as you type, Subscribe & Save filter and manual mark');
  // 8
  await set({
    completedMonths: {
      ...(await get('completedMonths')).completedMonths,
      ['https://www.amazon.com|' + YM(1)]: { at: D(1, 5).getTime(), total: 99 },
    },
  });
  await pop.click('#more-btn');
  await pop.click('#export-btn');
  await S(300);
  assert((await pop.textContent('#export-missing-text')).startsWith('1 month in this range has'));
  await pop.screenshot({ path: OUT + '/r3.png' });
  ok('#8 export warns about a month read before it ended');
  const [dl] = await Promise.all([pop.waitForEvent('download'), pop.click('#export-csv')]);
  console.log(
    '     ' +
      fs
        .readFileSync(await dl.path(), 'utf8')
        .split('\r\n')
        .filter((l, i) => i === 0 || l.includes('Dog') || l.includes('TV'))
        .slice(0, 3)
        .join('\n     '),
  );
  await pop.click('#export-overlay .overlay-close');
  // 6
  await pop.goto('about:blank');
  await sw.evaluate(() => openWatchWindow());
  await S(800);
  const count = () => ctx.pages().filter(p => p.url().includes('popup.html')).length;
  assert.equal(count(), 1);
  await idle();
  const cdp = await ctx.newCDPSession(a).catch(() => null);
  await sw.evaluate(() => {
    watchWindowId = null;
  }); // what a restarted worker starts with
  await sw.evaluate(async () => {
    const d = await chrome.storage.session.get('watchWindowId');
    watchWindowId ??= d.watchWindowId;
    await openWatchWindow('holds');
  });
  await S(800);
  assert.equal(count(), 1);
  ok('#6 the open window is remembered across worker restarts');
  // 11, 12
  await set({ settings: { pauseSeconds: 0 }, holds: [] });
  await a.goto('https://www.amazon.com/x/dp/B0LAMP0001');
  await a.waitForSelector('.strip');
  for (let i = 0; i < 3; i++) {
    await a.click('#buy-now-button');
    await a.click('.skip');
    await S(300);
  }
  assert.equal(
    await sw.evaluate(async () => L.holdsSummary((await chrome.storage.local.get('holds')).holds).skippedTotals.$),
    500,
  );
  ok('#11 skipping the same item 3 times counts once');
  await a.click('.prod .hold');
  await a.click('.days button');
  await S(300);
  await a.click('#buy-now-button');
  await a.click('.any');
  await a.waitForURL('**/bought*');
  await S(300);
  assert((await get('holds')).holds.every(h => h.status === 'bought'));
  ok('#12 Buy anyway closes the hold');
  // cart
  await set({ settings: {}, holds: [] });
  await a.goto('https://www.amazon.com/cart');
  await a.waitForSelector('.strip');
  await a.click('[name=proceedToRetailCheckout]');
  await a.waitForSelector('.dlg');
  console.log('     cart: ' + (await a.innerText('.dlg')).replace(/\n+/g, ' | '));
  assert((await a.innerText('.dhead')).includes('$148.99'));
  assert(await a.locator('.any').isDisabled());
  await a.screenshot({ path: OUT + '/r4.png' });
  await a.locator('.items input').nth(1).check();
  await a.click('.days button:nth-child(3)');
  await S(200);
  console.log('     after: ' + (await a.innerText('.dlg')).replace(/\n+/g, ' | '));
  await a.screenshot({ path: OUT + '/r5.png' });
  assert.equal(await a.innerText('.dhead h2'), 'Pure Maple Syrup, 32 oz added to Buy later');
  assert.doesNotMatch(await a.innerText('.dbody'), /open your cart/);
  assert.match(await a.innerText('.dbody'), /CartWatch will remind you on \w+ \d+\./);
  await a.click('.skip');
  const hs = (await get('holds')).holds;
  assert.equal(hs.length, 1);
  assert.equal(hs[0].price, 24.5);
  assert(a.url().endsWith('/cart'));
  ok('cart: total read, item held for 2 weeks');
  // The page Amazon shows after "Add to cart" has no "Save for later".
  await set({ holds: [] });
  await a.goto('https://www.amazon.com/cart/smart-wagon?ref=x');
  await a.waitForSelector('.strip');
  await a.click('[name=proceedToRetailCheckout]');
  assert.match(await a.innerText('.dlg'), /Cancel checkout[^]*Add an item to Buy later and decide then if you want to buy it/);
  await a.locator('.items input').nth(0).check();
  await a.locator('.items input').nth(1).check();
  assert.match(await a.innerText('.dlg'), /When should we remind you\?/);
  await a.click('.days .none');
  await S(200);
  assert.doesNotMatch(await a.innerText('.dbody'), /remind/);
  assert.deepEqual((await get('holds')).holds.map(h => h.dueAt), [null, null]);
  assert.equal(await a.innerText('.dhead h2'), '2 items added to Buy later');
  assert.match(await a.innerText('.dbody'), /Acme Whey Protein[^]*Pure Maple Syrup[^]*These are still[^]*open your cart and click Amazon's "Save for later" under each one/);
  await a.screenshot({ path: OUT + '/r5b.png' });
  await a.click('.skip');
  await a.waitForURL('https://www.amazon.com/gp/cart/view.html');
  await a.waitForSelector('.strip');
  await set({ holds: hs });
  await a.goto('https://www.amazon.com/cart');
  await a.waitForSelector('.strip');
  ok('after "Add to cart": names what is held and opens the cart');
  await a.click('[name=proceedToRetailCheckout]');
  await S(10800);
  assert(a.url().endsWith('/cart'));
  assert(await a.locator('.any').isEnabled());
  assert.equal(await a.textContent('.wait'), '');
  await a.screenshot({ path: OUT + '/r6.png' });
  await a.click('.any');
  await a.waitForURL('**/checkout*');
  ok('countdown ends, waits for a click, then continues');
  cart = 'side';
  await set({ settings: { pauseSeconds: 0 } });
  await a.goto('https://www.amazon.com/cart');
  await a.waitForSelector('.strip');
  await a.click('[name=proceedToRetailCheckout]');
  assert((await a.innerText('.dhead')).includes('$148.99'));
  console.log('     side: ' + (await a.innerText('.dlg')).replace(/\n+/g, ' | '));
  ok('total read on a page without cart items');
  console.log(pass, 'passed; page errors:', errs.length ? errs : 'none');
  await ctx.close();
  srv.close();
})().catch(e => {
  console.error('FAIL', e);
  process.exit(1);
});
