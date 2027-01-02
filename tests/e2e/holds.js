const { chromium, EXT, OUT, tls } = require('./setup'),
  fs = require('fs'),
  assert = require('assert');
(async () => {
  fs.rmSync(OUT + '/profile-rm1', { recursive: true, force: true });
  const E = EXT;
  const c = await chromium.launchPersistentContext(OUT + '/profile-rm1', {
    channel: 'chromium',
    headless: true,
    args: [
      `--disable-extensions-except=${E}`,
      `--load-extension=${E}`,
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--no-proxy-server',
    ],
  });
  const sw = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'));
  const O = 'https://www.amazon.com',
    h = (id, p) => ({
      id,
      asin: 'B0' + id,
      title: id,
      price: p,
      symbol: '$',
      origin: O,
      url: O,
      status: 'waiting',
      addedAt: Date.now(),
      dueAt: Date.now() + 9e8,
      priceNow: null,
      checkedAt: null,
    });
  await sw.evaluate(
    async ([holds, O]) => {
      const monthsAgo = m => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() - m, 5).toLocaleDateString('en-CA'); };
      beginScan = async () => {};
      await chrome.storage.local.set({
        holds,
        budgetAsked: true,
        amazonOrigin: O,
        orders: {
          a: { id: 'a', date: monthsAgo(11), amount: 10, origin: O, productNames: ['Acme Tea'], shipTo: 'Pat' },
          b: { id: 'b', date: monthsAgo(6), amount: 12, origin: O, productNames: ['Acme Tea'], shipTo: 'Pat' },
        },
      });
    },
    [[h('one', 5), h('two', 7)], O],
  );
  const p = await c.newPage(),
    errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(`chrome-extension://${sw.url().split('/')[2]}/popup.html`);
  const link = await p.getAttribute('#review-link', 'href');
  assert(link.includes('limngcimckbjlplebehebajacgepcaca') && link.endsWith('/reviews'));
  assert.equal(link, await p.getAttribute('#more-menu a:last-child', 'href'));
  console.log('ok review link', link);
  await p.click('[data-tab=holds]');
  assert(await p.isHidden('#holds-summary'));
  assert.equal(await p.innerText('#holds-headline'), '2 items to buy later, totaling $12.00');
  assert(await p.isHidden('#holds-count'));
  assert(await p.isHidden('#scan-btn'));
  await p.screenshot({ path: OUT + '/holds-before.png' });
  await p.locator('.hold', { hasText: 'one' }).getByText('Remove').click();
  await p.waitForTimeout(300);
  const left = (await sw.evaluate(() => chrome.storage.local.get('holds'))).holds;
  assert.deepEqual(
    left.map(x => [x.id, x.status]),
    [['one', 'skipped'], ['two', 'waiting']],
  );
  assert.equal(await p.locator('.hold').count(), 1);
  assert.equal(await p.innerText('#holds-headline'), '1 item to buy later, totaling $7.00');
  assert.equal(await p.innerText('#holds-summary'), 'You kept $5.00 by not buying 1 item.');
  await p.screenshot({ path: OUT + '/holds-after.png' });
  await sw.evaluate(h => chrome.storage.local.set({ holds: h }), [{ ...h('three', null), status: 'skipped' }, h('two', 7)]);
  await p.waitForFunction(() => document.querySelector('#holds-summary').textContent === 'You decided not to buy 1 item.');
  console.log("ok Remove takes it off the list and adds up the money kept");
  await p.click('[data-tab=prices]');
  await p.click('#tab-prices [data-months="12"]');
  await p.waitForTimeout(200);
  assert(await p.locator('#prices-people-btn').isHidden());
  console.log('ok one buyer: no people filter;', await p.getAttribute('.price-chart', 'aria-label'));
  // Chrome's own permission question can't be answered here, so a stand-in answers it.
  await p.evaluate(() => {
    window.granted = false;
    window.answer = false;
    chrome.permissions.contains = async () => window.granted;
    chrome.permissions.request = async () => (window.granted = window.answer);
    chrome.permissions.remove = async () => !(window.granted = false);
  });
  const notify = p.locator('#set-notify');
  const flip = async (answer, want) => {
    await p.evaluate(a => { window.answer = a; }, answer);
    await notify.click();
    await p.waitForTimeout(200);
    assert.equal(await notify.isChecked(), want);
    assert.equal(await p.evaluate(() => window.granted), want);
  };
  await p.setViewportSize({ width: 420, height: 620 });
  await p.click('#settings-btn');
  await p.waitForTimeout(200);
  assert.equal(await notify.isChecked(), false);
  await p.screenshot({ path: OUT + '/settings-notify.png' });
  await flip(false, false);
  await flip(true, true);
  await p.keyboard.press('Escape');
  await p.click('#settings-btn');
  await p.waitForTimeout(200);
  assert.equal(await notify.isChecked(), true);
  await flip(true, false);
  console.log('ok the notification switch turns on, off, and back to off when Chrome is told no');
  // A name an earlier version saved twice over is put right when CartWatch is updated.
  const tidied = await sw.evaluate(async h => {
    await chrome.storage.local.set({ holds: [h] });
    await tidyHoldNames();
    return (await chrome.storage.local.get('holds')).holds[0];
  }, { ...h('x', 9), title: 'Acme Dog Food, 12-PackAcme Dog Food, 12...\n\n\n      Opens in a new tab' });
  assert.equal(tidied.title, 'Acme Dog Food, 12-Pack');
  // Saved without a reminder: never comes due, and nothing on the row asks for one.
  await p.keyboard.press('Escape');
  const { priceNow, ...one } = left[0];
  await sw.evaluate(async h => { await chrome.storage.local.set({ holds: h }); await checkHolds(); }, [{ ...h('none', 9), dueAt: null }, { ...one, id: 'dated', title: 'dated', status: 'waiting', priceNow: null }]);
  await p.click('[data-tab=holds]');
  await p.waitForFunction(() => document.querySelectorAll('#holds-list .hold').length === 2);
  const row = p.locator('.hold').nth(1);
  assert.deepEqual(await p.locator('.hold .item-name').allInnerTexts(), ['dated', 'none']);
  assert.equal(await p.locator('.hold-due').count(), 0);
  assert.doesNotMatch(await row.innerText(), /remind/i);
  assert.equal(await row.locator('[href*="calendar"], .item-note').count(), 0);
  assert.equal(await row.locator('.row-links > *').count(), 3);
  assert.deepEqual(await p.locator('.hold').first().locator('.row-links > *').allInnerTexts(), ['Remove', 'Open Item', 'Check price', 'Add to calendar']);
  await p.setViewportSize({ width: 389, height: 560 });
  await p.waitForTimeout(100);
  assert(await p.locator('.hold .row-links').evaluateAll(rows => rows.every(r => r.offsetHeight < 40)), 'the actions fit on one line');
  await p.screenshot({ path: OUT + '/holds-remind.png' });
  console.log('ok an item without a reminder is just listed, after the dated ones');
  // After notifications are turned off, Chrome keeps the API but refuses every call.
  const ended = await sw.evaluate(async () => {
    checkHoldPrice = async () => null;
    const made = [];
    let allowed = false;
    Object.defineProperty(chrome, 'notifications', { configurable: true, value: { create: id => { if (!allowed) throw new Error('refused'); made.push(id); } } });
    chrome.permissions.contains = async () => allowed;
    const finish = async () => {
      const { holds } = await chrome.storage.local.get('holds');
      await chrome.storage.local.set({ holds: ['x', 'y'].map(id => ({ ...holds[0], id, status: 'waiting', dueAt: Date.now() - 1000 })) });
      await checkHolds();
      return (await chrome.storage.local.get('holds')).holds.map(h => h.status);
    };
    const off = await finish(), madeOff = made.length;
    allowed = true;
    return { off, madeOff, on: await finish(), made };
  });
  assert.deepEqual(ended, { off: ['due', 'due'], madeOff: 0, on: ['due', 'due'], made: ['x', 'y'] });
  console.log('ok holds end with notifications off, and each one notifies when they are on');
  console.log('errors', errs);
  await c.close();
})().catch(e => {
  console.error(e);
  process.exit(1);
});
