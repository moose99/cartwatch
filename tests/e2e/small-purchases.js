const { chromium, EXT, OUT, tls } = require('./setup'),
  https = require('https'),
  fs = require('fs'),
  assert = require('assert');
let items = [
  ['B0MILK0001', 'Condensed Milk', 3.79],
  ['B0GUMMY001', 'Gummies', 8.92],
];
https
  .createServer(tls(), (q, r) => {
    r.setHeader('content-type', 'text/html');
    const u = new URL(q.url, 'https://x');
    if (u.pathname === '/cart') {
      const t = items.reduce((s, i) => s + i[2], 0).toFixed(2);
      return r.end(
        items
          .map(
            i =>
              `<div data-asin="${i[0]}" data-itemtype="active" data-price="${i[2]}" data-quantity="1"><span class="sc-product-title">${i[1]}</span></div>`,
          )
          .join('') +
          `<span id="sc-subtotal-amount-activecart">$${t}</span><form action="/checkout"><input name="proceedToRetailCheckout" type="submit" value="Go"></form>`,
      );
    }
    if (u.pathname.includes('/dp/'))
      return r.end(
        `<h1 id="productTitle">Garlic</h1><div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">$2.20</span></span></div><form action="/bought"><input id="buy-now-button" type="submit" value="Buy"></form>`,
      );
    r.end('ok');
  })
  .listen(8449);
(async () => {
  fs.rmSync(OUT + '/profile-sm', { recursive: true, force: true });
  const E = EXT;
  const c = await chromium.launchPersistentContext(OUT + '/profile-sm', {
    channel: 'chromium',
    headless: true,
    ignoreHTTPSErrors: true,
    args: [
      `--disable-extensions-except=${E}`,
      `--load-extension=${E}`,
      '--host-resolver-rules=MAP *.amazon.com 127.0.0.1:8449, EXCLUDE 127.0.0.1',
      '--ignore-certificate-errors',
      '--no-proxy-server',
    ],
  });
  const sw = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'));
  const d = new Date().toISOString().slice(0, 10);
  await sw.evaluate(
    d =>
      chrome.storage.local.set({
        budget: 100,
        amazonOrigin: 'https://www.amazon.com',
        orders: { a: { id: 'a', date: d, amount: 500, status: 'delivered', origin: 'https://www.amazon.com', items: ['x'] } },
      }),
    d,
  );
  const p = await c.newPage();
  p.setDefaultTimeout(6000);
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  const B = 'https://www.amazon.com';
  const strip = () => p.waitForSelector('.strip');
  await p.goto(B + '/x/dp/B0GARLIC01');
  await strip();
  if (!(await p.content()).includes('Garlic')) throw Error('not the mock page');
  console.log((await p.innerText('.strip')).replace(/\n/g, ' | '));
  await p.click('#buy-now-button');
  await p.waitForURL('**/bought*');
  console.log('ok over budget, $2.20 Buy Now goes through');
  await p.goto(B + '/cart');
  await strip();
  await p.click('[name=proceedToRetailCheckout]');
  await p.waitForURL('**/checkout*');
  console.log('ok $12.71 cart goes through');
  items.push(['B0OIL00001', 'Olive Oil', 10.78]);
  await p.goto(B + '/cart');
  await strip();
  await p.click('[name=proceedToRetailCheckout]');
  await p.waitForSelector('.dlg');
  await p.locator('.items input').first().check();
  await p.locator('.days button').first().click();
  await p.waitForTimeout(400);
  console.log('ok $23.49 cart pauses, milk held');
  items = items.slice(0, 2);
  await p.goto(B + '/cart');
  await strip();
  await p.click('[name=proceedToRetailCheckout]');
  await p.waitForURL('**/checkout*');
  console.log('ok $12.71 cart with the held milk goes through');
  // Larger purchases pause only when they would leave a quarter of the budget or less.
  const S = 'https://www.amazon.com';
  const set = o => sw.evaluate(o => chrome.storage.local.set(o), o);
  const spent = n => ({ a: { id: 'a', date: d, amount: n, status: 'delivered', origin: S, items: ['x'] } });
  const checkout = async (what, state, pauses) => {
    await set({ holds: [], amazonOrigin: S, budget: 100, ...state });
    await p.goto(B + '/cart');
    // Without a budget the cart has no strip to wait for.
    if (state.budget === 0 || state.amazonOrigin) await p.waitForTimeout(700);
    else await strip();
    await p.click('[name=proceedToRetailCheckout]');
    if (pauses) await p.waitForSelector('.dlg');
    else await p.waitForURL('**/checkout*');
    console.log(`ok ${what}`);
  };
  items = [['B0TEA00001', 'Acme Tea', 30]];
  await checkout('$30 cart that leaves $25.01 of $100 goes through', { orders: spent(44.99) }, false);
  await checkout('$30 cart that leaves $25 of $100 pauses', { orders: spent(45) }, true);
  await checkout('level set to 80%: the same cart goes through', { orders: spent(45), settings: { pauseAt: 80 } }, false);
  await checkout('level set to 0%: pauses with nothing spent yet', { orders: {}, settings: { pauseAt: 0 } }, true);
  await set({ settings: {} });
  items = [['B0TENT0001', 'Acme Tent', 120]];
  await checkout('$120 cart pauses with nothing spent yet', { orders: {} }, true);
  await checkout('no budget: goes through', { orders: spent(500), budget: 0 }, false);
  await checkout('budget for another Amazon site: goes through', { orders: spent(500), amazonOrigin: 'https://www.amazon.co.uk' }, false);
  const hold = { id: 'h', asin: 'B0TENT0001', title: 'Acme Tent', price: 120, symbol: '$', origin: S, url: S, status: 'waiting', addedAt: Date.now(), dueAt: Date.now() + 9e8, priceNow: null, checkedAt: null };
  await checkout('no budget: an item in Buy later goes through', { orders: {}, budget: 0, holds: [hold] }, false);
  await checkout('budget left: an item in Buy later goes through', { orders: {}, budget: 1000, holds: [hold] }, false);
  await checkout('near the budget: an item in Buy later pauses', { orders: {}, holds: [hold] }, true);
  if (errs.length) throw Error(errs.join());
  console.log('errors', errs);
  await c.close();
  process.exit();
})().catch(e => {
  console.error(e);
  process.exit(1);
});
