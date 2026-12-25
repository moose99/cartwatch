// The budget offered when the CartWatch window opens without one.
const { chromium, EXT, OUT, tls } = require('./setup'),
  https = require('https'),
  fs = require('fs'),
  assert = require('assert');
const PORT = 8461;
// Every page asks to sign in, so a scan starts and then has something to say.
const srv = https
  .createServer(tls(), (q, r) => {
    r.setHeader('content-type', 'text/html');
    if (q.url.startsWith('/ap/signin')) return r.end('<title>mock</title><form name="signIn"><input type="email" id="ap_email"></form>');
    if (/order/.test(q.url)) return r.writeHead(302, { location: '/ap/signin' }).end();
    r.end('<title>mock</title><h1>Acme shop</h1>');
  })
  .listen(PORT);

(async () => {
  const prof = OUT + '/profile-we';
  fs.rmSync(prof, { recursive: true, force: true });
  const c = await chromium.launchPersistentContext(prof, {
    channel: 'chromium',
    headless: true,
    ignoreHTTPSErrors: true,
    viewport: { width: 420, height: 680 },
    args: [
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      `--host-resolver-rules=MAP *.amazon.com 127.0.0.1:${PORT}, MAP *.amazon.co.uk 127.0.0.1:${PORT}`,
      '--ignore-certificate-errors',
      '--no-proxy-server',
    ],
  });
  const sw = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'));
  const get = () => sw.evaluate(() => chrome.storage.local.get(null));
  const set = o => sw.evaluate(o => chrome.storage.local.set(o), o);
  const url = `chrome-extension://${sw.url().split('/')[2]}/popup.html`;
  const errs = [];
  const ok = m => console.log('ok  ', m);
  let p;
  const open = async (hash = '') => {
    await p?.close();
    p = await c.newPage();
    p.setDefaultTimeout(8000);
    p.on('pageerror', e => errs.push(e.message));
    await p.goto(url + hash);
    await p.waitForFunction(() => document.querySelector('#orders-headline').textContent || location.hash);
    await p.waitForTimeout(200);
  };
  const shown = () => p.isVisible('#welcome-overlay');
  // Stops the scan a window starts by itself, so each step begins the same way.
  const fresh = async o => {
    await p?.close();
    p = null;
    await sw.evaluate(() => clearData());
    await set(o);
  };
  const quiet = () => sw.evaluate(() => { globalThis.realScan ||= beginScan; beginScan = async () => {}; });

  // The very first open, with the real scan
  await open();
  assert(await shown());
  assert(await p.isDisabled('#welcome-save'));
  assert.equal(await p.textContent('#welcome-symbol'), '$');
  assert.equal(await p.locator('.welcome-list li').count(), 4);
  // Everything, down to the buttons, shows without scrolling.
  assert(await p.evaluate(() => { const b = document.querySelector('#welcome-form .modal-body'); return b.scrollHeight <= b.clientHeight; }));
  await p.screenshot({ path: OUT + '/welcome.png' });
  await p.waitForFunction(() => document.querySelector('#confirm-overlay').style.display === 'flex', null, { timeout: 45000 });
  ok('reading orders starts without waiting for an answer');
  await p.fill('#welcome-input', '250.5').catch(() => {});
  await p.keyboard.press('Escape');
  assert(await shown(), 'Escape is for the alert on top');
  await p.click('#confirm-ok');
  assert(await shown());
  assert.equal((await get()).budgetAsked, undefined);
  ok('an alert shows on top of it and does not answer it');

  await quiet();
  await p.fill('#welcome-input', '0');
  assert(await p.isDisabled('#welcome-save'));
  await p.fill('#welcome-input', '250.5');
  await p.press('#welcome-input', 'Enter');
  await p.waitForTimeout(200);
  assert(!(await shown()));
  assert.equal((await get()).budget, 250.5);
  assert.equal(await p.textContent('#budget-label'), 'Budget $250.50');
  await open();
  assert(!(await shown()));
  ok('Save budget saves it and the welcome stays away');

  for (const how of ['Not now', 'Escape']) {
    await fresh({});
    await open();
    assert(await shown(), 'back after clearing all data');
    if (how === 'Escape') await p.keyboard.press('Escape');
    else await p.click('#welcome-later');
    await p.waitForTimeout(200);
    assert(!(await shown()));
    assert.equal(await p.textContent('#budget-label'), 'Set a budget');
    await open();
    assert(!(await shown()), how);
    ok(`${how}: does not come back, and "Set a budget" is still there`);
  }

  // Updated from an older version
  const orders = { a: { id: 'a', date: '2026-01-05', amount: 10, productNames: ['Acme Tea'] } };
  await fresh({ orders, amazonOrigin: 'https://www.amazon.com' });
  await open();
  assert(await shown());
  await fresh({ orders, amazonOrigin: 'https://www.amazon.com', budget: 400 });
  await open();
  assert(!(await shown()));
  await p.click('#budget-edit');
  await p.fill('#budget-input', '0');
  await p.press('#budget-input', 'Enter');
  await p.waitForTimeout(200);
  await open();
  assert(!(await shown()));
  ok('people updating see it only without a budget, and removing a budget does not bring it back');

  await fresh({});
  await open('#holds');
  assert(!(await shown()));
  await open();
  assert(await shown());
  ok('a window opened from a reminder goes to its tab, and the welcome waits');

  // The slider in Settings
  await p.click('#welcome-later');
  await p.click('#settings-btn');
  await p.waitForSelector('#set-pause-at');
  assert.equal(await p.textContent('#set-pause-at-text'), '75%');
  await p.screenshot({ path: OUT + '/slider.png' });
  await p.press('#set-pause-at', 'ArrowRight');
  assert.equal(await p.textContent('#set-pause-at-text'), '80%');
  await p.press('#set-pause-at', 'Home');
  await p.waitForTimeout(200);
  assert.equal((await get()).settings.pauseAt, 0);
  await open();
  await p.click('#settings-btn');
  await p.waitForTimeout(200);
  assert.equal(await p.textContent('#set-pause-at-text'), '0%');
  ok('the pause slider starts at 75% and keeps what is chosen');

  await fresh({});
  const uk = await c.newPage();
  await uk.goto('https://www.amazon.co.uk/');
  await open();
  await p.waitForFunction(() => document.querySelector('#welcome-symbol').textContent === '£');
  await p.setViewportSize({ width: 340, height: 420 });
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await p.click('#welcome-later');
  ok('the currency follows the Amazon site that is open');

  console.log('errors:', errs.length ? errs : 'none');
  await c.close();
  srv.close();
  process.exit(errs.length ? 1 : 0);
})().catch(e => {
  console.error('FAIL', e);
  process.exit(1);
});
