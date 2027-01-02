const https = require('https'),
  fs = require('fs'),
  assert = require('assert');
const { chromium, EXT, OUT, tls } = require('./setup');
const E = EXT,
  PORT = +process.argv[3] || 8451,
  OLD = !!process.argv[4];
const now = new Date(),
  D = (m, d) => new Date(now.getFullYear(), now.getMonth() - m, d),
  long = d => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const YM = m => {
  const d = D(m, 1);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
};
const US = 'www.amazon.com',
  CA = 'www.amazon.ca';
let n = 0,
  orders = [];
const add = (site, m, d, total, extra = '') => orders.push({ site, id: '111-' + ++n, d: D(m, d), total, extra });
for (let m = 0; m <= 12; m++) for (let i = 0; i < 30; i++) add(US, m, 1 + (i % (m ? 28 : 20)), 10 + i);
for (let m = 0; m <= 12; m++) add(CA, m, 3, 50);
let mode = 'ok',
  hits = [],
  loads = {};
const srv = https
  .createServer(tls(), (q, r) => {
    const h = q.headers.host,
      u = new URL(q.url, 'https://' + h);
    r.setHeader('content-type', 'text/html; charset=utf-8');
    if (u.pathname !== '/your-orders/orders') return r.end('<h1>' + u.pathname + '</h1>');
    const y = +u.searchParams.get('timeFilter').split('-')[1],
      s = +u.searchParams.get('startIndex'),
      key = y + '/' + s;
    hits.push(key);
    loads[key] = (loads[key] || 0) + 1;
    if (mode === 'bot')
      return r.end(
        '<p>Enter the characters you see below</p><form action="/errors/validateCaptcha"><input id="captchacharacters"></form>',
      );
    if (mode === 'signin') {
      r.writeHead(302, { location: '/ap/signin?x=1' });
      return r.end();
    }
    const l = orders.filter(o => o.site === h && o.d.getFullYear() === y).sort((a, b) => b.d - a.d || b.id.localeCompare(a.id));
    if (mode === 'empty2025' && y === now.getFullYear() - 1)
      return r.end('<select name="timeFilter"></select><p>Looks like you haven\'t placed any orders in ' + y + '.</p>');
    const cards = l
      .slice(s, s + 10)
      .map((o, i) => {
        const hd = `<li class="order-header__header-list-item"><div class="a-row">Order placed</div><div class="a-row">${long(o.d)}</div></li><li class="order-header__header-list-item"><div class="a-row">Total</div><div class="a-row">$${o.total.toFixed(2)}</div></li>`;
        const slow = mode === 'slow' && i > 2,
          once = mode === 'once' && i > 2 && loads[key] === 1,
          never = mode === 'never' && key === now.getFullYear() - (now.getMonth() < 3 ? 1 : 0) + '/100' && i === 4;
        return `<div class="order-card"><ul ${slow ? `data-late='${hd}'` : ''}>${slow || once || never ? '' : hd}</ul><div class="yohtmlc-order-id"><span dir="ltr">${o.id}</span></div><div class="yohtmlc-product-title"><a href="/x/dp/B000000${String(o.id.slice(4)).padStart(3, '0')}">Thing ${o.id}</a></div>${o.extra}</div>`;
      })
      .join('');
    const send = () =>
      r.end(
        `<!doctype html><select name="timeFilter"></select><span>${l.length} orders placed</span>${cards}<script>document.querySelectorAll('[data-late]').forEach((u,i)=>setTimeout(()=>u.innerHTML=u.dataset.late,900+i*250));${mode === 'names' ? `const t=[...document.querySelectorAll('.yohtmlc-product-title')].map(e=>[e,e.innerHTML]);t.forEach(([e])=>e.innerHTML='');setTimeout(()=>t.forEach(([e,h])=>e.innerHTML=h),500)` : ''}</script>`,
      );
    const Y = now.getFullYear();
    if (mode === 'hang1' && key === Y + '/10' && loads[key] === 1) return;
    if (mode === 'hang' && key === Y + '/10') return;
    if (mode === 'late15' && key === Y + '/10') return setTimeout(send, 14000);
    send();
  })
  .listen(PORT);
(async () => {
  const prof = OUT + '/profile-sc' + PORT;
  fs.rmSync(prof, { recursive: true, force: true });
  const c = await chromium.launchPersistentContext(prof, {
    channel: 'chromium',
    headless: true,
    ignoreHTTPSErrors: true,
    args: [
      `--disable-extensions-except=${E}`,
      `--load-extension=${E}`,
      `--host-resolver-rules=MAP *.amazon.com 127.0.0.1:${PORT},MAP *.amazon.ca 127.0.0.1:${PORT}`,
      '--ignore-certificate-errors',
      '--no-proxy-server',
    ],
  });
  const sw = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'));
  const S = ms => new Promise(r => setTimeout(r, ms));
  const get = k => sw.evaluate(k => chrome.storage.local.get(k), k),
    set = o => sw.evaluate(o => chrome.storage.local.set(o), o);
  const idle = async (t = 170000) => {
    const e = Date.now() + t;
    while (!(await sw.evaluate(() => scanState === null && pendingScan === null))) {
      if (Date.now() > e) throw Error('scan never ended');
      await S(150);
    }
  };
  const scan = async (from, to, o = {}, site = US) => {
    hits = [];
    loads = {};
    await sw.evaluate(([b, t, s, o]) => beginScan(b, t, s, o), ['https://' + site, to, from, { force: true, ...o }]);
    await idle();
    const d = await get({ orders: {}, completedMonths: {}, scanStatus: null });
    return {
      n: Object.keys(d.orders).length,
      done: Object.keys(d.completedMonths)
        .map(k => k.slice(-7))
        .sort(),
      pages: hits.length,
      st: d.scanStatus,
      orders: d.orders,
    };
  };
  const clear = () => sw.evaluate(() => chrome.storage.local.clear());
  const show = (t, r) =>
    console.log(t.padEnd(46), `orders ${r.n}, months done ${r.done.length}, pages ${r.pages}, note: ${r.st?.info || '-'}`);
  const snap = o => JSON.stringify(Object.entries(o).sort((a, b) => a[0].localeCompare(b[0])));
  let r;
  mode = 'slow';
  r = await scan(YM(2), YM(0));
  show('orders fill in slowly (90 real)', r);
  if (OLD) {
    console.log('old code result above');
    mode = 'never';
    await clear();
    r = await scan(YM(12), YM(0));
    show('one unreadable order (390 real)', r);
    mode = 'bot';
    await clear();
    r = await scan(YM(2), YM(0));
    show('bot check', r);
    await c.close();
    process.exit();
  }
  assert.equal(r.n, 90);
  assert.equal(r.done.length, 3);
  // The date and total show first, and the product half a second later.
  mode = 'names';
  await clear();
  r = await scan(YM(0), YM(0));
  show('products fill in after the date and total', r);
  assert.equal(r.n, 30);
  assert(Object.values(r.orders).every(o => /^Thing /.test(o.productName)));
  assert(Object.values(r.orders).every(o => o.itemAsins.length === 1 && o.itemAsins[0] === o.asins[0]), 'each item keeps its product');
  mode = 'once';
  await clear();
  r = await scan(YM(2), YM(0));
  show('orders missing on first load only', r);
  assert.equal(r.n, 90);
  mode = 'bot';
  await clear();
  r = await scan(YM(2), YM(0));
  show('bot check page', r);
  assert(r.st.info.includes('different page'));
  assert.equal(r.done.length, 0);
  assert.equal(r.pages, 1);
  mode = 'signin';
  r = await scan(YM(2), YM(0));
  show('signed out', r);
  assert(r.st.needsLogin);
  assert.equal(r.done.length, 0);
  mode = 'never';
  await clear();
  r = await scan(YM(12), YM(0));
  show('one order never readable (390 real)', r);
  assert.equal(r.n, 389);
  assert(r.st.info.startsWith("1 order couldn't"));
  assert.equal(r.done.length, 12);
  const hole = [...Array(13)].map((_, i) => YM(i)).find(m => !r.done.includes(m));
  console.log('   month left unfinished:', hole);
  assert.equal(r.pages, 40);
  mode = 'ok';
  await clear();
  const full = await scan(YM(12), YM(0));
  show('first 12 month scan', full);
  assert.equal(full.n, 390);
  assert.equal(full.done.length, 13);
  const fast = await scan(YM(12), YM(0));
  show('second 12 month scan', fast);
  assert.equal(snap(fast.orders), snap(full.orders));
  assert(fast.pages <= 15);
  const all = await scan(YM(12), YM(0), { all: true });
  show('read every month again', all);
  assert.equal(all.pages, full.pages);
  assert.equal(snap(all.orders), snap(full.orders));
  // refund on a recent month is seen; old settled month is reread when asked for alone
  const recent = orders.find(o => o.site === US && o.d.getMonth() === D(2, 1).getMonth());
  recent.extra = '<p>Your refund has been issued</p>';
  const old = orders.find(o => o.site === US && +o.d >= +D(8, 1) && +o.d < +D(7, 1));
  old.extra = '<p>Your refund has been issued</p>';
  r = await scan(YM(12), YM(0));
  assert(r.orders[recent.id].refundedAmount > 0);
  assert(!r.orders[old.id].refundedAmount);
  r = await scan(YM(8), YM(8));
  show('one old month by itself', r);
  assert(r.orders[old.id].refundedAmount > 0);
  // A month further down the list is found without looking at more pages than needed.
  // At most the first page, two to find it, the five its 30 orders can touch, and the balance page.
  for (const m of [1, 2, 3]) {
    if (YM(m).slice(0, 4) !== YM(0).slice(0, 4)) break;
    const mine = await scan(YM(m), YM(m));
    show(`${m} month${m > 1 ? 's' : ''} back, later months already read`, mine);
    assert.equal(snap(mine.orders), snap(r.orders));
    assert(mine.pages <= 9, `${mine.pages} pages`);
  }
  // marks from an older version are not trusted
  await sw.evaluate(async () => {
    const { completedMonths: c } = await chrome.storage.local.get('completedMonths');
    for (const v of Object.values(c)) delete v.full;
    await chrome.storage.local.set({ completedMonths: c });
  });
  r = await scan(YM(12), YM(0));
  show('marks saved by the old version', r);
  assert.equal(r.pages, full.pages);
  // return pending in an old month: Aug = 4 months ago
  const pend = orders.find(o => o.site === US && +o.d >= +D(4, 1) && +o.d < +D(3, 1));
  pend.extra = '<p>Return started</p>';
  await scan(YM(4), YM(4));
  r = await scan(YM(12), YM(0));
  show('open return 4 months back', r);
  assert(r.pages > fast.pages);
  pend.extra = '<p>Your refund has been issued</p>';
  r = await scan(YM(12), YM(0));
  assert(r.orders[pend.id].refundedAmount > 0);
  // other site does not reuse marks
  r = await scan(YM(12), YM(0), {}, CA);
  show('amazon.ca, first time', r);
  assert.equal(Object.values(r.orders).filter(o => o.origin.endsWith('.ca')).length, 13);
  // two at once, then tab closed half way
  hits = [];
  await sw.evaluate(
    ([a, b]) => {
      beginScan('https://www.amazon.com', a, b, { force: true });
      beginScan('https://www.amazon.com', a, b, { force: true });
    },
    [YM(0), YM(0)],
  );
  const max = await sw.evaluate(async () => {
    let m = 0;
    while (scanState || pendingScan) {
      m = Math.max(m, (await chrome.tabs.query({ url: 'https://www.amazon.com/your-orders/*' })).length);
      await new Promise(r => setTimeout(r, 100));
    }
    return m;
  });
  console.log('two scans at once: order tabs open at most', max);
  assert.equal(max, 1);
  await clear();
  hits = [];
  await sw.evaluate(([a, b]) => beginScan('https://www.amazon.com', a, b, { force: true }), [YM(0), YM(12)]);
  while (hits.length < 7) await S(100);
  await sw.evaluate(() => chrome.tabs.remove(scanState.tabId));
  await idle();
  let d = await get({ completedMonths: {}, orders: {} });
  console.log('tab closed: orders kept', Object.keys(d.orders).length, 'months done', Object.keys(d.completedMonths).length);
  assert(Object.keys(d.completedMonths).length <= 1);
  r = await scan(YM(12), YM(0));
  assert.equal(r.n, 390);
  show('scan after that', r);
  mode = 'late15';
  await clear();
  r = await scan(YM(2), YM(0));
  show('one page takes 14 s to load', r);
  assert.equal(r.n, 90);
  assert.equal(r.st.reloads, 0);
  console.log('  ', JSON.stringify(r.st));
  mode = 'hang1';
  await clear();
  r = await scan(YM(2), YM(0));
  show('one page hangs, reload works', r);
  assert.equal(r.n, 90);
  assert.equal(r.st.reloads, 1);
  mode = 'hang';
  await clear();
  r = await scan(YM(2), YM(0));
  show('one page always hangs', r);
  assert(r.st.info.includes('page 2 of your'));
  assert(r.st.needsAttention);
  mode = 'empty2025';
  await clear();
  r = await scan(YM(12), YM(0));
  show('a year with no orders', r);
  assert.equal(r.n, 30 * (now.getMonth() + 1)); // only this year's months are left
  console.log('ALL OK');
  await c.close();
  process.exit();
})().catch(e => {
  console.error('FAIL', e);
  process.exit(1);
});
