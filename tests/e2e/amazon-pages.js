const https = require('https'),
  fs = require('fs');
const { chromium, EXT, OUT, tls } = require('./setup');
const E = EXT;
const block = (w, h, x) =>
  `<div style="position:absolute;${x};width:${w}px;height:${h}px;background:#eee;border-radius:8px"></div>`;
const srv = https
  .createServer(tls(), (q, r) => {
    r.setHeader('content-type', 'text/html; charset=utf-8');
    const u = new URL(q.url, 'https://x');
    const cart =
      u.pathname === '/cart'
        ? `<div data-asin="B0CARTAAA1" data-itemtype="active" data-price="99.99" data-quantity="1"><span class="sc-product-title">Acme Whey Protein, Unflavored, 5 lb</span></div><div data-asin="B0CARTBBB2" data-itemtype="active" data-price="24.50" data-quantity="2"><span class="sc-product-title">Pure Maple Syrup, 32 oz</span></div><div>Subtotal (3 items): <span>$148.99</span></div><input name="proceedToRetailCheckout" type="submit" value="Go" style="position:absolute;left:690px;top:260px;z-index:2">`
        : '';
    const pr = u.searchParams.get('p') || '262.40',
      a = u.pathname.match(/dp\/(\w+)/)?.[1];
    r.end(
      `<body style="font-family:Arial">${block(280, 300, 'left:40px;top:92px')}${block(200, 250, 'left:660px;top:92px')}${cart || `<h1 id="productTitle" style="width:240px;margin:92px 0 0 360px;font-size:20px">${a === 'B0OIL00001' ? 'Acme Extra Virgin Olive Oil, 51 Fl Oz' : "Acme Classic Chronograph Gold-Tone Stainless Steel Men's Watch (Model: AC1234)"}</h1><div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">$${pr}</span></span></div><input id="buy-now-button" type="submit" value="Buy Now" style="position:absolute;left:690px;top:260px;z-index:2">`}`,
    );
  })
  .listen(8447);
(async () => {
  fs.rmSync(OUT + '/profile-az', { recursive: true, force: true });
  const c = await chromium.launchPersistentContext(OUT + '/profile-az', {
    channel: 'chromium',
    headless: true,
    deviceScaleFactor: 1.5,
    ignoreHTTPSErrors: true,
    viewport: { width: 880, height: 720 },
    args: [
      `--disable-extensions-except=${E}`,
      `--load-extension=${E}`,
      '--host-resolver-rules=MAP *.amazon.com 127.0.0.1:8447',
      '--ignore-certificate-errors',
      '--no-proxy-server',
    ],
  });
  const sw = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'));
  await sw.evaluate(() => {
    autoRefresh = async () => {};
  });
  const errs = [];
  const set = o => sw.evaluate(o => chrome.storage.local.set(o), o);
  const d = new Date(),
    ym = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  const ord = t => ({
    a: { id: 'a', date: ym + '-02', amount: t, productNames: ['x'], productName: 'x', asins: [] },
    b: {
      id: 'b',
      date: d.getFullYear() + '-11-10',
      amount: 12.32,
      productNames: ['Acme Extra Virgin Olive Oil, 51 Fl Oz'],
      productName: 'o',
      asins: ['B0OIL00001'],
    },
  });
  const p = await c.newPage();
  p.on('pageerror', e => errs.push(String(e)));
  const go = async (u, w) => {
    await p.goto('https://www.amazon.com' + u);
    await p.waitForSelector(w || '.strip');
    await p.waitForTimeout(150);
  };
  const shot = n => p.screenshot({ path: OUT + `/${OUT}/a-${n}.png` });
  await set({ orders: ord(1926.64), budget: 1000, amazonOrigin: 'https://www.amazon.com' });
  await go('/x/dp/B0OIL00001?p=10.78');
  await shot('strip');
  await p.click('.prod .hold');
  await shot('hold');
  await p.click('.never');
  await go('/x/dp/B0WATCH001');
  await p.click('#buy-now-button');
  await shot('pause');
  await p.keyboard.press('Escape');
  await set({ orders: ord(500) });
  await p.waitForTimeout(300);
  await p.click('#buy-now-button');
  await shot('fits');
  await p.keyboard.press('Escape');
  await set({ orders: ord(900) });
  await p.waitForTimeout(300);
  await p.click('#buy-now-button');
  await shot('crosses');
  await p.keyboard.press('Escape');
  await go('/cart');
  await p.click('[name=proceedToRetailCheckout]');
  await shot('cart');
  await p.click('.items input >> nth=0');
  await p.click('.days button >> nth=1');
  await shot('held');
  await p.click('.skip');
  await set({ budget: 0 });
  await go('/x/dp/B0WATCH001');
  await shot('nobudget');
  await p.click('#buy-now-button');
  await p.waitForTimeout(300);
  if (await p.locator('.dlg').count()) throw Error('paused without a budget');
  await p.click('.prod .hold');
  const box = await p.innerText('.dlg');
  if (!/When should we remind you\?[^]*It goes in your Buy later list either way[^]*2 days[^]*1 month[^]*No reminder[^]*Never mind/.test(box)) throw Error(box);
  await p.screenshot({ path: OUT + '/remind.png' });
  await p.click('.days button >> nth=2');
  await set({ budget: 1000, stripMin: false });
  await p.waitForTimeout(300);
  await shot('onhold');
  await p.click('.x');
  await p.waitForTimeout(300);
  await shot('min');
  console.log('problems:', errs.length ? errs : 'none');
  await c.close();
  srv.close();
})().catch(e => {
  console.error('FAIL', e);
  process.exit(1);
});
