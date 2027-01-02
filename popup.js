// The CartWatch window: Orders and Trends tabs, budget, scanning and the footer.
// views.js draws the other tabs. ui.js has the shared parts.

(function () {
  const L = globalThis.CartWatchLib;
  const UI = globalThis.CartWatchUI;
  const { el, icon } = UI;
  const $ = id => document.getElementById(id);
  const SUPPORTED_ORIGINS = Object.keys(L.ORIGINS);

  let viewMonth = currentYearMonth();
  let site = SUPPORTED_ORIGINS[0]; // the Amazon site in use
  let storedOrders = {};           // every saved order, from any Amazon site
  let allOrders = {};              // only the ones from the site in use
  let completedMonths = {};
  let budget = 0;
  let currencySymbol = '$';
  const excludedPeople = new Set();   // ship-to names the user has unticked
  const excludedPayments = new Set(); // payment methods the user has unticked
  let hideCancelled = false;
  let hideRefunded = false;
  let scanning = null;                // while a scan runs: { from, to }, the months it reads
  let lastAlertedAt = 0; // errorAt timestamp of the last alert we showed
  const expandedOrders = new Set();
  let itemPrices = {}; // what each opened order's own page said, by site and order number
  const pricing = new Map(); // orders whose item prices are being looked up ('busy') or could not be ('failed', 'signIn')
  const closedOrders = new Set(); // opened by a search, then closed by the user

  let activeTab = 'orders';  // 'orders' | 'trends' | 'holds' | 'compare' | 'returns' | 'prices'
  let trendsRange = 3;       // how many months to show, this one included
  const excludedTrendsPeople = new Set();
  let trendsSortBy = 'month'; // 'month' | 'orders' | 'total'
  let trendsSortDir = -1;     // -1 = descending, 1 = ascending
  const TRENDS_COL_LABELS = { month: 'Month', orders: 'Orders', total: 'Total' };

  // --- Init ---

  UI.placeIcons();
  $('budget-edit').append(icon('pencil', 14));
  $('budget-edit').lastChild.classList.add('icon-thin');

  $('help-version').textContent = chrome.runtime.getManifest().version;

  UI.wireMenu($('people-btn'), $('people-menu'));
  UI.wireMenu($('show-btn'), $('show-menu'));
  UI.wireMenu($('trends-people-btn'), $('trends-people-menu'));
  UI.wireMenu($('more-btn'), $('more-menu'));
  $('more-menu').addEventListener('click', () => UI.closeMenu());

  // Settings, Export and Help close with their own button, Escape or a click outside.
  document.querySelectorAll('.overlay, .screen').forEach(o => {
    if (o.id === 'confirm-overlay' || o.id === 'welcome-overlay') return;
    const close = () => { o.style.display = 'none'; };
    o.querySelector('.overlay-close').addEventListener('click', close);
    o.addEventListener('click', e => { if (e.target === o) close(); });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && $('confirm-overlay').style.display === 'none') close();
    });
  });
  $('help-btn').addEventListener('click', () => { $('help-overlay').style.display = 'flex'; });

  $('scan-btn').addEventListener('click', () => startScan({ force: true }));
  $('clear-btn').addEventListener('click', clearData);
  $('play-game-btn').addEventListener('click', () => { chrome.runtime.sendMessage({ type: 'openGame' }); });
  $('prev-month').addEventListener('click', () => { viewMonth = L.offsetMonth(viewMonth, -1); render(); });
  $('next-month').addEventListener('click', () => { viewMonth = L.offsetMonth(viewMonth, +1); render(); });
  $('hide-cancelled').addEventListener('change', e => { hideCancelled = e.target.checked; render(); });
  $('orders-search').addEventListener('input', () => { closedOrders.clear(); $('orders-list').scrollTop = 0; render(); });
  $('hide-refunded').addEventListener('change', e => { hideRefunded = e.target.checked; render(); });
  $('orders-sort').addEventListener('change', render);

  // The budget button turns into a number box while it is being changed.
  const budgetInput = $('budget-input');
  const editBudget = on => {
    $('budget-edit').hidden = on;
    $('budget-form').hidden = !on;
    if (on) { budgetInput.value = budget || ''; budgetInput.focus(); budgetInput.select(); }
  };
  $('budget-edit').addEventListener('click', () => editBudget(true));
  budgetInput.addEventListener('change', () => {
    budget = Math.max(0, parseFloat(budgetInput.value) || 0);
    safeSet({ budget, budgetAsked: true });
  });
  budgetInput.addEventListener('blur', () => { editBudget(false); render(); });
  budgetInput.addEventListener('keydown', e => {
    if (e.key === 'Escape') budgetInput.value = budget || '';
    if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); budgetInput.blur(); $('budget-edit').focus(); }
  });

  // Offers a budget when the window opens without one. Once answered, either way, it
  // does not come back by itself. Reading orders carries on behind it.
  const welcome = $('welcome-overlay'), welcomeInput = $('welcome-input');
  const showWelcome = () => { welcome.style.display = 'flex'; welcomeInput.focus(); };
  const closeWelcome = () => { welcome.style.display = 'none'; };
  const declineBudget = () => { safeSet({ budgetAsked: true }); closeWelcome(); };
  const welcomeAmount = () => Math.max(0, parseFloat(welcomeInput.value) || 0);
  welcomeInput.addEventListener('input', () => { $('welcome-save').disabled = !welcomeAmount(); });
  $('welcome-form').addEventListener('submit', e => {
    e.preventDefault();
    if (!welcomeAmount()) return;
    budget = welcomeAmount();
    safeSet({ budget, budgetAsked: true });
    closeWelcome();
    renderActiveTab();
  });
  $('welcome-later').addEventListener('click', declineBudget);
  document.addEventListener('keydown', e => {
    // An alert can be on top of it, and Escape is not meant for the welcome then.
    if (e.key === 'Escape' && welcome.style.display !== 'none' && $('confirm-overlay').style.display === 'none') declineBudget();
  });

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  CartWatchViews.init({ requestScan: startScan, isScanning: () => !!scanning, onRange: labelScanButton });
  // The background asks for a tab when a reminder is clicked.
  chrome.runtime.onMessage.addListener(msg => { if (msg.type === 'showTab') switchTab(msg.tab); });

  UI.wireRange($('tab-trends'), months => { trendsRange = months; renderTrends(); });

  document.querySelectorAll('#tab-trends [data-sort]').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.sort;
      if (trendsSortBy === key) trendsSortDir = -trendsSortDir;
      else { trendsSortBy = key; trendsSortDir = -1; }
      renderTrends();
    });
  });

  chrome.storage.local.get({ orders: {}, budget: 0, budgetAsked: false, lastScan: 0, scanStatus: null, amazonOrigin: null, completedMonths: {}, itemPrices: {} }, data => {
    itemPrices = data.itemPrices;
    storedOrders = data.orders || {};
    completedMonths = data.completedMonths;
    if (L.ORIGINS[data.amazonOrigin]) setSite(data.amazonOrigin);
    allOrders = L.ordersForSite(storedOrders, site);
    budget = data.budget;
    // self-heal: clear any "scanning" flag if no scan is actually running in background
    if (data.scanStatus && data.scanStatus.scanning) {
      const stale = isStale(data.scanStatus);
      const finish = () => renderScanProgress(data.scanStatus, data.lastScan);
      if (stale) {
        data.scanStatus = { scanning: false, info: 'Previous scan was interrupted.' };
        safeSet({ scanStatus: data.scanStatus }, finish);
      } else {
        chrome.runtime.sendMessage({ type: 'isScanActive' }, resp => {
          if (chrome.runtime.lastError || !resp || !resp.active) {
            data.scanStatus = { scanning: false, info: 'Previous scan was interrupted.' };
            safeSet({ scanStatus: data.scanStatus }, finish);
          } else {
            finish();
          }
        });
      }
    } else {
      renderScanProgress(data.scanStatus, data.lastScan);
      // Auto-scan on open. The background does a single-page check first and
      // exits immediately if the year order count hasn't changed, so this is
      // cheap when there's nothing new.
      startScan();
    }
    render();
    // Opened from a reminder: go straight to that tab, and leave the welcome for next time.
    if (CartWatchViews.tabs.includes(location.hash.slice(1))) switchTab(location.hash.slice(1));
    else if (!(budget > 0) && !data.budgetAsked) showWelcome();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.orders) storedOrders = changes.orders.newValue || {};
    if (changes.itemPrices) itemPrices = changes.itemPrices.newValue || {};
    if (changes.budget) budget = changes.budget.newValue || 0;
    if (changes.completedMonths) completedMonths = changes.completedMonths.newValue || {};
    if (L.ORIGINS[changes.amazonOrigin?.newValue]) setSite(changes.amazonOrigin.newValue);
    if (changes.orders || changes.amazonOrigin) allOrders = L.ordersForSite(storedOrders, site);
    if (changes.scanStatus) scanning = scanRange(changes.scanStatus.newValue);
    if (changes.scanStatus || changes.lastScan) {
      chrome.storage.local.get({ scanStatus: null, lastScan: 0 }, d => renderScanProgress(d.scanStatus, d.lastScan));
    }
    renderActiveTab();
  });

  // --- Orders tab ---

  function render() {
    const isCurrent = viewMonth === currentYearMonth();
    $('month-label').textContent = formatMonthLabel(viewMonth);
    $('next-month').disabled = isCurrent;

    const { monthOrders, shown, people, payments } = computeMonthData(viewMonth);
    const spent = shown.reduce((s, o) => s + L.netAmount(o), 0);
    const filtered = excludedPeople.size > 0 || excludedPayments.size > 0;

    renderBudgetHead(spent, isCurrent, filtered);
    renderFilters(monthOrders, shown, people, payments);
    $('orders-search').parentElement.hidden = !monthOrders.length;
    renderOrdersList(shown, spent);
    // A month without orders is only empty if it was read. A past month has to have been
    // read after it ended.
    const entry = completedMonths[L.monthKey(site, viewMonth)];
    const unread = !monthOrders.length && !(isCurrent ? entry?.at : L.monthIsCovered(viewMonth, entry));
    if (unread) renderUnreadMonth();
    $('orders-toolbar').hidden = !monthOrders.length;
    labelScanButton();
  }

  function renderUnreadMonth() {
    const reading = scanning && viewMonth >= scanning.from && viewMonth <= scanning.to;
    $('orders-headline').textContent = reading ? 'Reading your orders' : 'Not scanned yet';
    $('orders-sub').textContent = reading ? 'What you spent will show here.' : 'What you spent this month is not known yet.';
    $('orders-bar').replaceChildren();
    $('orders-list').replaceChildren(el('p', { class: 'empty' }, reading ? 'Your orders will show up here as they are read.'
      : `${formatMonthLabel(viewMonth)} hasn't been scanned yet. Click "Update ${shortMonth(viewMonth)}" below to read its orders.`));
  }

  // Returns the month's orders, the ones that pass the filters, and the filter choices.
  function computeMonthData(ym) {
    const monthOrders = Object.values(allOrders).filter(o => o.date?.startsWith(ym));
    const people = new Set(monthOrders.map(o => o.shipTo).filter(Boolean));
    const payments = new Set(monthOrders.map(o => o.paymentMethod).filter(Boolean));
    // A name unticked in one month may not exist in another, so forget it there.
    for (const n of excludedPeople) if (!people.has(n)) excludedPeople.delete(n);
    for (const n of excludedPayments) if (!payments.has(n)) excludedPayments.delete(n);
    const shown = monthOrders.filter(o =>
      !(hideCancelled && o.cancelled)
      && !(hideRefunded && !o.cancelled && isFullRefund(o))
      && !(o.shipTo && excludedPeople.has(o.shipTo))
      && !(o.paymentMethod && excludedPayments.has(o.paymentMethod)));
    return { monthOrders, shown, people, payments };
  }

  function renderBudgetHead(spent, isCurrent, filtered) {
    const s = { ...L.budgetSummary({}, budget), spent, remaining: budget - spent };
    const over = budget > 0 && s.remaining < 0;
    $('orders-headline').textContent = `You spent ${fmt(spent)}`;
    const left = el('strong', { class: over ? 'over' : '' }, `${fmt(s.remaining)} ${over ? 'over' : isCurrent ? 'left' : 'under'}`);
    const days = isCurrent ? ` with ${s.daysLeft} ${s.daysLeft === 1 ? 'day' : 'days'} to go` : '';
    $('orders-sub').replaceChildren(...(budget > 0 ? [left, days] : ['Set a budget to see how much you have left.']),
      filtered ? ' (only the orders shown)' : '');
    $('budget-label').textContent = budget > 0 ? `Budget ${budgetText()}` : 'Set a budget';

    const wrap = $('orders-bar');
    if (!(budget > 0)) { wrap.replaceChildren(); return; }
    const pct = Math.round((spent / budget) * 100);
    const labels = el('div', { class: 'bar-labels' });
    if (over) {
      // Line the budget label up with the point where the bar goes over.
      const at = el('span', {}, `${budgetText()} budget`);
      at.style.cssText = `width:${(budget / spent) * 100}%;min-width:max-content;text-align:right`;
      labels.append(at, el('span', {}, `${pct}%`));
    } else {
      labels.append(el('span', {}, `${pct}%`), el('span', {}, `${budgetText()} budget`));
    }
    wrap.replaceChildren(UI.budgetBar(L.budgetParts(spent, budget), `Spending is ${pct}% of the budget`), labels);
  }

  function renderFilters(monthOrders, shown, people, payments) {
    UI.chipLabel($('people-btn'), UI.peopleLabel(people, excludedPeople), excludedPeople.size > 0);
    $('people-btn').parentElement.hidden = people.size < 2;
    UI.fillChecks($('people-menu'), people, excludedPeople, 'Everyone', render);

    const n = monthOrders.length;
    UI.chipLabel($('show-btn'), shown.length === n ? `All ${n} ${n === 1 ? 'order' : 'orders'}` : `${shown.length} of ${n} orders`,
      shown.length < n && (hideCancelled || hideRefunded || excludedPayments.size > 0));
    $('payment-checks').hidden = payments.size === 0;
    UI.fillChecks($('payment-checks'), payments, excludedPayments, 'All payment methods', render);
  }


  function renderOrdersList(shown, spent) {
    const list = $('orders-list');
    const savedScroll = list.scrollTop;
    const [by, dir] = $('orders-sort').value.split('-');
    const sign = dir === 'desc' ? -1 : 1;
    const name = o => orderNames(o)[0];
    shown.sort((a, b) => (by === 'name' ? name(a).localeCompare(name(b), undefined, { sensitivity: 'base', numeric: true }) || b.date.localeCompare(a.date)
      : sign * (by === 'amount' ? a.amount - b.amount : a.date.localeCompare(b.date))));

    // A search only narrows the list. What was spent stays the whole month's.
    const query = $('orders-search').value.trim();
    const found = shown.filter(o => orderNames(o).some(n => L.nameMatches(n, query)));
    if (!found.length) {
      list.replaceChildren(el('p', { class: 'empty' }, query && shown.length ? `Nothing in ${formatMonthLabel(viewMonth)} matches "${query}".` : hideCancelled || hideRefunded || excludedPeople.size || excludedPayments.size
        ? 'No orders match these filters.' : 'No orders found for this month.'));
      return;
    }
    const nodes = [];
    let day = null;
    for (const o of found) {
      if (by === 'date' && o.date !== day) {
        day = o.date;
        nodes.push(el('h2', { class: 'day' }, formatDay(o.date)));
      }
      // An order that is a fifth or more of the month is worth pointing out.
      const share = shown.length > 4 && spent > 0 ? L.netAmount(o) / spent : 0;
      nodes.push(orderRow(o, by !== 'date', share >= 0.2 ? Math.round(share * 100) : 0, query));
    }
    list.replaceChildren(...nodes);
    list.scrollTop = savedScroll;
  }

  const orderNames = o => (o.productNames?.length ? o.productNames : [o.productName || 'Unknown order']);

  function orderRow(o, showDate, share, query) {
    const key = o.id || `${o.date}_${o.amount}`;
    const names = orderNames(o);
    // Opens by itself when what was searched for is one of the other items.
    const inside = query && !L.nameMatches(names[0], query) && !closedOrders.has(key);
    const open = expandedOrders.has(key) || inside;
    const notes = [];
    if (showDate) notes.push(el('span', { class: 'item-note' }, formatDay(o.date)));
    const saved = names.length > 1 && o.id ? itemPrices[L.monthKey(site, o.id)] : null;
    const prices = open && saved ? L.matchItemPrices(names, saved) : [];
    const priceText = i => (i.count > 1 ? `${i.count} × ${fmt(i.price)}` : fmt(i.price));
    // The amount beside the first item is the whole order's, so its own price goes under its name.
    if (prices[0]) notes.push(el('span', { class: 'item-note' }, `This item: ${priceText(prices[0])}`));
    const state = orderState(o);
    if (state) notes.push(el('span', { class: `item-note ${state.tone}`, title: state.title }, state.text));
    if (share) notes.push(el('span', { class: 'item-note bad' }, `${share}% of this month's spending`));

    const expand = names.length > 1 && el('button', {
      class: 'expand-btn', 'aria-expanded': String(open), 'aria-label': `${open ? 'Hide' : 'Show'} the other items in this order`,
      onclick: () => { if (open) { expandedOrders.delete(key); closedOrders.add(key); render(); } else { expandedOrders.add(key); lookUpPrices(o); render(); } },
    }, `+${names.length - 1}`, icon('down', 12));

    const row = el('div', { class: 'item' },
      UI.categoryTile(names[0]),
      el('span', { class: 'item-text' }, el('span', { class: 'item-name', title: names[0] }, names[0]), notes.length > 0 && el('span', { class: 'item-notes' }, ...notes)),
      expand,
      el('span', { class: 'amount' + (o.cancelled || isFullRefund(o) ? ' void' : '') }, fmt(o.amount)));
    const asin = L.itemAsin(o, 0);
    return el('div', { class: 'entry' + (share ? ' item-big' : '') }, row,
      (o.id || asin) && UI.rowLinks(UI.openOrder(site, o.id), UI.openItem(site, asin)),
      open && names.length > 1 && el('ul', { class: 'sub-items' },
        ...names.slice(1).map((n, i) => el('li', {},
          el('span', { class: 'sub-name', title: n }, n),
          prices[i + 1] && el('span', { class: 'sub-price' }, priceText(prices[i + 1])),
          UI.openItem(site, L.itemAsin(o, i + 1)))),
        o.id && el('li', { class: 'sub-note' }, ...pricesNote(o, prices))));
  }

  // What to say under an opened order: how the prices are doing, or what they leave out.
  function pricesNote(o, prices) {
    if (prices.some(Boolean)) return ['Item prices are before tax, shipping and discounts.'];
    const state = pricing.get(L.monthKey(site, o.id));
    if (state === 'busy') return ['Looking up item prices...'];
    const again = el('button', { class: 'link-btn', onclick: () => { lookUpPrices(o, true); render(); } }, state ? 'Try again' : 'Look up item prices');
    return state ? [state === 'signIn' ? 'Sign in to Amazon to see item prices. ' : "Couldn't find item prices for this order. ", again] : [again];
  }

  // Asks for the order's own Amazon page to be read, unless that was done before.
  function lookUpPrices(o, again) {
    const key = o.id && L.monthKey(site, o.id);
    if (!key || (itemPrices[key] && !again) || pricing.get(key) === 'busy' || (pricing.has(key) && !again)) return;
    pricing.set(key, 'busy');
    chrome.runtime.sendMessage({ type: 'readItemPrices', origin: site, id: o.id }, res => {
      void chrome.runtime.lastError;
      if (res?.ok) pricing.delete(key); else pricing.set(key, res?.signIn ? 'signIn' : 'failed');
      if (activeTab === 'orders') render();
    });
  }

  function isFullRefund(o) {
    if (o.refundToBalance > 0) return false; // still counts as spending
    return !!o.refundComplete || (o.refundedAmount > 0 && o.refundedAmount >= o.amount);
  }

  function orderState(o) {
    if (o.cancelled) return { text: 'Cancelled', tone: '' };
    if (o.returnStarted) return { text: 'Return started', tone: 'bad' };
    if (o.refundToBalance > 0) {
      return { text: 'Refunded to your Amazon balance', tone: '', title: 'Still counts as spending, because the money stayed at Amazon. What you buy with it then counts as nothing.' };
    }
    if (isFullRefund(o)) return { text: 'Refunded', tone: 'good' };
    if (o.refundedAmount > 0) return { text: `${fmt(o.refundedAmount)} refunded`, tone: 'good' };
    if (o.refundUnknown) {
      return { text: 'Partly refunded', tone: '', title: "Some items were refunded, but Amazon's order list doesn't show how much. The full order still counts toward your budget." };
    }
    if (o.totalMissing) return { text: 'No total shown by Amazon yet', tone: '' };
    if (o.paidFromBalance > 0) {
      return { text: `${fmt(o.paidFromBalance)} ${o.amount > 0 ? 'more ' : ''}paid from your balance`, tone: '', title: 'Not counted as spending. Balance reloads count on the day you buy them.' };
    }
    if (L.isFreeOfCharge(o)) {
      return { text: 'Nothing charged to your card', tone: '', title: 'Paid with your Amazon balance, a gift card or points. Balance reloads count on the day you buy them.' };
    }
    return null;
  }

  // --- Footer ---

  function renderScanProgress(status, lastScanTs) {
    scanning = scanRange(status);
    $('scan-btn').disabled = !!scanning;
    const p = scanning ? status.progress : null;
    const step = scanning && {
      opening: 'Opening Amazon', loading: 'Loading orders', finding: `Finding ${shortMonth(status.currentScanMonth || status.targetMonth || viewMonth)}`,
    }[status.step];
    if (scanning) $('scan-label').textContent = status.returns ? 'Checking returns' : status.balance ? 'Checking balance' : step || (!p ? 'Starting...' : p.of > 1 ? `Month ${p.month} of ${p.of}` : `Reading ${Math.round(p.pct)}%`);
    else labelScanButton();
    $('scan-btn').classList.toggle('scanning', !!scanning);
    $('scan-btn').classList.toggle('searching', !!step);
    $('scan-btn').style.setProperty('--done', `${p ? p.pct : 0}%`);

    const lines = (a, b) => $('last-scan').replaceChildren(el('span', {}, a), ...(b ? [el('span', {}, b)] : []));
    const note = scanning ? status.recheck && 'Reading your older months again to correct refunds. This happens once, after the update to 2.0.'
      : status && (status.error || status.info);
    $('scan-progress').textContent = note || '';
    $('scan-progress').style.display = note ? '' : 'none';

    if (scanning) {
      lines(formatMonthLabel(status.currentScanMonth || status.targetMonth || viewMonth),
        step ? (status.pages ? `${status.pages} ${status.pages === 1 ? 'page' : 'pages'} checked` : '') : `${status.monthFound || 0} found`);
      return;
    }
    $('last-scan').title = status?.pages ? `Read ${status.pages} ${status.pages === 1 ? 'page' : 'pages'} in ${status.seconds} seconds${status.loading ? `, ${status.loading} of them waiting for Amazon to load` : ''}. Slowest page: ${status.slowest} seconds. Loaded again: ${status.reloads}.` : '';
    if (lastScanTs) {
      const at = new Date(lastScanTs), today = L.ymd(at) === L.ymd(new Date());
      lines(status?.upToDate ? 'Up to date' : 'Updated',
        today ? at.toLocaleTimeString(L.LOCALE, { hour: 'numeric', minute: '2-digit' }) : at.toLocaleDateString(L.LOCALE, { month: 'short', day: 'numeric' }));
    } else {
      lines('Not scanned yet');
    }

    // Pop up a prominent alert for scan errors the user should not miss
    // (timeouts, not-signed-in). errorAt ensures we only show each error once
    // per popup session.
    if (status && status.needsAttention && status.errorAt && status.errorAt > lastAlertedAt) {
      lastAlertedAt = status.errorAt;
      showAlert(status.info);
    }
  }

  function scanRange(status) {
    if (!status?.scanning || isStale(status)) return null;
    return { from: status.startMonth || status.targetMonth || viewMonth, to: status.targetMonth || viewMonth };
  }

  // The button says what it will read, which depends on the tab.
  function labelScanButton() {
    $('footer').classList.toggle('no-scan', ['holds', 'compare'].includes(activeTab));
    if (scanning) return;
    const label = { orders: `Update ${shortMonth(viewMonth)}`, trends: `Update ${trendsRange} months`, returns: 'Update returns', prices: `Update ${CartWatchViews.pricesRange()} months` }[activeTab];
    $('scan-label').textContent = label || `Update ${shortMonth(currentYearMonth())}`;
  }

  // --- Actions ---

  // force: read the months again even if the order count has not changed. Without
  // it, a refund on an existing order could be missed.
  async function startScan({ force = false, all = false, startMonth, targetMonth } = {}) {
    // Use the site scanned last time while it's open, else a supported site that is
    // open, else last time's. Only warn about an unsupported site if none was ever used.
    const { amazonOrigin: saved } = await chrome.storage.local.get({ amazonOrigin: null });
    let baseUrl = SUPPORTED_ORIGINS.includes(saved) ? saved : SUPPORTED_ORIGINS[0];
    try {
      const tabs = await chrome.tabs.query({});
      const amazonTabs = tabs.filter(t => t.url && /https:\/\/www\.amazon\./i.test(t.url));
      const open = SUPPORTED_ORIGINS.filter(o => amazonTabs.some(t => t.url.startsWith(o + '/')));
      if (open.length) {
        if (!open.includes(baseUrl)) baseUrl = open[0];
      } else if (amazonTabs.length > 0 && !saved) {
        // user has Amazon open but it's an unsupported region
        const domain = new URL(amazonTabs[0].url).hostname;
        renderScanProgress({
          scanning: false,
          info: `${domain} is not supported yet. Supported: amazon.com, .co.uk, .ca, .com.au, .in`
        }, 0);
        return;
      }
    } catch (e) { /* tabs query failed, use default */ }

    safeSet({ amazonOrigin: baseUrl }, () => {
      if (startMonth) {
        chrome.runtime.sendMessage({ type: 'startScan', baseUrl, targetMonth, startMonth, force, all });
      } else if (CartWatchViews.tabs.includes(activeTab)) {
        CartWatchViews.scanRange(activeTab).then(range =>
          chrome.runtime.sendMessage({ type: 'startScan', baseUrl, ...range, force }));
      } else if (activeTab === 'trends') {
        const months = lastMonths(trendsRange);
        chrome.runtime.sendMessage({ type: 'startScan', baseUrl, targetMonth: months[months.length - 1], startMonth: months[0], force });
      } else {
        chrome.runtime.sendMessage({ type: 'startScan', baseUrl, targetMonth: viewMonth, force });
      }
    });
  }

  // Alerts and confirmations share one box on screen, so they are shown one at a
  // time. Otherwise an alert could replace a question the user is about to answer.
  const dialogQueue = [];
  let dialogOpen = false;

  function showAlert(message) { showDialog({ message }); }
  // Native confirm() gets clipped in narrow popups.
  function showConfirm(message, okLabel, onConfirm) { showDialog({ message, okLabel, danger: true, onConfirm }); }

  function showDialog(d) {
    if (dialogOpen) { dialogQueue.push(d); return; }
    dialogOpen = true;
    const overlay = document.getElementById('confirm-overlay');
    const okBtn = document.getElementById('confirm-ok');
    const cancelBtn = document.getElementById('confirm-cancel');
    document.getElementById('confirm-message').textContent = d.message;
    cancelBtn.style.display = d.onConfirm ? '' : 'none';
    okBtn.textContent = d.okLabel || 'OK';
    okBtn.classList.toggle('danger-fill', !!d.danger);
    overlay.style.display = 'flex';
    (d.onConfirm ? cancelBtn : okBtn).focus();
    const close = confirmed => {
      overlay.style.display = 'none';
      okBtn.onclick = cancelBtn.onclick = overlay.onclick = null;
      dialogOpen = false;
      if (confirmed) d.onConfirm?.();
      if (dialogQueue.length) showDialog(dialogQueue.shift());
    };
    okBtn.onclick = () => close(true);
    cancelBtn.onclick = () => close(false);
    overlay.onclick = e => { if (e.target === overlay) close(false); };
  }

  function clearData() {
    showConfirm('Clear all your orders, Buy later and Compare items, settings and budget? This cannot be undone.', 'Clear everything', doClearData);
  }

  function doClearData() {
    // The background does it, because it has to stop a running scan first.
    chrome.runtime.sendMessage({ type: 'clearData' }, resp => {
      if (chrome.runtime.lastError || !resp?.ok) {
        showAlert("Couldn't clear your data. Close this window, open it again and try once more.");
        return;
      }
      allOrders = storedOrders = {};
      completedMonths = {};
      budget = 0;
      excludedPeople.clear();
      excludedPayments.clear();
      pricing.clear();
      $('settings-overlay').style.display = 'none';
      renderScanProgress(null, 0);
      renderActiveTab();
    });
  }

  function switchTab(tab) {
    activeTab = tab;
    UI.closeMenu();
    document.querySelectorAll('.tab-content').forEach(t => { t.style.display = t.id === `tab-${tab}` ? '' : 'none'; });
    document.querySelectorAll('.tab-btn').forEach(b => {
      b.classList.toggle('tab-active', b.dataset.tab === tab);
      if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    renderActiveTab();
    labelScanButton();
  }

  function renderActiveTab() {
    if (activeTab === 'trends') renderTrends();
    else if (activeTab === 'orders') render();
    else CartWatchViews.render(activeTab);
  }

  // --- Trends tab ---

  // Returns an array of 'YYYY-MM' strings for the last n months, this one included (oldest first).
  function lastMonths(n) {
    const now = currentYearMonth();
    return Array.from({ length: n }, (_, i) => L.offsetMonth(now, i + 1 - n));
  }

  function renderTrends() {
    const months = lastMonths(trendsRange);
    const inRange = Object.values(allOrders).filter(o => months.includes(o.date?.slice(0, 7)));
    const people = new Set(inRange.map(o => o.shipTo).filter(Boolean));
    for (const n of excludedTrendsPeople) if (!people.has(n)) excludedTrendsPeople.delete(n);
    UI.chipLabel($('trends-people-btn'), UI.peopleLabel(people, excludedTrendsPeople), false);
    labelScanButton();
    $('trends-people-btn').parentElement.style.visibility = people.size < 2 ? 'hidden' : '';
    UI.fillChecks($('trends-people-menu'), people, excludedTrendsPeople, 'Everyone', renderTrends);

    const rows = months.map(month => {
      const all = inRange.filter(o => o.date.startsWith(month));
      const mine = all.filter(o => !(o.shipTo && excludedTrendsPeople.has(o.shipTo)));
      return {
        month,
        soFar: month === currentYearMonth(), // not over yet, so left out of the average
        count: mine.length,
        net: mine.reduce((s, o) => s + L.netAmount(o), 0),
        // Zero orders in a month that was never read means unknown, not $0.
        known: all.length > 0 || L.monthIsCovered(month, completedMonths[L.monthKey(site, month)]),
      };
    });
    const known = rows.filter(r => r.known);
    const unknown = rows.filter(r => !r.known && !r.soFar).length;
    const values = known.filter(r => !r.soFar).map(r => r.net).sort((a, b) => a - b);
    const hasOrders = known.some(r => r.count > 0);

    const thisMonth = monthDate(currentYearMonth()).toLocaleDateString(L.LOCALE, { month: 'long' });
    if (hasOrders && !values.length) {
      $('trends-headline').textContent = `${whole(rows[rows.length - 1].net)} so far`;
      $('trends-sub').textContent = `Spent in ${thisMonth}. There's no finished month to average yet. Click "Update ${trendsRange} months" below to read earlier ones.`;
    } else if (hasOrders) {
      const avg = values.reduce((a, b) => a + b, 0) / values.length;
      const diff = Math.round(avg - budget);
      $('trends-headline').textContent = `${whole(avg)} a month`;
      const vs = budget > 0 ? (diff === 0 ? `, right on your ${budgetText()} budget` : `, ${whole(diff)} ${diff > 0 ? 'over' : 'under'} your ${budgetText()} budget`) : '';
      const gap = unknown ? ` ${unknown} ${unknown === 1 ? "month hasn't" : "months haven't"} been scanned.` : '';
      $('trends-sub').textContent = `Your average${vs}. ${thisMonth} isn't counted yet.${gap}`;
    } else {
      $('trends-headline').textContent = 'Nothing to show yet';
      $('trends-sub').textContent = `Click "Update ${trendsRange} months" below to read them.`;
    }
    $('trends-chart').replaceChildren(...(hasOrders ? [trendsChart(rows)] : []));
    renderTrendsTable(rows);

    const mid = Math.floor(values.length / 2);
    const median = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
    const stat = (label, v) => el('span', {}, `${label} `, el('strong', {}, whole(v)));
    $('trends-stats').hidden = values.length < 2 || !hasOrders;
    if (hasOrders) $('trends-stats').replaceChildren(stat('Median', median), stat('High', values[values.length - 1]), stat('Low', values[0]));
  }

  function trendsChart(rows) {
    const H = 158;
    const top = Math.max(budget, ...rows.map(r => r.net)) || 1;
    const px = v => Math.round((v / top) * H);
    const short = m => monthDate(m).toLocaleDateString(L.LOCALE, { month: 'short' });
    const cols = rows.map(r => {
      const col = el('div', { class: 'chart-col' + (r.soFar ? ' chart-col-now' : ''), title: r.known ? `${formatMonthLabel(r.month)}: ${fmt(r.net)}${r.soFar ? ' so far' : ''}` : `${formatMonthLabel(r.month)}: not scanned` });
      const over = budget > 0 ? Math.max(0, r.net - budget) : 0;
      const main = el('div', { class: 'col-main' });
      main.style.height = px(r.net - over) + 'px';
      if (over > 0) {
        const cap = el('div', { class: 'col-over' });
        cap.style.height = Math.max(3, px(over)) + 'px';
        col.append(cap);
      }
      // Twelve columns are too narrow for amounts; the table below has them.
      if (rows.length < 12 && r.known) {
        if (px(r.net - over) >= 34) main.textContent = whole(r.net);
        else { main.style.paddingTop = 0; col.prepend(el('div', { class: 'col-top' }, whole(r.net))); }
      } else {
        main.style.paddingTop = 0;
      }
      col.append(main);
      return col;
    });
    const plot = el('div', { class: 'chart-cols' }, ...cols);
    const chart = el('div', { class: `chart chart-${rows.length}` + (budget > 0 ? ' has-budget' : ''), role: 'img',
      'aria-label': `Spending by month${budget > 0 ? ` against a ${budgetText()} budget` : ''}: ${rows.map(r => `${formatMonthLabel(r.month)} ${r.known ? whole(r.net) + (r.soFar ? ' so far' : '') : 'not scanned'}`).join(', ')}` }, plot);
    if (budget > 0) {
      const line = el('div', { class: 'chart-line' }), label = el('span', { class: 'chart-line-label' }, budgetText(), el('br'), 'budget');
      // The month names below take 38px, so the plot's baseline sits that far up.
      line.style.bottom = 39 + px(budget) + 'px';
      label.style.bottom = Math.max(39, 39 + px(budget) - 37) + 'px';
      chart.append(line, label);
    }
    const names = el('div', { class: 'chart-names' }, ...rows.map(r => el('span', {}, short(r.month), r.soFar && el('br'), r.soFar && 'so far')));
    names.style.height = '38px';
    chart.insertBefore(names, plot.nextSibling);
    return chart;
  }

  function renderTrendsTable(rows) {
    const arrow = trendsSortDir === -1 ? ' ↓' : ' ↑';
    document.querySelectorAll('#tab-trends [data-sort]').forEach(b => {
      const on = trendsSortBy === b.dataset.sort;
      b.textContent = TRENDS_COL_LABELS[b.dataset.sort] + (on ? arrow : '');
      b.classList.toggle('sort-active', on);
    });
    $('trends-budget-col').hidden = !(budget > 0);
    const by = { orders: (a, b) => a.count - b.count, total: (a, b) => a.net - b.net, month: (a, b) => a.month.localeCompare(b.month) }[trendsSortBy];
    const sorted = [...rows].sort((a, b) => by(a, b) * trendsSortDir);
    $('trends-tbody').replaceChildren(...sorted.map(r => {
      const diff = Math.round(r.net - budget);
      const open = () => { viewMonth = r.month; switchTab('orders'); };
      // The whole row opens the month. The button in it is for the keyboard, and its click
      // reaches the row too.
      return el('tr', { onclick: open },
        el('th', { scope: 'row' }, el('button', { title: "See this month's orders" }, formatMonthLabel(r.month)), r.soFar && r.known && el('span', { class: 'count so-far' }, 'so far')),
        el('td', { class: 'num count' }, r.known ? String(r.count) : ''),
        el('td', { class: 'num total' }, r.known ? fmt(r.net) : el('span', { class: 'count' }, 'Not scanned')),
        budget > 0 && el('td', { class: 'num ' + (diff > 0 ? 'bad' : 'good') }, !r.known ? '' : diff === 0 ? 'On budget' : `${whole(diff)} ${diff > 0 ? 'over' : r.soFar ? 'left' : 'under'}`));
    }));
  }

  // --- Helpers ---

  function safeSet(data, callback) {
    chrome.storage.local.set(data, () => {
      if (chrome.runtime.lastError) {
        console.error('[CartWatch] storage write failed:', chrome.runtime.lastError.message);
      }
      if (callback) callback();
    });
  }

  function isStale(s) {
    return Date.now() - (s.startedAt || 0) > 5 * 60 * 1000;
  }

  function currentYearMonth() {
    return L.ymd(new Date()).slice(0, 7);
  }

  function monthDate(ym) {
    const [y, m] = ym.split('-').map(Number);
    return new Date(y, m - 1, 1);
  }

  function formatMonthLabel(ym) {
    return monthDate(ym).toLocaleDateString(L.LOCALE, { month: 'long', year: 'numeric' });
  }

  // "November", or "Nov 2025" in another year
  function shortMonth(ym) {
    const sameYear = ym.slice(0, 4) === currentYearMonth().slice(0, 4);
    return monthDate(ym).toLocaleDateString(L.LOCALE, sameYear ? { month: 'long' } : { month: 'short', year: 'numeric' });
  }

  function formatDay(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(L.LOCALE, { weekday: 'long', month: 'short', day: 'numeric' });
  }

  function setSite(origin) {
    site = origin;
    currencySymbol = L.ORIGINS[origin].symbol;
    $('currency-symbol').textContent = $('welcome-symbol').textContent = currencySymbol;
  }

  function fmt(n) { return L.fmtMoney(currencySymbol, n); }
  function whole(n) { return L.fmtWhole(currencySymbol, n); }
  // "$1,000", or "$99.50" when the budget is not a round number
  function budgetText() { return Number.isInteger(budget) ? whole(budget) : fmt(budget); }
})();
