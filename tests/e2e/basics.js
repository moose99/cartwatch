const https = require('https'),
  fs = require('fs'),
  assert = require('assert');
const { chromium, EXT, OUT, tls } = require('./setup');
const now = new Date();
const D = (mAgo, day) => new Date(now.getFullYear(), now.getMonth() - mAgo, day);
const long = d => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
let n = 0;
const O = (d, total, names, extra = '') => ({ id: `111-${String(++n).padStart(7, '0')}`, d, total, names, extra });
let orders = [
  O(D(0, 3), 128.4, [['Cordless Drill Set 20V', 'B0DRILL001']]),
  O(D(0, 5), 42.1, [['Acme Dog Food 18 lb', 'B0DOGFOOD1']]),
  O(
    D(0, 9),
    89.99,
    [
      ['Wireless Earbuds', 'B0EARBUD01'],
      ['Phone Case', 'B0PHONE001'],
    ],
    '<div>Refund total: $24.99</div>',
  ),
  O(D(0, 12), 61.0, [['Desk Lamp', 'B0DESKLMP1']]),
  O(D(1, 20), 75.5, [['Hiking Boots', 'B0BOOTS001']], '<div>Return started</div>'),
];
for (let i = 1; i <= 12; i++)
  orders.push(
    O(D(i, 8), [42.1, 41, 40.5, 39, 38, 38, 36.5, 36, 35, 34, 33.5, 33, 32][i], [['Acme Dog Food 18 lb', 'B0DOGFOOD1']]),
  );
for (let i = 1; i <= 12; i++) orders.push(O(D(i, 15), i < 6 ? 13.49 : 11.99, [['Dishwasher Tablets, 60 Count', 'B0DISHTAB1']]));
let hits = [];
let lampPrice = 45.99;
const page = (t, b) =>
  `<!doctype html><html><head><title>${t}</title><style>body{font-family:Arial;margin:40px}</style></head><body>${b}</body></html>`;
const srv = https
  .createServer(tls(), (q, r) => {
    const u = new URL(q.url, 'https://www.amazon.com');
    hits.push(u.pathname + u.search);
    r.setHeader('content-type', 'text/html; charset=utf-8');
    if (u.pathname === '/your-orders/orders') {
      const y = +u.searchParams.get('timeFilter').split('-')[1],
        s = +u.searchParams.get('startIndex');
      const l = orders.filter(o => o.d.getFullYear() === y).sort((a, b) => b.d - a.d);
      return r.end(
        page(
          'Orders',
          `<span>${l.length} orders placed</span>` +
            l
              .slice(s, s + 10)
              .map(
                o =>
                  `<div class="order-card"><ul><li class="order-header__header-list-item"><div class="a-row">Order placed</div><div class="a-row">${long(o.d)}</div></li><li class="order-header__header-list-item"><div class="a-row">Total</div><div class="a-row">$${o.total.toFixed(2)}</div></li></ul><div class="yohtmlc-order-id"><span dir="ltr">${o.id}</span></div>${o.extra}${o.names.map(([t, a]) => `<div class="yohtmlc-product-title"><a href="/x/dp/${a}?ref=y">${t}</a></div>`).join('')}</div>`,
              )
              .join(''),
        ),
      );
    }
    let m;
    if ((m = u.pathname.match(/\/dp\/(\w+)/)))
      return r.end(
        page(
          'Product',
          `<h1 id="productTitle"> ${m[1] === 'B0DOGFOOD1' ? 'Acme Dog Food 18 lb' : 'Walnut Table Lamp with Linen Shade'} </h1><div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">$${m[1] === 'B0CHEAP001' ? '6.00' : lampPrice.toFixed(2)}</span></span></div><form action="/bought"><input type="hidden" id="ASIN" value="${m[1]}"><select id="quantity"><option>1<option>2</select><span class="a-button"><input id="buy-now-button" type="submit" value="Buy Now"></span></form>`,
        ),
      );
    if (u.pathname === '/gp/cart/view.html')
      return r.end(
        page(
          'Cart',
          `<span id="sc-subtotal-amount-activecart"><span class="sc-price">$210.00</span></span><form action="/checkout"><input name="proceedToRetailCheckout" type="submit" value="Proceed to checkout"></form>`,
        ),
      );
    r.end(page('Other', `<h1>${u.pathname}</h1>`));
  })
  .listen(8443);
(async () => {
  fs.rmSync(OUT + '/profile-ba', { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(OUT + '/profile-ba', {
    timeout: 30000,
    channel: 'chromium',
    headless: true,
    ignoreHTTPSErrors: true,
    viewport: { width: 1200, height: 800 },
    acceptDownloads: true,
    args: [
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      '--host-resolver-rules=MAP www.amazon.com 127.0.0.1:8443',
      '--ignore-certificate-errors',
      '--no-proxy-server',
    ],
  });
  await ctx.addInitScript(() => {
    delete window.showSaveFilePicker;
  });
  const errs = [];
  ctx.on('page', p => {
    p.on('pageerror', e => errs.push(p.url() + ' ' + e));
    p.on('console', m => m.type() === 'error' && errs.push(p.url() + ' ' + m.text()));
  });
  const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
  const id = sw.url().split('/')[2];
  sw.on('console', m => ['error', 'warning'].includes(m.type()) && errs.push('SW ' + m.text()));
  const get = k => sw.evaluate(k => chrome.storage.local.get(k), k),
    set = o => sw.evaluate(o => chrome.storage.local.set(o), o);
  const wait = async (f, t = 60000) => {
    const e = Date.now() + t;
    for (;;) {
      const v = await f();
      if (v) return v;
      if (Date.now() > e) throw Error('timeout ' + f);
      await new Promise(r => setTimeout(r, 200));
    }
  };
  const idle = () =>
    wait(async () => {
      const s = (await get('scanStatus')).scanStatus;
      return s && !s.scanning && !(await get('scanTabId')).scanTabId && s;
    });
  const ok = m => console.log('ok  ', m);
  const pop = await ctx.newPage();
  await pop.setViewportSize({ width: 420, height: 680 });
  await pop.goto(`chrome-extension://${id}/popup.html`);
  await new Promise(r => setTimeout(r, 1500));
  await idle();
  await pop.fill('#welcome-input', '300');
  await pop.press('#welcome-input', 'Enter');
  await wait(async () => ((await pop.textContent('#orders-headline')).match(/spent (\S+?\.\d\d)/) || [])[1] === '$296.50');
  ok('first scan and total: $296.50 (partial refund included)');
  await pop.screenshot({ path: OUT + '/1-orders.png' });
  // refund issued, order count unchanged
  orders[3].extra = '<div>Refund total: $61.00</div>';
  await pop.click('#scan-btn');
  await wait(async () => ((await pop.textContent('#orders-headline')).match(/spent (\S+?\.\d\d)/) || [])[1] === '$235.50');
  await idle();
  ok('refund found although order count is unchanged');
  // product page
  const a = await ctx.newPage();
  await a.goto('https://www.amazon.com/Lamp/dp/B0LAMP0001');
  await a.waitForSelector('.strip .prod');
  console.log('     strip:', (await a.innerText('.strip')).replace(/\n/g, ' | '));
  await a.click('#buy-now-button');
  await a.waitForSelector('.dlg');
  assert(!a.url().includes('bought'));
  console.log('     dialog:', (await a.innerText('.dlg')).replace(/\n+/g, ' | '));
  assert(await a.locator('.any').isDisabled());
  await a.screenshot({ path: OUT + '/2-pause.png' });
  ok('Buy Now paused');
  await a.keyboard.press('Escape');
  assert.equal(await a.locator('.dlg').count(), 0);
  await set({ settings: { pauseSeconds: 1 } });
  await a.waitForTimeout(300);
  await a.click('#buy-now-button');
  await a.waitForTimeout(1500);
  await a.click('.any');
  await a.waitForURL('**/bought*');
  ok('Buy anyway completes the purchase click');
  await a.goto('https://www.amazon.com/Cheap/dp/B0CHEAP001');
  await a.waitForSelector('.strip');
  await a.click('#buy-now-button');
  await a.waitForURL('**/bought*');
  ok('$6 item is not paused');
  await a.goto('https://www.amazon.com/Lamp/dp/B0LAMP0001');
  await a.waitForSelector('.strip');
  await a.selectOption('#quantity', '2');
  await a.click('#buy-now-button');
  await a.waitForSelector('.dlg');
  assert((await a.innerText('.dhead')).includes('$91.98'));
  ok('quantity counted');
  await a.click('.days button:nth-child(3)');
  await a.waitForFunction(() =>
    document.querySelector('#cartwatch-root').shadowRoot.querySelector('.prod').textContent.includes('In Buy later. Reminder'),
  );
  ok('2 week hold saved');
  await a.goto('https://www.amazon.com/gp/cart/view.html');
  await a.waitForSelector('.strip');
  await a.click('[name=proceedToRetailCheckout]');
  await a.waitForSelector('.dlg');
  console.log('     cart:', (await a.innerText('.dlg')).replace(/\n+/g, ' | '));
  await a.screenshot({ path: OUT + '/3-cart.png' });
  await a.click('.skip');
  assert(a.url().includes('cart'));
  ok('cart paused and Cancel checkout stays');
  await a.goto('https://www.amazon.com/Dog/dp/B0DOGFOOD1');
  await a.waitForSelector('.prod');
  assert((await a.innerText('.prod')).includes('$42.10'));
  ok('last price paid shown');
  // due + price check
  lampPrice = 38.5;
  let { holds } = await get('holds');
  holds[0].dueAt = Date.now() - 1000;
  await set({ holds });
  await sw.evaluate(() => checkHolds());
  holds = (await get('holds')).holds;
  assert.equal(holds[0].status, 'due');
  assert.equal(holds[0].priceNow, 38.5);
  assert.equal(await sw.evaluate(() => chrome.action.getBadgeText({})), '1');
  ok('hold comes due, price drop found, badge set');
  await a.goto('https://www.amazon.com/Lamp/dp/B0LAMP0001');
  await a.waitForSelector('.prod');
  console.log('     due strip:', (await a.innerText('.prod')).replace(/\n/g, ' | '));
  await a.screenshot({ path: OUT + '/4-due.png' });
  await a.click('#buy-now-button');
  await a.waitForSelector('.dlg');
  await a.waitForSelector('.any:not([disabled])');
  await a.click('.any');
  await a.waitForURL('**/bought*');
  ok('over budget, an item pauses after its reminder too');
  await set({
    holds: [
      ...holds,
      {
        ...holds[0],
        id: 'z',
        title: 'Standing Desk Converter 32 inch, Black',
        status: 'waiting',
        price: 149,
        dueAt: Date.now() + 6e8,
        priceNow: null,
        checkedAt: null,
      },
      { ...holds[0], id: 'y', status: 'skipped', price: 79.5 },
    ],
  });
  await pop.click('[data-tab=holds]');
  await pop.waitForSelector('.hold-due');
  await pop.waitForTimeout(300);
  await pop.screenshot({ path: OUT + '/5-holds.png' });
  await pop.click('[data-tab=returns]');
  await pop.click('#scan-btn');
  await wait(async () => (await pop.textContent('#returns-headline')) === '$75.50 due back');
  await idle();
  await pop.screenshot({ path: OUT + '/6-returns.png' });
  ok('return from last month is waiting for refund');
  await pop.click('[data-tab=prices]');
  await pop.click('#tab-prices [data-months="12"]');
  await pop.click('#scan-btn');
  await pop.waitForTimeout(1500);
  await idle();
  await pop.waitForTimeout(500);
  await pop.screenshot({ path: OUT + '/7-prices.png' });
  console.log('     prices:', (await pop.innerText('#prices-list')).replace(/\n+/g, ' | '));
  ok('12 month scan');
  await pop.click('#more-btn');
  await pop.click('#export-btn');
  await pop.waitForTimeout(300);
  await pop.screenshot({ path: OUT + '/8-export.png' });
  const [dl] = await Promise.all([pop.waitForEvent('download'), pop.click('#export-csv')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  console.log('     csv', dl.suggestedFilename(), csv.split('\r\n').length - 1, 'rows;', csv.split('\r\n')[1]);
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await pop.click('#export-copy');
  await pop.waitForTimeout(400);
  console.log('     copy:', await pop.textContent('#export-status'));
  await pop.click('#export-overlay .overlay-close');
  await pop.click('#settings-btn');
  await pop.waitForTimeout(200);
  await pop.screenshot({ path: OUT + '/9-settings.png' });
  await pop.click('#settings-overlay .overlay-close');
  // auto refresh
  await pop.goto('about:blank');
  await set({ lastScan: Date.now() - 13 * 3600e3, lastAutoRefresh: 0 });
  hits = [];
  orders.push(O(D(0, 14), 20, [['Mug', 'B0MUG00001']]));
  await a.goto('https://www.amazon.com/');
  await wait(async () => (await a.locator('.strip').innerText()).includes('$255.50'));
  await idle();
  ok('strip refreshed itself; order pages read: ' + hits.filter(h => h.includes('orders')).length);
  const c = hits.length;
  await a.goto('https://www.amazon.com/?2');
  await a.waitForTimeout(1500);
  assert(hits.slice(c).every(h => !h.includes('orders')));
  ok('no second refresh right away');
  await a.screenshot({ path: OUT + '/10-strip.png' });
  await a.click('.strip .x');
  await a.waitForSelector('.strip.min');
  ok('strip shrinks');
  await a.setViewportSize({ width: 420, height: 680 });
  await a.goto(`chrome-extension://${id}/popup.html`);
  await a.setViewportSize({ width: 320, height: 600 });
  await a.click('[data-tab=holds]');
  await a.waitForTimeout(300);
  await a.screenshot({ path: OUT + '/11-narrow.png' });
  assert(await a.evaluate(() => document.documentElement.scrollWidth <= 320));
  console.log('errors:', errs.length ? errs : 'none');
  await ctx.close();
  srv.close();
})().catch(e => {
  console.error('FAIL', e);
  process.exit(1);
});
