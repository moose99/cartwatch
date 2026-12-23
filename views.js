// The Holds, Returns and Prices tabs, plus the Export and Settings windows.
// popup.js owns the Orders and Trends tabs and calls CartWatchViews.render(tab).

globalThis.CartWatchViews = (() => {
  const L = globalThis.CartWatchLib;
  const $ = id => document.getElementById(id);
  let requestScan = () => {};
  let checking = new Set();

  const { el, icon, categoryTile } = globalThis.CartWatchUI;
  const extLink = (href, glyph, text) => el('a', { href, target: '_blank', rel: 'noopener', class: 'text-btn' }, icon(glyph, 15), text);
  const act = (glyph, text, onclick, disabled) => el('button', { onclick, disabled: !!disabled, class: 'text-btn' }, icon(glyph, 15), text);
  const btn = (text, onclick, cls) => el('button', { onclick, class: `btn ${cls}` }, text);

  const get = keys => chrome.storage.local.get(keys);
  const getData = async () => {
    const d = await get({ orders: {}, holds: [], settings: {}, subs: {}, amazonOrigin: null, completedMonths: {} });
    d.origin = d.amazonOrigin || 'https://www.amazon.com';
    d.symbol = L.ORIGINS[d.origin].symbol;
    d.orders = L.ordersForSite(d.orders, d.origin);
    d.settings = { ...L.DEFAULT_SETTINGS, ...d.settings };
    return d;
  };
  const shortDate = iso => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  };
  const monthYear = iso => {
    const [y, m] = iso.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  };
  const tsDate = ts => shortDate(L.ymd(new Date(ts)));
  const orderName = o => (o.productNames?.length > 1 ? `${o.productNames[0]} +${o.productNames.length - 1} more` : o.productName || 'Unknown order');

  // --- Holds ---

  async function patchHold(id, patch) {
    const { holds } = await get({ holds: [] });
    await chrome.storage.local.set({ holds: holds.map(h => (h.id === id ? { ...h, ...patch } : h)) });
  }

  // What the last price check found. Nothing to say until there has been one.
  function priceLine(h) {
    if (h.price === null) return el('div', { class: 'hold-when' }, 'No price was shown when you held this.');
    if (!h.checkedAt) return null;
    if (h.priceNow === null) return el('div', { class: 'hold-when' }, "Couldn't read the price today.");
    if (h.priceNow === h.price) return el('div', { class: 'hold-when' }, `Same price on ${tsDate(h.checkedAt)}.`);
    const down = h.priceNow < h.price;
    return el('div', { class: `hold-when ${down ? 'good' : 'bad'}` },
      `Now ${L.fmtMoney(h.symbol, h.priceNow)}, ${down ? 'down' : 'up'} ${L.fmtMoney(h.symbol, h.priceNow - h.price)}`);
  }

  function checkPrice(h) {
    checking.add(h.id);
    render('holds');
    chrome.runtime.sendMessage({ type: 'checkPrice', id: h.id }, () => {
      void chrome.runtime.lastError;
      checking.delete(h.id);
      render('holds');
    });
  }

  function holdRow(h) {
    const due = h.status === 'due';
    const when = new Date(h.dueAt);
    return el('li', { class: 'hold' + (due ? ' hold-due' : '') },
      el('div', { class: 'hold-top' },
        el('div', { class: 'date-tile', 'aria-hidden': 'true' },
          el('b', {}, when.toLocaleDateString(undefined, { month: 'short' })), el('span', {}, String(when.getDate()))),
        el('div', { class: 'hold-text' },
          el('div', { class: 'hold-name', title: h.title }, h.title),
          el('div', { class: 'hold-when', title: tsDate(h.dueAt) }, due ? `Your wait ended ${tsDate(h.dueAt)}. Still want it?` : `Decide ${L.untilText(h.dueAt)}`),
          priceLine(h)),
        h.price !== null && el('span', { class: 'hold-price' }, L.fmtMoney(h.symbol, h.price))),
      el('div', { class: 'hold-main' },
        btn('Skip it', () => patchHold(h.id, { status: 'skipped' }), 'btn-main'),
        btn('I bought it', () => patchHold(h.id, { status: 'bought' }), 'btn-line')),
      el('div', { class: 'hold-links' },
        extLink(h.url, 'open', 'Open on Amazon'),
        act('tag', checking.has(h.id) ? 'Checking...' : 'Check price', () => checkPrice(h), checking.has(h.id)),
        due ? act('clock', 'Wait 1 more week', () => patchHold(h.id, { status: 'waiting', dueAt: Date.now() + 7 * L.DAY }))
            : extLink(L.calendarUrl(h), 'calendar', 'Add to calendar')));
  }

  const sumText = totals => Object.entries(totals).map(([sym, n]) => L.fmtMoney(sym, n)).join(' + ');

  async function renderHolds() {
    const { holds } = await getData();
    const s = L.holdsSummary(holds);
    const active = [...s.due, ...s.waiting];
    const held = {};
    for (const h of active) if (h.price !== null) held[h.symbol] = (held[h.symbol] || 0) + h.price;

    const n = active.length;
    $('holds-headline').textContent = !n ? 'Nothing on hold' : Object.keys(held).length ? `${sumText(held)} on hold` : `${n} on hold`;
    $('holds-count').textContent = !n ? 'On an Amazon product page, click "Hold this for later".'
      : s.due.length ? `${s.due.length === 1 ? '1 item is' : `${s.due.length} items are`} ready for a decision.`
      : `${n === 1 ? "1 item you haven't" : `${n} items you haven't`} paid for.`;
    $('holds-summary').textContent = s.skippedCount
      ? `You've skipped ${s.skippedCount} ${s.skippedCount === 1 ? 'item' : 'items'} worth ${sumText(s.skippedTotals)}.`
      : 'Items you skip will be added up here.';
    $('holds-list').replaceChildren(...active.map(holdRow));
    const on = await chrome.permissions.contains({ permissions: ['notifications'] });
    $('reminders-row').style.display = on ? 'none' : '';
  }

  // --- Returns ---

  async function renderReturns() {
    const { orders, origin, symbol } = await getData();
    const s = L.returnsSummary(orders);
    const n = s.pending.length;
    $('returns-headline').textContent = n ? `${L.fmtMoney(symbol, s.pendingTotal)} due back` : s.refunded.length ? 'No refunds due' : 'No returns found';
    $('returns-sub').textContent = n ? `${n === 1 ? '1 return is' : `${n} returns are`} still waiting for a refund.`
      : s.refunded.length ? 'Amazon has paid back every return we found.' : 'None in the months scanned so far.';
    $('returns-refunded-total').textContent = L.fmtMoney(symbol, s.refundedTotal);
    $('returns-link').href = `${origin}/your-returns`;

    const row = (o, status, amount) => el(o.id ? 'a' : 'div', {
      class: 'item', ...(o.id && { href: L.orderUrl(origin, o.id), target: '_blank', rel: 'noopener', title: 'Open this order on Amazon' }),
    }, categoryTile(o.productNames?.[0] || o.productName || ''),
      el('span', { class: 'item-text' },
        el('span', { class: 'item-name' }, orderName(o)),
        el('span', { class: 'item-note' }, `${shortDate(o.date)}, ${status}`)),
      amount !== null && el('span', { class: 'amount' }, L.fmtMoney(symbol, amount)),
      o.id && icon('right', 14));

    const nodes = [];
    if (n) nodes.push(el('h2', { class: 'day' }, 'Waiting for a refund'), ...s.pending.map(o => row(o, 'return started', o.amount)));
    let month = null;
    for (const o of s.refunded) {
      if (o.date.slice(0, 7) !== month) {
        const label = new Date(`${o.date.slice(0, 7)}-01T00:00`).toLocaleDateString(undefined,
          { month: 'long', year: o.date.startsWith(String(new Date().getFullYear())) ? undefined : 'numeric' });
        nodes.push(el('h2', { class: 'day' }, month === null ? `Ordered in ${label}` : label));
        month = o.date.slice(0, 7);
      }
      nodes.push(!(o.refundedAmount > 0) ? row(o, 'partly refunded, amount not shown', null)
        : row(o, o.refundedAmount >= o.amount ? 'fully refunded' : 'partly refunded', o.refundedAmount));
    }
    $('returns-list').replaceChildren(...(nodes.length ? nodes : [el('p', { class: 'empty' }, 'Returns and refunds will show up here after a scan.')]));
  }

  // --- Prices ---

  async function setSubscribed(key, value) {
    const { subs } = await get({ subs: {} });
    await chrome.storage.local.set({ subs: { ...subs, [key]: value } });
  }

  function priceRow(i, origin, symbol) {
    const pct = Math.round(i.changePct), diff = i.last.amount - i.first.amount;
    const dir = pct > 0 ? 'up' : pct < 0 ? 'down' : '';
    const top = Math.max(i.first.amount, i.last.amount);
    const sameMonth = i.first.date.slice(0, 7) === i.last.date.slice(0, 7);
    const when = iso => (sameMonth ? shortDate(iso) : monthYear(iso));
    const bar = (amount, cls) => { const b = el('i', { class: cls }); b.style.width = (amount / top) * 100 + '%'; return b; };
    return el('li', { class: 'price' }, categoryTile(i.name),
      el('div', { class: 'price-body' },
        el('div', { class: 'price-line' },
          el('span', { class: 'item-name', title: i.name }, i.name),
          !i.quantityChanged && dir && el('span', { class: `price-change ${dir === 'up' ? 'bad' : 'good'}` }, `${dir === 'up' ? '+' : '-'}${L.fmtMoney(symbol, diff)}`)),
        el('div', { class: 'price-line price-meta' },
          el('span', {}, `Bought ${i.count} times`,
            el('button', {
              class: 'sub-toggle', 'aria-pressed': String(i.subscribed), title: i.subscribed ? 'Click if this is not a Subscribe & Save item' : 'Mark this as a Subscribe & Save item',
              onclick: () => setSubscribed(i.key, !i.subscribed),
            }, i.subscribed ? 'Subscribe & Save' : '+ Subscribe & Save')),
          el('span', {}, i.quantityChanged ? 'Quantity may differ' : dir ? `${dir === 'up' ? 'Up' : 'Down'} ${Math.abs(pct)}%` : 'No change')),
        el('div', { class: 'then-now' },
          el('span', {}, when(i.first.date)), bar(i.first.amount, ''), el('span', {}, L.fmtMoney(symbol, i.first.amount)),
          el('span', {}, when(i.last.date)), bar(i.last.amount, i.quantityChanged ? '' : dir), el('span', {}, L.fmtMoney(symbol, i.last.amount))),
        el('div', { class: 'price-links' },
          extLink(L.similarSearchUrl(origin, i.name), 'search', 'Find substitutes'),
          i.asin && extLink(`${origin}/dp/${i.asin}`, 'open', 'Open on Amazon'))));
  }

  let reviewing = false; // showing the set-aside items instead of the regular ones

  async function renderPrices() {
    const { orders, subs, origin, symbol } = await getData();
    const all = L.repeatItems(orders, subs);
    const { regular, setAside } = L.splitUnlikely(all);
    if (!setAside.length) reviewing = false;
    $('prices-headline').textContent = {
      up: 'Your regulars cost more', down: 'Your regulars cost less', steady: 'Prices are holding steady', none: 'No regulars yet',
    }[L.priceDirection(regular)];

    // Read the controls after loading, so fast typing always shows the latest text.
    const subsOnly = $('prices-subs').getAttribute('aria-pressed') === 'true';
    const query = $('prices-search').value;
    // A search looks through everything, so a set-aside item can still be found.
    const pool = query.trim() ? all : reviewing ? setAside : regular;
    const items = L.filterItems(pool, { query, sort: $('prices-sort').value, subsOnly });

    $('prices-aside').hidden = !setAside.length || !!query.trim();
    const count = `${setAside.length} ${setAside.length === 1 ? 'item' : 'items'} set aside.`;
    $('prices-aside-text').replaceChildren(el('strong', {}, count),
      reviewing ? ' These are probably a different size or count, or a gift card reload.' : ' The jumps look too big to be real prices.');
    $('prices-review').textContent = reviewing ? 'Done' : 'Review';

    const empty = !all.length ? 'Nothing bought more than once yet. Click Scan 12 months to look further back.'
      : subsOnly && !all.some(i => i.subscribed) ? 'No Subscribe & Save items found yet. Click Scan 12 months, or turn this filter off and mark items yourself.'
      : 'No items match.';
    $('prices-list').replaceChildren(...(items.length ? items.map(i => priceRow(i, origin, symbol)) : [el('li', { class: 'empty' }, empty)]));
    $('subs-link').href = `${origin}/auto-deliveries`;
  }

  // --- Export ---

  const thisMonth = () => L.ymd(new Date()).slice(0, 7);
  function exportRange() {
    const y = new Date().getFullYear();
    return {
      month: [thisMonth(), thisMonth()],
      year: [`${y}-01`, thisMonth()],
      last: [`${y - 1}-01`, `${y - 1}-12`],
      all: ['0000-00', '9999-99'],
    }[$('export-range').value];
  }

  async function renderExport() {
    const { orders, subs, origin, completedMonths, symbol } = await getData();
    const [from, to] = exportRange();
    const table = L.exportTable(orders, from, to, { origin, subs });
    const { rows, net } = table;
    $('export-summary').textContent = `${rows.length} ${rows.length === 1 ? 'order' : 'orders'}, ${L.fmtMoney(symbol, net)} after refunds`;
    $('export-csv').disabled = $('export-copy').disabled = rows.length === 0;
    $('export-status').textContent = '';
    const missing = [];
    if ($('export-range').value !== 'all') {
      for (let m = from; m <= to; m = L.offsetMonth(m, 1)) if (!L.monthIsCovered(m, completedMonths[L.monthKey(origin, m)])) missing.push(m);
    }
    $('export-missing').style.display = missing.length ? '' : 'none';
    $('export-missing-text').textContent = `${missing.length} ${missing.length === 1 ? 'month in this range has' : 'months in this range have'} not been fully scanned, so orders may be missing.`;
    return table;
  }

  function initExport() {
    $('export-btn').addEventListener('click', () => { $('export-overlay').style.display = 'flex'; renderExport(); });
    $('export-range').addEventListener('change', renderExport);
    $('export-scan').addEventListener('click', () => {
      const [from, to] = exportRange();
      $('export-overlay').style.display = 'none';
      requestScan({ startMonth: from, targetMonth: to, force: true });
    });
    $('export-csv').addEventListener('click', async () => {
      const table = await renderExport();
      // The leading mark tells Excel the file is UTF-8, so names and £ or ₹ read correctly.
      const url = URL.createObjectURL(new Blob(['\ufeff' + L.toCsv(table)], { type: 'text/csv' }));
      el('a', { href: url, download: `cartwatch-orders-${$('export-range').value === 'last' ? new Date().getFullYear() - 1 : L.ymd(new Date())}.csv` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      $('export-status').textContent = 'Saved to your downloads folder.';
    });
    $('export-copy').addEventListener('click', async () => {
      const table = await renderExport();
      try {
        await navigator.clipboard.writeText(L.toTsv(table));
        $('export-status').textContent = 'Copied. Paste it into any spreadsheet.';
      } catch (e) {
        $('export-status').textContent = "Couldn't copy. Use Download CSV instead.";
      }
    });
  }

  // --- Settings ---

  function initSettings() {
    const checks = { 'set-strip': 'strip', 'set-pause': 'pause', 'set-refresh': 'autoRefresh' };
    const numbers = { 'set-pause-min': ['pauseMin', 100000], 'set-pause-seconds': ['pauseSeconds', 120] };
    const save = async patch => {
      const { settings } = await get({ settings: {} });
      await chrome.storage.local.set({ settings: { ...settings, ...patch } });
    };
    $('settings-btn').addEventListener('click', async () => {
      const { settings, symbol } = await getData();
      for (const [id, key] of Object.entries(checks)) $(id).checked = settings[key];
      for (const [id, [key]] of Object.entries(numbers)) $(id).value = settings[key];
      $('set-symbol').textContent = symbol;
      $('settings-overlay').style.display = 'flex';
    });
    for (const [id, key] of Object.entries(checks)) $(id).addEventListener('change', e => save({ [key]: e.target.checked }));
    for (const [id, [key, max]] of Object.entries(numbers)) {
      $(id).addEventListener('change', e => {
        const v = Math.min(max, Math.max(0, parseFloat(e.target.value) || 0));
        e.target.value = v;
        save({ [key]: v });
      });
    }
  }

  // --- Setup ---

  function init(opts) {
    requestScan = opts.requestScan;
    initExport();
    initSettings();
    $('reminders-btn').addEventListener('click', async () => {
      await chrome.permissions.request({ permissions: ['notifications'] });
      renderHolds();
    });
    $('prices-search').addEventListener('input', renderPrices);
    $('prices-sort').addEventListener('change', renderPrices);
    $('prices-subs').addEventListener('click', e => {
      e.currentTarget.setAttribute('aria-pressed', String(e.currentTarget.getAttribute('aria-pressed') !== 'true'));
      renderPrices();
    });
    $('prices-review').addEventListener('click', () => { reviewing = !reviewing; renderPrices(); });
    $('prices-scan').addEventListener('click', () => {
      requestScan({ startMonth: L.offsetMonth(thisMonth(), -12), targetMonth: thisMonth(), force: true });
    });
  }

  // What "Update orders" should read while one of these tabs is open.
  async function scanRange(tab) {
    const { orders } = await getData();
    if (tab === 'returns') {
      const start = L.refreshStartMonth(orders), recent = L.offsetMonth(thisMonth(), -2);
      return { startMonth: start < recent ? start : recent, targetMonth: thisMonth() };
    }
    return { startMonth: thisMonth(), targetMonth: thisMonth() };
  }

  const views = { holds: renderHolds, returns: renderReturns, prices: renderPrices };
  const render = tab => views[tab]?.();
  return { init, render, scanRange, tabs: Object.keys(views) };
})();
