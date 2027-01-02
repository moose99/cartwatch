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

test('a month is skipped only when nothing in it can have changed', () => {
  const now = new Date(2026, 11, 22, 12).getTime(), hour = 3600e3;
  assert.equal(L.monthIsFresh('2026-12', { at: now - hour, total: 50 }, 50, now), true);
  assert.equal(L.monthIsFresh('2026-12', { at: now - hour, total: 50 }, 51, now), false, 'new order');
  assert.equal(L.monthIsFresh('2026-12', { at: now - 13 * hour, total: 50 }, 50, now), false, 'refund possible');
  assert.equal(L.monthIsFresh('2026-03', { at: new Date(2026, 9, 1).getTime(), total: 30, full: true }, 50, now), true, 'old month');
  assert.equal(L.monthIsFresh('2026-03', { at: new Date(2026, 9, 1).getTime(), total: 30 }, 50, now), false, 'read before every order was checked');
  assert.equal(L.monthIsFresh('2026-03', undefined, 50, now), false);
});

test('an export month counts as complete only if read after it ended', () => {
  const now = new Date(2027, 0, 10).getTime();
  assert.equal(L.monthIsCovered('2026-12', { at: new Date(2026, 11, 5).getTime() }, now), false);
  assert.equal(L.monthIsCovered('2026-12', { at: new Date(2027, 0, 2).getTime() }, now), true);
  assert.equal(L.monthIsCovered('2027-01', { at: now - 3600e3 }, now), true);
  assert.equal(L.monthIsCovered('2027-01', { at: now - 48 * 3600e3 }, now), false);
});

test('an order read with and without its number counts once', () => {
  const o = { date: '2026-12-06', amount: 17.96, productNames: ['Acme Game Card'], origin: 'https://www.amazon.com' };
  const keep = list => Object.keys(L.withoutDoubles(Object.fromEntries(list.map((x, i) => [i, x]))));
  assert.deepEqual(keep([o, { ...o, id: '1' }]), ['1']);
  assert.deepEqual(keep([{ ...o, id: '1' }, { ...o, id: '2' }]), ['0', '1']); // two real orders
  assert.deepEqual(keep([o, { ...o, id: '1', amount: 18 }]), ['0', '1']);
  assert.deepEqual(keep([o, { ...o, id: '1', productNames: ['Acme Tea'] }]), ['0', '1']);
  assert.deepEqual(keep([o]), ['0']);
});

test('orders are kept apart by Amazon site', () => {
  const orders = { a: { origin: 'https://www.amazon.com' }, b: { origin: 'https://www.amazon.co.uk' }, c: {} };
  assert.deepEqual(Object.keys(L.ordersForSite(orders, 'https://www.amazon.co.uk')), ['b', 'c']);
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
  const list = '<span class="a-price a-text-price" data-a-strike="true"><span class="a-offscreen">$49.99</span></span>';
  const live = '<span class="a-price priceToPay"><span class="a-offscreen">$35.00</span></span>';
  const split = '<span class="a-price priceToPay"><span class="a-offscreen"> </span><span><span class="a-price-symbol">$</span><span class="a-price-whole">1,035<span class="a-price-decimal">.</span></span><span class="a-price-fraction">49</span></span></span>';
  const block = inner => `<div id="corePriceDisplay_desktop_feature_div">${inner}</div>`;
  assert.equal(L.parsePriceFromHtml(block(list + live)), 35, 'list price first');
  assert.equal(L.parsePriceFromHtml(block(split + list)), 1035.49, 'price drawn in pieces');
  assert.equal(L.parsePriceFromHtml(block(list)), null, 'only a list price');
});

test('price is read correctly from real Amazon markup with a list price', () => {
  // Trimmed from a product page saved in December 2026: $262.40, list price $275.00.
  // The live price's own label is blank there, so the crossed-out one used to be read.
  const html = `<div id="corePriceDisplay_desktop_feature_div" class="celwidget">
    <span class="aok-offscreen"> $262.40 with 5 percent savings </span>
    <span aria-hidden="true" class="a-size-large a-color-price savingsPercentage">-5%</span>
    <span class="a-price aok-align-center reinventPricePriceToPayMargin priceToPay apex-pricetopay-value" data-a-size="xl" data-a-color="base"><span class="a-offscreen"> </span><span aria-hidden="true"><span class="a-price-symbol">$</span><span class="a-price-whole">262<span class="a-price-decimal">.</span></span><span class="a-price-fraction">40</span></span></span>
    <span class="a-size-small aok-offscreen">List Price: $275.00</span>
    <span class="a-price a-text-price apex-basisprice-value" data-a-size="s" data-a-strike="true" data-a-color="secondary"><span class="a-offscreen">$275.00</span><span aria-hidden="true">$275.00</span></span></div>`;
  assert.equal(L.parsePriceFromHtml(html), 262.4);
});

test('long product names are shortened at a sensible point', () => {
  const short = L.shortTitle;
  assert.equal(short('Acme Lamp'), 'Acme Lamp');
  assert.equal(short('Acme Whey Protein Bars, Cookies & Cream, 2.8 oz bars (Pack of 12), 20g of protein'), 'Acme Whey Protein Bars, Cookies & Cream');
  assert.equal(short('ACME Blueberry Bars Flavored with 20g Protein, Bars, 2.12 oz, 12 Count'), 'ACME Blueberry Bars Flavored with 20g Protein');
  assert.equal(short('Acme Brand - Presto Ultra-Strong Premium Paper Towels, 12 Rolls'), 'Acme Brand - Presto Ultra-Strong Premium Paper...');
  assert.equal(short('Acme Stainless Steel Water Bottle That Comes with the Lid You Want'), 'Acme Stainless Steel Water Bottle That Comes...');
  assert(short('x'.repeat(200)).length <= 51);
  assert.equal(short(null), '');
});

test('when to pause', () => {
  const settings = L.DEFAULT_SETTINGS;
  const left = (remaining, budget = 100) => ({ budget, remaining });
  const pause = o => L.shouldPause({ settings, summary: left(-5), ...o });
  assert.equal(pause({ price: 10 }), false);
  assert.equal(pause({ price: 15 }), true);
  assert.equal(pause({ price: null }), true);
  assert.equal(pause({ price: 14.99 }), false); // small purchases never pause, even over budget
  assert.equal(pause({ price: 500, settings: { ...settings, pause: false } }), false);
  // Only when it would leave a quarter of the budget or less.
  assert.equal(pause({ price: 20, summary: left(100) }), false);
  assert.equal(pause({ price: 20, summary: left(45.01) }), false);
  assert.equal(pause({ price: 20, summary: left(45) }), true);
  assert.equal(pause({ price: 33.1, summary: left(100 - 41.9) }), true); // exactly 25 left, despite rounding
  assert.equal(pause({ price: 120, summary: left(100) }), true);
  assert.equal(pause({ price: null, summary: left(60) }), false);
  assert.equal(pause({ price: null, summary: left(25) }), true);
  // The level can be changed.
  const at = (pauseAt, price, remaining) => pause({ price, summary: left(remaining), settings: { ...settings, pauseAt } });
  assert.deepEqual([at(50, 20, 70.01), at(50, 20, 70)], [false, true]);
  assert.deepEqual([at(100, 20, 20.01), at(100, 20, 20)], [false, true]);
  assert.deepEqual([at(0, 20, 100), at(0, 20, 150), at(0, 14.99, 100), at(0, null, 100)], [true, true, false, true]);
  // Without a budget, nothing pauses.
  assert.equal(pause({ price: 500, summary: null }), false);
  assert.equal(pause({ price: null, summary: null }), false);
});

test('holds, totals and the calendar link', () => {
  const at = new Date(2026, 11, 22, 18).getTime();
  const h = L.makeHold({ asin: 'B0ABCDEF12', title: 'Lamp & shade', price: 45.99, symbol: '$', origin: 'https://www.amazon.com', days: 14 }, at);
  const u = new URL(L.calendarUrl(h));
  assert.equal(u.searchParams.get('dates'), '20270105T090000/20270105T091500');
  assert.match(u.searchParams.get('text'), /Lamp & shade/);
  assert.equal(L.activeHold([h], 'B0ABCDEF12'), h);
  const skip = { ...h, status: 'skipped' };
  assert.deepEqual(L.holdsSummary([skip, skip, skip]).skippedTotals, { $: 45.99 });
  assert.equal(L.holdsSummary([skip, skip]).skippedCount, 1);
  const bought = date => L.heldAsinsOrdered([h], [{ date, asins: ['B0ABCDEF12'] }], 'https://www.amazon.com');
  assert.deepEqual(bought('2026-12-24'), ['B0ABCDEF12']);
  assert.deepEqual(bought('2026-12-22'), []);
  assert.equal(L.markBought([h], 'https://www.amazon.com', ['B0ABCDEF12'])[0].status, 'bought');
});

test('an item saved without a reminder comes last', () => {
  const make = (asin, days, at) => L.makeHold({ asin, title: asin, price: 5, symbol: '$', origin: 'https://www.amazon.com', days }, at);
  const none = make('none', null, 1000), newer = make('newer', null, 2000);
  assert.deepEqual([none.dueAt, none.status], [null, 'waiting']);
  assert.deepEqual(L.holdsSummary([none, make('late', 30, 1000), newer, make('soon', 2, 1000)]).waiting.map(h => h.asin), ['soon', 'late', 'newer', 'none']);
});

test('export escapes commas, quotes and formulas, and keeps to the range', () => {
  const ctx = { origin: 'https://www.amazon.com', subs: {} };
  const t = L.exportTable([
    order('2026-01-02', 10, { id: '111-1', productNames: ['=HYPERLINK("x")', 'Tea, green'], shipTo: 'Pat' }),
    order('2025-12-31', 99),
  ], '2026-01', '2026-12', ctx);
  assert.equal(t.rows.length, 1);
  assert.equal(t.net, 10);
  assert.match(L.toCsv(t), /"'=HYPERLINK\(""x""\); Tea, green"/);
  assert.equal(L.toTsv(t).split('\n')[1].split('\t').length, t.header.length);
  assert.ok(t.header.includes('Recipient'));
  assert.ok(!t.header.includes('Payment method'), 'empty optional columns are left out');
});

test('categories are guessed from names', () => {
  const cases = {
    'Acme Satin Lipstick, Rose': 'Beauty & personal care',
    'Acme Popcorn Oil, Butter Flavor': 'Groceries',
    'Hanging Shower Organizer': 'Home',
    'Acme Magnetic Hooks, 2 Pack, for Hanging Coats and Hats': 'Home',
    'Acme Shoe Rack, 3 Tier': 'Home',
    'Acme Bow Kitten Heels': 'Clothing & shoes',
    'Acme Winter Coat with Hood': 'Clothing & shoes',
    'Vitamin Gummies, 90 Count': 'Health',
    'Acme Stone Sealer 511': 'Tools & home improvement',
    'Calming Chews for Dogs': 'Pets',
    'Water, Sparkling, 12 Fl Oz': 'Groceries',
    'Wide Bike Seat Cover': 'Sports & fitness',
    'Face Sunscreen SPF 40': 'Beauty & personal care',
    'Replacement Filter for Air-Purifier': 'Home',
    'Sweet Almond Oil, 16 Fl Oz': 'Beauty & personal care',
    'Yoga Cotton Fleece Lined Sweatpants': 'Clothing & shoes',
    'Dishwasher Pods, 60 Count': 'Household supplies',
    'Beauty Bar Soap with Shea Butter': 'Beauty & personal care',
    'Flower Bouquet, Mixed': 'Flowers & gifts',
    'Acme Laptop 14 inch': 'Electronics',
    'Acme Smartwatch': 'Electronics',
    "Acme Men's Wrist Watch": 'Clothing & shoes',
    'Scarlet Carpet Zqx': 'Other',
  };
  for (const [name, want] of Object.entries(cases)) assert.equal(L.categorize(name), want, name);
});

test('cart total comes from the subtotal text, only when it has cents', () => {
  assert.equal(L.cartTotalFromText('Subtotal (3 items): $1,045.99$1,04599 Proceed to checkout'), 1045.99);
  assert.equal(L.cartTotalFromText('Cart Subtotal: $9999'), null);
  assert.equal(L.cartTotalFromText('Now Whey $99.99'), null);
});

test('frequent items can be searched, sorted and limited to Subscribe & Save', () => {
  const buy = (date, amount, name, asin, extra) => order(date, amount, { productNames: [name], asins: [asin], ...extra });
  const orders = [
    buy('2026-01-05', 20, 'Zesty Dog Food', 'B000000001'), buy('2026-06-05', 30, 'Zesty Dog Food', 'B000000001', { subscribeSave: true }),
    buy('2026-01-05', 10, 'apple Tea bags', 'B000000002'), buy('2026-06-05', 11, 'apple Tea bags', 'B000000002'),
  ];
  const names = (opts, subs) => L.filterItems(L.repeatItems(orders, subs), opts).map(i => i.asin.slice(-1)).join('');
  assert.equal(names({}), '12');
  assert.equal(names({ sort: 'name' }), '21');
  assert.equal(names({ query: 'food zes' }), '1');
  assert.equal(names({ subsOnly: true }), '1');
  assert.equal(names({ subsOnly: true }, { B000000001: false, B000000002: true }), '2');
});

test('unlikely price jumps are set aside, and gift cards are left out', () => {
  const item = (name, changePct) => ({ name, changePct });
  const { regular, setAside } = L.splitUnlikely([
    item('Sparkling water', 131), item('Gift bags', 3157), item('Air filter', 675), item('Gift card reload', 0), item('Soap', -80),
  ]);
  assert.deepEqual(regular.map(i => i.name), ['Sparkling water']);
  assert.deepEqual(setAside.map(i => i.name), ['Gift bags', 'Air filter', 'Soap']);
  assert(L.isReload('$10 Acme Gift Card [Digital Code]') && !L.isReload('Acme Gift Card Holder, 10 Pack'));
});

test('price direction follows most items', () => {
  const pair = (a, b) => L.repeatItems(Object.fromEntries([[a, '2026-01-05'], [b, '2026-06-05']].map(([amount, date], n) =>
    [n, { id: String(n), date, amount, productNames: ['Acme Tea'] }])))[0];
  assert.equal(L.priceMoved(pair(5.19, 5.19)), false);
  assert.equal(L.priceMoved(pair(6.53, 6.52)), false);
  assert.equal(L.priceMoved(pair(1, 1.05)), false);   // 5%, but only five cents
  assert.equal(L.priceMoved(pair(300, 303)), false);  // $3, but only 1%
  assert.equal(L.priceMoved(pair(10, 9)), true);
  assert.deepEqual(pair(10, 9).buys, [{ date: '2026-01-05', amount: 10 }, { date: '2026-06-05', amount: 9 }]);
  assert.equal(pair(3.87, 8).quantityChanged, true);  // two of them, a little dearer
  assert.equal(pair(12.76, 21.84).quantityChanged, false);
});

test('decision dates read naturally', () => {
  const now = new Date(2026, 11, 22, 21).getTime(), at = d => new Date(2026, 11, 22 + d, 9).getTime();
  assert.deepEqual([0, 1, 2, 7, 14, 30, 10].map(d => L.untilText(at(d), now)),
    ['today', 'tomorrow', 'in 2 days', 'in 1 week', 'in 2 weeks', 'in 1 month', 'in 10 days']);
});

test('budget bar parts', () => {
  const kinds = (...a) => L.budgetParts(...a).map(p => `${p.kind} ${Math.round(p.value)} ${Math.round(p.pct)}`);
  assert.deepEqual(kinds(400, 1000), ['within 400 40']);
  assert.deepEqual(kinds(1926.64, 1000), ['within 1000 52', 'over 927 48']);
  assert.deepEqual(kinds(1926.64, 1000, 262.4), ['within 1000 46', 'over 927 42', 'buy 262 12']);
  assert.deepEqual(kinds(400, 1000, 100), ['within 400 40', 'buy 100 10']);
  assert.deepEqual(kinds(900, 1000, 300), ['within 900 75', 'buy 100 8', 'buyOver 200 17']);
});

test('mittens and mailers have a category', () => {
  assert.equal(L.categorize('Acme Knit Mittens'), 'Clothing & shoes');
  assert.equal(L.categorize('Kraft Bubble Mailers, 25 Pack'), 'Office & school');
});

test('finished months are skipped, but only from the old end of a scan', () => {
  const O = 'https://www.amazon.com', at = (y, m, d) => new Date(y, m - 1, d).getTime();
  const done = (from, to, entry) => { const c = {}; for (let m = from; m <= to; m = L.offsetMonth(m, 1)) c[L.monthKey(O, m)] = entry; return c; };
  const skip = (c, orders = {}, start = '2025-12', target = '2026-12') => L.skipSettled(start, target, c, orders, O);
  const full = { at: at(2026, 12, 23), total: 9, full: true };
  assert.equal(skip(done('2025-12', '2026-12', full)), '2026-09');                      // Aug ended 114 days ago, Sep only 83
  assert.equal(skip(done('2025-12', '2026-12', { ...full, full: undefined })), '2025-12'); // saved by an older version
  assert.equal(skip({}), '2025-12');
  const hole = done('2025-12', '2026-12', full); delete hole[L.monthKey(O, '2026-02')];
  assert.equal(skip(hole), '2026-02');
  assert.equal(skip(done('2025-12', '2026-12', full), {}, '2026-03', '2026-03'), '2026-03'); // a month asked for by itself
  const open = { a: { date: '2026-08-05', amount: 20, returnStarted: true }, b: { date: '2026-01-05', amount: 20, returnStarted: true } };
  assert.equal(skip(done('2025-12', '2026-12', full), open), '2026-08');                // January's return is too old to wait for
  assert.equal(L.skipSettled('2025-12', '2026-12', done('2025-12', '2026-12', full), {}, 'https://www.amazon.ca'), '2025-12');
});

test('months that may be missing an unreadable order', () => {
  const un = cards => { const r = L.unreadMonths(cards, '2026-03', '2026-08'); return [[...r.months].join(), r.count]; };
  assert.deepEqual(un(['2026-08', '2026-05', '2026-02']), ['', 0]);
  assert.deepEqual(un(['2026-08', null, null, '2026-08', '2026-02']), ['2026-08', 2]);
  assert.deepEqual(un(['2026-07', null, '2026-05']), ['2026-05,2026-06,2026-07', 1]);
  assert.deepEqual(un([null, '2026-07']), ['2026-07,2026-08', 1]);
  assert.deepEqual(un(['2026-04', null]), ['2026-03,2026-04', 1]);
  assert.deepEqual(un(['2026-10', null, '2026-09']), ['', 0]); // newer than the range
  assert.deepEqual(un(['2026-02', null]), ['', 0]);            // older than the range
});

test('scan progress counts months and never goes backward', () => {
  const now = new Date(2026, 11, 23, 12).getTime();
  const at = (partStart, partTarget, oldest) => { const p = L.scanProgress({ start: '2025-12', target: '2026-12', partStart, partTarget, oldest }, now); return [p.month, p.of, Math.round(p.pct)]; };
  const steps = [at('2025-12', '2025-12', null), at('2025-12', '2025-12', '2025-12-16'), at('2025-12', '2025-12', '2025-11-30'),
    at('2026-01', '2026-12', null), at('2026-01', '2026-12', '2026-12-20'), at('2026-01', '2026-12', '2026-06-15'), at('2026-01', '2026-12', '2026-01-01'), at('2026-01', '2026-12', '2025-12-30')];
  assert.deepEqual(steps[0], [1, 13, 0]);
  assert.deepEqual(steps[3], [2, 13, 8]);
  assert.deepEqual(steps[5], [8, 13, 57]);
  assert.deepEqual(steps.at(-1), [13, 13, 100]);
  for (let i = 1; i < steps.length; i++) assert(steps[i][0] >= steps[i - 1][0] && steps[i][2] >= steps[i - 1][2]);
  const one = L.scanProgress({ start: '2026-12', target: '2026-12', partStart: '2026-12', partTarget: '2026-12', oldest: '2026-12-12' }, now);
  assert.deepEqual([one.month, one.of, Math.round(one.pct)], [1, 1, 51]);
});

test('orders covered by a balance or points are named, not mistaken for free or unread ones', () => {
  assert.equal(L.isFreeOfCharge({ amount: 0 }), true);
  assert.equal(L.isFreeOfCharge({ amount: 0, cancelled: true }), false);
  assert.equal(L.isFreeOfCharge({ amount: 0, totalMissing: true }), false);
  assert.equal(L.isFreeOfCharge({ amount: 5 }), false);
});

test('money and settings follow each Amazon site', () => {
  assert.equal(L.fmtMoney('₹', 1234567.5), '₹12,34,567.50');
  assert.equal(L.fmtMoney('₹', 999), '₹999.00');
  assert.equal(L.fmtWhole('₹', 100000), '₹1,00,000');
  assert.equal(L.fmtMoney('£', 1234567.5), '£1,234,567.50');
  assert.equal(L.parseAmount('₹1,23,456.00'), 123456);
  assert.equal(L.parseAmount('CDN$ 1,234.50'), 1234.5);
  assert.equal(L.sumRefunds('Refund issued: CDN$ 12.50'), 12.5);
  assert.equal(L.cartTotalFromText('Subtotal (3 items): ₹1,24,999.00'), 124999);
  assert.equal(L.cartTotalFromText('Subtotal (3 items): ₹1,299'), 1299);
  for (const d of ['21 December 2026', 'December 21, 2026', '21 Dec 2026', '21 Dec. 2026', 'Mon, 21 Dec 2026']) assert.equal(L.parseOrderDate(d), '2026-12-21', d);
  assert.equal(L.parseOrderDate('9 Sept 2026'), '2026-09-09');
  // About $15 US everywhere, in round numbers.
  assert.deepEqual(Object.values(L.ORIGINS).map(o => [o.label, o.pauseMin]), [['USD', 15], ['GBP', 10], ['CAD', 20], ['AUD', 20], ['INR', 1500]]);
  assert.equal(L.settingsFor('https://www.amazon.in', {}).pauseMin, 1500);
  assert.equal(L.settingsFor('https://www.amazon.in', { pauseMin: 500 }).pauseMin, 500);
  assert.equal(L.settingsFor('https://www.amazon.com', undefined).pauseMin, 15);
  assert.equal(L.settingsFor('https://www.amazon.com', { pauseMin: 25 }).pauseMin, 25); // a saved limit is kept
});

test('refunds to the Amazon balance are matched to orders and still count as spending', () => {
  assert.equal(L.balanceKind('Refund from Amazon.com order', '$9.99'), 'refund');
  assert.equal(L.balanceKind('Gift Card applied to Amazon.com order', '-$6.77'), 'used');
  assert.equal(L.balanceKind('Gift Card Balance added from Reload', '$100.00'), 'reload');
  assert.equal(L.balanceKind('Gift Card added', '$50.00'), 'added');
  const O = 'https://www.amazon.com', e = (date, kind, amount, orderId = null) => ({ date, kind, amount, closing: 0, orderId });
  const o = (id, date, amount, x = {}) => ({ [id]: { id, date, amount, refundedAmount: 0, origin: O, ...x } });
  const orders = {
    ...o('card', '2026-12-06', 9.99, { refundedAmount: 9.99, refundComplete: true }),    // refunded to the balance
    ...o('later', '2026-12-14', 9.99, { refundedAmount: 9.99, refundComplete: true }),   // ordered after that refund
    ...o('tocard', '2026-12-03', 22.55, { refundedAmount: 22.55, refundComplete: true }),
    ...o('free', '2026-11-19', 0),
    ...o('freeback', '2026-11-20', 0, { refundComplete: true }),                         // paid from the balance, then returned
    ...o('twin', '2026-11-21', 15, { refundedAmount: 15, refundComplete: true }),        // same amount, refunded to the card
    ...o('mixed', '2026-11-22', 4.56, { refundedAmount: 4.56, refundComplete: true }),
  };
  const entries = [e('2026-12-12', 'refund', 9.99), e('2026-12-01', 'refund', 15), e('2026-12-02', 'refund', 8.47), e('2026-12-01', 'refund', 77),
    e('2026-11-19', 'used', 6.77, 'free'), e('2026-11-20', 'used', 15, 'freeback'), e('2026-11-22', 'used', 3.91, 'mixed'), e('2026-11-22', 'used', 5, 'elsewhere')];
  const m = L.matchBalance(orders, entries);
  assert.deepEqual(m.back, { card: 9.99, mixed: 4.56 });
  assert.deepEqual(m.paid, { free: 6.77, freeback: 15, mixed: 3.91 });
  assert.equal(m.unmatched, 1);
  const a = L.applyBalance({ ...orders, uk: { id: 'uk', date: '2026-12-01', amount: 9.99, refundedAmount: 9.99, origin: 'https://www.amazon.co.uk' } }, O, entries);
  assert.equal(L.netAmount(a.card), 9.99);
  assert.equal(L.netAmount(a.tocard), 0);
  assert.equal(L.netAmount(a.uk), 0);
  assert.equal(L.fullPrice(a.mixed), 8.47);
  assert.equal(L.applyBalance(a, O, []).card.refundToBalance, undefined);
});

test('balance lines read again replace the saved ones without repeats', () => {
  const e = (date, amount) => ({ date, kind: 'used', amount, closing: 0, orderId: null });
  const saved = [e('2026-12-10', 5), e('2026-12-01', 4), e('2026-12-01', 3), e('2026-11-01', 2)];
  assert.deepEqual(L.mergeBalance(saved, [e('2026-12-20', 9), e('2026-12-10', 6), e('2026-12-01', 4)]).map(x => x.amount), [9, 6, 4, 3, 2]);
  assert.deepEqual(L.mergeBalance(saved, []), saved);
});

test('buttons that buy right away are recognized by their text', () => {
  for (const t of ['Buy now', ' Buy\n Now ', 'Buy Now with 1-Click', 'Buy now, Acme Soap 96 Pack', 'Buy it now']) assert.equal(L.isBuyNowLabel(t), true, t);
  for (const t of ['', null, 'Add to cart', 'Buy Again', 'Buy now, pay later', 'Auto buy when price drops', 'How to buy now']) assert.equal(L.isBuyNowLabel(t), false, String(t));
  for (const t of ['Add to delivery', ' Add to\n Delivery ', 'Add to delivery, Acme Cat Food', 'Add to your next delivery', 'Add to delivery Thu, Dec 31']) assert.equal(L.isAddToDeliveryLabel(t), true, t);
  for (const t of ['', null, 'Add to cart', 'FREE delivery Thu, Dec 31', 'Added to delivery', 'Add delivery instructions', 'Add to delivery instructions', 'Arrives with upcoming delivery', 'Buy now', 'How to add to delivery']) assert.equal(L.isAddToDeliveryLabel(t), false, String(t));
});

test('entries on the returns page are read, with where the money went', () => {
  const now = new Date(2026, 11, 26), id = '112-0000001-0000001';
  const read = (status, detail, x = {}) => L.parseReturn({ status, detail, price: '$20.00', orderId: id, itemId: 'i1', name: 'Acme Lamp', url: 'https://www.amazon.com/x/dp/B0ACME0001', ...x }, now);
  const sums = r => [r.state, r.card, r.balance, r.other, r.date];
  assert.deepEqual(read('Refund issued', '$1,022.55 will be credited to your Visa by Dec 28'),
    { orderId: id, itemId: 'i1', asin: 'B0ACME0001', name: 'Acme Lamp', price: 20, state: 'refunded', card: 1022.55, balance: 0, other: 0, date: '2026-12-28' });
  assert.deepEqual(sums(read('Return complete', '$9.99 is credited to your Amazon Balance on Dec 12')), ['refunded', 0, 9.99, 0, '2026-12-12']);
  assert.deepEqual(sums(read('Return complete', '£5.00 is credited to your Visa on 3 Jan £2.50 is credited to your Gift Card balance on 3 Jan')), ['refunded', 5, 2.5, 0, '2027-01-03']);
  assert.deepEqual(sums(read('Refund issued', "You don't need to return the item")), ['refunded', 0, 0, 0, null]);
  assert.deepEqual(sums(read('Return started', 'Drop off by Dec 30')), ['waiting', 0, 0, 0, null]);
  assert.equal(read('Return cancelled', '').state, 'cancelled');
  assert.equal(read('', '$5.00'), null);
  assert.equal(read('Refund issued', '', { orderId: 'nope' }).orderId, null);
  assert.equal(L.parseReturn({ status: 'Refund issued', detail: '$5 is credited to your Visa on Dec 30', orderId: id }, new Date(2027, 0, 5)).date, '2026-12-30');
});

test('refunds from the returns page change spending only when they went to the card', () => {
  const O = 'https://www.amazon.com';
  const o = (id, amount, x = {}) => ({ [id]: { id, date: '2026-12-01', amount, refundedAmount: 0, origin: O, ...x } });
  const r = (orderId, x) => ({ orderId, itemId: 'i', state: 'refunded', card: 0, balance: 0, other: 0, price: 10, ...x });
  const orders = {
    ...o('card', 50), ...o('balance', 50), ...o('two', 90, { refundUnknown: true }), ...o('known', 22.55, { refundedAmount: 22.55, refundComplete: true }),
    ...o('noamount', 14), ...o('wait', 30), ...o('shipping', 25, { refundedAmount: 25, refundComplete: true }), ...o('wrong', 15, { refundedAmount: 15, refundToBalance: 15 }), ...o('other', 5),
  };
  const items = [r('card', { card: 20 }), r('balance', { balance: 20 }), r('two', { card: 30 }), r('two', { itemId: 'j', balance: 10 }), r('known', { card: 22.55 }),
    r('noamount', {}), r('wait', { state: 'waiting' }), r('shipping', { balance: 21 }), r('wrong', { card: 15 }), r('other', { state: 'cancelled' })];
  const a = L.applyReturns(orders, O, items), net = Object.fromEntries(Object.entries(a).map(([k, v]) => [k, L.netAmount(v)]));
  assert.deepEqual(net, { card: 30, balance: 50, two: 60, known: 0, noamount: 14, wait: 30, shipping: 25, wrong: 0, other: 5 });
  assert.deepEqual([a.wait.returnStarted, a.noamount.refundUnknown, a.two.refundUnknown, a.other.returnStarted], [true, true, false, undefined]);
  assert.deepEqual(L.applyReturns(a, O, items), a, 'applying it twice changes nothing');
  assert.equal(L.applyReturns(orders, 'https://www.amazon.ca', items).card.refundedAmount, 0);

  const s = L.returnsSummary(a, items);
  assert.deepEqual([s.waiting.length, s.done.length, s.pending.length, s.refunded.length], [1, 8, 0, 0]);
  assert.equal(s.pendingTotal, 10);
  assert.equal(Math.round(s.refundedTotal * 100) / 100, 138.55);
});

test('refunds that drop off the returns page are kept', () => {
  const r = (itemId, state = 'refunded') => ({ orderId: 'x', itemId, state });
  const all = L.mergeReturns([r('a'), r('b'), r('c', 'waiting')], [r('b'), r('d')]);
  assert.deepEqual(all.map(i => [i.itemId, !!i.old]), [['b', false], ['d', false], ['a', true]]);
});

test('item prices are matched to the names in an order, and never guessed', () => {
  const i = (name, price, count = 1) => ({ name, price, count });
  const match = (names, items) => L.matchItemPrices(names, items).map(x => x && x.price);
  assert.deepEqual(match(['Acme Lamp', 'Acme Tea'], [i('Acme Tea', 5), i('acme  lamp', 9)]), [9, 5]);
  assert.deepEqual(match(['Acme Tea', 'Acme Tea'], [i('Acme Tea', 5), i('Acme Tea', 6)]), [5, 6]);
  assert.deepEqual(match(['Acme Protein Bars, Caramel, 12...', 'Acme Mug'], [i('Acme Protein Bars, Caramel, 12 Count', 20), i('Acme Mug, Blue', 7)]), [20, null]);
  assert.deepEqual(match(['Acme Lamp'], undefined), [null]);
});

test('cleanTitle: a name from the cart is kept once', () => {
  const name = 'Acme Salmon Variety Pack Wet Cat Food, 4 oz, 12-Pack | 24 single servings, with gravy, made with care';
  assert.equal(L.cleanTitle(`${name}${name.slice(0, 80)}...\n\n\n          \n   Opens in a new tab`), name);
  assert.equal(L.cleanTitle(`${name} ${name}`), name);
  assert.equal(L.cleanTitle('Acme Lamp ShadeAcme Lamp Sh…'), 'Acme Lamp Shade');
  for (const t of [name, 'Acme Tea', 'Acme Tea Set with Acme Tea Pot', '', 'Tea']) assert.equal(L.cleanTitle(t), t);
  assert.equal(L.cleanTitle(null), '');
});

test('itemAsin: only a product that surely belongs to the item', () => {
  const two = { productNames: ['Acme Tea', 'Acme Pot'], asins: ['B0ACME0001', 'B0ACME0002'] };
  assert.equal(L.itemAsin(two, 1), 'B0ACME0002');
  assert.equal(L.itemAsin({ ...two, returnStarted: true }, 1), null);
  assert.equal(L.itemAsin({ ...two, returnStarted: true, itemAsins: ['B0ACME0002', 'B0ACME0001'] }, 1), 'B0ACME0001');
  assert.equal(L.itemAsin({ productNames: ['Acme Tea', 'Acme Tea', 'Acme Pot'], asins: two.asins }, 2), null);
  assert.equal(L.itemAsin({ productNames: ['Acme Tea'], asins: ['B0ACME0001'], returnStarted: true }, 0), 'B0ACME0001');
  assert.equal(L.itemAsin({ productNames: ['Acme Tea'], asins: [], itemAsins: [null] }, 0), null);
  assert.equal(L.itemAsin({ productName: 'Acme Store' }, 0), null);
});

test('compare: counts, duplicates, sorting and the best of each', () => {
  for (const [t, n] of [['(12,345)', 12345], ['12.3K', 12300], ['(1.2M)', 1200000], ['1,23,456 ratings', 123456], ['1 rating', 1], ['4.5 out of 5', null], ['', null], [null, null]]) assert.equal(L.parseCount(t), n, t);
  const origin = 'https://www.amazon.com';
  const p = (asin, title, price, score, reviews, stars, x) => ({ asin, origin, title, price, score, reviews, stars, ...x });
  let list = [];
  for (const i of [p('B0ACME0001', 'Acme B', 30, 4.5, 100, [70, 10, 10, 5, 5]), p('B0ACME0002', 'acme a', 20, 4.5, 50, [60, 10, 10, 10, 10]), p('B0ACME0001', 'Acme ad', 1, 5, 1, null), p('B0ACME0003', 'Acme C', null, 3, null, null)]) list = L.addCompare(list, i, list.length);
  assert.deepEqual(list.map(i => i.title), ['Acme B', 'acme a', 'Acme C']);
  const order = s => L.sortCompare(list, s).map(i => i.asin.slice(-1)).join('');
  assert.equal(order('price-asc'), '213');
  assert.equal(order('price-desc'), '123'); // no price stays last
  assert.equal(order('score-desc'), '123');
  assert.equal(order('low-asc'), '123');
  assert.equal(order('name-asc'), '213');
  assert.deepEqual(L.bestCompare(list), { price: 20, score: 4.5, reviews: 100, low: 10 });
  assert.equal(L.bestCompare([...list, { ...list[0], origin: 'https://www.amazon.ca', price: 5 }]).price, null);
  assert.deepEqual(L.bestCompare(list.slice(0, 1)), { price: null, score: null, reviews: null, low: null });
  const filled = L.fillCompare(list, list[0], { title: 'Acme B2', price: null, seller: 'Acme', soldOut: false }, 9)[0];
  assert.deepEqual([filled.title, filled.price, filled.seller, filled.readAt], ['Acme B2', 30, 'Acme', 9]);
  assert.equal(L.fillCompare(list, list[0], { soldOut: true, price: 30 })[0].price, null);
});

test('shortFeatures: facts first, else the start of each point', () => {
  assert.deepEqual(L.shortFeatures({ facts: [['Brand', 'Acme'], ['Connectivity', 'Bluetooth 5.3']], points: ['x'] }), ['Connectivity: Bluetooth 5.3']);
  assert.deepEqual(L.shortFeatures({ points: ['【60H Playtime】Long battery', '\u2705 Deep bass: loud', 'Fits most ears'] }), ['60H Playtime', 'Deep bass', 'Fits most ears']);
  assert.deepEqual(L.shortFeatures({}), []);
});
