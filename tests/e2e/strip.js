const { chromium, EXT, OUT, tls } = require('./setup'),
  https = require('https'),
  fs = require('fs'),
  assert = require('assert');
https
  .createServer(tls(), (q, r) => {
    r.setHeader('content-type', 'text/html');
    r.end(
      `<body style="height:2500px;font-family:Arial"><h1 id="productTitle">Lamp</h1><div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">$45.00</span></span></div>`,
    );
  })
  .listen(8471);
(async () => {
  fs.rmSync(OUT + '/profile-dg', { recursive: true, force: true });
  const E = EXT;
  const c = await chromium.launchPersistentContext(OUT + '/profile-dg', {
    channel: 'chromium',
    headless: true,
    ignoreHTTPSErrors: true,
    viewport: { width: 1100, height: 700 },
    args: [
      `--disable-extensions-except=${E}`,
      `--load-extension=${E}`,
      '--host-resolver-rules=MAP *.amazon.com 127.0.0.1:8471',
      '--ignore-certificate-errors',
      '--no-proxy-server',
    ],
  });
  const sw = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'));
  await sw.evaluate(() => {
    autoRefresh = async () => {};
  });
  const O = 'https://www.amazon.com',
    d = new Date().toISOString().slice(0, 10);
  await sw.evaluate(
    ([O, d]) =>
      chrome.storage.local.set({
        budget: 1000,
        amazonOrigin: O,
        orders: { a: { id: 'a', date: d, amount: 1926.64, origin: O, productNames: ['x'] } },
      }),
    [O, d],
  );
  const p = await c.newPage(),
    errs = [];
  p.on('pageerror', e => errs.push(e.message));
  const box = () => p.locator('.strip').boundingBox();
  const get = () => sw.evaluate(() => chrome.storage.local.get(['stripPos', 'stripMin']));
  const drag = async (x1, y1, x2, y2) => {
    await p.mouse.move(x1, y1);
    await p.mouse.down();
    await p.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 4 });
    await p.mouse.move(x2, y2, { steps: 4 });
    await p.mouse.up();
    await p.waitForTimeout(250);
  };
  await p.goto(O + '/x/dp/B0LAMP0001');
  await p.waitForSelector('.strip');
  let b = await box();
  console.log('start', JSON.stringify(b));
  await p.screenshot({ path: OUT + '/drag1.png' });
  await drag(b.x + 60, b.y + 18, b.x + 60 + 760, b.y + 18 - 400);
  let e = await box();
  console.log('moved', JSON.stringify(e), JSON.stringify(await get()));
  assert(Math.abs(e.x - b.x - 760) < 2 && Math.abs(e.y - b.y + 400) < 2);
  await p.reload();
  await p.waitForSelector('.strip');
  let f = await box();
  assert(Math.abs(f.x - e.x) < 2 && Math.abs(f.y - e.y) < 2);
  console.log('kept after reload');
  // drag starting on Hide does not hide
  const h = await p.locator('.x').boundingBox();
  await drag(h.x + 5, h.y + 5, h.x - 95, h.y + 55);
  assert.equal((await get()).stripMin || false, false);
  assert(await p.isVisible('.sum'));
  console.log('dragging by Hide does not hide');
  await p.click('.x');
  await p.waitForTimeout(250);
  const m = await box();
  console.log('small', JSON.stringify(m));
  await drag(m.x + 20, m.y + 15, 1095, 695);
  const n = await box();
  console.log('small, pushed past the corner', JSON.stringify(n));
  assert(n.x + n.width <= 1100 && n.y + n.height <= 700);
  assert((await get()).stripMin);
  await p.click('.strip.min button');
  await p.waitForTimeout(250);
  const g = await box();
  console.log('opened again in the corner', JSON.stringify(g));
  assert(g.x + g.width <= 1100 && g.y + g.height <= 700 && (await p.isVisible('.sum')));
  await p.setViewportSize({ width: 500, height: 300 });
  await p.waitForTimeout(200);
  const z = await box();
  assert(z.x >= 0 && z.y >= 0 && z.x + z.width <= 500);
  console.log('window made small: still visible');
  await p.click('.hold');
  await p.waitForSelector('.dlg');
  console.log('hold button still works; errors', errs);
  await c.close();
  process.exit();
})().catch(e => {
  console.error('FAIL', e);
  process.exit(1);
});
