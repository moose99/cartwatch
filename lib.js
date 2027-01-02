// Shared logic with no page or extension dependencies, so it can be unit tested
// with plain Node (see tests/lib.test.js). Loaded by the service worker, the
// CartWatch window and the content scripts.

globalThis.CartWatchLib = globalThis.CartWatchLib || (() => {
  const DAY = 24 * 60 * 60 * 1000;

  // pauseMin: the smallest purchase worth pausing for, unless the user picks their own.
  // balancePage: whether the site has a gift card balance page. India uses Amazon Pay.
  const ORIGINS = {
    'https://www.amazon.com':    { symbol: '$', label: 'USD', pauseMin: 15, balancePage: true },
    'https://www.amazon.co.uk':  { symbol: '£', label: 'GBP', pauseMin: 10, balancePage: true },
    'https://www.amazon.ca':     { symbol: '$', label: 'CAD', pauseMin: 20, balancePage: true },
    'https://www.amazon.com.au': { symbol: '$', label: 'AUD', pauseMin: 20, balancePage: true },
    'https://www.amazon.in':     { symbol: '₹', label: 'INR', pauseMin: 1500, balancePage: false },
  };

  const DEFAULT_SETTINGS = {
    strip: true,        // show the budget strip on Amazon pages
    pause: true,        // pause at Buy Now, Add to delivery and Proceed to checkout
    pauseMin: 15,       // only pause at or above this price, over budget or not
    pauseAt: 75,        // only pause once spending would reach this percent of the budget
    pauseSeconds: 10,   // wait before "Buy anyway" can be clicked
    compare: true,      // show a Compare button on each search result
    autoRefresh: true,  // refresh order totals in the background while on Amazon
  };

  const settingsFor = (origin, saved) => ({ ...DEFAULT_SETTINGS, pauseMin: ORIGINS[origin]?.pauseMin ?? DEFAULT_SETTINGS.pauseMin, ...saved });

  // --- Dates ---

  // CartWatch is written in English, so dates are too. English speakers get their own
  // region's order; undefined means the browser's language.
  const LOCALE = /^en/i.test(globalThis.navigator?.language || 'en') ? undefined : 'en-US';

  function ymd(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function offsetMonth(ym, delta) {
    const [y, m] = ym.split('-').map(Number);
    return ymd(new Date(y, m - 1 + delta, 1)).slice(0, 7);
  }

  // Amazon shows a calendar date with no time zone. Read it back in local time:
  // toISOString() would shift it a day earlier anywhere east of UTC.
  function parseOrderDate(str) {
    if (!str) return null;
    const d = new Date(str.replace(/(\d+)(st|nd|rd|th)\b/g, '$1').trim());
    return isNaN(d.getTime()) ? null : ymd(d);
  }

  // --- Money ---

  function parseAmount(str) {
    if (!str) return null;
    const m = str.replace(/,/g, '').match(/\d+(?:\.\d+)?/);
    return m ? parseFloat(m[0]) : null;
  }

  // 1234567 as 1,234,567, or as 12,34,567 in rupees.
  function group(symbol, digits) {
    if (symbol !== '₹') return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return digits.length <= 3 ? digits : digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + digits.slice(-3);
  }
  function fmtMoney(symbol, n) {
    const [whole, cents] = Math.abs(n).toFixed(2).split('.');
    return `${symbol}${group(symbol, whole)}.${cents}`;
  }

  // Adds up explicit "Refund ... $X.XX" amounts in an order card's text.
  function sumRefunds(text) {
    const re = /\b(?:Item\s+refund|Refund(?:ed|\s+(?:issued|complete|total|received|amount))?)\s*[:\-]?\s*(?:CDN|CA|AU)?\s?[$£₹]\s*(\d[\d,]*(?:\.\d{1,2})?)/gi;
    let sum = 0, m;
    while ((m = re.exec(text || '')) !== null) sum += parseFloat(m[1].replace(/,/g, ''));
    return sum;
  }

  // Money counts when it leaves the user's bank or card. Amazon shows $0.00 when a gift
  // card balance or points covered the whole order; a reload counts when it is bought.
  const isFreeOfCharge = o => !o.cancelled && !o.totalMissing && o.amount === 0;
  // A refund only gives money back when it goes to the card. One that went to the Amazon
  // balance is still money spent at Amazon.
  // What was really paid for an order, however it was paid. Used to compare prices.
  const fullPrice = o => Math.round(((o.amount || 0) + (o.paidFromBalance || 0)) * 100) / 100;
  const refundedToCard = o => Math.max(0, (o.refundedAmount || 0) - (o.refundToBalance || 0));
  const netAmount = o => Math.max(0, (o.amount || 0) - refundedToCard(o));

  function budgetSummary(orders, budget, now = new Date()) {
    const ym = ymd(now).slice(0, 7);
    let spent = 0;
    for (const o of Object.values(orders || {})) {
      if (o.date && o.date.startsWith(ym)) spent += netAmount(o);
    }
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    return {
      spent,
      budget: budget || 0,
      remaining: (budget || 0) - spent,
      pct: budget > 0 ? (spent / budget) * 100 : 0,
      daysLeft: lastDay - now.getDate() + 1, // counts today
    };
  }

  // --- Gift card balance ---

  // What a line on the balance page is: money used, a refund, a reload or a gift card.
  function balanceKind(description, amount) {
    if (/^\s*[-−(]/.test(amount)) return 'used';
    return /refund/i.test(description) ? 'refund' : /reload|top.?up/i.test(description) ? 'reload' : 'added';
  }

  const balanceKey = e => [e.date, e.kind, e.amount, e.closing, e.orderId].join('|');

  // Adds freshly read lines to the saved ones. The page is newest first, and recent
  // amounts can still change, so what was read replaces everything as new or newer.
  function mergeBalance(saved, read) {
    if (!read.length) return saved;
    const oldest = read.reduce((d, e) => (e.date < d ? e.date : d), read[0].date);
    const keys = new Set(read.map(balanceKey));
    return [...read, ...saved.filter(e => e.date < oldest || (e.date === oldest && !keys.has(balanceKey(e))))];
  }

  // Works out from the balance page how much of each order was paid from the balance and
  // how much of its refund went back there. Refund lines have no order number, so they are
  // matched by exact amount to an order from the 120 days before. An order paid from the
  // balance is tried first, because its refund always goes back to the balance.
  function matchBalance(orders, entries) {
    const list = Object.values(orders || {}).filter(o => o.id && o.date), byId = new Map(list.map(o => [o.id, o]));
    const paid = {}, back = {}, settled = new Set();
    for (const e of entries) if (e.kind === 'used' && e.orderId) paid[e.orderId] = (paid[e.orderId] || 0) + cents(e.amount);
    const daysAfter = (o, e) => (Date.parse(e.date) - Date.parse(o.date)) / DAY;
    const near = (o, e) => { const d = daysAfter(o, e); return d >= 0 && d <= 120; };
    const sentBack = o => o.cancelled || o.returnStarted || o.refundComplete || o.refundUnknown || o.refundedAmount > 0;
    let unmatched = 0;
    for (const e of entries.filter(e => e.kind === 'refund').sort((a, b) => a.date.localeCompare(b.date))) {
      const amount = cents(e.amount);
      const pick = test => list.filter(o => !settled.has(o.id) && near(o, e) && sentBack(o) && test(o))
        .sort((a, b) => daysAfter(a, e) - daysAfter(b, e))[0];
      const own = pick(o => paid[o.id] === amount);
      const o = own || pick(o => o.refundedAmount > 0 && !o.cancelled && (cents(o.refundedAmount) === amount || cents(o.refundedAmount) + (paid[o.id] || 0) === amount));
      if (!o) { unmatched++; continue; }
      settled.add(o.id);
      if (!own) back[o.id] = cents(o.refundedAmount);
    }
    const money = m => Object.fromEntries(Object.entries(m).filter(([id]) => byId.has(id)).map(([id, c]) => [id, c / 100]));
    return { paid: money(paid), back: money(back), unmatched };
  }

  // Puts the result on the orders, clearing what an earlier match said.
  function applyBalance(orders, origin, entries) {
    const { paid, back } = matchBalance(ordersForSite(orders, origin), entries);
    return Object.fromEntries(Object.entries(orders).map(([k, o]) => {
      if (o.origin && o.origin !== origin) return [k, o];
      const { paidFromBalance, refundToBalance, ...rest } = o;
      return [k, { ...rest, ...(paid[o.id] && { paidFromBalance: paid[o.id] }), ...(back[o.id] && { refundToBalance: back[o.id] }) }];
    }));
  }

  // --- Scan freshness ---

  // completedMonths is keyed by site and month, because each Amazon site has its own
  // orders. Each entry is { at: when it was read, total: the year's order count then,
  // full: every order on its pages was readable }. Entries without full were saved
  // before that was checked, so they are never trusted for good.
  const monthKey = (origin, ym) => `${origin}|${ym}`;
  const nextMonthStart = ym => { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 1).getTime(); };

  // Whether a month can be skipped. A recent month must have been read against the
  // same yearly order count (or there are new orders) and within 12 hours, because
  // the count does not change when a refund is issued. An old month cannot change.
  function monthIsFresh(ym, entry, total, now = Date.now()) {
    if (!entry?.at) return false;
    if (monthIsSettled(ym, entry)) return true;
    return entry.total === total && now - entry.at < 12 * 60 * 60 * 1000;
  }

  // Whether a month never needs reading again: nothing new can appear in it, and it
  // was read long enough after it ended for returns and refunds to have finished. A
  // return still waiting for its refund gets longer, but not forever, because Amazon
  // never updates some of them.
  function monthIsSettled(ym, entry, returnPending = false) {
    return !!entry?.full && entry.at > nextMonthStart(ym) + (returnPending ? 180 : 90) * DAY;
  }

  // Moves the start of a scan past settled months. The last month is always read.
  function skipSettled(start, target, completed, orders, origin) {
    const pending = new Set(Object.values(orders || {}).filter(isReturnPending).map(o => o.date?.slice(0, 7)));
    while (start < target && monthIsSettled(start, completed?.[monthKey(origin, start)], pending.has(start))) start = offsetMonth(start, 1);
    return start;
  }

  // How far a scan is. Years are read oldest first, but each year is read newest first.
  // Returns the month being read, how many there are, and the share done by date, so
  // the bar also moves within a month.
  function scanProgress({ start, target, partStart, partTarget, oldest }, now = Date.now()) {
    const index = ym => { const [y, m] = ym.split('-').map(Number); return y * 12 + m; };
    const of = index(target) - index(start) + 1, before = index(partStart) - index(start);
    if (!oldest) return { month: before + 1, of, pct: (before / of) * 100 };
    const at = oldest.slice(0, 7) < partStart ? partStart : oldest.slice(0, 7) > partTarget ? partTarget : oldest.slice(0, 7);
    const from = new Date(`${partStart}-01T00:00`).getTime(), to = Math.min(nextMonthStart(partTarget), now);
    const [y, m, d] = oldest.split('-').map(Number);
    const read = Math.min(1, Math.max(0, (to - new Date(y, m - 1, d).getTime()) / Math.max(1, to - from)));
    const months = index(partTarget) - index(partStart) + 1;
    return { month: before + index(partTarget) - index(at) + 1, of, pct: ((before + read * months) / of) * 100 };
  }

  // Which months may be missing orders that could not be read. cards lists the month
  // of every order in page order, newest first, with null for an unreadable one. Such
  // an order lies between its nearest readable neighbors; past either end it could be
  // anywhere up to the edge of the range.
  function unreadMonths(cards, start, target) {
    const months = new Set();
    let count = 0;
    for (let i = 0; i < cards.length; i++) {
      if (cards[i]) continue;
      let end = i;
      while (end < cards.length && !cards[end]) end++;
      const newest = i > 0 && cards[i - 1] < target ? cards[i - 1] : target;
      const oldest = end < cards.length && cards[end] > start ? cards[end] : start;
      if (oldest <= newest) count += end - i;
      for (let m = oldest; m <= newest; m = offsetMonth(m, 1)) months.add(m);
      i = end;
    }
    return { months, count };
  }

  // Whether an export can claim to have the whole month. A month read before it
  // ended is missing whatever was ordered after that.
  function monthIsCovered(ym, entry, now = Date.now()) {
    if (!entry?.at) return false;
    const end = nextMonthStart(ym);
    return end > now ? now - entry.at < 12 * 60 * 60 * 1000 : entry.at >= end;
  }

  // Orders placed on one Amazon site, so pounds are never added to dollars. Orders
  // saved before 2.0 have no site recorded and count toward whichever is in use.
  function ordersForSite(orders, origin) {
    return Object.fromEntries(Object.entries(orders || {}).filter(([, o]) => !o.origin || o.origin === origin));
  }

  // An order can be read once before its number has shown up on the page and again with it.
  // Those are one order, so the copy without a number goes.
  function withoutDoubles(orders) {
    const same = (a, b) => a.date === b.date && a.amount === b.amount && (a.origin || '') === (b.origin || '')
      && JSON.stringify(a.productNames || []) === JSON.stringify(b.productNames || []);
    const numbered = Object.values(orders).filter(o => o.id);
    return Object.fromEntries(Object.entries(orders).filter(([, o]) => o.id || !numbered.some(n => same(n, o))));
  }

  // First month a refresh should cover: back to the oldest return still waiting
  // for its refund, but no more than four months.
  function refreshStartMonth(orders, now = new Date()) {
    const current = ymd(now).slice(0, 7);
    const limit = offsetMonth(current, -4);
    let start = current;
    for (const o of Object.values(orders || {})) {
      const m = o.date?.slice(0, 7);
      if (m && m >= limit && m < start && isReturnPending(o)) start = m;
    }
    return start;
  }

  // --- Returns ---

  function isReturnPending(o) {
    return !!o.returnStarted && !o.cancelled && !o.refundComplete && !o.refundUnknown && !(o.refundedAmount > 0);
  }

  const cents = n => Math.round((n || 0) * 100);

  // Amazon's returns page writes dates without a year ("Dec 26"), and they can be a few
  // days ahead. Takes the year that puts the date closest to today.
  function parseShortDate(text, now = new Date()) {
    const M = '((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*)';
    const m = text.match(new RegExp(`\\b(?:${M}\\.? (\\d{1,2})|(\\d{1,2}) ${M})\\b(?:,? (\\d{4})\\b)?`));
    if (!m) return null;
    const day = `${m[1] || m[4]} ${m[2] || m[3]}`, y = now.getFullYear();
    const dates = (m[5] ? [m[5]] : [y - 1, y, y + 1]).map(year => new Date(`${day}, ${year}`)).filter(d => !isNaN(d));
    return dates.length ? ymd(dates.sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0]) : null;
  }

  // One entry on Amazon's returns page, from its texts. Money is split by where it went:
  // to the card (or bank), to the Amazon balance, or not said. Null if it can't be read.
  function parseReturn({ status, detail = '', price, orderId, itemId, name, url }, now = new Date()) {
    if (!status || !(name || orderId)) return null;
    const refunded = /\brefund issued|\breturn complete|\brefund complete|\brefunded\b/i.test(status);
    const sums = { card: 0, balance: 0, other: 0 };
    for (const [, n, rest] of detail.matchAll(/[$£₹]\s*(\d[\d,]*(?:\.\d{1,2})?)([^$£₹]*)/g)) {
      const to = /\b(?:balance|gift card)\b/i.test(rest) ? 'balance' : /\bto your\b/i.test(rest) ? 'card' : 'other';
      sums[to] += cents(parseAmount(n));
    }
    return {
      orderId: /^[A-Z0-9]{3}-\d{7}-\d{7}$/.test(orderId || '') ? orderId : null,
      itemId: itemId || null, asin: asinFromUrl(url), name: name || null, price: parseAmount(price),
      state: /\bcancel/i.test(status) ? 'cancelled' : refunded ? 'refunded' : 'waiting',
      card: sums.card / 100, balance: sums.balance / 100, other: sums.other / 100,
      date: refunded ? parseShortDate(detail, now) : null,
    };
  }

  const returnAmount = r => (cents(r.card) + cents(r.balance) + cents(r.other)) / 100;

  // Amazon's page only goes back 90 days, so refunds that have dropped off it are kept.
  function mergeReturns(saved, read) {
    const key = r => `${r.orderId}|${r.itemId || r.asin || r.name}`, keys = new Set(read.map(key));
    return [...read, ...(saved || []).filter(r => r.state === 'refunded' && !keys.has(key(r))).map(r => ({ ...r, old: true }))];
  }

  // Puts what the returns page said on the orders. It only ever adds to what the order list
  // showed, so it can be applied again after every read of the orders.
  function applyReturns(orders, origin, items) {
    const byOrder = new Map();
    for (const r of items || []) if (r.orderId && r.state !== 'cancelled') byOrder.set(r.orderId, [...(byOrder.get(r.orderId) || []), r]);
    if (!byOrder.size) return orders;
    return Object.fromEntries(Object.entries(orders).map(([k, o]) => {
      const list = byOrder.get(o.id);
      if (!list || (o.origin && o.origin !== origin) || o.cancelled) return [k, o];
      const done = list.filter(r => r.state === 'refunded');
      const sum = field => done.reduce((s, r) => s + cents(r[field]), 0);
      const card = sum('card'), balance = sum('balance'), all = card + balance + sum('other');
      if (!done.length) return [k, o.refundedAmount > 0 || o.refundComplete || o.refundUnknown ? o : { ...o, returnStarted: true }];
      if (!all) return [k, o.refundedAmount > 0 ? o : { ...o, returnStarted: false, refundUnknown: true }];

      const refunded = Math.max(all, cents(o.refundedAmount));
      // Trust this page on where the money went when it accounts for the whole refund. A full
      // refund is taken from the order's total, so it can differ a little from what was paid back.
      let toBalance = cents(o.refundToBalance);
      if (card + balance >= refunded) toBalance = balance;
      else if (o.refundComplete && balance === all) toBalance = refunded;
      else toBalance = Math.max(toBalance, balance);
      const { refundToBalance, ...rest } = o;
      return [k, { ...rest, returnStarted: false, refundUnknown: false, refundedAmount: refunded / 100, ...(toBalance && { refundToBalance: toBalance / 100 }) }];
    }));
  }

  // Returns waiting for a refund, and the ones refunded. An order that is on Amazon's
  // returns page is listed by item, from there. items: what was saved from that page.
  function returnsSummary(orders, items = []) {
    const byId = new Map(Object.values(orders || {}).filter(o => o.id).map(o => [o.id, o]));
    // The order list may have been read later and know that a refund has since come.
    const listed = items.filter(r => r.state !== 'cancelled' && !(r.state === 'waiting' && byId.get(r.orderId)?.refundComplete));
    const onPage = new Set(listed.map(r => r.orderId));
    const waiting = listed.filter(r => r.state === 'waiting'), done = listed.filter(r => r.state === 'refunded');
    const byDate = (a, b) => b.date.localeCompare(a.date);
    const all = Object.values(orders || {}).filter(o => o.date && !o.cancelled && !(o.id && onPage.has(o.id)));
    const pending = all.filter(isReturnPending).sort(byDate);
    const refunded = all.filter(o => o.refundedAmount > 0 || o.refundUnknown).sort(byDate);
    return {
      waiting, done,
      pending,
      refunded,
      pendingTotal: pending.reduce((s, o) => s + (o.amount || 0), 0) + waiting.reduce((s, r) => s + (returnAmount(r) || r.price || 0), 0),
      refundedTotal: refunded.reduce((s, o) => s + (o.refundedAmount || 0), 0) + done.reduce((s, r) => s + returnAmount(r), 0),
    };
  }

  // --- Products and repeat purchases ---

  // The product an order's item links to, or null if that isn't known for sure. Orders read by
  // earlier versions have only a list of products, without repeats, and items being returned
  // were moved to the front of the names.
  function itemAsin(order, i) {
    const n = order.productNames?.length, { itemAsins, asins } = order;
    if (n && itemAsins?.length === n) return itemAsins[i] || null;
    return n && asins?.length === n && (n === 1 || !order.returnStarted) ? asins[i] || null : null;
  }

  function asinFromUrl(url) {
    const m = String(url || '').match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?=[/?#]|$)/i);
    return m ? m[1].toUpperCase() : null;
  }

  const nameKey = n => n.toLowerCase().replace(/\s+/g, ' ').trim();

  // Whether a name has every word of a search in it, in any order. An empty search fits all.
  const nameMatches = (name, query) => nameKey(query).split(' ').every(w => nameKey(name || '').includes(w));

  // Finds the price of each of an order's items, given what its own page listed. Gives null
  // where there is no sure match. The order list may cut a long name short.
  function matchItemPrices(names, items) {
    const left = [...(items || [])], bare = n => nameKey(n).replace(/\s*(?:\.{3}|…)$/, '');
    const take = test => { const i = left.findIndex(test); return i < 0 ? null : left.splice(i, 1)[0]; };
    const exact = names.map(n => take(i => nameKey(i.name) === nameKey(n)));
    return names.map((n, k) => exact[k] || (bare(n).length >= 20 ? take(i => bare(i.name).startsWith(bare(n)) || bare(n).startsWith(bare(i.name)) && bare(i.name).length >= 20) : null));
  }

  // Finds products bought more than once and how their price moved. Order history
  // only shows order totals, so only single-product orders can be compared.
  function repeatItems(orders, subs = {}) {
    const singles = Object.values(orders || {}).filter(o =>
      o.date && !o.cancelled && fullPrice(o) > 0 && o.productNames?.length === 1);
    const asinByName = {};
    for (const o of singles) {
      if (o.asins?.length === 1) asinByName[nameKey(o.productNames[0])] = o.asins[0];
    }
    const groups = {};
    for (const o of singles) {
      const nk = nameKey(o.productNames[0]);
      const asin = (o.asins?.length === 1 && o.asins[0]) || asinByName[nk] || null;
      (groups[asin || nk] ||= { asin, buys: [] }).buys.push(o);
    }
    const items = [];
    for (const { asin, buys } of Object.values(groups)) {
      if (buys.length < 2) continue;
      buys.sort((a, b) => a.date.localeCompare(b.date));
      const first = buys[0], last = buys[buys.length - 1];
      const ratio = fullPrice(last) / fullPrice(first);
      const multiple = ratio >= 1 ? ratio : 1 / ratio;
      items.push({
        key: asin || nameKey(last.productNames[0]),
        subscribed: isSubscribed(last, subs),
        asin,
        name: last.productNames[0],
        count: buys.length,
        first: { date: first.date, amount: fullPrice(first) },
        last: { date: last.date, amount: fullPrice(last) },
        buys: buys.map(o => ({ date: o.date, amount: fullPrice(o) })),
        changePct: (ratio - 1) * 100,
        // About 2x, 3x... is more likely a different quantity than a price rise. Allows
        // for a small price change on top, such as two for $8.00 after one for $3.87.
        quantityChanged: multiple > 1.8 && Math.abs(multiple / Math.round(multiple) - 1) < 0.08,
      });
    }
    return items.sort((a, b) => (a.quantityChanged - b.quantityChanged) || (b.changePct - a.changePct));
  }

  // Whether an order was a Subscribe & Save delivery. The user's own mark on a
  // product (subs) wins over what the order page said.
  function isSubscribed(o, subs = {}) {
    if (o.productNames?.length === 1) {
      for (const key of [o.asins?.length === 1 ? o.asins[0] : null, nameKey(o.productNames[0])]) {
        if (key && typeof subs[key] === 'boolean') return subs[key];
      }
    }
    return !!o.subscribeSave;
  }

  // Every typed word has to appear somewhere in the name, in any order.
  function filterItems(items, { query = '', sort = 'increase', subsOnly = false } = {}) {
    const out = items.filter(i => (!subsOnly || i.subscribed) && nameMatches(i.name, query));
    return sort === 'name' ? out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })) : out;
  }

  // Jumps too big to be a real price change: more than three times up or down is
  // usually another size or count. Gift cards and balance reloads are left out altogether,
  // because they are any amount you choose. A search still finds them.
  // Money rather than a product, so its price says nothing.
  const isReload = name => /\b(?:amazon balance|gift card(?! (?:holder|box|envelope|bag|tin))|egift|reload)\b/i.test(name);
  function splitUnlikely(items) {
    const odd = i => { const r = 1 + i.changePct / 100; return r > 3 || r < 1 / 3; };
    const products = items.filter(i => !isReload(i.name));
    return { regular: products.filter(i => !odd(i)), setAside: products.filter(odd) };
  }

  // Worth showing: at least 2% and ten cents (or pence, or paise) up or down.
  function priceMoved(i) {
    return i.quantityChanged || (Math.abs(i.changePct) >= 2 && Math.abs(i.last.amount - i.first.amount) >= 0.095);
  }

  // --- Categories ---

  // Amazon's order list has no categories, so this guesses from the product name.
  // The first rule that matches wins, so specific rules come before general ones.
  const CATEGORY_RULES = [
    ['Pets', 'dogs?|cats?|kitten(?! heels?)|puppy|feline|canine|pets?|kibble|litter|friskies|purina|iams|greenies|milk-bone|catnip|aquarium'],
    ['Baby', 'baby|babies|diapers?|toddler|infant|pacifier|stroller'],
    ['Gift cards', 'gift cards?|egift|amazon balance'],
    ['Flowers & gifts', 'bouquets?|flowers?|greeting cards?|gift wrap|gift bags?'],
    ['Health', 'vitamins?|supplements?|probiotics?|glucosamine|gummies|sudafed|ibuprofen|acetaminophen|aspirin|allergy|antacid|bandages?|first aid|sinus|congestion|cold and flu|melatonin|collagen|creatine|magnesium|fish oil|omega-3|thermometer|pain relief|capsules|softgels|reading glasses|eyeglasses|contact lens'],
    ['Beauty & personal care', 'lipsticks?|lip balm|mascara|makeup|cosmetics?|sunscreens?|spf|moisturizers?|lotion|serum|skincare|skin care|dermaceuticals|cleanser|exfoliat\\w*|beauty|shampoo|conditioner|body wash|bar soap|deodorant|toothpaste|toothbrush\\w*|floss|mouthwash|razors?|shav\\w+|spa|hair|nail polish|perfume|cologne|beeswax|shea butter|almond oil|jojoba|essential oils?|carrier oil|cotton swabs'],
    ['Household supplies', 'dishwasher|detergent|laundry|paper towels?|toilet paper|bath tissue|facial tissues?|trash bags?|garbage bags?|cleaners?|cleaning|disinfect\\w*|sponges?|dish soap|hand soap|bleach|fabric softener|dryer sheets|foil|plastic wrap|zipper bags|storage bags|napkins|batteries|light bulbs?'],
    // Things that hold clothes, before the clothes themselves.
    ['Home', '(?:magnetic|coat|towel|wall|adhesive|cruise|robe|key|hat) hooks?|hooks? for hanging|(?:coat|shoe|hat|clothes|garment) (?:racks?|hangers?|organizers?|hooks?)'],
    ['Clothing & shoes', 'shirts?|t-shirts?|pants|sweatpants|sweatshirts?|sweaters?|leggings|joggers?|shorts|jeans|socks?|shoes?|heels|sneakers?|boots?|sandals|slippers|jackets?|coats?|hoodies?|dress|dresses|skirts?|bras?|underwear|boxers?|briefs|gloves|hats?|beanie|scarf|belts?|mittens?|(?<!apple )watch|sunglasses|handbags?|wallets?|fleece|swimsuits?|pajamas'],
    ['Kitchen', 'cookware|skillet|frying pan|saucepan|cutting boards?|knives|knife|blenders?|air fryer|coffee maker|espresso machine|kettle|mugs?|tumblers?|water bottles?|bakeware|spatulas?|measuring cups?|food storage|kitchen|can opener|toaster'],
    ['Groceries', 'coffee|tea|snacks?|popcorn|chips|crackers|cookies|chocolate|candy|cereal|oatmeal|granola|protein|pasta|rice|beans|sauce|soup|broth|spices?|seasoning|salt|sugar|agave|honey|syrup|flour|olive oil|avocado oil|coconut oil|vinegar|nuts|almonds|cashews|peanuts?|peanut butter|sparkling|la croix|soda|juice|drink mix|electrolytes?|milk|cheese|gluten free|keto|gum|jerky|tuna|whole foods|amazon fresh'],
    ['Electronics', 'macbook|imac|chromebook|airpods|apple watch|smart ?watch|gopro|kindle|usb|usb-c|hdmi|chargers?|charging|cables?|adapters?|bluetooth|wireless|earbuds|headphones?|speakers?|monitors?|keyboards?|mouse|laptops?|tablets?|ipad|iphone|phone case|screen protector|ssd|hard drive|memory card|routers?|wi-?fi|webcams?|cameras?|smart plug|echo dot|fire tv|printers?|power bank|hubs?'],
    ['Office & school', 'pens?|pencils?|(?:bubble |poly |kraft )?mailers?|shipping boxes|packing tape|notebooks?|envelopes?|printer paper|ink cartridges?|toner|staplers?|folders?|binders?|sticky notes|labels?|markers|calendar|planner'],
    ['Automotive', 'car|automotive|tires?|motor oil|wiper blades?|windshield|dash cam|license plate|floor mats|ev charger|jump starter'],
    ['Garden & outdoor', 'garden|plants?|seeds?|fertilizer|hose|lawn|patio|bird feeder|bird seed|weed|potting|planter|pool|grill|outdoor|insect|mosquito'],
    ['Tools & home improvement', 'drills?|screws?|screwdriver|wrench|pliers|hammer|saw|sandpaper|paint|caulk|sealants?|sealer|grout|adhesive|epoxy|duct tape|faucet|plumbing|electrical|hinges?|brackets?|anchors|tools?|hardware|ladder|thermostat|smoke detector|drywall|tiles?'],
    ['Sports & fitness', 'yoga|dumbbells?|kettlebells?|resistance bands?|fitness|workout|exercise|gym|bikes?|bicycle|cycling|running|camping|hiking|tent|boxing|foam roller|golf|tennis|pickleball|fishing|swim'],
    ['Toys & games', 'toys?|lego|puzzles?|board games?|card games?|dolls?|video games?|nintendo|playstation|xbox|playing cards'],
    ['Books & media', 'paperback|hardcover|books?|novel|cookbook|blu-ray|dvd|vinyl record'],
    ['Home', 'pillows?|pillowcases?|sheets?|blankets?|comforter|duvet|mattress|towels?|curtains?|rugs?|lamps?|candles?|shelf|shelves|organizers?|storage|baskets?|hangers?|shower|bathroom|bath|furniture|desks?|chairs?|tables?|frames?|vases?|clocks?|mirrors?|humidifier|air.purifier|purifier|vacuum|fans?|heater|filters?|decor'],
  ].map(([name, words]) => [name, new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'iu')]);

  function categorize(name) {
    const rule = CATEGORY_RULES.find(([, re]) => re.test(name || ''));
    return rule ? rule[0] : 'Other';
  }

  // One category per order, or each different one when the items vary.
  const orderCategory = o => [...new Set(orderNames(o).map(categorize))].join('; ') || 'Other';

  // --- Cart ---

  // Finds "Subtotal (3 items): $45.99" in a block of page text. Needs the cents,
  // because Amazon also draws prices as "$45" and "99" with nothing between them.
  function cartTotalFromText(text) {
    const m = (text || '').match(/subtotal[^$£₹]{0,60}[$£₹]\s*(\d[\d,]*\.\d{2})/i)
      || (text || '').match(/subtotal[^$£₹]{0,60}₹\s*(\d[\d,]*)(?![\d.,])/i); // rupee prices often have no paise
    return m ? parseFloat(m[1].replace(/,/g, '')) : null;
  }

  function lastPurchase(orders, asin) {
    if (!asin) return null;
    let best = null;
    for (const o of Object.values(orders || {})) {
      if (o.cancelled || !o.asins?.includes(asin)) continue;
      if (!best || o.date > best.date) best = o;
    }
    if (!best) return null;
    return { date: best.date, amount: (best.productNames?.length === 1 && fullPrice(best)) || null };
  }

  function similarSearchUrl(origin, name) {
    const words = name.replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 6);
    return `${origin}/s?k=${encodeURIComponent(words.join(' '))}`;
  }

  // Reads the main price out of a product page's HTML (the service worker has no DOM).
  // Skips crossed-out list prices and per-ounce prices, which Amazon marks as
  // a-text-price. The live price is sometimes only drawn as separate dollars and cents.
  function parsePriceFromHtml(html) {
    const blocks = ['corePriceDisplay_desktop_feature_div', 'corePrice_feature_div', 'corePrice_desktop', 'price_inside_buybox'];
    const money = /(?:[$£₹]|&#8377;|&pound;)\s*(\d[\d,]*(?:\.\d{1,2})?)/;
    const num = t => parseFloat(t.replace(/,/g, ''));
    for (const id of blocks) {
      const at = html.indexOf(`id="${id}"`);
      if (at === -1) continue;
      const block = html.slice(at, at + 8000);
      const tags = [...block.matchAll(/<span\b[^>]*\bclass="([^"]*)"[^>]*>/g)].filter(t => t[1].split(/\s+/).includes('a-price'));
      if (!tags.length) {
        const m = block.slice(0, 400).match(money);
        if (m) return num(m[1]);
      }
      for (let i = 0; i < tags.length; i++) {
        if (/\ba-text-price\b/.test(tags[i][1]) || /data-a-strike="true"/.test(tags[i][0])) continue;
        const part = block.slice(tags[i].index, tags[i + 1]?.index);
        const off = part.match(/a-offscreen"[^>]*>([^<]*)</)?.[1].match(money);
        if (off) return num(off[1]);
        const whole = part.match(/a-price-whole"[^>]*>\s*(\d[\d,]*)/);
        if (whole) return num(`${whole[1]}.${part.match(/a-price-fraction"[^>]*>\s*(\d+)/)?.[1] || '0'}`);
      }
    }
    return null;
  }

  // --- Compare ---

  // "(12,345)", "12,345 ratings" or "12.3K" as a number. Anything else is null.
  function parseCount(text) {
    const m = String(text || '').trim().match(/^\(?(\d[\d,]*(?:\.\d+)?)\s*([KM])?\+?\)?(?:\s*(?:global\s+)?(?:ratings?|reviews?))?$/i);
    return m ? Math.round(parseFloat(m[1].replace(/,/g, '')) * ({ K: 1e3, M: 1e6 }[m[2]?.toUpperCase()] || 1)) : null;
  }

  // stars: the percent of reviews with 5, 4, 3, 2 and 1 stars. Low means 1 or 2.
  const lowReviews = item => (item.stars ? item.stars[3] + item.stars[4] : null);
  const sameCompare = (a, b) => a.asin === b.asin && a.origin === b.origin;

  // The same product can be listed twice in a search, as an ad and as a result, with
  // different links. Amazon's product number is the same, so it is only added once.
  function addCompare(list, item, now = Date.now()) {
    return list.some(i => sameCompare(i, item)) ? list : [...list, { ...item, title: cleanTitle(item.title), addedAt: now }];
  }

  // Puts what a product page said into the list. What it didn't say stays as it was.
  function fillCompare(list, item, details, now = Date.now()) {
    const known = Object.fromEntries(Object.entries(details).filter(([, v]) => v !== null));
    if (details.soldOut) known.price = null;
    return list.map(i => (sameCompare(i, item) ? { ...i, ...known, readAt: now } : i));
  }

  const COMPARE_FIELDS = { price: i => i.price, score: i => i.score, reviews: i => i.reviews, low: lowReviews, seller: i => i.seller, name: i => i.title, added: i => i.addedAt };

  // sort: a field and a direction, such as "price-asc". What isn't known goes last either way.
  function sortCompare(list, sort) {
    const [field, dir] = sort.split('-'), get = COMPARE_FIELDS[field], sign = dir === 'desc' ? -1 : 1;
    return [...list].sort((a, b) => {
      const x = get(a) ?? null, y = get(b) ?? null;
      if (x === null || y === null) return (x === null) - (y === null) || a.addedAt - b.addedAt;
      return sign * (typeof x === 'string' ? x.localeCompare(y, undefined, { sensitivity: 'base', numeric: true }) : x - y) || a.addedAt - b.addedAt;
    });
  }

  // The best price, score, number of reviews and share of low reviews, or null where there
  // is nothing to point out. Prices from different Amazon sites can't be compared.
  function bestCompare(list) {
    const best = (field, pick) => {
      const all = list.map(i => COMPARE_FIELDS[field](i) ?? null).filter(v => v !== null);
      return new Set(all).size > 1 ? pick(...all) : null;
    };
    return {
      price: new Set(list.map(i => i.origin)).size > 1 ? null : best('price', Math.min),
      score: best('score', Math.max), reviews: best('reviews', Math.max), low: best('low', Math.min),
    };
  }

  // The few words that say what a product can do. Its own table of facts is easiest to
  // compare; without one, the start of each point in its description.
  function shortFeatures(item, max = 4) {
    const facts = (item.facts || []).filter(([k]) => !/^(brand|colou?r|model name|manufacturer)$/i.test(k));
    if (facts.length) return facts.slice(0, max).map(([k, v]) => `${k}: ${shortTitle(v, 40)}`);
    return (item.points || []).slice(0, max).map(p => {
      const t = p.replace(/^[^\p{L}\p{N}]+/u, '');
      return t.match(/^([^:】\]]{3,50})[:】\]]/)?.[1].trim() || shortTitle(t, 50);
    });
  }

  // --- Wording and bars ---

  function fmtWhole(symbol, n) {
    return symbol + group(symbol, String(Math.round(Math.abs(n))));
  }

  // "today", "tomorrow", "in 5 days", "in 2 weeks", "in 1 month"
  function untilText(dueAt, now = Date.now()) {
    const day = t => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
    const n = Math.round((day(dueAt) - day(now)) / DAY);
    if (n <= 0) return 'today';
    if (n === 1) return 'tomorrow';
    if (n === 30) return 'in 1 month';
    if (n % 7 === 0) return n === 7 ? 'in 1 week' : `in ${n / 7} weeks`;
    return `in ${n} days`;
  }

  // Splits a budget bar into parts that add up to 100. The parts are what the money
  // is: within budget, over budget, and (when pausing) the purchase in question.
  function budgetParts(spent, budget, amount = 0) {
    const total = Math.max(budget, spent + amount) || 1;
    const within = Math.min(spent, budget), over = Math.max(0, spent - budget);
    const buyWithin = Math.min(amount, Math.max(0, budget - spent));
    return [
      { kind: 'within', value: within },
      { kind: 'over', value: over },
      { kind: 'buy', value: over > 0 ? amount : buyWithin },
      { kind: 'buyOver', value: over > 0 ? 0 : amount - buyWithin },
    ].filter(p => p.value > 0).map(p => ({ ...p, pct: (p.value / total) * 100 }));
  }

  // --- Pausing and holds ---

  // Whether a button's text means "buy this right away". Not "Buy now, pay later" links.
  function isBuyNowLabel(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    return t.length <= 300 && /^buy (it )?now\b(?!,? pay)/i.test(t);
  }

  // Amazon's one-tap order: it goes into a delivery already on its way, with no checkout page.
  // Not "FREE delivery", "Add delivery instructions" or "Added to delivery".
  function isAddToDeliveryLabel(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    return t.length <= 300 && /^add to (your )?((next|upcoming) )?delivery\b(?! (instructions?|address|notes?|options?|preferences)\b)/i.test(t);
  }

  // Whether a purchase would bring the month's spending to the given percent of the
  // budget or past it. Without a price, only what is already spent counts. Compared in
  // whole cents. At 0 percent every purchase does.
  function reachesLimit(summary, price, percent) {
    if (!summary) return false; // no budget set, or it belongs to another Amazon site
    const spent = summary.budget - summary.remaining + (price ?? 0);
    return percent <= 0 || Math.round(spent * 100) >= Math.round(summary.budget * percent);
  }

  function shouldPause({ settings, price, summary }) {
    if (!settings.pause) return false;
    if (price != null && price < settings.pauseMin) return false;
    return reachesLimit(summary, price, settings.pauseAt);
  }

  // days: when to remind, or null for no reminder.
  // The cart can hold a name twice, the second time cut short, with "Opens in a new tab"
  // after it for screen readers. Returns the name once, with nothing added.
  function cleanTitle(title) {
    const t = String(title || '').replace(/\s+/g, ' ').replace(/\s*Opens in a new (?:tab|window)\.?\s*$/i, '').trim();
    for (let i = t.indexOf(t.slice(0, 8), 8); i > 0; i = t.indexOf(t.slice(0, 8), i + 1)) {
      const once = t.slice(0, i).trim(), again = t.slice(i).replace(/\s*(?:…|\.{3})$/, '').trim();
      if (again.length * 2 >= Math.min(once.length, 60) && once.startsWith(again)) return once;
    }
    return t;
  }

  function makeHold({ asin, title, price, symbol, origin, days }, now = Date.now()) {
    return {
      id: `${asin}_${now}`, asin, title: cleanTitle(title), price: price ?? null, symbol, origin,
      url: `${origin}/dp/${asin}`,
      addedAt: now, dueAt: days === null ? null : now + days * DAY,
      status: 'waiting', // waiting | due | bought | skipped
      priceNow: null, checkedAt: null,
    };
  }

  // Amazon's product names run on for lines. Keeps as many whole parts as fit, such as
  // "Acme Whey Bars, Cookies & Creme", or else cuts between words.
  function shortTitle(title, max = 50) {
    const t = String(title || '').replace(/\s+/g, ' ').trim();
    if (t.length <= max) return t;
    const ends = [...t.matchAll(/, | [-–|] | \(/g)].map(m => m.index).filter(i => i >= 15 && i <= max);
    if (ends.length) return t.slice(0, ends[ends.length - 1]);
    const cut = t.slice(0, max - 2);
    const words = cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : cut;
    return `${words.replace(/( (with|for|and|of|the|a|an|in|to|&)|[\s,–-])+$/i, '')}...`;
  }

  function activeHold(holds, asin) {
    return (holds || []).find(h => h.asin === asin && (h.status === 'waiting' || h.status === 'due')) || null;
  }

  function holdsSummary(holds) {
    const by = s => (holds || []).filter(h => h.status === s);
    // Skipping the same product again does not save the money twice.
    const skipped = new Map();
    for (const h of by('skipped')) skipped.set(`${h.origin}|${h.asin}`, h);
    const totals = {}; // by currency symbol, because holds can come from different sites
    for (const h of skipped.values()) totals[h.symbol] = (totals[h.symbol] || 0) + (h.price || 0);
    return {
      due: by('due').sort((a, b) => a.dueAt - b.dueAt),
      // Items without a reminder come last, newest first.
      waiting: by('waiting').sort((a, b) => (a.dueAt === null) - (b.dueAt === null) || (a.dueAt === null ? b.addedAt - a.addedAt : a.dueAt - b.dueAt)),
      skippedCount: skipped.size,
      skippedTotals: totals,
    };
  }

  // The user went ahead and bought these: stop reminding, and no longer count them as skipped.
  function markBought(holds, origin, asins) {
    return (holds || []).map(h => (h.origin === origin && asins.includes(h.asin) && h.status !== 'bought' ? { ...h, status: 'bought' } : h));
  }

  // Finds held items that turned up in later orders, such as ones bought on a phone.
  // Orders from the day of the hold are ignored: they may have come before it.
  function heldAsinsOrdered(holds, orders, origin) {
    const site = Object.values(ordersForSite(orders, origin)).filter(o => o.date && !o.cancelled);
    return (holds || [])
      .filter(h => h.origin === origin && (h.status === 'waiting' || h.status === 'due'))
      .filter(h => site.some(o => o.asins?.includes(h.asin) && o.date > ymd(new Date(h.addedAt))))
      .map(h => h.asin);
  }

  // Opens a pre-filled Google Calendar event at 9:00 on the due date.
  function calendarUrl(hold) {
    const day = ymd(new Date(hold.dueAt)).replace(/-/g, '');
    const price = hold.price != null ? ` Price when added: ${fmtMoney(hold.symbol, hold.price)}.` : '';
    const params = new URLSearchParams({
      action: 'TEMPLATE',
      text: `Still want this? ${hold.title.slice(0, 80)}`,
      dates: `${day}T090000/${day}T091500`,
      details: `You added this to Buy later in CartWatch.${price}\n${hold.url}`,
    });
    return `https://calendar.google.com/calendar/render?${params}`;
  }

  // --- Export ---

  function orderStatus(o) {
    if (o.cancelled) return 'Cancelled';
    if (isReturnPending(o)) return 'Return in progress';
    if (o.refundUnknown && !(o.refundedAmount > 0)) return 'Partly refunded, amount not shown by Amazon';
    if (o.refundedAmount > 0) return (o.refundedAmount >= o.amount ? 'Refunded' : 'Partly refunded') + (o.refundToBalance > 0 ? ' to Amazon balance' : '');
    if (isFreeOfCharge(o)) return 'Nothing charged to card';
    return '';
  }

  // optional columns are left out when no order in the range has a value for them.
  const EXPORT_COLUMNS = [
    { title: 'Date', get: o => o.date },
    { title: 'Order ID', get: o => o.id || '' },
    { title: 'Items', get: o => orderNames(o).join('; ') },
    { title: 'Number of items', get: o => orderNames(o).length },
    { title: 'Category (estimated)', get: o => orderCategory(o) },
    { title: 'Subscribe & Save', optional: true, get: (o, ctx) => (isSubscribed(o, ctx.subs) ? 'Yes' : '') },
    { title: 'Recipient', optional: true, get: o => o.shipTo || '' },
    { title: 'Payment method', optional: true, get: o => o.paymentMethod || '' },
    { title: 'Order total', get: o => (o.amount || 0).toFixed(2) },
    { title: 'Paid from balance', optional: true, get: o => (o.paidFromBalance ? o.paidFromBalance.toFixed(2) : '') },
    { title: 'Refunded', get: o => (o.refundedAmount || 0).toFixed(2) },
    { title: 'Net', get: o => netAmount(o).toFixed(2) },
    { title: 'Status', get: o => orderStatus(o) },
    { title: 'Order link', get: (o, ctx) => (o.id ? orderUrl(ctx.origin, o.id) : '') },
  ];

  const orderNames = o => (o.productNames?.length ? o.productNames : [o.productName].filter(Boolean));
  const orderUrl = (origin, id) => `${origin}/gp/your-account/order-details?orderID=${encodeURIComponent(id)}`;

  // Returns { header, rows, net } for the orders from one month to another, oldest first.
  function exportTable(orders, fromYm, toYm, ctx) {
    const list = Object.values(orders || {})
      .filter(o => { const m = o.date?.slice(0, 7); return m && m >= fromYm && m <= toYm; })
      .sort((a, b) => a.date.localeCompare(b.date));
    const full = list.map(o => EXPORT_COLUMNS.map(c => c.get(o, ctx)));
    const keep = EXPORT_COLUMNS.map((c, i) => !c.optional || full.some(r => r[i]));
    return {
      header: EXPORT_COLUMNS.filter((c, i) => keep[i]).map(c => c.title),
      rows: full.map(r => r.filter((v, i) => keep[i])),
      net: list.reduce((t, o) => t + netAmount(o), 0),
    };
  }

  // Text that starts like a formula gets a leading quote so a spreadsheet shows it as text.
  const safeCell = v => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

  function toCsv({ header, rows }) {
    return [header, ...rows]
      .map(r => r.map(v => { const s = safeCell(String(v)); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(','))
      .join('\r\n');
  }

  function toTsv({ header, rows }) {
    return [header, ...rows]
      .map(r => r.map(v => safeCell(String(v).replace(/[\t\r\n]+/g, ' '))).join('\t'))
      .join('\n');
  }

  return {
    DAY, LOCALE, ORIGINS, DEFAULT_SETTINGS, settingsFor, balanceKind, balanceKey, mergeBalance, matchBalance, applyBalance, refundedToCard, fullPrice,
    ymd, offsetMonth, parseOrderDate, parseAmount, fmtMoney, sumRefunds, isFreeOfCharge, netAmount, budgetSummary,
    monthKey, monthIsFresh, monthIsSettled, skipSettled, scanProgress, unreadMonths, monthIsCovered, ordersForSite, withoutDoubles, refreshStartMonth, isReturnPending, returnsSummary,
    parseReturn, returnAmount, mergeReturns, applyReturns,
    asinFromUrl, itemAsin, nameMatches, matchItemPrices, repeatItems, filterItems, lastPurchase, similarSearchUrl, parsePriceFromHtml,
    isBuyNowLabel, isAddToDeliveryLabel, reachesLimit, shouldPause, shortTitle, cleanTitle, makeHold, activeHold, holdsSummary, markBought, heldAsinsOrdered, calendarUrl,
    parseCount, lowReviews, addCompare, fillCompare, sortCompare, bestCompare, shortFeatures, sameCompare,
    categorize, isReload, splitUnlikely, priceMoved, fmtWhole, untilText, budgetParts, cartTotalFromText, exportTable, orderUrl, toCsv, toTsv,
  };
})();

if (typeof module !== 'undefined') module.exports = globalThis.CartWatchLib;
