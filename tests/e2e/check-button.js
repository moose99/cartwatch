// "Check a buy button": describes the button under the mouse, never buys, and has
// nothing private in the report.
const { chromium, EXT, OUT, tls } = require('./setup'),
  https = require('https'),
  fs = require('fs'),
  assert = require('assert');
const PORT = 8497,
  SITE = 'https://www.amazon.com';
const inner = `<h2>Acme Secret Soap</h2><a href="/Acme-Secret-Soap/dp/B0ACME0001">Acme Secret Soap</a>
  <div class="cost-box"><b class="cost">$45.67</b></div>`;
const wrap = html => `<div id="sheet-B0ACME0001" role="dialog" style="position:fixed;right:0;top:0;width:400px;height:400px;background:#fff">${html}</div>`;
const bought = '<script>addEventListener("click", () => { top.bought = 1; }); addEventListener("mousedown", () => { top.bought = 1; });</script>';
const PAGES = {
  '/gp/buyagain/Pat-Example': wrap(`${inner}<div class="odd" aria-label="Acme Secret Soap 12345"><button id="t" class="new-buy">Buy now</button></div>`),
  '/odd': wrap(`${inner}<div id="t" class="new-buy" data-code="B0ACME0001">Buy now</div>`),
  '/priced': wrap(`${inner}<span class="a-price"><span class="a-offscreen">$45.67</span>$45</span><span class="a-price" style="display:none"><span class="a-offscreen">$9.11</span></span><button id="t">Buy now</button>`),
  '/delivery': wrap(`${inner}<span class="a-price"><span class="a-offscreen">$45.67</span>$45</span><button id="t">Add to delivery</button>`),
  '/closed': wrap(`${inner}<x-buy id="t" style="display:block"></x-buy><script>document.querySelector("x-buy").attachShadow({mode:"closed"}).innerHTML = "<button class=hidden-buy style=width:100%>Buy now</button>";</script>`),
  '/frame': wrap('<iframe id="t" src="/inside?name=Pat" style="width:300px;height:200px"></iframe>'),
  '/inside': '<style>button{position:absolute;inset:0}</style><button class="framed-buy">Buy now</button>',
};
https
  .createServer(tls(), (q, r) => {
    r.setHeader('content-type', 'text/html');
    r.end(`<!doctype html><title>mock</title>${PAGES[new URL(q.url, SITE).pathname] || 'none'}${bought}`);
  })
  .listen(PORT);

(async () => {
  const prof = OUT + '/profile-cb';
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
  await sw.evaluate(() => { autoRefresh = async () => {}; beginScan = async () => {}; });
  await sw.evaluate(s => chrome.storage.local.set({ budget: 500, amazonOrigin: s, orders: { a: { id: 'a', date: new Date().toLocaleDateString('en-CA'), amount: 450, origin: s } } }), SITE);
  await c.grantPermissions(['clipboard-read', 'clipboard-write']);
  // The CartWatch window is a window of its own, so the Amazon tab stays in front.
  const [w] = await Promise.all([c.waitForEvent('page'), sw.evaluate(() => openWatchWindow())]);
  const errs = [];
  w.on('pageerror', e => errs.push(e.message));
  await w.waitForLoadState();
  const p = c.pages().find(x => x !== w);
  p.setDefaultTimeout(8000);
  await w.click('#more-btn');
  await w.click('#button-check-btn');
  await w.click('#button-start');
  await w.waitForFunction(() => /No Amazon page/.test(document.querySelector('#button-overlay [role=status]').textContent));

  const run = async (path, click) => {
    await p.goto(SITE + path);
    assert.equal(await p.title(), 'mock');
    await p.waitForSelector('.strip');
    await w.click('#button-start');
    await w.waitForTimeout(300);
    await p.hover('#t');
    if (click) await p.mouse.down().then(() => p.mouse.up());
    await w.waitForFunction(() => !document.querySelector('#button-start').disabled, null, { timeout: 15000 });
    const t = await w.textContent('#button-overlay .check-report');
    console.log(`--- ${path}\n${t}\n`);
    assert(!/Acme|Secret|Pat\b|B0ACME|45\.67|9\.11|12345/i.test(t), 'private details in the report');
    assert.equal(await p.evaluate(() => window.bought), undefined, 'a click went through');
    return t;
  };

  let t = await run('/gp/buyagain/Pat-Example', true);
  assert.match(t, /tried and stopped: yes/);
  assert.match(t, /Recognized as Buy now or Add to delivery: yes[^]*Price: not read[^]*Budget: would reach the pause level[^]*Would pause: yes/);
  assert.match(t, /1\. button id="t" class="new-buy"/);
  assert.match(t, /Prices are in:\nb class="cost" in div class="cost-box"/);
  await w.click('#button-copy');
  assert.equal(await w.evaluate(() => navigator.clipboard.readText()), t);
  await w.screenshot({ path: OUT + '/check-button.png' });
  assert.match(await run('/odd'), /Recognized as Buy now or Add to delivery: NO[^]*1\. div id="t" class="new-buy".*says Buy now: text/);
  t = await run('/priced');
  assert.match(t, /Price: read, high enough[^]*Would pause: yes[^]*before the button, showing, at or above[^]*before the button, hidden, below/);
  assert.match(await w.textContent('#button-overlay [role=status]'), /read the price as \$45\.67/);
  assert.match(await run('/delivery', true), /tried and stopped: yes[^]*Add to delivery: yes[^]*Product: read[^]*Would pause: yes[^]*says Add to delivery: text/);
  assert.match(await run('/closed'), /closed part of the page[^]*Recognized as Buy now or Add to delivery: NO[^]*1\. button class="hidden-buy"/);
  assert.match(await run('/frame'), /In a frame: same site[^]*Recognized as Buy now or Add to delivery: NO[^]*1\. button class="framed-buy"/);
  // Clicks work again afterwards.
  await p.click('h2, #t');
  assert.equal(await p.evaluate(() => window.bought), 1);
  assert.deepEqual(errs, []);
  console.log('ok');
  await c.close();
  process.exit();
})().catch(e => {
  console.error('FAIL', e);
  process.exit(1);
});
