// The people menus on Returns and Prices list only those with something to show there, so
// picking one person never gives an empty list.
const { chromium, EXT, OUT } = require('./setup'),
  fs = require('fs'),
  assert = require('assert');
const SITE = 'https://www.amazon.com';
const now = new Date();
const day = m => `${new Date(now.getFullYear(), now.getMonth() - m, 1).toLocaleDateString('en-CA')}`;
let n = 0;
const order = (shipTo, name, m, amount, x = {}) => {
  const id = `111-000000${++n}-0000000`;
  return [id, { id, date: day(m), amount, productName: name, productNames: [name], asins: [`B0${name.replace(/\W/g, '').toUpperCase().padEnd(8, '0').slice(0, 8)}`], origin: SITE, shipTo, refundedAmount: 0, ...x }];
};

(async () => {
  const prof = OUT + '/profile-people';
  fs.rmSync(prof, { recursive: true, force: true });
  const c = await chromium.launchPersistentContext(prof, {
    channel: 'chromium', headless: true, viewport: { width: 404, height: 680 }, deviceScaleFactor: 2,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--host-resolver-rules=MAP * ~NOTFOUND', '--no-proxy-server'],
  });
  const sw = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'));
  await sw.evaluate(() => { beginScan = async () => {}; });
  const set = o => sw.evaluate(o => chrome.storage.local.set(o), o);
  const started = order('Pat Doe', 'Acme Boots', 0, 60, { returnStarted: true }), onPage = order('Sam Doe', 'Acme Lamp', 1, 20);
  const list = [
    started, onPage,
    order('Alex Doe', 'Acme Tea', 0, 9), order('Alex Doe', 'Acme Tea', 1, 7), // nothing sent back
    order('Pat Doe', 'Acme Soap', 0, 9), order('Pat Doe', 'Acme Soap', 1, 6), order('Pat Doe', 'Acme Soap', 8, 5),
    order('Sam Doe', 'Acme Soap', 2, 4), // the only one Sam bought
    order('Kim Doe', 'Acme Nuts', 7, 9), order('Kim Doe', 'Acme Nuts', 8, 6), // more than 6 months ago
    order('Lee Doe', 'Amazon Gift Card Balance Reload', 0, 50), order('Lee Doe', 'Amazon Gift Card Balance Reload', 1, 40),
  ];
  const item = state => ({ orderId: onPage[0], itemId: 'i1', asin: 'B0ACMELAMP', name: 'Acme Lamp', state, price: 20, card: 20, balance: 0, date: day(0) });
  await set({ budget: 500, budgetAsked: true, amazonOrigin: SITE, lastScan: Date.now(), orders: Object.fromEntries(list), returns: { [SITE]: { at: Date.now(), items: [item('refunded')] } } });
  const p = await c.newPage(), errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(`chrome-extension://${sw.url().split('/')[2]}/popup.html`);
  const names = tab => p.locator(`#${tab}-people-menu .menu-check`).allInnerTexts();
  const pick = async (tab, name) => {
    await p.click(`#${tab}-people-btn`);
    for (const all = p.locator(`#${tab}-people-menu .menu-check-all`); await p.locator(`#${tab}-people-menu input:checked`).count();) { await all.click(); await p.waitForTimeout(150); }
    await p.locator(`#${tab}-people-menu .menu-check`, { hasText: name }).click();
    await p.waitForFunction(([t, n]) => document.querySelector(`#${t}-people-btn`).textContent.includes(n), [tab, name]);
  };
  const shows = async (tab, want) => assert.deepEqual((await p.locator(`#${tab}-list .item-name`).allInnerTexts()).sort(), want);

  await p.click('[data-tab=returns]');
  await p.waitForSelector('#returns-list .item');
  assert.deepEqual(await names('returns'), ['Everyone', 'Pat Doe', 'Sam Doe']);
  await pick('returns', 'Sam Doe');
  await shows('returns', ['Acme Lamp']);
  await p.screenshot({ path: OUT + '/people-returns.png' });
  // Sam's return is called off. With one person left there is no menu, and nothing stays hidden.
  await set({ returns: { [SITE]: { at: Date.now(), items: [item('cancelled')] } } });
  await p.waitForFunction(() => document.querySelector('#returns-list').innerText.includes('Acme Boots'));
  assert(await p.isHidden('#returns-people-btn'));
  await shows('returns', ['Acme Boots']);
  console.log('ok Returns lists only people with returns, and goes back to everyone when the one picked has none left');

  await p.click('[data-tab=prices]');
  await p.waitForSelector('#prices-list .price');
  assert.deepEqual(await names('prices'), ['Everyone', 'Alex Doe', 'Pat Doe']);
  await shows('prices', ['Acme Soap', 'Acme Tea']);
  assert.match(await p.innerText('#prices-list'), /Bought 3 times/); // Sam's counts under Everyone
  await pick('prices', 'Pat Doe');
  await shows('prices', ['Acme Soap']);
  assert.match(await p.innerText('#prices-list'), /Bought 2 times/);
  await p.keyboard.press('Escape');
  await p.click('#tab-prices [data-months="12"]');
  await p.waitForFunction(() => document.querySelectorAll('#prices-people-menu .menu-check').length === 4);
  assert.deepEqual(await names('prices'), ['Everyone', 'Alex Doe', 'Kim Doe', 'Pat Doe']);
  await pick('prices', 'Kim Doe');
  await shows('prices', ['Acme Nuts']);
  await p.keyboard.press('Escape');
  await p.click('#tab-prices [data-months="6"]');
  await p.waitForFunction(() => document.querySelector('#prices-people-btn').textContent.includes('Everyone'));
  await shows('prices', ['Acme Soap', 'Acme Tea']);
  console.log('ok Prices lists only people with an item of their own in the months picked');

  if (errs.length) throw Error(errs.join());
  await c.close();
  process.exit();
})().catch(e => {
  console.error('FAIL', e);
  process.exit(1);
});
