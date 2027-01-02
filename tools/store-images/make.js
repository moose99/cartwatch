// Makes the Chrome Web Store screenshots and promo images in docs/assets.
// Runs the real extension with made-up orders against a made-up shop page, never the real
// Amazon, then puts the pictures under a caption.
//
//   cd tests/e2e && npm install && npm run setup   (once)
//   node tools/store-images/make.js
const fs = require('fs');
const path = require('path');
const https = require('https');
const { chromium, OUT, tls } = require('../../tests/e2e/setup');
const { TODAY, storage } = require('./orders');
const shopPage = require('./shop');

const REPO = path.resolve(__dirname, '../..');
const ASSETS = path.join(REPO, 'docs/assets');
const TMP = path.join(OUT, 'store-images');
const SCALE = 1.2; // how much larger the extension is drawn than on a normal screen
const PORT = 8461;

// A copy of the extension as the store would install it. update_url is what the store adds,
// and it turns off everything meant only for local copies. The date is fixed so the
// pictures come out the same on any day.
function storeCopy() {
  const dir = path.join(TMP, 'extension');
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(REPO)) {
    if (/\.(js|css|html)$/.test(f) || ['fonts', 'icons'].includes(f)) fs.cpSync(path.join(REPO, f), path.join(dir, f), { recursive: true });
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO, 'manifest.json'), 'utf8'));
  manifest.update_url = 'https://clients2.google.com/service/update2/crx';
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
  const fixedDate = `(() => { const Real = Date, gap = new Real('${TODAY}T10:00:00') - Real.now();
    globalThis.Date = class extends Real { constructor(...a) { a.length ? super(...a) : super(Real.now() + gap); } static now() { return Real.now() + gap; } };
  })();\n`;
  const lib = path.join(dir, 'lib.js');
  fs.writeFileSync(lib, fixedDate + fs.readFileSync(lib, 'utf8'));
  return dir;
}

async function capture() {
  const ext = storeCopy();
  const server = https.createServer(tls(), (req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(shopPage(req.url.match(/dp\/(\w+)/)?.[1]));
  }).listen(PORT);
  const browser = await chromium.launchPersistentContext(path.join(TMP, 'profile'), {
    channel: 'chromium', headless: true, deviceScaleFactor: SCALE * 2, ignoreHTTPSErrors: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`,
      `--host-resolver-rules=MAP *.amazon.com 127.0.0.1:${PORT}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`, '--ignore-certificate-errors', '--no-proxy-server'],
  });
  try {
    const worker = browser.serviceWorkers()[0] || (await browser.waitForEvent('serviceworker'));
    await worker.evaluate(() => { beginScan = autoRefresh = async () => {}; });
    await worker.evaluate(data => chrome.storage.local.set(data), storage);
    const shot = (page, name) => page.screenshot({ path: path.join(TMP, `${name}.png`) });

    const shop = await browser.newPage();
    const open = async (asin, height) => {
      await shop.setViewportSize({ width: 660, height });
      await shop.goto(`https://www.amazon.com/dp/${asin}`);
      await shop.waitForSelector('.strip');
    };
    await open('B0ACMECOF1', 560);
    await shot(shop, 'strip');
    await open('B0ACMEHDP1', 600);
    await shop.click('#buy-now-button');
    await shop.waitForSelector('.dlg');
    await shop.mouse.move(0, 0);
    await shot(shop, 'pause');
    await shop.locator('.dlg').screenshot({ path: path.join(TMP, 'dialog.png') });

    const win = await browser.newPage();
    await win.setViewportSize({ width: 420, height: 600 });
    await win.goto(`chrome-extension://${worker.url().split('/')[2]}/popup.html`);
    await win.evaluate(() => document.fonts.ready);
    await win.waitForSelector('#orders-list .item');
    for (const tab of ['orders', 'trends', 'holds', 'returns', 'prices']) {
      await win.click(`[data-tab=${tab}]`);
      if (tab === 'trends') await win.click('[data-months="6"]');
      await win.mouse.move(0, 0);
      await win.waitForTimeout(300);
      await shot(win, tab);
    }
  } finally {
    await browser.close();
    server.close();
  }
}

// --- Captions and layout ---

const file = p => `file://${p}`;
const cart = `<path d="M16 38 L46 38 L58 80 L98 80 L106 48 L52 48" fill="none" stroke="#fff" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/>
  <rect x="55" y="63" width="45" height="15" rx="4" fill="#FFB02E"/>
  <g fill="none" stroke="#fff" stroke-width="6"><circle cx="66" cy="95" r="8"/><circle cx="92" cy="95" r="8"/></g>`;
const CSS = `
  @font-face { font-family: Display; src: url(${file(path.join(REPO, 'fonts/bricolage-grotesque.woff2'))}); font-weight: 200 800 }
  @font-face { font-family: Inter; src: url(${file(path.join(REPO, 'fonts/inter.woff2'))}); font-weight: 100 900 }
  * { box-sizing: border-box; margin: 0 }
  body { position: relative; overflow: hidden; font-family: Inter; color: #14211D; background: #F3F0E4 }
  h1 { font: 700 68px/1.02 Display; letter-spacing: -.025em; color: #123B33 }
  p { margin-top: 22px; font-size: 27px; line-height: 1.35; color: #3D4F48 }
  .side { position: absolute; left: 64px; top: 0; height: 800px; display: flex; flex-direction: column; justify-content: center }
  .top { position: absolute; left: 0; right: 0; top: 40px; text-align: center } .top h1 { font-size: 58px } .top p { margin-top: 12px; font-size: 26px }
  .win { position: absolute; overflow: hidden; border-radius: 16px; background: #fff; box-shadow: 0 0 0 1px rgba(18,59,51,.16), 0 26px 60px rgba(18,59,51,.28) }
  .win img { display: block; width: 100% }
  .tabs { display: flex; gap: 8px; align-items: center; height: 34px; padding-left: 16px; background: #DDE2DE } .tabs i { width: 11px; height: 11px; border-radius: 50%; background: #B4BEB8 }
  .promo { background: #1F6B57 } .promo h1 { color: #fff }
  .bar { position: absolute; display: flex; gap: 6px } .bar i { display: block; height: 100% }
  .b1 { background: #F3F0E4 } .b2 { background: #FFB02E } .b3 { background: repeating-linear-gradient(-55deg, #FF7F5C 0 14px, #F0694A 14px 24px) }`;

const img = name => `<img src="${file(path.join(TMP, `${name}.png`))}">`;
const side = (width, title, text) => `<div class="side" style="width:${width}px"><h1>${title}</h1><p>${text}</p></div>`;
const top = (title, text) => `<div class="top"><h1>${title}</h1><p>${text}</p></div>`;
const page = (name, right, y) => `<div class="win" style="right:${right}px;top:${y}px;width:${660 * SCALE}px"><div class="tabs"><i></i><i></i><i></i></div>${img(name)}</div>`;
const win = (name, x, y) => `<div class="win" style="left:${x}px;top:${y}px;width:${420 * SCALE}px">${img(name)}</div>`;
const pair = (a, b) => win(a, 116, 196) + win(b, 660, 196);

const IMAGES = [
  ['store-1-pause', 1280, 800, side(330, 'Pause before you buy', 'See what it does to your budget first.') + page('pause', 40, 23)],
  ['store-2-budget', 1280, 800, side(330, 'See what’s left as you shop', 'Your budget stays in view on Amazon.') + page('strip', 40, 47)],
  ['store-3-hold', 1280, 800, side(560, 'Not sure? Hold it for later', 'When the wait is over, CartWatch asks if you still want it and checks the price.') + win('holds', 700, 40)],
  ['store-4-spending', 1280, 800, top('Know where your money goes', 'Every order and every month, against your budget.') + pair('orders', 'trends')],
  ['store-5-refunds-prices', 1280, 800, top('Catch late refunds and rising prices', 'See what you’re owed, and what costs more than it used to.') + pair('returns', 'prices')],
  ['promo-small', 440, 280, `<svg viewBox="8 28 106 82" style="position:absolute;left:144px;top:30px;width:152px">${cart}</svg>
    <h1 style="position:absolute;left:0;right:0;top:156px;text-align:center;font-size:54px">CartWatch</h1>
    <div class="bar" style="left:0;right:0;bottom:0;height:34px"><i class="b1" style="width:58%"></i><i class="b2" style="width:24%"></i><i class="b3" style="flex:1"></i></div>`, 'promo'],
  ['promo-marquee', 1400, 560, `<svg viewBox="8 28 106 82" style="position:absolute;left:90px;top:96px;width:170px">${cart}</svg>
    <h1 style="position:absolute;left:90px;top:250px;font-size:112px">CartWatch</h1>
    <p style="position:absolute;left:94px;top:362px;font-size:34px;color:#E4EFEA">Pause before you buy on Amazon</p>
    <div class="bar" style="left:0;right:0;bottom:0;height:52px"><i class="b1" style="width:58%"></i><i class="b2" style="width:24%"></i><i class="b3" style="flex:1"></i></div>
    <div class="win" style="right:110px;top:22px;width:430px;border-radius:17px;box-shadow:0 30px 70px rgba(0,0,0,.45)">${img('dialog')}</div>`, 'promo'],
];

async function compose() {
  const browser = await chromium.launch();
  const p = await browser.newPage();
  for (const [name, width, height, body, cls = ''] of IMAGES) {
    const html = path.join(TMP, `${name}.html`);
    fs.writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>${CSS} body { width: ${width}px; height: ${height}px }</style><body class="${cls}">${body}`);
    await p.setViewportSize({ width, height });
    await p.goto(file(html));
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: path.join(ASSETS, `${name}.png`) });
    console.log(`docs/assets/${name}.png`);
  }
  await browser.close();
}

(async () => {
  await capture();
  await compose();
})().catch(e => { console.error('FAIL', e); process.exit(1); });
