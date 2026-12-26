const https = require('https'),
  fs = require('fs'),
  assert = require('assert');
const { chromium, EXT, OUT, tls } = require('./setup');
const E = EXT,
  PORT = 8481;
const now = new Date(),
  D = (m, d) => new Date(now.getFullYear(), now.getMonth() - m, d);
const inr = n => {
    const [w, c] = n.toFixed(2).split('.');
    return '₹' + (w.length > 3 ? w.slice(0, -3).replace(/\B(?=(\d\d)+$)/g, ',') + ',' + w.slice(-3) : w) + '.' + c;
  },
  usd = s => n => s + n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const us = d => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
  gb = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const S = {
  'www.amazon.com': { m: usd('$'), d: us, name: 'Amazon.com', to: 'Ship to' },
  'www.amazon.co.uk': { m: usd('£'), d: gb, name: 'Amazon.co.uk', to: 'Dispatch to', tz: 'Europe/London', loc: 'en-GB' },
  'www.amazon.ca': { m: usd('$'), d: us, name: 'Amazon.ca', to: 'Ship to', tz: 'America/Vancouver', loc: 'fr-CA' },
  'www.amazon.com.au': { m: usd('$'), d: gb, name: 'Amazon.com.au', to: 'Deliver to', tz: 'Australia/Sydney', loc: 'en-AU' },
  'www.amazon.in': { m: inr, d: gb, name: 'Amazon.in', to: 'Dispatch to', tz: 'Asia/Kolkata', loc: 'hi-IN', k: 100 },
};
let hits = [],
  mode = 'ok';
const mk = s => {
  const k = s.k || 1;
  return [
    { id: '112-0000001-0000001', d: D(0, 2), t: 1234.5 * k, n: 'Big Lamp', a: 'B0LAMP0001' },
    {
      id: '112-0000002-0000002',
      d: D(0, 1),
      t: 9.99 * k,
      n: 'Glasses',
      a: 'B0GLASS001',
      x: '<p>Return complete</p><p>Your refund has been issued</p>',
    },
    {
      id: '112-0000003-0000003',
      d: D(0, 3),
      t: 22.55 * k,
      n: 'Heater',
      a: 'B0HEATER01',
      x: `<p>Refund issued: ${s.m(22.55 * k)}</p>`,
    },
    { id: '112-0000004-0000004', d: D(1, 19), t: 0, n: 'Anchors', a: 'B0ANCHOR01' },
    { id: '112-0000005-0000005', d: D(1, 20), t: 4.56 * k, n: 'Tea', a: 'B0TEATEA01' },
    { id: '112-0000006-0000006', d: D(0, 4), t: 10 * k, n: 'Tea', a: 'B0TEATEA01' },
    { id: '112-0000007-0000007', d: D(1, 28), t: 50 * k, n: 'Socks', a: 'B0SOCKS001' },
  ];
};
const ledger = s => [
  [D(0, 21), `Gift Card Balance added from Reload`, '112-9999999-0000001', '$100.00', '$108.45'],
  [D(0, 13), 'Gift Card added', null, '$50.00', '$59.99', 'Claim code: xxxx-xxxxxx-3SEC; Serial number: 1234567890123456'],
  [D(0, 12), `Refund from ${s.name} order`, null, '$9.99', '$9.99'],
  [D(1, 20), `Gift Card applied to ${s.name} order`, '112-0000005-0000005', '-$3.91', '$0.00'],
  [D(1, 19), `Gift Card applied to ${s.name} order`, '112-0000004-0000004', '-$6.77', '$3.91'],
  [D(2, 5), `Refund from ${s.name} order`, null, '$10.68', '$10.68'],
  [D(14, 5), 'Gift Card added', null, '$1.00', '$1.00'],
];
const srv = https
  .createServer(tls(), (q, r) => {
    const h = q.headers.host,
      s = S[h],
      u = new URL(q.url, 'https://' + h);
    r.setHeader('content-type', 'text/html; charset=utf-8');
    if (!s) return r.end('x');
    hits.push(h.slice(11) + u.pathname);
    if (u.pathname === '/your-orders/orders') {
      const y = +u.searchParams.get('timeFilter').slice(5),
        st = +u.searchParams.get('startIndex'),
        l = mk(s)
          .filter(o => o.d.getFullYear() === y)
          .sort((a, b) => b.d - a.d),
        fr = mode === 'fr';
      return r.end(
        `<html lang="${fr ? 'fr-CA' : 'en'}"><select name="timeFilter"></select><span>${l.length} ${fr ? 'commandes effectuées' : 'orders placed'}</span>` +
          l
            .slice(st, st + 10)
            .map(
              o =>
                `<div class="order-card"><ul><li class="order-header__header-list-item"><div class="a-row">${fr ? 'Commande effectuée le' : 'Order placed'}</div><div class="a-row">${fr ? '21 décembre 2026' : s.d(o.d)}</div></li><li class="order-header__header-list-item"><div class="a-row">Total</div><div class="a-row">${s.m(o.t)}</div></li></ul><div>${s.to} Asha Rao</div><div class="yohtmlc-order-id"><span dir="ltr">${o.id}</span></div><div class="yohtmlc-product-title"><a href="/x/dp/${o.a}">${o.n}</a></div>${o.x || ''}</div>`,
            )
            .join(''),
      );
    }
    if (u.pathname === '/gc/balance') {
      if (mode === 'gcsign') {
        r.writeHead(302, { location: '/ap/signin?x' });
        return r.end();
      }
      const pg = +(u.searchParams.get('next') || 0),
        L = ledger(s),
        rows = L.slice(pg * 4, pg * 4 + 4);
      return r.end(
        `<table id="gc-balance-ledger-table"><tbody><tr><th>Date</th><th>Description</th><th>Amount</th><th>Closing balance</th></tr>${rows.map(x => `<tr><td>${s.d(x[0])}</td><td><span>${x[1]}</span><br>${x[2] ? `<a href="/gp/x?orderID=${x[2]}"><span>${x[2]}</span></a>` : x[5] ? `<span>${x[5]}</span>` : ''}</td><td>${x[3].replace('$', s.m(1)[0])}</td><td>${x[4].replace('$', s.m(1)[0])}</td></tr>`).join('')}</tbody></table><nav id="gc-balance-ledger-pagination"><ul class="a-pagination"><li class="a-disabled">Prev</li><li class="a-last ${L[pg * 4 + 4] ? '' : 'a-disabled'}"><a href="/gc/balance?ref_=x&next=${pg + 1}">Next</a></li></ul></nav>`,
      );
    }
    if (u.pathname.includes('/dp/')) {
      const p = u.pathname.includes('B0CHEAP') ? (s.k ? 450 : 9) : s.k ? 124999 : 1249.99;
      return r.end(
        `<h1 id="productTitle">Test item</h1><div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">${s.k ? inr(p).replace('.00', '') : s.m(p)}</span></span></div><form action="/bought"><input id="buy-now-button" type="submit" value="Buy Now"></form>`,
      );
    }
    r.end('ok');
  })
  .listen(PORT);
(async () => {
  for (const [h, s] of Object.entries(S)) {
    const O = 'https://' + h,
      k = s.k || 1,
      prof = OUT + '/profile-in';
    fs.rmSync(prof, { recursive: true, force: true });
    const c = await chromium.launchPersistentContext(prof, {
      channel: 'chromium',
      headless: true,
      ignoreHTTPSErrors: true,
      locale: s.loc || 'en-US',
      timezoneId: undefined,
      env: { ...process.env, TZ: s.tz || 'America/New_York', LANGUAGE: (s.loc || 'en-US').replace('-', '_') },
      args: [
        `--disable-extensions-except=${E}`,
        `--load-extension=${E}`,
        `--lang=${s.loc || 'en-US'}`,
        `--host-resolver-rules=${Object.keys(S)
          .map(x => `MAP ${x} 127.0.0.1:${PORT}`)
          .join(',')}`,
        '--ignore-certificate-errors',
        '--no-proxy-server',
      ],
    });
    const sw = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'));
    const get = k => sw.evaluate(k => chrome.storage.local.get(k), k),
      wait = ms => new Promise(r => setTimeout(r, ms));
    const idle = async () => {
      const e = Date.now() + 60000;
      while (!(await sw.evaluate(() => scanState === null && pendingScan === null))) {
        if (Date.now() > e) throw Error('stuck ' + h);
        await wait(100);
      }
    };
    const ym = m => {
      const d = D(m, 1);
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    };
    const scan = async from => {
      hits = [];
      await sw.evaluate(([O, t, f]) => beginScan(O, t, f, { force: true }), [O, ym(0), from]);
      await idle();
    };
    mode = 'ok';
    await sw.evaluate(O => chrome.storage.local.set({ amazonOrigin: O, budget: 1000 }), O);
    await scan(ym(2));
    let d = await get(null);
    const o = d.orders,
      g = i => o[`112-000000${i}-000000${i}`];
    assert.equal(Object.keys(o).length, 7, h);
    assert.equal(g(1).amount, 1234.5 * k);
    assert.equal(g(1).date, ym(0) + '-02');
    assert.equal(g(7).date, ym(1) + '-28');
    assert.equal(g(1).shipTo, 'Asha Rao', h);
    assert.equal(g(3).refundedAmount, 22.55 * k);
    const gc = hits.filter(x => x.endsWith('/gc/balance')).length;
    if (h === 'www.amazon.in') {
      assert.equal(gc, 0);
      assert.equal(d.balance, undefined);
    } else {
      assert.equal(gc, 2);
      assert.equal(g(2).refundToBalance, 9.99, h);
      assert.equal(g(3).refundToBalance, undefined);
      assert.equal(g(4).paidFromBalance, 6.77);
      assert.equal(g(5).paidFromBalance, 3.91);
      assert(!/3SEC|1234567890123456|laim/.test(JSON.stringify(d)));
      await scan(ym(2));
      assert.equal(hits.filter(x => x.endsWith('/gc/balance')).length, 1, 'second read stops early');
      d = await get(null);
      assert.equal(d.orders['112-0000002-0000002'].refundToBalance, 9.99);
      assert.equal(d.balance[O].entries.length, 7);
      mode = 'gcsign';
      await scan(ym(0));
      d = await get(null);
      assert(d.scanStatus.info.includes('gift card balance page') && !d.scanStatus.needsAttention);
      assert.equal(d.orders['112-0000002-0000002'].refundToBalance, 9.99);
      mode = 'ok';
    }
    const p = await c.newPage(),
      errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.setViewportSize({ width: 420, height: 760 });
    await p.goto(`chrome-extension://${sw.url().split('/')[2]}/popup.html`);
    await idle();
    await wait(400);
    const head = await p.textContent('#orders-headline');
    if (h === 'www.amazon.com' || h === 'www.amazon.in') await p.screenshot({ path: OUT + `/intl-${h.slice(11)}.png` });
    const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await p.click('[data-tab=prices]');
    await wait(300);
    const pr = (await p.innerText('#prices-list')).replace(/\n+/g, ' | ');
    await p.click('#settings-btn');
    await wait(200);
    const min = await p.inputValue('#set-pause-min'),
      sym = await p.textContent('#set-symbol');
    const a = await c.newPage();
    a.on('pageerror', e => errs.push(e.message));
    await a.goto(O + '/x/dp/B0CHEAP001');
    await a.waitForSelector('.strip');
    const strip = (await a.innerText('.strip')).replace(/\n/g, ' | ');
    await a.click('#buy-now-button');
    await a.waitForURL('**/bought*');
    await a.goto(O + '/x/dp/B0DEAR0001');
    await a.waitForSelector('.strip');
    await a.click('#buy-now-button');
    await a.waitForSelector('.dlg');
    const dlg = (await a.innerText('.effect')).trim();
    mode = 'fr';
    let fr = '';
    if (h === 'www.amazon.ca') {
      await scan(ym(0));
      fr = (await get('scanStatus')).scanStatus.info;
    }
    console.log(
      `${h}  [${await sw.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone + ' ' + navigator.language)}]\n   ${head}\n   strip: ${strip}\n   pause at ${sym}${min}: ${dlg}\n   prices: ${pr.slice(0, 150)}\n   ${fr} overflow ${over} errors ${errs.length ? errs : 'none'}`,
    );
    assert(over <= 0 && !errs.length);
    await c.close();
  }
  console.log('ALL OK');
  process.exit();
})().catch(e => {
  console.error('FAIL', e);
  process.exit(1);
});
