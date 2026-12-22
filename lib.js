// Shared logic with no page or extension dependencies, so it can be unit tested
// with plain Node (see tests/lib.test.js). Loaded by the service worker, the
// CartWatch window and the content scripts.

globalThis.CartWatchLib = globalThis.CartWatchLib || (() => {
  const DAY = 24 * 60 * 60 * 1000;

  const ORIGINS = {
    'https://www.amazon.com':    { symbol: '$', label: 'USD' },
    'https://www.amazon.co.uk':  { symbol: '£', label: 'GBP' },
    'https://www.amazon.ca':     { symbol: '$', label: 'CAD' },
    'https://www.amazon.com.au': { symbol: '$', label: 'AUD' },
    'https://www.amazon.in':     { symbol: '₹', label: 'INR' },
  };

  const DEFAULT_SETTINGS = {
    strip: true,        // show the budget strip on Amazon pages
    pause: true,        // pause at Buy Now and Proceed to checkout
    pauseMin: 25,       // only pause at or above this price (or when it breaks the budget)
    pauseSeconds: 10,   // wait before "Buy anyway" can be clicked
    autoRefresh: true,  // refresh order totals in the background while on Amazon
  };

  // --- Dates ---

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

  function fmtMoney(symbol, n) {
    return symbol + Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  // Adds up explicit "Refund ... $X.XX" amounts in an order card's text.
  function sumRefunds(text) {
    const re = /\b(?:Item\s+refund|Refund(?:ed|\s+(?:issued|complete|total|received|amount))?)\s*[:\-]?\s*[$£₹]\s*(\d[\d,]*(?:\.\d{1,2})?)/gi;
    let sum = 0, m;
    while ((m = re.exec(text || '')) !== null) sum += parseFloat(m[1].replace(/,/g, ''));
    return sum;
  }

  const netAmount = o => Math.max(0, (o.amount || 0) - (o.refundedAmount || 0));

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

  // --- Scan freshness ---

  // A month that was already scanned still has to be read again while refunds can
  // reach it: the order count alone does not change when a refund is issued.
  function monthIsFresh(ym, scannedAt, now = Date.now()) {
    if (!scannedAt) return false;
    const [y, m] = ym.split('-').map(Number);
    const monthEnd = new Date(y, m, 1).getTime();
    if (scannedAt > monthEnd + 90 * DAY) return true;
    return now - scannedAt < 12 * 60 * 60 * 1000;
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
    return !!o.returnStarted && !o.cancelled && !o.refundComplete && !(o.refundedAmount > 0);
  }

  function returnsSummary(orders) {
    const byDate = (a, b) => b.date.localeCompare(a.date);
    const all = Object.values(orders || {}).filter(o => o.date && !o.cancelled);
    const pending = all.filter(isReturnPending).sort(byDate);
    const refunded = all.filter(o => o.refundedAmount > 0).sort(byDate);
    return {
      pending,
      refunded,
      pendingTotal: pending.reduce((s, o) => s + (o.amount || 0), 0),
      refundedTotal: refunded.reduce((s, o) => s + o.refundedAmount, 0),
    };
  }

  // --- Products and repeat purchases ---

  function asinFromUrl(url) {
    const m = String(url || '').match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?=[/?#]|$)/i);
    return m ? m[1].toUpperCase() : null;
  }

  const nameKey = n => n.toLowerCase().replace(/\s+/g, ' ').trim();

  // Finds products bought more than once and how their price moved. Order history
  // only shows order totals, so only single-product orders can be compared.
  function repeatItems(orders) {
    const singles = Object.values(orders || {}).filter(o =>
      o.date && !o.cancelled && o.amount > 0 && o.productNames?.length === 1);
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
      const ratio = last.amount / first.amount;
      const multiple = ratio >= 1 ? ratio : 1 / ratio;
      items.push({
        asin,
        name: last.productNames[0],
        count: buys.length,
        first: { date: first.date, amount: first.amount },
        last: { date: last.date, amount: last.amount },
        changePct: (ratio - 1) * 100,
        // A clean 2x, 3x... jump is more likely a different quantity than a price rise.
        quantityChanged: multiple > 1.9 && Math.abs(multiple - Math.round(multiple)) < 0.05,
      });
    }
    return items.sort((a, b) => (a.quantityChanged - b.quantityChanged) || (b.changePct - a.changePct));
  }

  function lastPurchase(orders, asin) {
    if (!asin) return null;
    let best = null;
    for (const o of Object.values(orders || {})) {
      if (o.cancelled || !o.asins?.includes(asin)) continue;
      if (!best || o.date > best.date) best = o;
    }
    if (!best) return null;
    return { date: best.date, amount: best.productNames?.length === 1 ? best.amount : null };
  }

  function similarSearchUrl(origin, name) {
    const words = name.replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 6);
    return `${origin}/s?k=${encodeURIComponent(words.join(' '))}`;
  }

  // Reads the main price out of a product page's HTML (the service worker has no DOM).
  function parsePriceFromHtml(html) {
    const blocks = ['corePriceDisplay_desktop_feature_div', 'corePrice_feature_div', 'corePrice_desktop', 'price_inside_buybox'];
    for (const id of blocks) {
      const at = html.indexOf(`id="${id}"`);
      if (at === -1) continue;
      const m = html.slice(at, at + 6000).match(/>\s*(?:&nbsp;|\s)*(?:[$£₹]|&#8377;|&pound;)\s*(\d[\d,]*(?:\.\d{1,2})?)\s*</);
      if (m) return parseFloat(m[1].replace(/,/g, ''));
    }
    return null;
  }

  // --- Pausing and holds ---

  function shouldPause({ settings, price, summary, hold }) {
    if (!settings.pause) return false;
    if (hold?.status === 'due') return false; // the wait is over, let it through
    if (hold?.status === 'waiting') return true;
    if (price == null) return true;
    if (summary && summary.budget > 0 && price > summary.remaining) return true;
    return price >= settings.pauseMin;
  }

  function makeHold({ asin, title, price, symbol, origin, days }, now = Date.now()) {
    return {
      id: `${asin}_${now}`, asin, title, price: price ?? null, symbol, origin,
      url: `${origin}/dp/${asin}`,
      addedAt: now, dueAt: now + days * DAY,
      status: 'waiting', // waiting | due | bought | skipped
      priceNow: null, checkedAt: null,
    };
  }

  function activeHold(holds, asin) {
    return (holds || []).find(h => h.asin === asin && (h.status === 'waiting' || h.status === 'due')) || null;
  }

  function holdsSummary(holds) {
    const by = s => (holds || []).filter(h => h.status === s);
    const skipped = by('skipped');
    return {
      due: by('due').sort((a, b) => a.dueAt - b.dueAt),
      waiting: by('waiting').sort((a, b) => a.dueAt - b.dueAt),
      skippedCount: skipped.length,
      // Grouped by currency symbol, because holds can come from different Amazon sites.
      skippedTotals: skipped.reduce((t, h) => { t[h.symbol] = (t[h.symbol] || 0) + (h.price || 0); return t; }, {}),
    };
  }

  // Opens a pre-filled Google Calendar event at 9:00 on the due date.
  function calendarUrl(hold) {
    const day = ymd(new Date(hold.dueAt)).replace(/-/g, '');
    const price = hold.price != null ? ` Price when held: ${fmtMoney(hold.symbol, hold.price)}.` : '';
    const params = new URLSearchParams({
      action: 'TEMPLATE',
      text: `Still want this? ${hold.title.slice(0, 80)}`,
      dates: `${day}T090000/${day}T091500`,
      details: `You put this on hold with CartWatch.${price}\n${hold.url}`,
    });
    return `https://calendar.google.com/calendar/render?${params}`;
  }

  // --- Export ---

  const EXPORT_HEADER = ['Date', 'Order ID', 'Items', 'Recipient', 'Payment method', 'Order total', 'Refunded', 'Net', 'Status'];

  function orderStatus(o) {
    if (o.cancelled) return 'Cancelled';
    if (isReturnPending(o)) return 'Return in progress';
    if (o.refundedAmount > 0) return o.refundedAmount >= o.amount ? 'Refunded' : 'Partly refunded';
    return '';
  }

  function exportRows(orders, fromYm, toYm) {
    return Object.values(orders || {})
      .filter(o => { const m = o.date?.slice(0, 7); return m && m >= fromYm && m <= toYm; })
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(o => [
        o.date, o.id || '',
        (o.productNames?.length ? o.productNames : [o.productName || '']).join('; '),
        o.shipTo || '', o.paymentMethod || '',
        (o.amount || 0).toFixed(2), (o.refundedAmount || 0).toFixed(2), netAmount(o).toFixed(2),
        orderStatus(o),
      ]);
  }

  // Text that starts like a formula gets a leading quote so a spreadsheet shows it as text.
  const safeCell = v => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

  function toCsv(rows) {
    return [EXPORT_HEADER, ...rows]
      .map(r => r.map(v => { const s = safeCell(String(v)); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(','))
      .join('\r\n');
  }

  function toTsv(rows) {
    return [EXPORT_HEADER, ...rows]
      .map(r => r.map(v => safeCell(String(v).replace(/[\t\r\n]+/g, ' '))).join('\t'))
      .join('\n');
  }

  return {
    DAY, ORIGINS, DEFAULT_SETTINGS,
    ymd, offsetMonth, parseOrderDate, parseAmount, fmtMoney, sumRefunds, netAmount, budgetSummary,
    monthIsFresh, refreshStartMonth, isReturnPending, returnsSummary,
    asinFromUrl, repeatItems, lastPurchase, similarSearchUrl, parsePriceFromHtml,
    shouldPause, makeHold, activeHold, holdsSummary, calendarUrl,
    exportRows, toCsv, toTsv,
  };
})();

if (typeof module !== 'undefined') module.exports = globalThis.CartWatchLib;
