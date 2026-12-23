// The Holds, Returns and Prices tabs, plus the Export and Settings windows.
// popup.js owns the Orders and Trends tabs and calls CartWatchViews.render(tab).

globalThis.CartWatchViews = (() => {
  const L = globalThis.CartWatchLib;
  const $ = id => document.getElementById(id);
  let requestScan = () => {};
  let checking = new Set();

  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n[k] = v;
    }
    n.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
    return n;
  }
  const link = (href, text, cls = 'row-btn') => el('a', { href, target: '_blank', rel: 'noopener', class: cls }, text);
  const btn = (text, onclick, cls = 'row-btn') => el('button', { onclick, class: cls }, text);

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

  function priceLine(h) {
    if (h.price === null) return el('div', { class: 'row-meta' }, 'No price was shown when you held this.');
    const was = `Held at ${L.fmtMoney(h.symbol, h.price)}`;
    if (!h.checkedAt) return el('div', { class: 'row-meta' }, was);
    if (h.priceNow === null) return el('div', { class: 'row-meta' }, `${was}. Couldn't read the price today.`);
    const now = L.fmtMoney(h.symbol, h.priceNow);
    if (h.priceNow === h.price) return el('div', { class: 'row-meta' }, `${was}. Same price on ${tsDate(h.checkedAt)}.`);
    const down = h.priceNow < h.price;
    return el('div', { class: 'row-meta' }, `${was}. `,
      el('strong', { class: down ? 'good' : 'bad' }, `Now ${now}, ${down ? 'down' : 'up'} ${L.fmtMoney(h.symbol, h.priceNow - h.price)}`));
  }

  function holdRow(h) {
    const due = h.status === 'due';
    const check = btn(checking.has(h.id) ? 'Checking...' : 'Check price', () => {
      checking.add(h.id);
      render('holds');
      chrome.runtime.sendMessage({ type: 'checkPrice', id: h.id }, () => {
        void chrome.runtime.lastError;
        checking.delete(h.id);
        render('holds');
      });
    });
    check.disabled = checking.has(h.id);
    return el('li', { class: 'row' + (due ? ' row-due' : '') },
      el('div', { class: 'row-title', title: h.title }, h.title),
      priceLine(h),
      el('div', { class: 'row-meta' }, due ? `Your wait ended ${tsDate(h.dueAt)}. Still want it?` : `On hold until ${tsDate(h.dueAt)}`),
      el('div', { class: 'row-actions' },
        btn('Skip it', () => patchHold(h.id, { status: 'skipped' }), 'row-btn row-btn-main'),
        link(h.url, 'Open on Amazon'),
        due ? btn('Wait 1 more week', () => patchHold(h.id, { status: 'waiting', dueAt: Date.now() + 7 * L.DAY }))
            : link(L.calendarUrl(h), 'Add to Google Calendar'),
        check,
        btn('I bought it', () => patchHold(h.id, { status: 'bought' }))));
  }

  async function renderHolds() {
    const { holds } = await getData();
    const s = L.holdsSummary(holds);
    const totals = Object.entries(s.skippedTotals).map(([sym, n]) => L.fmtMoney(sym, n)).join(' + ');
    $('holds-summary').textContent = s.skippedCount
      ? `You've skipped ${s.skippedCount} ${s.skippedCount === 1 ? 'item' : 'items'} worth ${totals}.`
      : 'Items you skip will be added up here.';
    const list = $('holds-list');
    list.replaceChildren(...[...s.due, ...s.waiting].map(holdRow));
    if (!list.children.length) {
      list.append(el('li', { class: 'empty-state' }, 'Nothing on hold. On an Amazon product page, click "Hold this for later".'));
    }
    const on = await chrome.permissions.contains({ permissions: ['notifications'] });
    $('reminders-row').style.display = on ? 'none' : '';
  }

  // --- Returns ---

  async function renderReturns() {
    const { orders, origin, symbol } = await getData();
    const s = L.returnsSummary(orders);
    $('returns-pending-total').textContent = L.fmtMoney(symbol, s.pendingTotal);
    $('returns-refunded-total').textContent = L.fmtMoney(symbol, s.refundedTotal);
    $('returns-link').href = `${origin}/your-returns`;
    const orderLink = o => (o.id ? link(L.orderUrl(origin, o.id), 'View order') : null);
    const row = (o, status, amount) => el('li', { class: 'row' },
      el('div', { class: 'row-split' }, el('div', { class: 'row-title', title: orderName(o) }, orderName(o)), el('strong', {}, L.fmtMoney(symbol, amount))),
      el('div', { class: 'row-split' }, el('div', { class: 'row-meta' }, `Ordered ${shortDate(o.date)}. ${status}`), orderLink(o)));
    const fill = (id, rows, empty) => $(id).replaceChildren(...(rows.length ? rows : [el('li', { class: 'empty-state' }, empty)]));
    fill('returns-pending', s.pending.map(o => row(o, 'Return started, no refund yet.', o.amount)), 'No returns waiting for a refund.');
    fill('returns-refunded', s.refunded.map(o => row(o, !(o.refundedAmount > 0) ? 'Partly refunded. Amount not shown in the order list.' : o.refundedAmount >= o.amount ? 'Fully refunded.' : 'Partly refunded.', o.refundedAmount || 0)), 'No refunds found in the months scanned.');
  }

  // --- Prices ---

  async function setSubscribed(key, value) {
    const { subs } = await get({ subs: {} });
    await chrome.storage.local.set({ subs: { ...subs, [key]: value } });
  }

  function priceRow(i, origin, symbol) {
    const pct = Math.round(i.changePct);
    const change = i.quantityChanged ? el('span', { class: 'row-meta' }, 'Quantity may differ')
      : pct === 0 ? el('span', { class: 'row-meta' }, 'No change')
      : el('strong', { class: pct > 0 ? 'bad' : 'good' }, `${pct > 0 ? 'Up' : 'Down'} ${Math.abs(pct)}%`);
    return el('li', { class: 'row' },
      el('div', { class: 'row-split' }, el('div', { class: 'row-title', title: i.name }, i.name), change),
      el('div', { class: 'row-meta' }, `${L.fmtMoney(symbol, i.first.amount)} in ${monthYear(i.first.date)}, ${L.fmtMoney(symbol, i.last.amount)} in ${monthYear(i.last.date)}. Bought ${i.count} times.`,
        i.subscribed ? el('span', { class: 'sub-tag' }, 'Subscribe & Save') : null),
      el('div', { class: 'row-actions' },
        i.asin ? link(`${origin}/dp/${i.asin}`, 'Open on Amazon') : null,
        link(L.similarSearchUrl(origin, i.name), 'Find substitutes'),
        btn(i.subscribed ? 'Not Subscribe & Save' : 'Mark as Subscribe & Save', () => setSubscribed(i.key, !i.subscribed))));
  }

  async function renderPrices() {
    const { orders, subs, origin, symbol } = await getData();
    const all = L.repeatItems(orders, subs);
    // Read the controls after loading, so fast typing always shows the latest text.
    const subsOnly = $('prices-subs').checked;
    const items = L.filterItems(all, { query: $('prices-search').value, sort: $('prices-sort').value, subsOnly });
    const empty = !all.length ? 'No repeat purchases found yet. Scan the last 12 months to look for them.'
      : subsOnly && !all.some(i => i.subscribed) ? 'No Subscribe & Save items found yet. Scan the last 12 months, or untick the box and mark items yourself.'
      : 'No items match.';
    $('prices-list').replaceChildren(...(items.length ? items.map(i => priceRow(i, origin, symbol)) : [el('li', { class: 'empty-state' }, empty)]));
    $('prices-count').textContent = items.length;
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
    for (const id of ['export-overlay', 'settings-overlay']) {
      const close = () => { $(id).style.display = 'none'; };
      $(id).addEventListener('click', e => { if (e.target === $(id)) close(); });
      $(id).querySelector('.help-close').addEventListener('click', close);
    }
    $('reminders-btn').addEventListener('click', async () => {
      await chrome.permissions.request({ permissions: ['notifications'] });
      renderHolds();
    });
    $('prices-search').addEventListener('input', renderPrices);
    $('prices-sort').addEventListener('change', renderPrices);
    $('prices-subs').addEventListener('change', renderPrices);
    $('prices-scan').addEventListener('click', () => {
      requestScan({ startMonth: L.offsetMonth(thisMonth(), -12), targetMonth: thisMonth(), force: true });
    });
  }

  // What "Update Amazon Orders" should read while one of these tabs is open.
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
