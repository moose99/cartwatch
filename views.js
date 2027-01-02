// The Holds, Returns and Prices tabs, plus the Export and Settings windows.
// popup.js owns the Orders and Trends tabs and calls CartWatchViews.render(tab).

globalThis.CartWatchViews = (() => {
  const L = globalThis.CartWatchLib;
  const $ = id => document.getElementById(id);
  let requestScan = () => {}, isScanning = () => false, onRange = () => {};
  let checking = new Set();

  const UI = globalThis.CartWatchUI;
  const { el, icon, categoryTile, extLink, rowLinks, openOrder, openItem } = UI;
  const act = (glyph, text, onclick, disabled) => el('button', { onclick, disabled: !!disabled, class: 'text-btn' }, icon(glyph, 15), text);
  const btn = (text, onclick, cls) => el('button', { onclick, class: `btn ${cls}` }, text);

  const get = keys => chrome.storage.local.get(keys);
  const getData = async () => {
    const d = await get({ orders: {}, holds: [], settings: {}, subs: {}, amazonOrigin: null, completedMonths: {}, returns: {} });
    d.origin = d.amazonOrigin || 'https://www.amazon.com';
    d.symbol = L.ORIGINS[d.origin].symbol;
    d.orders = L.ordersForSite(d.orders, d.origin);
    d.settings = L.settingsFor(d.origin, d.settings);
    return d;
  };
  const shortDate = iso => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(L.LOCALE, { month: 'short', day: 'numeric' });
  };
  const monthYear = iso => {
    const [y, m] = iso.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString(L.LOCALE, { month: 'short', year: 'numeric' });
  };
  const longDate = iso => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(L.LOCALE, { month: 'short', day: 'numeric', year: 'numeric' });
  };
  const tsDate = ts => shortDate(L.ymd(new Date(ts)));
  // Which item an order is named after: the first one, or the one that was searched for.
  const namedItem = (o, query) => Math.max(0, query ? (o.productNames || []).findIndex(n => L.nameMatches(n, query)) : 0);
  // The name an order goes by. While searching, that is the item that was found.
  const orderName = (o, query = '') => {
    if (o.productNames?.length > 1) return `${o.productNames[namedItem(o, query)]} +${o.productNames.length - 1} more`;
    return o.productName || 'Unknown order';
  };

  // Fills a tab's "Everyone" chip and returns only the orders of the people still ticked.
  // people: a set of those with something to show on the tab, so that picking one never
  // gives an empty list. Orders of anyone else count only under "Everyone".
  const lastPeople = {};
  function filterByPerson(tab, orders, excluded, onChange, people) {
    const gone = [...(lastPeople[tab] || [])].some(n => !people.has(n));
    lastPeople[tab] = people;
    // The one person picked has nothing left here, or there is no menu to change it back.
    if (people.size < 2 || (gone && [...people].every(n => excluded.has(n)))) excluded.clear();
    const button = $(`${tab}-people-btn`);
    UI.fillChecks($(`${tab}-people-menu`), people, excluded, 'Everyone', onChange);
    // Prices has the least room, so "2 of 4 people" is just "2 people" there.
    const label = UI.peopleLabel(people, excluded);
    UI.chipLabel(button, tab === 'prices' ? label.replace(/ of \d+ people$/, ' people') : label, excluded.size > 0);
    button.parentElement.hidden = people.size < 2;
    return !excluded.size ? orders : Object.fromEntries(Object.entries(orders).filter(([, o]) => !o.shipTo || (people.has(o.shipTo) && !excluded.has(o.shipTo))));
  }

  // --- Holds ---

  async function patchHold(id, patch) {
    const { holds } = await get({ holds: [] });
    await chrome.storage.local.set({ holds: holds.map(h => (h.id === id ? { ...h, ...patch } : h)) });
  }

  // What the last price check found. Nothing to say until there has been one.
  function priceLine(h) {
    if (h.price === null) return el('div', { class: 'item-note' }, 'No price was shown when you added this.');
    if (!h.checkedAt) return null;
    if (h.priceNow === null) return el('div', { class: 'item-note' }, "Couldn't read the price today.");
    if (h.priceNow === h.price) return el('div', { class: 'item-note' }, `Same price on ${tsDate(h.checkedAt)}.`);
    const down = h.priceNow < h.price;
    return el('div', { class: `item-note ${down ? 'good' : 'bad'}` },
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
    return el('li', { class: 'entry hold' + (due ? ' hold-due' : '') },
      el('div', { class: 'item' },
        categoryTile(h.title),
        el('div', { class: 'item-text' },
          el('span', { class: 'item-name', title: h.title }, h.title),
          h.dueAt !== null && el('span', { class: 'item-note' }, due ? `Reminder from ${tsDate(h.dueAt)}. Still want it?` : `Reminder ${tsDate(h.dueAt)}, ${L.untilText(h.dueAt)}`),
          priceLine(h)),
        h.price !== null && el('span', { class: 'amount' }, L.fmtMoney(h.symbol, h.price))),
      rowLinks(
        btn('Remove', () => patchHold(h.id, { status: 'skipped' }), 'btn-main btn-xs'),
        openItem(h.origin, h.asin),
        act('tag', checking.has(h.id) ? 'Checking...' : 'Check price', () => checkPrice(h), checking.has(h.id)),
        due ? act('clock', 'Remind in 1 week', () => patchHold(h.id, { status: 'waiting', dueAt: Date.now() + 7 * L.DAY }))
          : h.dueAt !== null && extLink(L.calendarUrl(h), 'calendar', 'Add to calendar')));
  }

  const sumText = totals => Object.entries(totals).map(([sym, n]) => L.fmtMoney(sym, n)).join(' + ');

  async function renderHolds() {
    const { holds } = await getData();
    const s = L.holdsSummary(holds);
    const active = [...s.due, ...s.waiting];
    const held = {};
    for (const h of active) if (h.price !== null) held[h.symbol] = (held[h.symbol] || 0) + h.price;

    const n = active.length;
    $('holds-headline').textContent = !n ? 'Nothing to buy later'
      : `${n} ${n === 1 ? 'item' : 'items'} to buy later${Object.keys(held).length ? `, totaling ${sumText(held)}` : ''}`;
    $('holds-count').hidden = !!n;
    $('holds-count').textContent = 'On an Amazon product page, click "Add to Buy later".';
    // An item held without a price can't add to the money kept.
    const kept = Object.fromEntries(Object.entries(s.skippedTotals).filter(([, sum]) => sum > 0));
    const items = `${s.skippedCount} ${s.skippedCount === 1 ? 'item' : 'items'}`;
    $('holds-summary').hidden = !s.skippedCount;
    $('holds-summary').textContent = Object.keys(kept).length ? `You kept ${sumText(kept)} by not buying ${items}.` : `You decided not to buy ${items}.`;
    const query = $('holds-search').value.trim(), found = active.filter(h => L.nameMatches(h.title, query));
    $('holds-search').parentElement.hidden = !n;
    $('holds-list').replaceChildren(...(n && !found.length ? [el('li', { class: 'empty' }, `Nothing in Buy later matches "${query}".`)] : found.map(holdRow)));
  }

  // --- Returns ---

  const excludedReturns = new Set(); // ship-to names the user has unticked

  async function renderReturns() {
    const { orders, returns, origin, symbol } = await getData();
    const everyone = L.returnsSummary(orders, returns[origin]?.items), buyer = new Map(Object.values(orders).map(o => [o.id, o.shipTo]));
    const people = new Set([...everyone.pending, ...everyone.refunded, ...[...everyone.waiting, ...everyone.done].map(r => ({ shipTo: buyer.get(r.orderId) }))].map(o => o.shipTo).filter(Boolean));
    const shown = filterByPerson('returns', orders, excludedReturns, renderReturns, people);
    // Amazon's returns page doesn't say who an item was for. The order does, if it is saved.
    const known = new Set(Object.values(orders).map(o => o.id)), kept = new Set(Object.values(shown).map(o => o.id));
    const s = L.returnsSummary(shown, (returns[origin]?.items || []).filter(r => kept.has(r.orderId) || !known.has(r.orderId)));
    const filtered = excludedReturns.size > 0;
    const wrap = $('returns-people-btn').parentElement;
    wrap.parentElement.hidden = wrap.hidden;
    const n = s.pending.length + s.waiting.length, any = s.refunded.length + s.done.length > 0;
    $('returns-headline').textContent = n ? `${L.fmtMoney(symbol, s.pendingTotal)} due back` : any ? 'No refunds due' : 'No returns found';
    $('returns-sub').textContent = n ? `${n === 1 ? '1 return is' : `${n} returns are`} still waiting for a refund.`
      : any ? 'Amazon has paid back every return we found.' : filtered ? 'None for the people you picked.' : 'None in the months scanned so far.';
    $('returns-refunded-total').textContent = L.fmtMoney(symbol, s.refundedTotal);
    $('returns-link').href = `${origin}/your-returns`;

    // A search only narrows the list, not the totals above it.
    const query = $('returns-search').value.trim(), total = n + s.refunded.length + s.done.length;
    $('returns-search').parentElement.hidden = !total;
    for (const k of ['waiting', 'done']) s[k] = s[k].filter(r => L.nameMatches(r.name, query));
    for (const k of ['pending', 'refunded']) s[k] = s[k].filter(o => [o.productName, ...(o.productNames || [])].some(name => L.nameMatches(name, query)));

    const row = (id, asin, name, note, amount) => el('div', { class: 'entry' },
      el('div', { class: 'item' }, categoryTile(name),
        el('span', { class: 'item-text' },
          el('span', { class: 'item-name', title: name }, name),
          el('span', { class: 'item-note' }, note)),
        amount > 0 && el('span', { class: 'amount' }, L.fmtMoney(symbol, amount))),
      (id || asin) && rowLinks(openOrder(origin, id), openItem(origin, asin)));
    const orderRow = (o, status, amount) => row(o.id, L.itemAsin(o, namedItem(o, query)), orderName(o, query), `${shortDate(o.date)}, ${status}`, amount);
    const itemRow = r => {
      const amount = L.returnAmount(r), name = r.name || 'Unknown item';
      if (r.state === 'waiting') return row(r.orderId, r.asin, name, 'Return started', amount || r.price);
      if (!amount) return row(r.orderId, r.asin, name, 'Refunded, amount not shown by Amazon', 0);
      const to = r.balance && r.card ? ' to your card and balance' : r.balance ? ' to your balance' : r.card ? ' to your card' : '';
      const due = r.date > L.ymd(new Date());
      return row(r.orderId, r.asin, name, `${due ? 'Refund on its way' : 'Refunded'}${to}${r.date ? `, ${due ? 'by ' : ''}${shortDate(r.date)}` : ''}`, amount);
    };

    const nodes = [], heading = text => nodes.push(el('h2', { class: 'day' }, text));
    if (s.waiting.length + s.pending.length) {
      heading('Waiting for a refund');
      nodes.push(...s.waiting.map(itemRow), ...s.pending.map(o => orderRow(o, 'return started', o.amount)));
    }
    const recent = s.done.filter(r => !r.old), older = s.done.filter(r => r.old);
    if (recent.length) { heading("Refunded, from Amazon's last 3 months"); nodes.push(...recent.map(itemRow)); }
    if (older.length) { heading('Refunded earlier'); nodes.push(...older.map(itemRow)); }
    let month = null;
    for (const o of s.refunded) {
      if (o.date.slice(0, 7) !== month) {
        const label = new Date(`${o.date.slice(0, 7)}-01T00:00`).toLocaleDateString(L.LOCALE,
          { month: 'long', year: o.date.startsWith(String(new Date().getFullYear())) ? undefined : 'numeric' });
        heading(month === null ? `${s.done.length ? 'Other refunds, ordered' : 'Ordered'} in ${label}` : label);
        month = o.date.slice(0, 7);
      }
      nodes.push(!(o.refundedAmount > 0) ? orderRow(o, 'partly refunded, amount not shown', 0)
        : orderRow(o, (o.refundedAmount >= o.amount ? 'fully refunded' : 'partly refunded') + (o.refundToBalance > 0 ? ' to your balance' : ''), o.refundedAmount));
    }
    $('returns-list').replaceChildren(...(nodes.length ? nodes : [el('p', { class: 'empty' }, query && total ? `No returns match "${query}".` : filtered ? 'No returns for the people you picked.' : 'Click "Update returns" below to read your returns and refunds from Amazon.')]));
  }

  // --- Prices ---

  async function setSubscribed(key, value) {
    const { subs } = await get({ subs: {} });
    await chrome.storage.local.set({ subs: { ...subs, [key]: value } });
  }

  // A small graph with a dot for every purchase, spaced by date. Pointing at it
  // names the nearest one. The scale covers at least a quarter of the price, so a
  // small change doesn't look like a big one.
  function priceChart(i, symbol, dir) {
    const amounts = i.buys.map(b => b.amount), times = i.buys.map(b => Date.parse(b.date));
    const hi = Math.max(...amounts), lo = Math.min(...amounts);
    const pad = Math.max(0, hi * 0.25 - (hi - lo)) / 2;
    const span = hi - lo + pad * 2, days = times[times.length - 1] - times[0];
    const points = i.buys.map((b, n) => ({
      ...b, x: days ? ((times[n] - times[0]) / days) * 100 : (n / (times.length - 1)) * 100, y: ((hi + pad - b.amount) / span) * 100,
    }));

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    const shape = (tag, points) => {
      const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
      n.setAttribute('points', points);
      return n;
    };
    const line = points.map(p => `${p.x},${p.y}`).join(' ');
    // The light fill goes on to the bottom of the panel, 12 px below the 34 px graph.
    svg.append(shape('polygon', `0,135 ${line} 100,135`), shape('polyline', line));

    const place = (n, p) => { n.style.left = p.x + '%'; n.style.top = p.y + '%'; return n; };
    const dots = points.map((p, n) => place(el('i', { class: n === points.length - 1 ? `last ${dir}` : '' }), p));
    const tip = el('span', { class: 'price-chart-tip', hidden: true });
    const plot = el('div', { class: 'price-chart-plot' }, svg, ...dots, tip);
    const box = el('div', {
      class: 'price-chart', role: 'img',
      'aria-label': `Price each time: ${points.map(p => `${longDate(p.date)} ${L.fmtMoney(symbol, p.amount)}`).join(', ')}`,
      onpointermove: e => {
        const r = plot.getBoundingClientRect(), at = ((e.clientX - r.left) / r.width) * 100;
        const near = points.reduce((a, b, n) => (Math.abs(b.x - at) < Math.abs(points[a].x - at) ? n : a), 0);
        dots.forEach((d, n) => d.classList.toggle('near', n === near));
        tip.textContent = `${longDate(points[near].date)}: ${L.fmtMoney(symbol, points[near].amount)}`;
        tip.hidden = false;
        place(tip, points[near]);
        // Keep the label inside the graph at either end.
        tip.style.transform = `translate(-${points[near].x}%, calc(-100% - 9px))`;
      },
      onpointerleave: () => { tip.hidden = true; dots.forEach(d => d.classList.remove('near')); },
    }, plot);
    return box;
  }

  function priceRow(i, origin, symbol) {
    const pct = Math.round(i.changePct), diff = i.last.amount - i.first.amount;
    const dir = pct > 0 ? 'up' : pct < 0 ? 'down' : '';
    const sameMonth = i.first.date.slice(0, 7) === i.last.date.slice(0, 7);
    const when = iso => (sameMonth ? shortDate(iso) : monthYear(iso));
    const end = (buy, cls) => el('span', { class: `price-end ${cls}` }, el('span', {}, when(buy.date)), el('strong', {}, L.fmtMoney(symbol, buy.amount)));
    return el('li', { class: 'entry price' }, categoryTile(i.name),
      el('div', { class: 'price-body' },
        el('div', { class: 'price-line' },
          el('span', { class: 'item-name', title: i.name }, i.name),
          !i.quantityChanged && dir && el('span', { class: `price-change ${dir === 'up' ? 'bad' : 'good'}` }, `${dir === 'up' ? '+' : '-'}${L.fmtMoney(symbol, diff)}`)),
        el('div', { class: 'price-line price-meta' },
          el('span', {}, `Bought ${i.count} times`,
            !L.isReload(i.name) && el('button', {
              class: 'sub-toggle', 'aria-pressed': String(i.subscribed), title: i.subscribed ? 'Click if this is not a Subscribe & Save item' : 'Mark this as a Subscribe & Save item',
              onclick: () => setSubscribed(i.key, !i.subscribed),
            }, i.subscribed ? 'Subscribe & Save' : '+ Subscribe & Save')),
          el('span', {}, i.quantityChanged ? 'Quantity may differ' : dir ? `${dir === 'up' ? 'Up' : 'Down'} ${Math.abs(pct)}%` : 'No change')),
        el('div', { class: 'history' }, end(i.first, ''), priceChart(i, symbol, i.quantityChanged ? '' : dir), end(i.last, 'price-end-last')),
        rowLinks(
          extLink(L.similarSearchUrl(origin, i.name), 'search', 'Find substitutes'),
          openItem(origin, i.asin))));
  }

  const excludedPrices = new Set(); // ship-to names the user has unticked
  let pricesRange = 6; // how many months to compare, this one included
  let showStill = false; // showing the items whose price barely moved
  let reviewing = false; // showing the set-aside items instead of the regular ones

  async function renderPrices() {
    const { orders, subs, origin, symbol, completedMonths } = await getData();
    const months = pricesRange, start = L.offsetMonth(thisMonth(), 1 - months);
    const inRange = Object.fromEntries(Object.entries(orders).filter(([, o]) => o.date?.slice(0, 7) >= start));
    // Someone who bought an item once, and someone else once, has no item of their own here.
    const hasItems = name => {
      const s = L.splitUnlikely(L.repeatItems(Object.fromEntries(Object.entries(inRange).filter(([, o]) => o.shipTo === name))));
      return s.regular.length + s.setAside.length > 0;
    };
    const people = new Set([...new Set(Object.values(inRange).map(o => o.shipTo).filter(Boolean))].filter(hasItems));
    const all = L.repeatItems(filterByPerson('prices', inRange, excludedPrices, renderPrices, people), subs);
    const { regular, setAside } = L.splitUnlikely(all);
    if (!setAside.length) reviewing = false;
    const moved = regular.filter(L.priceMoved);

    // Read the controls after loading, so fast typing always shows the latest text.
    const subsOnly = $('prices-subs').getAttribute('aria-pressed') === 'true';
    const query = $('prices-search').value;
    // A search looks through everything, so a set-aside item can still be found.
    const pool = query.trim() ? all : reviewing ? setAside : moved;
    const items = L.filterItems(pool, { query, sort: $('prices-sort').value, subsOnly });

    $('prices-aside').hidden = !setAside.length || !!query.trim();
    const count = `${setAside.length} ${setAside.length === 1 ? 'item' : 'items'} set aside.`;
    $('prices-aside-text').replaceChildren(el('strong', {}, count),
      reviewing ? ' These are probably a different size or count.' : ' The jumps look too big to be real prices.');
    $('prices-review').textContent = reviewing ? 'Done' : 'Review';

    // Items left out for barely moving, counting only those the filter would show.
    const stillItems = L.filterItems(regular.filter(i => !L.priceMoved(i)), { sort: $('prices-sort').value, subsOnly });
    const still = stillItems.length, foot = still > 0 && !reviewing && !query.trim();
    $('prices-hidden').hidden = !foot;
    $('prices-hidden-text').textContent = `${still} ${still === 1 ? 'item' : 'items'} with little or no price change`;
    $('prices-still-btn').textContent = `${showStill ? 'Hide' : 'Show'} ${still === 1 ? 'it' : 'them'}`;
    $('prices-still-btn').setAttribute('aria-expanded', String(showStill));
    $('prices-still').replaceChildren(...(foot && showStill ? stillItems.map(i => priceRow(i, origin, symbol)) : []));

    // Earlier months in the period that were never read. As on Trends, orders count as read.
    let unread = 0;
    for (let i = 1; i < months; i++) {
      const m = L.offsetMonth(thisMonth(), -i);
      if (!L.monthIsCovered(m, completedMonths[L.monthKey(origin, m)]) && !Object.values(orders).some(o => o.date?.startsWith(m))) unread++;
    }
    const none = !regular.length && !setAside.length;
    $('prices-sub').textContent = `Items you frequently purchase.${unread && !none ? ` ${unread} ${unread === 1 ? "month hasn't" : "months haven't"} been scanned.` : ''}`;
    const nothing = isScanning() ? 'Reading your orders. Things you bought more than once will show up here.'
      : unread ? `See if prices went up on things you buy again and again. Click "Update ${months} months" below to read your orders. The first time can take a few minutes.`
      : months === 12 ? 'Nothing to compare in the last 12 months. CartWatch looks for items you bought more than once, each time in an order of its own.'
      : `Nothing bought more than once in the last ${months} months. Choose ${months === 3 ? '6 or 12' : '12'} months above to look further back.`;
    const empty = none && !query.trim() && excludedPrices.size ? 'Nothing bought more than once by the people you picked.'
      : none && !query.trim() ? nothing
      : subsOnly && !all.some(i => i.subscribed) ? `No Subscribe & Save items found in the last ${months} months. ${months < 12 ? 'Choose more months above, or turn' : 'Turn'} this filter off and mark items yourself.`
      : !query.trim() && !reviewing && still ? 'No real price changes on these items.'
      : query.trim() ? `No items match in the last ${months} months.`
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

  // Asks where to save, because only then can we tell a saved file from a cancelled one.
  async function saveFile(name, blob) {
    if (window.showSaveFilePicker) {
      try {
        const file = await window.showSaveFilePicker({
          suggestedName: name, startIn: 'downloads', types: [{ description: 'Spreadsheet (CSV)', accept: { 'text/csv': ['.csv'] } }],
        });
        const out = await file.createWritable();
        await out.write(blob);
        await out.close();
        return `Saved as ${file.name}.`;
      } catch (e) {
        if (e.name === 'AbortError') return 'Cancelled. Nothing was saved.';
        console.warn('[CartWatch] save failed:', e);
        return "Couldn't save the file. If it's open in another program, close it and try again.";
      }
    }
    const url = URL.createObjectURL(blob);
    el('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return 'Download started. Chrome shows when it is done.';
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
      const name = `cartwatch-orders-${$('export-range').value === 'last' ? new Date().getFullYear() - 1 : L.ymd(new Date())}.csv`;
      // The leading mark tells Excel the file is UTF-8, so names and £ or ₹ read correctly.
      $('export-status').textContent = await saveFile(name, new Blob(['\ufeff' + L.toCsv(table)], { type: 'text/csv' }));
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
    const checks = { 'set-strip': 'strip', 'set-compare': 'compare', 'set-pause': 'pause', 'set-refresh': 'autoRefresh' };
    const numbers = { 'set-pause-min': ['pauseMin', 100000], 'set-pause-seconds': ['pauseSeconds', 120] };
    const save = async patch => {
      const { settings } = await get({ settings: {} });
      await chrome.storage.local.set({ settings: { ...settings, ...patch } });
    };
    // Notifications are on exactly when Chrome has given permission, so nothing is saved for them.
    const notify = { permissions: ['notifications'] };
    const showNotify = async () => { $('set-notify').checked = await chrome.permissions.contains(notify); };
    $('set-notify').addEventListener('change', async e => {
      try {
        await (e.target.checked ? chrome.permissions.request(notify) : chrome.permissions.remove(notify));
      } finally {
        await showNotify(); // back to off if the user said no
      }
    });
    const slider = $('set-pause-at');
    const showPauseAt = () => {
      $('set-pause-at-text').textContent = `${slider.value}%`;
      slider.setAttribute('aria-valuetext', `${slider.value}% of your budget`);
    };
    slider.addEventListener('input', showPauseAt);
    slider.addEventListener('change', () => save({ pauseAt: Number(slider.value) }));
    $('settings-btn').addEventListener('click', async () => {
      const { settings, symbol } = await getData();
      await showNotify();
      for (const [id, key] of Object.entries(checks)) $(id).checked = settings[key];
      for (const [id, [key]] of Object.entries(numbers)) $(id).value = settings[key];
      $('set-pause-at').value = settings.pauseAt;
      showPauseAt();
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

  async function readEverything() {
    const { origin, completedMonths } = await getData();
    const scanned = Object.keys(completedMonths).filter(k => k.startsWith(`${origin}|`)).map(k => k.slice(-7));
    const startMonth = [...scanned, L.offsetMonth(thisMonth(), -12)].sort()[0];
    $('settings-overlay').style.display = 'none';
    requestScan({ startMonth, targetMonth: thisMonth(), force: true, all: true });
  }

  // --- Setup ---

  function init(opts) {
    ({ requestScan, isScanning, onRange } = opts);
    initExport();
    initSettings();
    CartWatchCompare.init();
    $('reread-btn').addEventListener('click', readEverything);
    UI.wireMenu($('returns-people-btn'), $('returns-people-menu'));
    UI.wireMenu($('prices-people-btn'), $('prices-people-menu'));
    $('prices-search').addEventListener('input', renderPrices);
    $('prices-sort').addEventListener('change', renderPrices);
    $('prices-subs').addEventListener('click', e => {
      e.currentTarget.setAttribute('aria-pressed', String(e.currentTarget.getAttribute('aria-pressed') !== 'true'));
      renderPrices();
    });
    $('prices-still-btn').addEventListener('click', () => { showStill = !showStill; renderPrices(); });
    $('holds-search').addEventListener('input', renderHolds);
    $('returns-search').addEventListener('input', renderReturns);
    $('prices-review').addEventListener('click', () => { reviewing = !reviewing; renderPrices(); });
    UI.wireRange($('tab-prices'), months => { pricesRange = months; onRange(); renderPrices(); });
  }

  // What the Update button should read while one of these tabs is open.
  async function scanRange(tab) {
    const { orders } = await getData();
    if (tab === 'returns') {
      const start = L.refreshStartMonth(orders), recent = L.offsetMonth(thisMonth(), -2);
      return { returns: true, startMonth: start < recent ? start : recent, targetMonth: thisMonth() };
    }
    // The newest prices matter most here, so this month counts as one of them.
    return { startMonth: tab === 'prices' ? L.offsetMonth(thisMonth(), 1 - pricesRange) : thisMonth(), targetMonth: thisMonth() };
  }

  const views = { holds: renderHolds, returns: renderReturns, prices: renderPrices, compare: CartWatchCompare.render };
  const render = tab => views[tab]?.();
  return { init, render, scanRange, pricesRange: () => pricesRange, tabs: Object.keys(views) };
})();
