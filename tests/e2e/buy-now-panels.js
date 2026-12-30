// The pause at Buy Now buttons outside the usual product page: the side panel on Buy
// Again, lists of products, bars that repeat the button, and links that only look like one.
// /real copies the structure of Amazon's own panel in December 2026, from a button report.
// Which of its parts are hidden, and the order of its prices, are guesses.
const https = require('https'),
  fs = require('fs'),
  assert = require('assert');
const { chromium, EXT, OUT, tls } = require('./setup');
const PORT = 8495,
  SITE = 'https://www.amazon.com';

const price = (n, cls = '') =>
  `<span class="a-price ${cls}"><span class="a-offscreen">$${n}</span><span aria-hidden="true"><span class="a-price-whole">${n.split('.')[0]}</span><span class="a-price-fraction">${n.split('.')[1]}</span></span></span>`;
const aButton = text =>
  `<span class="a-button"><span class="a-button-inner"><input type="submit" aria-labelledby="t1"><span id="t1" class="a-button-text" aria-hidden="true">${text}</span></span></span>`;
const tile = (asin, name, n, button = '<button>Add to cart</button>') =>
  `<div class="tile"><a href="/x/dp/${asin}"><img alt="${name}"></a><a href="/x/dp/${asin}">${name}</a><div>${price(n)} <span class="a-price a-text-price"><span class="a-offscreen">$99.00</span></span></div>${button}</div>`;
// Listens the way Amazon's newer pages do: one listener on the page, not on the button.
const script = `<script>window.bought = 0;
  document.addEventListener('click', e => { if (e.target.closest('.buy')) window.bought++; });
  document.addEventListener('mousedown', e => { const p = document.querySelector('.closes'); if (p && !p.contains(e.target)) p.remove(); });</script>`;
const grid = tile('B0OIL00001', 'Acme Olive Oil', '10.78') + tile('B0SHAMP001', 'Acme Shampoo', '9.97');
const panel = ({ now = '33.00', button = '<button class="buy"><span>Buy now</span></button>', id = '<a href="/product-reviews/x">7,884</a><a href="/dp/B0SOAP0001#reviews">7,884</a>' } = {}) =>
  `<div class="closes" style="position:fixed;right:0;top:0;width:400px;background:#fff"><h2>Acme Laundry Soap, 96 Pack</h2>${id}
    <div><button>One-time purchase ${price(now)}</button><button>Subscribe ${price('31.35')}</button></div>
    <div>${price(now)} <span>(<span>${price('0.34')}</span>/load)</span></div>
    <div>${button}<button>Add to cart</button></div>
    <h3>Compare with similar items</h3>${tile('B0OTHER001', 'Acme Other Soap', '5.00')}</div>`;
const product = extra =>
  `<h1 id="productTitle">Acme Lamp</h1><div id="corePrice_feature_div">${price('60.00')}</div>${extra}`;

// One set of details per way to buy. Only the chosen one shows.
const option = (type, on, html) => `<div class="a-section _x_asinAlternatingDetailInfoContainer_x" data-buyingoptiontype="${type}" data-isselected="${on}" ${on ? '' : 'style="display:none"'}>${html}</div>`;
const actions = id => `<div id="buy-now-wrapper-${id}"><form action="/checkout/a/b" method="post" onsubmit="return false"><span class="a-declarative buy" data-action="bap-buy-now"><span id="buy-now-button-${id}" class="a-button a-button-oneclick"><span class="a-button-inner"><input id="native-${id}" class="a-button-input" type="submit" aria-labelledby="l-${id}"><span id="l-${id}" class="a-button-text" aria-hidden="true">Buy now</span></span></span></span></form></div>`;
const real = (now, other) => `<div id="ride-side-sheet" class="closes" role="dialog" aria-modal="true" style="position:fixed;right:0;top:0;width:400px;background:#fff"><div id="ride-side-sheet-content"><div data-rendered-asin="B0SOAP0001"><div data-sourceasin="B0SOAP0001">
  <a href="/dp/B0SOAP0001">Acme Laundry Soap, 96 Pack</a>
  ${option('NEW', true, `<span>${price(now)}</span> <span><span class="pricePerUnit">($0.34/load)</span></span> ${price('41.00', 'a-text-price')}`)}
  ${option('SNS', false, `<span>${price(other)}</span>`)}
  <div>${option('NEW', true, actions(1))}${option('SNS', false, actions(2))}</div></div></div></div></div>`;

// Buy Again in December 2026, from a picture: how Amazon builds these buttons is a guess.
// The list price is crossed out, the coupon counts only when ticked, and one tap orders.
const card = (id, asin, name, now, { list = '99.00', coupon = '', ticked = '', button } = {}) => `<div class="card" id="${id}"><a href="/x/dp/${asin}"><img alt="${name}"></a><a href="/x/dp/${asin}">${name}</a>
  <div><span>-22%</span> ${now ? price(now) : '$80'}</div><div>List: ${price(list, 'a-text-price')} (<span>${price('8.98')}</span>/ounce)</div>
  ${coupon && `<div><label><input type="checkbox" ${ticked}> Coupon price ${price(coupon)}</label></div>`}<div>FREE delivery <b>Thu, Dec 31</b></div>
  <div>${button || '<button class="buy">Add to delivery</button>'}</div><div><button class="cart">Add to cart</button></div></div>`;
const deliverySheet = `<div role="dialog" aria-modal="true" style="position:fixed;right:0;top:0;width:400px;background:#fff"><a href="/dp/B0CATS0001">Acme Cat Food, 12-Pack</a>
  <button>One-time purchase ${price('43.64')}</button><button>Subscribe &amp; Save ${price('22.46')}</button><div>-21% ${price('43.64')}</div>
  <div>List: ${price('59.76', 'a-text-price')} (<span>${price('0.49')}</span>/ounce)</div><button id="free">FREE delivery Thu, Dec 31</button><button id="notes">Add delivery instructions</button>
  <div><button class="buy" id="sheet">Add to delivery</button><button class="cart">Add to cart</button></div>
  <h3>Compare with similar items</h3>${tile('B0OTHER001', 'Acme Other Cat Food', '5.00')}</div>`;

const PAGES = {
  '/delivery': card('first', 'B0CREAM001', 'Acme Cleansing Balm', '31.68', { coupon: '10.51' }) + card('ticked', 'B0CREAM002', 'Acme Night Cream', '31.68', { coupon: '28.51', ticked: 'checked' })
    + card('small', 'B0NECTAR01', 'Acme Agave Nectar', '5.46') + card('plain', 'B0PLAIN001', 'Acme Plain Price', '')
    + card('amazon', 'B0STYLE001', 'Acme Amazon Button', '64.00', { button: `<div class="buy">${aButton('Add to delivery')}</div>` }),
  '/delivery-sheet': card('first', 'B0CREAM001', 'Acme Cleansing Balm', '31.68') + deliverySheet,
  '/real': grid + real('33.00', '12.50'),
  '/real-cheap': grid + real('12.50', '33.00'),
  '/gp/buyagain': grid + panel(),
  '/cheap': grid + panel({ now: '12.00' }),
  '/abutton': grid + panel({ button: `<div class="buy">${aButton('Buy now')}</div>` }),
  '/noproduct': grid + panel({ id: '' }),
  '/noprice': grid + '<div role="dialog"><h2>Acme Mystery Box</h2><div>$40</div><button class="buy">Buy now</button></div>',
  '/component': '<x-buy></x-buy><script>document.querySelector("x-buy").attachShadow({mode:"open"}).innerHTML = "<button>Buy now</button>"; document.querySelector("x-buy").className = "buy";</script>',
  '/list': `<div>${tile('B0OIL00001', 'Acme Olive Oil', '10.78', '<button class="buy" id="cheap">Buy now</button>')}${tile('B0TENT0001', 'Acme Tent', '80.00', '<button class="buy" id="dear">Buy now</button>')}</div>`,
  '/ads': '<a id="ad" href="/x/dp/B0LAMP0001">Buy now</a><a id="later" href="#pay">Buy now, pay later</a>',
  '/x/dp/B0LAMP0001': product('<div style="position:fixed;bottom:0"><button class="buy">Buy now</button></div>'),
  '/x/dp/B0LAMP0002': product(panel()),
};

const srv = https
  .createServer(tls(), (q, r) => {
    r.setHeader('content-type', 'text/html; charset=utf-8');
    r.end(`<!doctype html><title>mock</title>${PAGES[new URL(q.url, SITE).pathname] || 'none'}${script}`);
  })
  .listen(PORT);

(async () => {
  const prof = OUT + '/profile-bn';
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
  const sw = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'));
  const set = o => sw.evaluate(o => chrome.storage.local.set(o), o);
  const holds = () => sw.evaluate(async () => (await chrome.storage.local.get({ holds: [] })).holds);
  // Already close to the budget, so size alone decides what pauses.
  const spent = { a: { id: 'a', date: new Date().toLocaleDateString('en-CA'), amount: 80, origin: SITE } };
  await set({ orders: spent, budget: 100, amazonOrigin: SITE, settings: { pauseSeconds: 0 } });
  const p = await c.newPage(),
    errs = [];
  p.setDefaultTimeout(6000);
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => /pause skipped/.test(m.text()) && errs.push(m.text()));

  const open = async path => {
    await p.goto(SITE + path);
    assert.equal(await p.title(), 'mock');
    await p.waitForSelector('.strip');
  };
  const bought = () => p.evaluate(() => window.bought);
  const dialog = async () => (await p.waitForSelector('.dlg')).innerText();
  // Clicks and expects a pause, with nothing bought yet. Returns what the pause says.
  const pauses = async (path, sel) => {
    await open(path);
    await p.click(sel);
    const text = await dialog();
    assert.equal(await bought(), 0, path);
    return text;
  };
  const passes = async (path, sel) => {
    await open(path);
    await p.click(sel);
    await p.waitForTimeout(300);
    assert.equal(await p.locator('.dlg').count(), 0, path);
  };

  let t = await pauses('/gp/buyagain', '.buy');
  assert.match(t, /Acme Laundry Soap, 96 Pack/);
  assert.match(t, /Cancel the purchase and keep \$33\.00/);
  await p.setViewportSize({ width: 1100, height: 760 });
  await p.screenshot({ path: OUT + '/buy-again-panel.png' });
  await p.click('.any');
  assert.equal(await bought(), 1);
  assert.equal(await p.locator('.closes').count(), 1);
  console.log('ok the side panel pauses, stays open, and Buy anyway buys once');

  await pauses('/gp/buyagain', '.buy');
  await p.locator('.days button').first().click();
  await p.waitForTimeout(300);
  let h = await holds();
  assert.deepEqual([h.length, h[0].asin, h[0].title, h[0].price], [1, 'B0SOAP0001', 'Acme Laundry Soap, 96 Pack', 33]);
  // An item in Buy later follows the same rule as any other: near the budget, and not a small price.
  const waits = h;
  assert.match(await pauses('/gp/buyagain', '.buy'), /This is in Buy later, with a reminder on/);
  await passes('/cheap', '.buy');
  for (const status of ['waiting', 'due']) {
    await set({ holds: [{ ...waits[0], status }], budget: 100000 });
    await passes('/gp/buyagain', '.buy');
  }
  await set({ holds: [{ ...waits[0], status: 'due' }], budget: 100 });
  await pauses('/gp/buyagain', '.buy');
  await set({ holds: [] });
  console.log('ok holding from the panel keeps the right product, and items in Buy later pause only near the budget');

  await passes('/cheap', '.buy');
  assert.equal(await bought(), 1);
  console.log('ok a small purchase in the panel goes through');

  t = await pauses('/real', '#native-1');
  assert.match(t, /Acme Laundry Soap, 96 Pack/);
  assert.match(t, /Cancel the purchase and keep \$33\.00/);
  await p.click('.any');
  assert.equal(await bought(), 1);
  await passes('/real-cheap', '#native-1');
  assert.equal(await bought(), 1);
  console.log("ok Amazon's own panel structure: uses the price that shows, not a hidden one");

  assert.match(await pauses('/abutton', '.buy input'), /\$33\.00/);
  await p.click('.any');
  assert.equal(await bought(), 1);
  t = await pauses('/noproduct', '.buy');
  assert.match(t, /\$33\.00/);
  assert.match(t, /open the item's own Amazon page/);
  assert.doesNotMatch(t, /Other Soap/);
  t = await pauses('/noprice', '.buy');
  assert.match(t, /Cancel the purchase/);
  assert.doesNotMatch(t, /10\.78|9\.97/);
  await p.evaluate(() => document.querySelector('.buy').remove());
  await p.click('.any');
  assert.match(await p.innerText('.dlg'), /Amazon changed this page/);
  console.log('ok other button styles, unknown product, unknown price, button gone');

  await p.goto(SITE + '/component');
  await p.waitForSelector('.strip');
  await p.click('x-buy button');
  await dialog();
  assert.equal(await bought(), 0);
  console.log('ok a button inside a web component pauses');

  await passes('/list', '#cheap');
  t = await pauses('/list', '#dear');
  assert.match(t, /Acme Tent/);
  assert.match(t, /\$80\.00/);
  console.log('ok each product in a list uses its own price');

  // "Add to delivery" on each card of Buy Again, and in its side panel.
  t = await pauses('/delivery', '#first .buy');
  assert.match(t, /Acme Cleansing Balm/);
  assert.match(t, /Cancel the purchase and keep \$31\.68/, 'not the list price, the price per ounce or the unticked coupon');
  assert.match(t, /"Add to delivery" orders this right away/);
  assert.equal(await p.innerText('.any'), 'Add to delivery anyway');
  await p.setViewportSize({ width: 1100, height: 760 });
  await p.screenshot({ path: OUT + '/add-to-delivery.png' });
  await p.click('.any');
  assert.equal(await bought(), 1);
  assert.match(await pauses('/delivery', '#ticked .buy'), /Acme Night Cream[^]*keep \$28\.51/);
  await p.locator('.days button').first().click();
  await p.waitForTimeout(300);
  h = await holds();
  assert.deepEqual([h.length, h[0].asin, h[0].title, h[0].price], [1, 'B0CREAM002', 'Acme Night Cream', 28.51]);
  await set({ holds: [] });
  await passes('/delivery', '#small .buy');
  assert.equal(await bought(), 1);
  assert.match(await pauses('/delivery', '#amazon .buy input'), /Acme Amazon Button[^]*keep \$64\.00/);
  t = await pauses('/delivery', '#plain .buy');
  assert.match(t, /Cancel the purchase\n/);
  assert.doesNotMatch(t, /5\.46|28\.51|31\.68|Agave|Night/, "never another card's price or name");
  await passes('/delivery', '#first .cart');
  t = await pauses('/delivery-sheet', '#sheet');
  assert.match(t, /Acme Cat Food, 12-Pack[^]*keep \$43\.64/);
  await passes('/delivery-sheet', '#free');
  await passes('/delivery-sheet', '#notes');
  await passes('/delivery-sheet', '#sheet + .cart');
  console.log('ok "Add to delivery" pauses with the right product and price, and other delivery wording does not');

  await passes('/ads', '#later');
  await open('/ads');
  await p.click('#ad');
  await p.waitForURL('**/dp/B0LAMP0001');
  console.log('ok links that only open a page go through');

  t = await pauses('/x/dp/B0LAMP0001', '.buy');
  assert.match(t, /Acme Lamp/);
  assert.match(t, /\$60\.00/);
  t = await pauses('/x/dp/B0LAMP0002', '.buy');
  assert.match(t, /Acme Laundry Soap/);
  assert.match(t, /\$33\.00/);
  console.log('ok product pages: a repeated button, and a panel for another product');

  console.log('errors:', errs.length ? errs : 'none');
  await c.close();
  srv.close();
  process.exit(errs.length ? 1 : 0);
})().catch(e => {
  console.error('FAIL', e);
  process.exit(1);
});
