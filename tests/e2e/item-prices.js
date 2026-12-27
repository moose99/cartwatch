// Opening an order with several items reads the price of each from that order's own page,
// once, in a background tab. Also: a page without prices, a sign-in, and a closed tab.
const { chromium, EXT, OUT, tls } = require('./setup'),
  https = require('https'),
  fs = require('fs'),
  assert = require('assert');
const PORT = 8503,
  SITE = 'https://www.amazon.com';
const now = new Date(),
  date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
const id = n => `112-000000${n}-000000${n}`;
let hits = [],
  mode = 'ok';
const item = (n, name, price, count = '') => `<div class="a-fixed-left-grid-inner"><div><div class="a-fixed-left-grid-col a-col-left"><div class="aok-relative"><a class="a-link-normal" href="/dp/B0ACME000${n}?ref_=x"><img></a>${count && `<div class="badge"> ${count} </div>`}</div></div></div>
  <div><div class="a-fixed-left-grid-col a-col-right"><div class="a-row"><a class="a-link-normal" href="/dp/B0ACME000${n}?ref_=x"> ${name} </a></div><span class="a-size-small">Sold by: Acme</span>
  ${price ? `<div><span class="a-price a-text-price"><span class="a-offscreen">${price}</span><span>${price}</span></span></div>` : ''}</div></div></div>`;
https.createServer(tls(), (q, r) => {
  const u = new URL(q.url, SITE);
  r.setHeader('content-type', 'text/html; charset=utf-8');
  if (u.pathname === '/gp/your-account/order-details') {
    hits.push(u.searchParams.get('orderID'));
    if (mode === 'signin') { r.writeHead(302, { location: '/ap/signin' }); return r.end(); }
    r.writeHead(302, { location: `/your-orders/order-details?orderID=${u.searchParams.get('orderID')}` });
    return r.end();
  }
  if (u.pathname === '/your-orders/order-details') {
    if (mode === 'slow') return;
    return r.end(`<!DOCTYPE html><html lang="en-us"><div id="orderDetails"><p>Ship to: 1 Secret Street</p><p>Grand Total: $59.59</p>
      ${item(1, 'Acme Cabin Air Filter', mode === 'none' ? '' : '$19.63')}${item(2, 'Acme Candles Gift Set, 12 Pack', mode === 'none' ? '' : '$1,021.59')}${item(3, 'Acme Hand Warmers', mode === 'none' ? '' : '$7.50', '2')}</div>
      <div class="recommendations"><div class="a-col-right"><a href="/x/dp/B0OTHER001">Acme Advert</a><span class="a-price"><span class="a-offscreen">$3.00</span></span></div></div>`);
  }
  r.end('<html lang="en-us">ok');
}).listen(PORT);

(async () => {
  const prof = OUT + '/profile-ip';
  fs.rmSync(prof, { recursive: true, force: true });
  const c = await chromium.launchPersistentContext(prof, {
    channel: 'chromium', headless: true, ignoreHTTPSErrors: true, viewport: { width: 404, height: 620 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`,
      `--host-resolver-rules=MAP *.amazon.com 127.0.0.1:${PORT}`, '--ignore-certificate-errors', '--no-proxy-server'],
  });
  const sw = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'));
  await sw.evaluate(() => { beginScan = async () => {}; autoRefresh = async () => {}; });
  const order = (n, amount, names) => ({ id: id(n), date, amount, productNames: names, productName: names[0], asins: [], origin: SITE, refundedAmount: 0 });
  const three = ['Acme Cabin Air Filter', 'Acme Candles Gift Set, 12 Pack', 'Acme Hand Warmers'];
  const list = [order(1, 1056.22, three), order(2, 20, three.slice(0, 2)), order(3, 30, ['Acme Tea'])];
  await sw.evaluate(o => chrome.storage.local.set(o), { budget: 2000, amazonOrigin: SITE, lastScan: Date.now(), orders: Object.fromEntries(list.map(o => [o.id, o])) });
  const p = await c.newPage(), errs = [];
  p.setDefaultTimeout(12000);
  p.on('pageerror', e => errs.push(e.message));
  const url = `chrome-extension://${sw.url().split('/')[2]}/popup.html`;
  await p.goto(url);
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('#orders-list .item');
  const ok = m => console.log('ok  ', m);
  const says = t => p.waitForFunction(t => document.querySelector('#orders-list').innerText.includes(t), t);
  const rows = async () => (await p.locator('#orders-list .sub-items li').allInnerTexts()).map(t => t.replace(/\s*\n\s*/g, ' | '));
  const expand = n => p.locator('#orders-list .expand-btn').nth(n).click();
  const noTabs = () => assert.equal(c.pages().filter(x => x.url().includes('amazon.com')).length, 0, 'a tab was left open');

  await p.fill('#orders-search', 'warmers');
  await p.waitForSelector('#orders-list .sub-items');
  assert.deepEqual(await rows(), ['Acme Candles Gift Set, 12 Pack', 'Acme Hand Warmers', 'Look up item prices']);
  await p.fill('#orders-search', '');
  assert.equal(hits.length, 0, 'a search never opens Amazon');
  ok('a search shows the items without going to Amazon');

  await expand(0);
  await says('Looking up item prices...');
  await says('This item: $19.63');
  assert.deepEqual(await rows(), ['Acme Candles Gift Set, 12 Pack | $1,021.59', 'Acme Hand Warmers | 2 × $7.50', 'Item prices are before tax, shipping and discounts.']);
  assert.deepEqual(hits, [id(1)]);
  noTabs();
  await p.screenshot({ path: OUT + '/item-prices.png' });
  assert(!/Secret|Advert/.test(JSON.stringify(await sw.evaluate(() => chrome.storage.local.get(null)))));
  await expand(0);
  assert(!(await p.innerText('#orders-list')).includes('This item'));
  await expand(0);
  await says('This item: $19.63');
  await p.reload();
  await p.waitForSelector('#orders-list .item');
  await expand(0);
  await says('This item: $19.63');
  assert.equal(hits.length, 1, 'read once, then remembered');
  ok('opening an order reads its item prices once');

  mode = 'none';
  await expand(1);
  await says("Couldn't find item prices for this order. Try again");
  noTabs();
  mode = 'signin';
  await p.click('#orders-list .link-btn');
  await says('Sign in to Amazon to see item prices.');
  noTabs();
  mode = 'slow';
  await p.click('#orders-list .link-btn');
  await says('Looking up item prices...');
  for (let i = 0; i < 50 && hits.length < 4; i++) await p.waitForTimeout(100);
  await sw.evaluate(async () => { const [t] = await chrome.tabs.query({ url: '*://www.amazon.com/*' }); const all = await chrome.tabs.query({}); await chrome.tabs.remove((t || all.find(x => /amazon/.test(x.pendingUrl || ''))).id); });
  await says("Couldn't find item prices for this order.");
  mode = 'ok';
  await p.click('#orders-list .link-btn');
  await p.waitForFunction(() => document.querySelectorAll('#orders-list .sub-price').length === 3);
  noTabs();
  ok('no prices, a sign-in and a closed tab each say so, and trying again works');

  assert.deepEqual(errs, []);
  await c.close();
  process.exit();
})().catch(e => { console.error('FAIL', e); process.exit(1); });
