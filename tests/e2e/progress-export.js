const https = require('https'),
  fs = require('fs'),
  assert = require('assert');
const { chromium, EXT, OUT, tls } = require('./setup');
const E = EXT,
  PORT = 8461;
const now = new Date(),
  D = (m, d) => new Date(now.getFullYear(), now.getMonth() - m, d);
let orders = [],
  n = 0;
for (let m = 0; m <= 12; m++)
  for (let i = 0; i < 30; i++) orders.push({ id: '111-' + ++n, d: D(m, 1 + (i % (m ? 28 : 22))), t: 20 });
https
  .createServer(tls(), (q, r) => {
    const u = new URL(q.url, 'https://x');
    r.setHeader('content-type', 'text/html');
    if (u.pathname !== '/your-orders/orders') return r.end('x');
    const y = +u.searchParams.get('timeFilter').slice(5),
      s = +u.searchParams.get('startIndex'),
      l = orders.filter(o => o.d.getFullYear() === y).sort((a, b) => b.d - a.d);
    r.end(
      `<span>${l.length} orders placed</span>` +
        l
          .slice(s, s + 10)
          .map(
            o =>
              `<div class="order-card"><ul><li class="order-header__header-list-item"><div class="a-row">Order placed</div><div class="a-row">${o.d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}</div></li><li class="order-header__header-list-item"><div class="a-row">Total</div><div class="a-row">$20.00</div></li></ul><div class="yohtmlc-order-id"><span dir="ltr">${o.id}</span></div><div class="yohtmlc-product-title"><a href="/x/dp/B000000001">Thing</a></div></div>`,
          )
          .join(''),
    );
  })
  .listen(PORT);
(async () => {
  fs.rmSync(OUT + '/profile-pg', { recursive: true, force: true });
  const c = await chromium.launchPersistentContext(OUT + '/profile-pg', {
    channel: 'chromium',
    headless: true,
    deviceScaleFactor: 2,
    ignoreHTTPSErrors: true,
    args: [
      `--disable-extensions-except=${E}`,
      `--load-extension=${E}`,
      `--host-resolver-rules=MAP *.amazon.com 127.0.0.1:${PORT}`,
      '--ignore-certificate-errors',
      '--no-proxy-server',
    ],
  });
  const sw = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'));
  await sw.evaluate(() => chrome.storage.local.set({ budgetAsked: true }));
  const p = await c.newPage(),
    errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.setViewportSize({ width: 420, height: 700 });
  await p.goto(`chrome-extension://${sw.url().split('/')[2]}/popup.html`);
  const idle = () => sw.evaluate(() => scanState === null && pendingScan === null);
  const watch = async () => {
    const seen = [];
    let shot = 0;
    await p.waitForTimeout(100);
    while (!(await idle())) {
      // Read together, or the scan can end between the two.
      const [t, w] = await p.evaluate(() => [
        document.querySelector('#scan-label').textContent,
        parseFloat(document.querySelector('#scan-btn').style.getPropertyValue('--done')),
      ]);
      if (seen.at(-1)?.[0] !== t || seen.at(-1)?.[1] !== w) seen.push([t, w]);
      if (!shot && w > 45) {
        shot = 1;
        await p.waitForTimeout(600);
        await p.screenshot({ path: OUT + '/prog-' + (t.startsWith('Month') ? 'm' : '1') + '.png' });
      }
      await p.waitForTimeout(60);
    }
    return seen;
  };
  console.log('one month:', JSON.stringify((await watch()).map(x => [x[0], Math.round(x[1])])));
  await p.waitForTimeout(300);
  const month = new Date().toLocaleDateString('en-US', { month: 'long' });
  assert.equal(await p.textContent('#scan-label'), `Update ${month}`);
  assert(await p.isVisible('#scan-btn .icon'));
  await p.click('[data-tab=prices]');
  await p.click('#tab-prices [data-months="12"]');
  await p.click('#scan-btn');
  const s = (await watch()).filter(x => x[0].startsWith('Month'));
  console.log('12 months:', [...new Set(s.map(x => x[0]))].join(', '));
  assert(s.length && s.every(x => x[0].endsWith(' of 12')), 'counts 12 months, this one included');
  for (let i = 1; i < s.length; i++) assert(s[i][1] >= s[i - 1][1], 'went backward ' + s[i - 1] + ' ' + s[i]);
  await p.waitForTimeout(400);
  await p.setViewportSize({ width: 320, height: 600 });
  await sw.evaluate(() =>
    chrome.storage.local.set({
      scanStatus: {
        scanning: true,
        startedAt: Date.now(),
        monthFound: 320,
        currentScanMonth: '2026-09',
        progress: { month: 12, of: 13, pct: 88 },
      },
    }),
  );
  await p.waitForTimeout(700);
  await p.screenshot({ path: OUT + '/prog-320.png' });
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await sw.evaluate(() => chrome.storage.local.set({ scanStatus: null }));
  await p.setViewportSize({ width: 420, height: 700 });
  // export
  await p.click('#more-btn');
  await p.click('#export-btn');
  await p.waitForTimeout(200);
  const ex = async f => {
    await p.evaluate(f);
    await p.click('#export-csv');
    await p.waitForTimeout(300);
    return p.textContent('#export-status');
  };
  console.log(
    await ex(() => {
      showSaveFilePicker = async () => {
        throw new DOMException('x', 'AbortError');
      };
    }),
  );
  console.log(
    await ex(() => {
      showSaveFilePicker = async o => ({
        name: 'my orders.csv',
        createWritable: async () => ({
          write: async b => {
            window.got = await b.text();
          },
          close: async () => {
            window.closed = 1;
          },
        }),
      });
    }),
    await p.evaluate(() => [got.split('\r\n').length, got.charCodeAt(0) === 65279, closed]),
  );
  console.log(
    await ex(() => {
      showSaveFilePicker = async () => ({
        name: 'a',
        createWritable: async () => {
          throw new DOMException('locked', 'NoModificationAllowedError');
        },
      });
    }),
  );
  console.log('errors', errs);
  await c.close();
  process.exit();
})().catch(e => {
  console.error('FAIL', e);
  process.exit(1);
});
