// Popup script: reads stored orders and budget from chrome.storage.local and renders the UI.

(function () {
  const ORIGIN_META = {
    'https://www.amazon.com':    { symbol: '$',  label: 'USD' },
    'https://www.amazon.co.uk':  { symbol: '£',  label: 'GBP' },
    'https://www.amazon.ca':     { symbol: '$',  label: 'CAD' },
    'https://www.amazon.com.au': { symbol: '$',  label: 'AUD' },
    'https://www.amazon.in':     { symbol: '₹',  label: 'INR' },
  };
  const SUPPORTED_ORIGINS = Object.keys(ORIGIN_META);

  let viewMonth = currentYearMonth();
  const L = globalThis.CartWatchLib;
  let site = SUPPORTED_ORIGINS[0]; // the Amazon site in use
  let storedOrders = {};           // every saved order, from any Amazon site
  let allOrders = {};              // only the ones from the site in use
  let budget = 0;
  let currencySymbol = '$';
  let excludedAddresses = new Set(); // ship-to names the user has unchecked
  let excludedPayments = new Set();  // payment methods the user has unchecked
  let sortBy = 'date';           // 'date' | 'amount'
  let sortDir = -1;              // -1 = descending, 1 = ascending
  let hideCancelled = false;
  let hideRefunded = false;
  let lastAlertedAt = 0; // errorAt timestamp of the last alert we showed
  const expandedOrders = new Set();

  let activeTab = 'orders';  // 'orders' | 'trends' | 'holds' | 'returns' | 'prices'
  let trendsRange = 3;       // number of completed months to show
  const excludedTrendsAddresses = new Set(); // recipients unchecked in the Trends filter
  let trendsSortBy = 'month'; // 'month' | 'orders' | 'total'
  let trendsSortDir = -1;     // -1 = descending, 1 = ascending
  const TRENDS_COL_LABELS = { month: 'Month', orders: 'Orders', total: 'Total' };

  // --- Init ---

  // Help modal
  const EXTENSION_ID = chrome.runtime.id;
  const STORE_URL = `https://chromewebstore.google.com/detail/${EXTENSION_ID}`;
  document.getElementById('review-link').href = `${STORE_URL}/reviews`;
  document.getElementById('help-version').textContent = chrome.runtime.getManifest().version;
  document.getElementById('help-btn').addEventListener('click', () => {
    document.getElementById('help-overlay').style.display = 'flex';
  });
  document.getElementById('help-close').addEventListener('click', () => {
    document.getElementById('help-overlay').style.display = 'none';
  });
  document.getElementById('help-overlay').addEventListener('click', e => {
    if (e.target === document.getElementById('help-overlay'))
      document.getElementById('help-overlay').style.display = 'none';
  });

  document.getElementById('scan-btn').addEventListener('click', () => startScan({ force: true }));
  document.getElementById('clear-btn').addEventListener('click', clearData);
  document.getElementById('play-game-btn').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'openGame' });
  });
  document.getElementById('prev-month').addEventListener('click', () => { viewMonth = offsetMonth(viewMonth, -1); render(); });
  document.getElementById('next-month').addEventListener('click', () => { viewMonth = offsetMonth(viewMonth, +1); render(); });
  document.getElementById('budget-input').addEventListener('change', onBudgetChange);
  document.getElementById('budget-input').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
  document.getElementById('hide-cancelled').addEventListener('change', e => { hideCancelled = e.target.checked; render(); });
  document.getElementById('hide-refunded').addEventListener('change', e => { hideRefunded = e.target.checked; render(); });
  // Resize handle between filter panel and orders list
  document.getElementById('filter-resize-handle').addEventListener('mousedown', e => {
    e.preventDefault();
    const filterRow = document.getElementById('filter-row');
    const startY = e.clientY;
    const startH = filterRow.getBoundingClientRect().height;
    document.getElementById('filter-resize-handle').classList.add('dragging');
    function onMove(ev) {
      const newH = Math.max(50, Math.min(500, startH + (ev.clientY - startY)));
      filterRow.style.height = newH + 'px';
    }
    function onUp() {
      document.getElementById('filter-resize-handle').classList.remove('dragging');
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    }
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });

  // Resize handle between the trends recipient filter and the stats row
  document.getElementById('trends-filter-resize-handle').addEventListener('mousedown', e => {
    e.preventDefault();
    const filterDiv = document.getElementById('trends-filter');
    const handle = document.getElementById('trends-filter-resize-handle');
    const startY = e.clientY;
    const startH = filterDiv.getBoundingClientRect().height;
    handle.classList.add('dragging');
    function onMove(ev) {
      const newH = Math.max(40, Math.min(300, startH + (ev.clientY - startY)));
      filterDiv.style.height = newH + 'px';
    }
    function onUp() {
      handle.classList.remove('dragging');
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    }
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });

  // Tab switching
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  CartWatchViews.init({ requestScan: startScan });
  // The background asks for a tab when a reminder is clicked.
  chrome.runtime.onMessage.addListener(msg => { if (msg.type === 'showTab') switchTab(msg.tab); });

  // Trends range buttons
  document.querySelectorAll('.range-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      trendsRange = parseInt(btn.dataset.months, 10);
      document.querySelectorAll('.range-btn').forEach(b => b.classList.toggle('range-active', b === btn));
      renderTrends();
    });
  });

  // Trends table sortable column headers
  document.querySelectorAll('#tab-trends th[data-sort]').forEach(th => {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (trendsSortBy === key) trendsSortDir = -trendsSortDir;
      else { trendsSortBy = key; trendsSortDir = -1; }
      renderTrends();
    });
  });

  document.getElementById('sort-date').addEventListener('click', () => {
    if (sortBy === 'date') sortDir = -sortDir; else { sortBy = 'date'; sortDir = -1; }
    renderSortButtons();
    render();
  });
  document.getElementById('sort-amount').addEventListener('click', () => {
    if (sortBy === 'amount') sortDir = -sortDir; else { sortBy = 'amount'; sortDir = -1; }
    renderSortButtons();
    render();
  });

  chrome.storage.local.get({ orders: {}, budget: 0, lastScan: 0, scanStatus: null, amazonOrigin: null }, data => {
    storedOrders = data.orders || {};
    if (data.amazonOrigin && ORIGIN_META[data.amazonOrigin]) site = data.amazonOrigin;
    allOrders = L.ordersForSite(storedOrders, site);
    budget = data.budget;
    if (data.amazonOrigin && ORIGIN_META[data.amazonOrigin]) setCurrency(data.amazonOrigin);
    document.getElementById('budget-input').value = budget || '';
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
    renderSortButtons();
    render();
    if (CartWatchViews.tabs.includes(location.hash.slice(1))) switchTab(location.hash.slice(1));
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.orders) storedOrders = changes.orders.newValue || {};
    if (changes.budget) { budget = changes.budget.newValue; document.getElementById('budget-input').value = budget || ''; }
    if (changes.amazonOrigin) {
      const o = changes.amazonOrigin.newValue;
      if (o && ORIGIN_META[o]) { site = o; setCurrency(o); }
    }
    if (changes.orders || changes.amazonOrigin) allOrders = L.ordersForSite(storedOrders, site);
    if (changes.scanStatus || changes.lastScan) {
      chrome.storage.local.get({ scanStatus: null, lastScan: 0 }, d => renderScanProgress(d.scanStatus, d.lastScan));
    }
    renderActiveTab();
  });

  // --- Render ---

  function render() {
    const now = currentYearMonth();
    document.getElementById('month-label').textContent = formatMonthLabel(viewMonth);
    document.getElementById('next-month').disabled = viewMonth >= now;

    // Single pass over allOrders: compute filter sets and the filtered order list together.
    const { monthOrders, addressNames, paymentMethods } = computeMonthData(viewMonth);

    renderAddressFilter(addressNames);
    renderPaymentFilter(paymentMethods);

    // Budget summary
    const spent = monthOrders.reduce((s, o) => s + Math.max(0, o.amount - (o.refundedAmount || 0)), 0);
    const pct = budget > 0 ? Math.min((spent / budget) * 100, 100) : 0;
    const fill = document.getElementById('progress-fill');
    fill.style.width = pct + '%';
    fill.classList.toggle('warn', pct >= 75 && pct < 100);
    fill.classList.toggle('over', spent > budget && budget > 0);
    document.getElementById('progress-pct').textContent = budget > 0 ? Math.round(pct) + '%' : '--';
    document.getElementById('spent-amount').textContent = fmt(spent);
    const remainingEl = document.getElementById('remaining-amount');
    const remainingLabelEl = document.getElementById('remaining-label');
    if (budget > 0) {
      const rem = budget - spent;
      remainingEl.textContent = fmt(Math.abs(rem));
      remainingEl.classList.toggle('over', rem < 0);
      remainingLabelEl.textContent = rem < 0 ? 'over budget' : 'remaining';
    } else {
      remainingEl.textContent = '--';
      remainingEl.classList.remove('over');
      remainingLabelEl.textContent = 'remaining';
    }

    renderOrdersList(monthOrders);
  }

  // Single pass: returns filtered orders for the list plus unfiltered name/payment sets for
  // the filter panel. Computing everything together avoids iterating allOrders three times.
  function computeMonthData(ym) {
    const addressNames = new Set();
    const paymentMethods = new Set();
    const monthOrders = [];
    for (const o of Object.values(allOrders)) {
      if (!o.date || !o.date.startsWith(ym)) continue;
      // collect filter options from all orders in the month before applying exclusions
      if (o.shipTo) addressNames.add(o.shipTo);
      if (o.paymentMethod) paymentMethods.add(o.paymentMethod);
      // apply active filters for the visible list
      if (hideCancelled && o.cancelled) continue;
      if (hideRefunded && !o.cancelled && isFullRefund(o)) continue;
      if (o.shipTo && excludedAddresses.has(o.shipTo)) continue;
      if (o.paymentMethod && excludedPayments.has(o.paymentMethod)) continue;
      monthOrders.push(o);
    }
    return { monthOrders, addressNames, paymentMethods };
  }

  function renderOrdersList(monthOrders) {
    const list = document.getElementById('orders-list');
    const savedScroll = list.scrollTop;
    list.innerHTML = '';

    const headerCount = document.getElementById('orders-header-count');
    if (monthOrders.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty-state';
      li.textContent = hideCancelled || hideRefunded ? 'No orders to show for this month.' : 'No orders found for this month.';
      list.appendChild(li);
      document.getElementById('order-count').textContent = '';
      headerCount.textContent = '';
      return;
    }

    document.getElementById('order-count').textContent = monthOrders.length;
    headerCount.textContent = monthOrders.length;
    monthOrders.sort((a, b) => {
      if (sortBy === 'amount') return (a.amount - b.amount) * sortDir;
      return a.date.localeCompare(b.date) * sortDir;
    });

    // Build all rows into a fragment to minimize reflows
    const fragment = document.createDocumentFragment();
    monthOrders.forEach(o => {
      const key = o.id || `${o.date}_${o.amount}`;
      const names = o.productNames?.length > 0 ? o.productNames
        : o.productName ? [o.productName] : ['Unknown order'];
      const isMulti = names.length > 1;
      const isExpanded = expandedOrders.has(key);

      fragment.appendChild(buildOrderRow(o, key, names, isMulti, isExpanded));

      if (isMulti && isExpanded) {
        names.slice(1).forEach(name => fragment.appendChild(buildSubRow(name)));
      }
    });
    list.appendChild(fragment);
    list.scrollTop = savedScroll;
  }

  function buildOrderRow(o, key, names, isMulti, isExpanded) {
    const li = document.createElement('li');
    li.className = 'order-item';

    const dateEl = document.createElement('span');
    dateEl.className = 'order-date';
    dateEl.textContent = formatDate(o.date);
    li.appendChild(dateEl);

    if (isMulti) {
      const btn = document.createElement('button');
      btn.className = 'expand-btn';
      btn.title = isExpanded ? 'Collapse' : 'Expand';
      btn.textContent = isExpanded ? '▼' : '▶';
      btn.addEventListener('click', () => {
        if (expandedOrders.has(key)) expandedOrders.delete(key);
        else expandedOrders.add(key);
        render();
      });
      li.appendChild(btn);
    } else {
      const ph = document.createElement('span');
      ph.className = 'expand-placeholder';
      li.appendChild(ph);
    }

    const badge = buildBadgeEl(o);
    if (badge) li.appendChild(badge);

    const displayName = isMulti && !isExpanded ? `${names[0]} +${names.length - 1} more` : names[0];
    const nameEl = document.createElement('span');
    nameEl.className = 'order-name';
    nameEl.title = names[0];
    nameEl.textContent = displayName;
    li.appendChild(nameEl);

    const amtEl = document.createElement('span');
    amtEl.className = 'order-amount';
    amtEl.textContent = fmt(o.amount);
    li.appendChild(amtEl);

    return li;
  }

  function buildSubRow(name) {
    const sub = document.createElement('li');
    sub.className = 'order-item order-item-sub';

    const dateEl = document.createElement('span');
    dateEl.className = 'order-date';
    sub.appendChild(dateEl);

    const ph = document.createElement('span');
    ph.className = 'expand-placeholder';
    sub.appendChild(ph);

    const nameEl = document.createElement('span');
    nameEl.className = 'order-name sub-name';
    nameEl.title = name;
    nameEl.textContent = name;
    sub.appendChild(nameEl);

    const amtEl = document.createElement('span');
    amtEl.className = 'order-amount';
    sub.appendChild(amtEl);

    return sub;
  }

  function isFullRefund(o) {
    return !!o.refundComplete || (o.refundedAmount > 0 && o.refundedAmount >= o.amount);
  }

  function buildBadgeEl(o) {
    const refunded = o.refundedAmount || 0;
    const fullRefund = isFullRefund(o);
    const isPartialRefund = refunded > 0 && !fullRefund;

    let cls = null, text = null, title = null;
    if (o.cancelled)          { cls = 'cancelled';     text = 'CANCELLED'; }
    else if (o.returnStarted) { cls = 'return-started'; text = 'RETURNING'; }
    else if (fullRefund)      {                          text = 'REFUNDED'; }
    else if (isPartialRefund) { cls = 'partial'; text = `−${fmt(refunded)}`; title = `Partial refund of ${fmt(refunded)}`; }

    if (!text && o.refundUnknown) {
      cls = 'partial'; text = 'PART REFUNDED';
      title = "Some items were refunded, but Amazon's order list doesn't show how much. The full order still counts toward your budget.";
    }
    if (!text) return null;
    const el = document.createElement('span');
    el.className = 'refund-badge' + (cls ? ' ' + cls : '');
    el.textContent = text;
    if (title) el.title = title;
    return el;
  }

  // Show or hide the overall filter panel depending on whether either sub-section has data.
  function updateFilterPanel(hasAddresses, hasPayments) {
    const filterRow = document.getElementById('filter-row');
    const handle = document.getElementById('filter-resize-handle');
    const hasAny = hasAddresses || hasPayments;
    if (!hasAny) {
      filterRow.style.display = 'none';
      handle.style.display = 'none';
    } else {
      if (filterRow.style.display === 'none') {
        filterRow.style.display = '';
        if (!filterRow.style.height) filterRow.style.height = '120px';
      }
      handle.style.display = '';
    }
  }

  function renderAddressFilter(names) {
    const container = document.getElementById('card-filter-checks');
    const filterAllCb = document.getElementById('filter-all');
    const section = document.getElementById('address-filter-section');

    section.style.display = names.size === 0 ? 'none' : '';

    // remove stale exclusions
    for (const n of excludedAddresses) {
      if (!names.has(n)) excludedAddresses.delete(n);
    }

    container.innerHTML = '';
    Array.from(names).sort().forEach(n => {
      const label = document.createElement('label');
      label.className = 'filter-check-item';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = n;
      cb.checked = !excludedAddresses.has(n);
      cb.addEventListener('change', () => {
        if (cb.checked) excludedAddresses.delete(n); else excludedAddresses.add(n);
        filterAllCb.checked = excludedAddresses.size === 0;
        filterAllCb.indeterminate = excludedAddresses.size > 0 && excludedAddresses.size < names.size;
        render();
      });
      const span = document.createElement('span');
      span.textContent = n;
      label.appendChild(cb);
      label.appendChild(span);
      container.appendChild(label);
    });

    filterAllCb.checked = excludedAddresses.size === 0;
    filterAllCb.indeterminate = excludedAddresses.size > 0 && excludedAddresses.size < names.size;
    filterAllCb.onchange = () => {
      if (filterAllCb.checked) excludedAddresses.clear();
      else names.forEach(n => excludedAddresses.add(n));
      render();
    };
  }

  function renderPaymentFilter(methods) {
    const container = document.getElementById('payment-filter-checks');
    const filterAllCb = document.getElementById('filter-payments-all');
    const section = document.getElementById('payment-filter-section');

    section.style.display = methods.size === 0 ? 'none' : '';

    // remove stale exclusions
    for (const m of excludedPayments) {
      if (!methods.has(m)) excludedPayments.delete(m);
    }

    container.innerHTML = '';
    Array.from(methods).sort().forEach(m => {
      const label = document.createElement('label');
      label.className = 'filter-check-item';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = m;
      cb.checked = !excludedPayments.has(m);
      cb.addEventListener('change', () => {
        if (cb.checked) excludedPayments.delete(m); else excludedPayments.add(m);
        filterAllCb.checked = excludedPayments.size === 0;
        filterAllCb.indeterminate = excludedPayments.size > 0 && excludedPayments.size < methods.size;
        render();
      });
      const span = document.createElement('span');
      span.textContent = m;
      label.appendChild(cb);
      label.appendChild(span);
      container.appendChild(label);
    });

    filterAllCb.checked = excludedPayments.size === 0;
    filterAllCb.indeterminate = excludedPayments.size > 0 && excludedPayments.size < methods.size;
    filterAllCb.onchange = () => {
      if (filterAllCb.checked) excludedPayments.clear();
      else methods.forEach(m => excludedPayments.add(m));
      render();
    };

    // update the outer panel now that both sub-sections have been rendered
    const hasAddresses = document.getElementById('address-filter-section').style.display !== 'none';
    updateFilterPanel(hasAddresses, methods.size > 0);
  }

  function renderSortButtons() {
    const dateBtn = document.getElementById('sort-date');
    const amtBtn = document.getElementById('sort-amount');
    const arrow = sortDir === -1 ? ' ↓' : ' ↑';
    dateBtn.textContent = 'Date' + (sortBy === 'date' ? arrow : '');
    dateBtn.classList.toggle('sort-active', sortBy === 'date');
    amtBtn.textContent = 'Amount' + (sortBy === 'amount' ? arrow : '');
    amtBtn.classList.toggle('sort-active', sortBy === 'amount');
  }

  function renderScanProgress(status, lastScanTs) {
    const btn = document.getElementById('scan-btn');
    const barWrap = document.getElementById('scan-bar-wrap');
    const barFill = document.getElementById('scan-bar-fill');
    const progressEl = document.getElementById('scan-progress');
    const lastScanEl = document.getElementById('last-scan');

    const scanning = status && status.scanning && !isStale(status);
    btn.disabled = scanning;
    btn.textContent = scanning ? 'Scanning Amazon Orders...' : 'Update Amazon Orders';

    if (scanning) {
      barWrap.style.display = '';
      if (status.phase === 'orders') {
        barFill.classList.add('indeterminate');
        barFill.style.width = '';
        const monthToShow = status.currentScanMonth || status.targetMonth || viewMonth;
        progressEl.textContent = `Scanning orders for ${formatMonthLabel(monthToShow)} - ${status.monthFound || 0} found`;
      }
      progressEl.style.display = '';
      lastScanEl.textContent = '';
    } else {
      barWrap.style.display = 'none';
      barFill.classList.remove('indeterminate');
      if (status && status.error) {
        progressEl.textContent = status.error;
        progressEl.style.display = '';
      } else if (status && status.info) {
        progressEl.textContent = status.info;
        progressEl.style.display = '';
      } else if (status && status.upToDate) {
        progressEl.textContent = 'Up to date';
        progressEl.style.display = '';
      } else {
        progressEl.style.display = 'none';
      }
      if (lastScanTs) {
        const d = new Date(lastScanTs);
        lastScanEl.textContent = 'Last scanned: ' + d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      } else {
        lastScanEl.textContent = 'Not scanned yet - click above to scan.';
      }

      // Pop up a prominent alert for scan errors the user should not miss
      // (timeouts, not-signed-in). errorAt ensures we only show each error once
      // per popup session.
      if (status && status.needsAttention && status.errorAt && status.errorAt > lastAlertedAt) {
        lastAlertedAt = status.errorAt;
        showAlert(status.info);
      }
    }
  }

  // --- Actions ---

  // force: read the months again even if the order count has not changed. Without
  // it, a refund on an existing order could be missed.
  async function startScan({ force = false, startMonth, targetMonth } = {}) {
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
        chrome.runtime.sendMessage({ type: 'startScan', baseUrl, targetMonth, startMonth, force });
      } else if (CartWatchViews.tabs.includes(activeTab)) {
        CartWatchViews.scanRange(activeTab).then(range =>
          chrome.runtime.sendMessage({ type: 'startScan', baseUrl, ...range, force }));
      } else if (activeTab === 'trends') {
        const months = getCompletedMonthRange(trendsRange);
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
  function showConfirm(message, onConfirm) { showDialog({ message, onConfirm }); }

  function showDialog(d) {
    if (dialogOpen) { dialogQueue.push(d); return; }
    dialogOpen = true;
    const overlay = document.getElementById('confirm-overlay');
    const okBtn = document.getElementById('confirm-ok');
    const cancelBtn = document.getElementById('confirm-cancel');
    document.getElementById('confirm-message').textContent = d.message;
    cancelBtn.style.display = d.onConfirm ? '' : 'none';
    okBtn.classList.toggle('alert-mode', !d.onConfirm);
    overlay.style.display = 'flex';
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
    showConfirm('Clear all stored orders, holds, settings and budget? This cannot be undone.', doClearData);
  }

  function doClearData() {
    chrome.storage.local.clear(() => {
      if (chrome.runtime.lastError) {
        console.error('[CartWatch] clear failed:', chrome.runtime.lastError.message);
        return;
      }
      allOrders = storedOrders = {};
      budget = 0;
      excludedAddresses = new Set();
      excludedPayments = new Set();
      document.getElementById('budget-input').value = '';
      renderScanProgress(null, 0);
      renderActiveTab();
    });
  }

  function onBudgetChange(e) {
    budget = parseFloat(e.target.value) || 0;
    safeSet({ budget });
    render();
  }

  // --- Trends tab ---

  function switchTab(tab) {
    activeTab = tab;
    document.querySelectorAll('.tab-content').forEach(t => { t.style.display = t.id === `tab-${tab}` ? '' : 'none'; });
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('tab-active', b.dataset.tab === tab));
    renderActiveTab();
  }

  function renderActiveTab() {
    if (activeTab === 'trends') renderTrends();
    else if (activeTab === 'orders') render();
    else CartWatchViews.render(activeTab);
  }

  // Returns an array of 'YYYY-MM' strings for the last n completed months (oldest first).
  function getCompletedMonthRange(n) {
    const months = [];
    const now = new Date();
    for (let i = n; i >= 1; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    return months;
  }

  function renderTrendsFilter(recipients) {
    const filterDiv = document.getElementById('trends-filter');
    const container = document.getElementById('trends-filter-checks');
    const filterAllCb = document.getElementById('trends-filter-all');
    const handle = document.getElementById('trends-filter-resize-handle');

    if (recipients.size <= 1) {
      filterDiv.style.display = 'none';
      handle.style.display = 'none';
      excludedTrendsAddresses.clear();
      return;
    }
    if (filterDiv.style.display === 'none') {
      filterDiv.style.display = '';
      if (!filterDiv.style.height) filterDiv.style.height = '90px';
    }
    handle.style.display = '';

    // Remove exclusions for recipients no longer in range
    for (const n of excludedTrendsAddresses) {
      if (!recipients.has(n)) excludedTrendsAddresses.delete(n);
    }

    container.innerHTML = '';
    Array.from(recipients).sort().forEach(n => {
      const label = document.createElement('label');
      label.className = 'filter-check-item';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !excludedTrendsAddresses.has(n);
      cb.addEventListener('change', () => {
        if (cb.checked) excludedTrendsAddresses.delete(n); else excludedTrendsAddresses.add(n);
        filterAllCb.checked = excludedTrendsAddresses.size === 0;
        filterAllCb.indeterminate = excludedTrendsAddresses.size > 0 && excludedTrendsAddresses.size < recipients.size;
        renderTrends();
      });
      const span = document.createElement('span');
      span.textContent = n;
      label.appendChild(cb);
      label.appendChild(span);
      container.appendChild(label);
    });

    filterAllCb.checked = excludedTrendsAddresses.size === 0;
    filterAllCb.indeterminate = excludedTrendsAddresses.size > 0 && excludedTrendsAddresses.size < recipients.size;
    filterAllCb.onchange = () => {
      if (filterAllCb.checked) excludedTrendsAddresses.clear();
      else recipients.forEach(n => excludedTrendsAddresses.add(n));
      renderTrends();
    };
  }

  function renderTrends() {
    const months = getCompletedMonthRange(trendsRange);
    const monthSet = new Set(months);

    // Collect all recipient names present in the range
    const recipients = new Set();
    for (const o of Object.values(allOrders)) {
      if (monthSet.has(o.date?.slice(0, 7)) && o.shipTo) recipients.add(o.shipTo);
    }
    renderTrendsFilter(recipients);

    // Compute monthly net spend and order count, applying recipient filter
    const totals = {};
    months.forEach(m => { totals[m] = { net: 0, count: 0 }; });
    for (const o of Object.values(allOrders)) {
      const m = o.date?.slice(0, 7);
      if (!m || !totals[m]) continue;
      if (o.shipTo && excludedTrendsAddresses.has(o.shipTo)) continue;
      totals[m].net += Math.max(0, (o.amount || 0) - (o.refundedAmount || 0));
      totals[m].count++;
    }

    // Stats across all months in range
    const values = months.map(m => totals[m].net);
    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];

    document.getElementById('stat-avg').textContent = fmt(avg);
    document.getElementById('stat-median').textContent = fmt(median);
    document.getElementById('stat-max').textContent = fmt(Math.max(...values));
    document.getElementById('stat-min').textContent = fmt(Math.min(...values));

    renderTrendsSortHeaders();

    // Table, sorted by the active column; double-click a row to view that month in Orders tab
    const tbody = document.getElementById('trends-tbody');
    tbody.innerHTML = '';
    if (values.every(v => v === 0) && months.every(m => totals[m].count === 0)) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 3;
      td.className = 'trends-empty';
      td.textContent = 'No orders found for this period. Click Update Amazon Orders to scan.';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    const rows = months.map(m => ({ month: m, count: totals[m].count, net: totals[m].net }));
    rows.sort((a, b) => {
      let cmp;
      if (trendsSortBy === 'orders') cmp = a.count - b.count;
      else if (trendsSortBy === 'total') cmp = a.net - b.net;
      else cmp = a.month.localeCompare(b.month);
      return cmp * trendsSortDir;
    });

    const frag = document.createDocumentFragment();
    rows.forEach(({ month: m, count, net }) => {
      const tr = document.createElement('tr');
      tr.style.cursor = 'pointer';
      tr.title = 'Double-click to view in Orders tab';
      tr.addEventListener('dblclick', () => { viewMonth = m; switchTab('orders'); });
      const tdMonth = document.createElement('td');
      tdMonth.textContent = formatMonthLabel(m);
      const tdCount = document.createElement('td');
      tdCount.className = 'col-right';
      tdCount.textContent = count;
      const tdTotal = document.createElement('td');
      tdTotal.className = 'col-right col-total';
      tdTotal.textContent = fmt(net);
      tr.appendChild(tdMonth);
      tr.appendChild(tdCount);
      tr.appendChild(tdTotal);
      frag.appendChild(tr);
    });
    tbody.appendChild(frag);
  }

  function renderTrendsSortHeaders() {
    const arrow = trendsSortDir === -1 ? ' ↓' : ' ↑';
    document.querySelectorAll('#tab-trends th[data-sort]').forEach(th => {
      const key = th.dataset.sort;
      th.textContent = TRENDS_COL_LABELS[key] + (trendsSortBy === key ? arrow : '');
      th.classList.toggle('sort-active', trendsSortBy === key);
    });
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
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }

  function offsetMonth(ym, delta) {
    const [y, m] = ym.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }

  function formatMonthLabel(ym) {
    const [y, m] = ym.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  }

  function formatDate(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function setCurrency(origin) {
    currencySymbol = ORIGIN_META[origin]?.symbol || '$';
    document.getElementById('currency-symbol').textContent = currencySymbol;
  }

  function fmt(n) {
    return currencySymbol + n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }


})();
