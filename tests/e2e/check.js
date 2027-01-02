// "Check Amazon pages": good pages pass, changed pages are reported, a sign-in or bot
// check stops it, and nothing private or clickable is touched.
const { chromium, EXT, OUT, tls } = require('./setup'),
  https = require('https'),
  fs = require('fs'),
  assert = require('assert');
const PORT = 8493;
let mode = 'good',
  hits = [];
const year = new Date().getFullYear();
const order = (i, extra = '') => `<div class="order-card">
  <ul><li class="order-header__header-list-item"><div class="a-row">Order placed</div><div class="a-row">January ${i + 1}, ${year}</div></li>
  ${mode === 'changed' ? '' : `<li class="order-header__header-list-item"><div class="a-row">Total</div><div class="a-row">$${40 + i}.77</div></li>`}</ul>
  <div class="yohtmlc-order-id"><span dir="ltr">112-000000${i}-1234567</span></div>
  <div class="yohtmlc-product-title"><a href="/acme/dp/B0ACME000${i}">Acme Secret Lamp ${i}</a></div>
  <div class="recipient"><a>Pat Example</a></div>${extra}</div>`;
const pages = {
  '/your-orders/orders': () => `<span>3 orders placed</span>${order(0)}${order(1, '<p>Refund issued: $41.77</p>')}${order(2)}`,
  '/gc/balance': () => `<table id="gc-balance-ledger-table"><tr><th>Date</th></tr>
    <tr><td>January 2, ${year}</td><td>Gift Card applied to order <a>112-0000001-1234567</a></td><td>-$3.91</td><td>$6.09</td></tr>
    <tr><td>January 1, ${year}</td><td>Gift Card added. Claim code: SECRETCODE</td><td>$10.00</td><td>$10.00</td></tr></table>`,
  '/your-returns': () => `<div id="returns-history-section-content"><div class="${mode === 'changed' ? 'new-card' : 'item-return-history-card'}">
    <span class="a-size-medium a-text-bold">Refund issued</span><span class="a-size-base-plus">$41.77 will be credited to your Visa by Jan 9</span>
    <a href="/acme/dp/B0ACME0001">Acme Secret Lamp</a><a href="/spr/returns/status?orderId=112-0000001-1234567&itemId=x1">View return status</a></div></div>`,
  '/dp/': () => `<h1 id="productTitle">Acme Secret Lamp</h1><div id="${mode === 'changed' ? 'newPriceBox' : 'corePrice_feature_div'}"><span class="a-price"><span class="a-offscreen">$45.00</span></span></div>
    <form action="/bought"><input id="buy-now-button" type="submit" value="Buy Now"></form>
    <span id="acrPopover" title="4.5 out of 5 stars"></span><span id="acrCustomerReviewText">(1,234)</span><a id="sellerProfileTriggerId">Acme Secret Seller</a>
    <ul id="histogramTable">${[70, 15, 5, 4, 6].map((n, i) => `<li><a aria-label="${n} percent of reviews have ${5 - i} stars"></a></li>`).join('')}</ul>
    <div id="feature-bullets"><ul><li><span class="a-list-item">Acme Secret: bright</span></li></ul></div>`,
  '/s': () => `<div data-component-type="s-search-result" data-asin="B0ACME0001"><div class="s-product-image-container"><img class="s-image" src="https://m.media-amazon.com/images/I/acme.jpg"></div>
    <h2>Acme Secret Lamp</h2><span class="a-icon-alt">4.5 out of 5 stars</span><a aria-label="1,234 ratings">(1.2K)</a><span class="a-price"><span class="a-offscreen">$45.00</span></span></div>`,
  '/gp/cart/view.html': () => mode === 'empty' ? '<h2>Your Amazon Cart is empty</h2>' : `
    <div data-asin="B0ACME0001" data-itemtype="active" data-price="45" data-quantity="2"><span class="sc-product-title">Acme Secret Lamp</span></div>
    <span id="sc-subtotal-amount-activecart">$90.00</span><form action="/checkout"><input name="proceedToRetailCheckout" type="submit" value="Go"></form>`,
};
https.createServer(tls(), (q, r) => {
  const u = new URL(q.url, 'https://x');
  hits.push(u.pathname);
  r.setHeader('content-type', 'text/html');
  if (mode === 'signin' && u.pathname === '/your-orders/orders') { r.writeHead(302, { location: '/ap/signin' }); return r.end(); }
  if (mode === 'captcha') return r.end('<form action="/errors/validateCaptcha"><input id="captchacharacters"></form>');
  const page = Object.keys(pages).find(p => u.pathname.startsWith(p));
  r.end(`<!DOCTYPE html><html lang="en-us"><body>${page ? pages[page]() : 'ok'}</body></html>`);
}).listen(PORT);

(async () => {
  fs.rmSync(OUT + '/profile-check', { recursive: true, force: true });
  const c = await chromium.launchPersistentContext(OUT + '/profile-check', {
    channel: 'chromium', headless: true, ignoreHTTPSErrors: true, viewport: { width: 420, height: 620 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`,
      `--host-resolver-rules=MAP *.amazon.com 127.0.0.1:${PORT}`, '--ignore-certificate-errors', '--no-proxy-server'],
  });
  const sw = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'));
  await sw.evaluate(() => { autoRefresh = async () => {}; beginScan = async () => {}; });
  await sw.evaluate(() => chrome.storage.local.set({ budget: 500, amazonOrigin: 'https://www.amazon.com' }));
  await c.grantPermissions(['clipboard-read', 'clipboard-write']);
  const w = await c.newPage(), errs = [];
  w.on('pageerror', e => errs.push(e.message));
  await w.goto(`chrome-extension://${sw.url().split('/')[2]}/popup.html`);
  const saved = () => sw.evaluate(() => chrome.storage.local.get(['orders', 'holds', 'budget', 'completedMonths']));
  const before = JSON.stringify(await saved());
  await w.click('#more-btn');
  await w.click('#check-btn');

  const run = async m => {
    mode = m;
    hits = [];
    await w.click('#check-start');
    await w.waitForFunction(() => !document.querySelector('#check-start').disabled, null, { timeout: 120000 });
    const text = await w.textContent('.check-report');
    console.log(`--- ${m}\n${text}\n`);
    assert(!/Acme|Lamp|Pat|SECRET|B0ACME|112-|\d\.\d\d/.test(text), 'private details in the report');
    assert(!hits.some(h => /bought|checkout/.test(h)), 'something was clicked');
    assert.equal(c.pages().filter(p => p.url().includes('amazon')).length, 0, 'a tab was left open');
    return text;
  };

  let t = await run('good');
  assert(t.includes('RESULT: no problems') && !/NOTE|PROBLEM/.test(t));
  await w.click('#check-copy');
  assert.equal(await w.evaluate(() => navigator.clipboard.readText()), t);
  await w.screenshot({ path: OUT + '/check.png' });

  t = await run('changed');
  assert(t.includes('PROBLEM: Order total: read on 0 of 3') && t.includes('PROBLEM: Price: not read') && t.includes('RESULT: 2 problems'));
  t = await run('empty');
  assert(t.includes('NOTE: Your cart is empty') && t.includes('RESULT: no problems'));
  t = await run('signin');
  assert(t.includes('STOPPED: Amazon wants you to sign in') && !hits.includes('/gc/balance'));
  t = await run('captcha');
  assert(t.includes('STOPPED: Amazon asked to confirm') && !hits.includes('/gc/balance'));

  assert.equal(JSON.stringify(await saved()), before, 'saved data changed');
  assert.deepEqual(errs, []);
  console.log('ok');
  await c.close();
  process.exit();
})().catch(e => { console.error('FAIL', e); process.exit(1); });
