// Compare: buttons on search results, the same product listed twice, the tab, sorting, and
// product pages that are missing, sold out or held back by Amazon.
const { chromium, EXT, OUT, tls } = require('./setup'),
  https = require('https'),
  fs = require('fs'),
  assert = require('assert');
const PORT = 8511,
  SITE = 'https://www.amazon.com';
const A = n => `B0ACME000${n}`;
const goods = {
  1: { name: 'Acme QuietBand 200 Wireless Headphones, Over Ear, 60 Hours Playtime, Foldable, Black', price: '$39.99', score: 4.4, count: '12,345', shown: '(12.3K)', stars: [68, 16, 7, 3, 6], seller: 'Acme Audio Direct', facts: [['Brand', 'Acme'], ['Connectivity', 'Bluetooth 5.3'], ['Battery life', '60 hours'], ['Noise cancelling', 'Yes']], parent: 'B0ACMEPAR1' },
  2: { name: 'Acme QuietBand 200 Wireless Headphones, Over Ear, Blue', price: '$34.99', score: 4.4, count: '12,345', shown: '(12.3K)', stars: [68, 16, 7, 3, 6], seller: 'Amazon.com', facts: [['Connectivity', 'Bluetooth 5.3'], ['Battery life', '60 hours']], parent: 'B0ACMEPAR1' },
  3: { name: 'Acme Studio Pro Headphones', price: '$1,129.00', score: 4.7, count: '2,040', shown: '(2K)', stars: [84, 9, 3, 2, 2], seller: 'Acme Pro Shop', points: ['【Studio Sound】Made for mixing', 'Two year warranty: call us any time'] },
  4: { name: 'Acme Budget Buds', price: '$12.50', score: 3.6, count: '310', shown: '(310)', stars: [41, 17, 14, 10, 18], seller: 'Acme Outlet' },
  5: { name: 'Acme Gone Headset', price: '$20.00', score: 4, count: '12', shown: '(12)' },
  6: { name: 'Acme Rare Headset', price: '$25.00', score: 4.1, count: '90', shown: '(90)', soldOut: true, stars: [60, 15, 10, 5, 10] },
};
let mode = 'ok', filtered = false, hits = [];
const card = (n, ad) => `<div data-component-type="s-search-result" data-asin="${A(n)}" style="width:220px;display:inline-block;vertical-align:top;margin:8px;font-size:14px">
  <div class="s-product-image-container"><a href="${ad ? `/sspa/click?url=%2Facme%2Fdp%2F${A(n)}` : `/acme/dp/${A(n)}`}"><img class="s-image" alt="${goods[n].name}" src="https://m.media-amazon.com/images/I/acme${n}.svg" width="220" height="200"></a></div>
  <h2>${ad ? 'Sponsored Ad - ' : ''}${goods[n].name}</h2><i><span class="a-icon-alt">${goods[n].score} out of 5 stars</span></i> <a href="/acme/dp/${A(n)}#customerReviews"><span>${goods[n].shown}</span></a>
  <div><span class="a-price a-text-price"><span class="a-offscreen">$99.99</span></span> <span class="a-price"><span class="a-offscreen">${goods[n].price}</span></span></div></div>`;
const product = (n, g) => `<html lang="en-us"><body><h1><span id="productTitle"> ${g.name} </span></h1>
  <span id="acrPopover" title="${g.score} out of 5 stars"></span><span id="acrCustomerReviewText">(${g.count})</span>
  ${g.soldOut ? '<div id="outOfStock">Currently unavailable.</div>' : `<div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">${g.price}</span></span></div>`}
  ${g.seller ? `<div id="merchantInfoFeature_feature_div"><script>var noise = 1;</script><span class="offer-display-feature-text-message">${g.seller}</span></div>` : ''}
  <div id="productOverview_feature_div"><table>${(g.facts || []).map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table></div>
  <div id="feature-bullets"><ul>${(g.points || []).map(t => `<li><span class="a-list-item">${t}</span></li>`).join('')}</ul></div>
  <table id="histogramTable">${(g.stars || []).map((s, i) => `<tr><td><a aria-label="${s} percent of reviews have ${5 - i} stars">${5 - i} star</a></td></tr>`).join('')}</table>
  <script>var twister = {"parentAsin" : "${g.parent || A(n)}"};</script></body></html>`;
https.createServer(tls(), (q, r) => {
  const u = new URL(q.url, SITE), n = u.pathname.match(/\/dp\/B0ACME000(\d)/)?.[1];
  if (/\.svg$/.test(u.pathname)) { r.setHeader('content-type', 'image/svg+xml'); return r.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#dde6ee"/><path d="M2.500 7V5a2.500 2.500 0 0 1 5 0v2" fill="none" stroke="#345" stroke-width="1"/></svg>'); }
  r.setHeader('content-type', 'text/html; charset=utf-8');
  if (n) {
    hits.push({ n: Number(n), at: Date.now() });
    if (mode === 'captcha') return r.end('<form action="/errors/validateCaptcha"><input id="captchacharacters"></form>');
    if (n === '5') { r.statusCode = 404; return r.end('gone'); }
    return r.end(product(n, goods[n]));
  }
  if (u.pathname === '/s') return r.end(`<html lang="en-us"><body style="font-family:Arial"><div id="results">${card(1, true)}${card(3)}${card(1)}${card(2)}${card(4)}${card(5)}${card(6)}</div></body></html>`);
  r.end('<html lang="en-us">ok');
}).listen(PORT);

(async () => {
  const prof = OUT + '/profile-cmp';
  fs.rmSync(prof, { recursive: true, force: true });
  const c = await chromium.launchPersistentContext(prof, {
    channel: 'chromium', headless: true, ignoreHTTPSErrors: true, viewport: { width: 404, height: 620 }, deviceScaleFactor: 2,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`,
      `--host-resolver-rules=MAP * 127.0.0.1:${PORT}`, '--ignore-certificate-errors', '--no-proxy-server'],
  });
  const sw = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'));
  await sw.evaluate(() => { beginScan = async () => {}; autoRefresh = async () => {}; });
  await sw.evaluate(o => chrome.storage.local.set(o), { budgetAsked: true, lastScan: Date.now(), amazonOrigin: SITE });
  const ok = m => console.log('ok  ', m), errs = [];
  const saved = () => sw.evaluate(async () => (await chrome.storage.local.get({ compare: [] })).compare);
  const until = async (test, what) => { for (let i = 0; i < 100; i++) { if (await test()) return; await new Promise(r => setTimeout(r, 100)); } throw new Error(`waited for: ${what}`); };
  const watch = p => { p.on('pageerror', e => errs.push(e.message)); p.setDefaultTimeout(8000); return p; };

  // --- On Amazon ---
  const s = watch(await c.newPage());
  await s.setViewportSize({ width: 1000, height: 760 });
  await s.goto(`${SITE}/s?k=headphones`);
  const buttons = s.locator('.cartwatch-compare button');
  await until(async () => (await buttons.count()) === 7, 'a button on each result');
  await buttons.nth(0).click();
  await buttons.nth(1).click();
  await until(async () => (await saved()).length === 2, 'two saved');
  assert.equal(await buttons.nth(2).getAttribute('aria-pressed'), 'true', 'the same product further down is marked too');
  assert(s.url().includes('/s?k='), 'clicking did not open the product');
  const [first] = await saved();
  assert.deepEqual([first.asin, first.title, first.price, first.score, first.reviews], [A(1), goods[1].name, 39.99, 4.4, 12300]);
  ok('one product listed twice is added once, read from the search result');
  await buttons.nth(2).click();
  await until(async () => (await saved()).length === 1, 'removed');
  for (const n of [0, 3, 4]) await buttons.nth(n).click();
  await until(async () => (await saved()).length === 4, 'four saved');
  await s.waitForSelector('.strip .open');
  assert.equal(await s.innerText('.strip .open'), 'Compare 4 products');
  await s.screenshot({ path: OUT + '/compare-search.png' });
  await s.evaluate(html => { document.querySelector('#results').innerHTML = html; }, card(4) + card(3));
  await until(async () => (await buttons.count()) === 2 && (await buttons.nth(1).getAttribute('aria-pressed')) === 'true', 'buttons after a filter');
  ok('buttons come back when Amazon changes the results');
  assert.equal(hits.length, 0, 'nothing is read until the Compare tab is open');

  // --- The tab ---
  const [p] = await Promise.all([c.waitForEvent('page'), s.click('.strip .open')]);
  watch(p);
  await p.setViewportSize({ width: 404, height: 620 });
  await p.waitForSelector('#compare-table tbody');
  const names = async () => (await p.locator('.cmp-name').allInnerTexts()).map(t => Object.keys(goods).find(k => goods[k].name === t)).join('');
  await until(async () => (await saved()).every(i => i.readAt), 'every page read');
  await until(async () => !(await p.innerText('#compare-table')).includes('...'), 'all shown');
  assert.equal(hits.length, 4, 'each product page is read once');
  assert(hits.every((h, i) => !i || h.at - hits[i - 1].at > 1400), 'one at a time, with a wait');
  assert.equal(await names(), '4213');
  assert.equal(await p.innerText('#compare-sub'), 'Prices from $12.50 to $1,129.00. The best of each is in green.');
  const row = async n => (await p.locator('.cmp').nth(n).innerText()).replace(/\s*\n\s*|\t/g, ' | ');
  assert.match(await row(1), /\$34\.99.*4\.4.*12,345.*9%.*Sold by Amazon\.com.*Another color, size or version.*Connectivity: Bluetooth 5\.3 · Battery life: 60 hours/);
  assert.match(await row(3), /Studio Pro|QuietBand 200/);
  assert.deepEqual(await p.locator('.cmp td.good').allInnerTexts(), ['$12.50', '12,345', '12,345', '4.7', '4%']);
  await p.screenshot({ path: OUT + '/compare-tab.png' });
  ok('the details are read and shown');
  const over = await p.evaluate(() => [document.documentElement, ...document.querySelectorAll('.scroll, .tab-btn')].filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.className));
  assert.deepEqual(over, [], 'something is too wide');

  await p.click('[data-field=price]');
  await until(async () => (await names()) === '3124', 'highest price first');
  await p.click('[data-field=low]');
  await until(async () => (await names())[0] === '3', 'fewest low reviews first');
  await p.selectOption('#compare-sort', 'seller-asc');
  await until(async () => (await names()) === '1432', 'by seller');
  await p.locator('.cmp-more').nth(0).click();
  await p.waitForSelector('.cmp-all');
  assert.match(await p.innerText('.cmp-all'), /Noise cancelling\s+Yes/);
  await p.screenshot({ path: OUT + '/compare-features.png' });
  ok('sorting and features');

  await p.setViewportSize({ width: 330, height: 620 });
  await p.screenshot({ path: OUT + '/compare-narrow.png' });
  await p.setViewportSize({ width: 404, height: 620 });

  // --- Pages that don't work out ---
  await p.locator('.cmp').nth(0).getByRole('button', { name: /^Remove/ }).click();
  await until(async () => (await saved()).length === 3, 'one removed');
  await s.reload();
  await until(async () => (await buttons.count()) === 7, 'buttons again');
  mode = 'captcha';
  hits = [];
  await buttons.nth(5).click();
  await buttons.nth(6).click();
  await p.waitForSelector('#compare-stopped');
  await p.waitForTimeout(2500);
  assert.equal(hits.length, 1, 'it stops at the first page Amazon holds back');
  await p.screenshot({ path: OUT + '/compare-stopped.png' });
  mode = 'ok';
  await p.click('#compare-retry');
  await until(async () => (await saved()).every(i => i.readAt), 'the rest read');
  await until(async () => /no longer on Amazon/.test(await p.innerText('#compare-table')) && /Currently unavailable/.test(await p.innerText('#compare-table')), 'gone and sold out');
  ok('stops when Amazon asks for a person, and says when a product is gone or sold out');

  await p.click('#compare-clear');
  await p.waitForSelector('#compare-undo');
  await p.screenshot({ path: OUT + '/compare-empty.png' });
  await p.click('#compare-undo');
  await until(async () => (await saved()).length === 5, 'put back');
  await p.click('#compare-clear');
  await until(async () => (await saved()).length === 0, 'removed again');
  ok('Remove all can be undone');

  // --- A product page, and the switch ---
  await p.click('[data-tab=orders]');
  await s.goto(`${SITE}/acme/dp/${A(1)}`);
  await s.click('.strip .cmp');
  await until(async () => (await saved())[0]?.seller === 'Acme Audio Direct', 'added with its details');
  await s.waitForSelector('.strip .open');
  assert.equal(await s.locator('.strip .cmp').count(), 0);
  await s.screenshot({ path: OUT + '/compare-product.png' });
  await sw.evaluate(o => chrome.storage.local.set({ compare: [o] }), { asin: A(3), origin: SITE, symbol: '$', title: 'Acme', price: 5, addedAt: 1 });
  await s.goto(`${SITE}/acme/dp/${A(3)}`);
  await until(async () => (await saved())[0].seller === 'Acme Pro Shop', 'filled in by opening the product');
  await p.click('#settings-btn');
  await p.click('#set-compare');
  await s.goto(`${SITE}/s?k=headphones`);
  await s.waitForTimeout(1500);
  assert.equal(await buttons.count(), 0, 'turned off');
  ok('product page button, filling in by visiting, and turning it off');

  assert.deepEqual(errs, []);
  await c.close();
  process.exit();
})().catch(e => { console.error('FAIL', e); process.exit(1); });
