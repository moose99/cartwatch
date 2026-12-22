// Run with: node --test tests/lib.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const L = require('../lib.js');

const order = (date, amount, extra = {}) => ({ id: `${date}-${amount}`, date, amount, refundedAmount: 0, ...extra });

test('order dates do not shift in any time zone', () => {
  for (const TZ of ['America/New_York', 'Europe/London', 'Australia/Sydney', 'Asia/Kolkata']) {
    const out = execFileSync(process.execPath, ['-e',
      `const L=require(${JSON.stringify(require.resolve('../lib.js'))});console.log(L.parseOrderDate('December 1, 2026'),L.parseOrderDate('1 July 2026'))`],
      { env: { ...process.env, TZ } }).toString().trim();
    assert.equal(out, '2026-12-01 2026-07-01', TZ);
  }
  assert.equal(L.parseOrderDate('soon'), null);
});

test('amounts with and without decimals', () => {
  assert.equal(L.parseAmount('₹1,499'), 1499);
  assert.equal(L.parseAmount('$1,234.56'), 1234.56);
  assert.equal(L.parseAmount('Free'), null);
});

test('refunds are read in every supported currency', () => {
  assert.equal(L.sumRefunds('Refund total: $5.25'), 5.25);
  assert.equal(L.sumRefunds('Item refund £12.00'), 12);
  assert.equal(L.sumRefunds('Refunded ₹1,499'), 1499);
  assert.equal(L.sumRefunds('Total $30.00'), 0);
});

test('budget summary counts this month net of refunds, and today as a day left', () => {
  const s = L.budgetSummary({ a: order('2026-12-02', 100, { refundedAmount: 40 }), b: order('2026-11-30', 500) }, 200, new Date(2026, 11, 22));
  assert.deepEqual([s.spent, s.remaining, s.pct, s.daysLeft], [60, 140, 30, 10]);
});

test('a recent month is read again, an old one is not', () => {
  const now = new Date(2026, 11, 22).getTime();
  assert.equal(L.monthIsFresh('2026-12', now - 60e3, now), true);
  assert.equal(L.monthIsFresh('2026-12', now - 13 * 3600e3, now), false);
  assert.equal(L.monthIsFresh('2026-03', new Date(2026, 9, 1).getTime(), now), true);
  assert.equal(L.monthIsFresh('2026-03', undefined, now), false);
});

test('refresh reaches back to the oldest open return, up to four months', () => {
  const now = new Date(2026, 11, 22);
  assert.equal(L.refreshStartMonth({}, now), '2026-12');
  assert.equal(L.refreshStartMonth({ a: order('2026-10-05', 20, { returnStarted: true }) }, now), '2026-10');
  assert.equal(L.refreshStartMonth({ a: order('2026-02-05', 20, { returnStarted: true }) }, now), '2026-12');
});

test('returns split into waiting and refunded', () => {
  const s = L.returnsSummary({
    a: order('2026-12-01', 30, { returnStarted: true }),
    b: order('2026-12-02', 50, { refundedAmount: 10 }),
    c: order('2026-12-03', 70, { cancelled: true, refundedAmount: 70 }),
  });
  assert.deepEqual([s.pending.length, s.pendingTotal, s.refunded.length, s.refundedTotal], [1, 30, 1, 10]);
});

test('product ids come from product links only', () => {
  assert.equal(L.asinFromUrl('https://www.amazon.com/Some-Thing/dp/B0ABCDEF12/ref=x'), 'B0ABCDEF12');
  assert.equal(L.asinFromUrl('/gp/product/B0ABCDEF12?psc=1'), 'B0ABCDEF12');
  assert.equal(L.asinFromUrl('https://www.amazon.com/gp/cart/view.html'), null);
});

test('repeat purchases show price changes and flag likely quantity changes', () => {
  const buy = (date, amount, name, asin) => order(date, amount, { productNames: [name], asins: asin ? [asin] : [] });
  const items = L.repeatItems([
    buy('2026-01-05', 20, 'Dog food'), buy('2026-06-05', 25, 'Dog  Food', 'B000000001'),
    buy('2026-02-01', 10, 'Soap', 'B000000002'), buy('2026-05-01', 20, 'Soap', 'B000000002'),
    buy('2026-03-01', 99, 'One-off', 'B000000003'),
  ]);
  assert.equal(items.length, 2);
  assert.equal(items[0].asin, 'B000000001');
  assert.equal(items[0].changePct, 25);
  assert.equal(items[1].quantityChanged, true);
});

test('product page price is read from the main price block', () => {
  const html = '<span class="a-offscreen">$99.99</span><div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">$1,024.50</span></span></div>';
  assert.equal(L.parsePriceFromHtml(html), 1024.5);
  assert.equal(L.parsePriceFromHtml('<title>Robot Check</title>'), null);
});

test('when to pause', () => {
  const settings = L.DEFAULT_SETTINGS, summary = { budget: 400, remaining: 15 };
  const pause = o => L.shouldPause({ settings, summary: null, ...o });
  assert.equal(pause({ price: 10 }), false);
  assert.equal(pause({ price: 25 }), true);
  assert.equal(pause({ price: null }), true);
  assert.equal(pause({ price: 20, summary }), true);
  assert.equal(pause({ price: 500, hold: { status: 'due' } }), false);
  assert.equal(pause({ price: 5, hold: { status: 'waiting' } }), true);
  assert.equal(pause({ price: 500, settings: { ...settings, pause: false } }), false);
});

test('holds, totals and the calendar link', () => {
  const at = new Date(2026, 11, 22, 18).getTime();
  const h = L.makeHold({ asin: 'B0ABCDEF12', title: 'Lamp & shade', price: 45.99, symbol: '$', origin: 'https://www.amazon.com', days: 14 }, at);
  const u = new URL(L.calendarUrl(h));
  assert.equal(u.searchParams.get('dates'), '20270105T090000/20270105T091500');
  assert.match(u.searchParams.get('text'), /Lamp & shade/);
  assert.equal(L.activeHold([h], 'B0ABCDEF12'), h);
  assert.deepEqual(L.holdsSummary([{ ...h, status: 'skipped' }]).skippedTotals, { $: 45.99 });
});

test('export escapes commas, quotes and formulas, and keeps to the range', () => {
  const rows = L.exportRows([
    order('2026-01-02', 10, { id: '111-1', productNames: ['=HYPERLINK("x")', 'Tea, green'] }),
    order('2025-12-31', 99),
  ], '2026-01', '2026-12');
  assert.equal(rows.length, 1);
  assert.match(L.toCsv(rows), /"'=HYPERLINK\(""x""\); Tea, green"/);
  assert.equal(L.toTsv(rows).split('\n')[1].split('\t').length, 9);
});
