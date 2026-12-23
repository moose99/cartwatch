// Runs on Amazon pages. Shows the budget strip and pauses purchases at Buy Now
// and Proceed to checkout. If anything here fails, Amazon's own click goes through.

(() => {
  const L = globalThis.CartWatchLib;
  const origin = location.origin;
  if (!L.ORIGINS[origin] || window.top !== window) return;
  if (/\/(your-orders|gp\/css\/order-history|gp\/your-account\/order-history)/.test(location.pathname)) return;

  const BUY_NOW = '#buy-now-button, #buyNow';
  const CHECKOUT = '[name="proceedToRetailCheckout"], #sc-buy-box-ptc-button';
  const PRICE_BLOCKS = ['#corePriceDisplay_desktop_feature_div', '#corePrice_feature_div', '#corePrice_desktop'];
  const HOLD_CHOICES = [[2, '2 days'], [7, '1 week'], [14, '2 weeks'], [30, '1 month']];
  const symbol = L.ORIGINS[origin].symbol;
  const money = n => L.fmtMoney(symbol, n);

  let state = null;    // null until storage has loaded; clicks pass through until then
  let bypass = false;  // true while we replay a click the user confirmed
  let root = null;
  let lastProductKey = '';

  // --- Storage ---

  const KEYS = { orders: {}, budget: 0, amazonOrigin: null, settings: {}, holds: [], stripMin: false };

  function load() {
    chrome.storage.local.get(KEYS, d => {
      if (chrome.runtime.lastError) return;
      state = { ...d, orders: L.ordersForSite(d.orders, origin), settings: { ...L.DEFAULT_SETTINGS, ...d.settings } };
      // Totals belong to one Amazon site. Do not show dollars on a page priced in pounds.
      state.summary = d.budget > 0 && (!d.amazonOrigin || d.amazonOrigin === origin)
        ? L.budgetSummary(state.orders, d.budget) : null;
      renderStrip();
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && Object.keys(changes).some(k => k in KEYS)) load();
  });

  function send(msg) {
    try { chrome.runtime.sendMessage(msg, () => void chrome.runtime.lastError); } catch (e) { /* extension was reloaded */ }
  }

  function updateHolds(fn) {
    chrome.storage.local.get({ holds: [] }, d => chrome.storage.local.set({ holds: fn(d.holds) }));
  }

  // --- Reading the page ---

  // The live price. a-text-price marks crossed-out list prices and per-ounce prices.
  function readPrice() {
    for (const sel of PRICE_BLOCKS) {
      for (const n of document.querySelectorAll(`${sel} .a-price:not(.a-text-price):not([data-a-strike="true"])`)) {
        const shown = L.parseAmount(n.querySelector('.a-offscreen')?.textContent);
        if (shown !== null) return shown;
        const whole = L.parseAmount(n.querySelector('.a-price-whole')?.textContent);
        if (whole !== null) return whole + (parseInt(n.querySelector('.a-price-fraction')?.textContent, 10) || 0) / 100;
      }
    }
    return L.parseAmount(document.querySelector('#price_inside_buybox')?.textContent);
  }

  function readProduct() {
    const asin = L.asinFromUrl(location.pathname) || document.querySelector('input#ASIN')?.value || null;
    const title = document.querySelector('#productTitle')?.textContent.trim();
    if (!asin || !title) return null;
    const price = readPrice();
    const qty = parseInt(document.querySelector('select#quantity')?.value, 10) || 1;
    return { asin, title, price, total: price === null ? null : price * qty };
  }

  // Amazon has several cart layouts (full cart, "added to cart" page, side panel).
  // Try the known total first, then the nearest "Subtotal" to the clicked button.
  function readCartTotal(button, items) {
    const known = document.querySelector('#sc-subtotal-amount-activecart, #sc-subtotal-amount-buybox, #sw-subtotal .a-offscreen');
    const total = L.parseAmount(known?.textContent);
    if (total !== null) return total;
    for (let n = button?.parentElement; n; n = n.parentElement) {
      const found = L.cartTotalFromText(n.textContent);
      if (found !== null) return found;
    }
    return items.length && items.every(i => i.total !== null) ? items.reduce((s, i) => s + i.total, 0) : null;
  }

  // Items about to be bought, on the full cart page. Skips saved and unticked ones.
  function readCartItems() {
    const seen = new Set();
    return [...document.querySelectorAll('[data-asin][data-itemtype="active"]')].flatMap(n => {
      const asin = n.dataset.asin;
      const title = (n.querySelector('.sc-product-title .a-truncate-full, .sc-product-title') || {}).textContent?.trim()
        || n.querySelector('img[alt]')?.alt.trim();
      if (!asin || !title || seen.has(asin) || n.dataset.isselected === '0') return [];
      seen.add(asin);
      const price = L.parseAmount(n.dataset.price);
      return [{ asin, title, price, total: price === null ? null : price * (parseInt(n.dataset.quantity, 10) || 1) }];
    });
  }

  // --- DOM helpers (everything lives in a shadow root, away from Amazon's styles) ---

  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k in n) n[k] = v;
      else n.setAttribute(k, v);
    }
    n.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
    return n;
  }

  // The CartWatch logo, so nobody mistakes this for part of Amazon.
  function logo(size) {
    const svg = (tag, attrs, ...kids) => {
      const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      n.append(...kids);
      return n;
    };
    return svg('svg', { viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': 'true' },
      svg('rect', { width: 16, height: 16, rx: 3, fill: '#37475a' }),
      svg('rect', { x: 7, y: 8, width: 6, height: 2, rx: 1, fill: '#ff9900' }),
      svg('path', { d: 'M2 5 L5 5 L7 10 L13 10 L14 6 L7 6', fill: 'none', stroke: '#fff', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
      svg('circle', { cx: 8, cy: 13, r: 1.5, fill: '#fff' }),
      svg('circle', { cx: 12, cy: 13, r: 1.5, fill: '#fff' }));
  }

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; margin: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif; }
    button { cursor: pointer; font-size: 13px; }
    button:focus-visible { outline: 3px solid #ffb84d; outline-offset: 1px; }
    .strip { position: fixed; left: 16px; bottom: 16px; z-index: 2147483000; width: 300px; background: #232f3e; color: #fff; border-radius: 10px; padding: 12px 14px; box-shadow: 0 4px 18px rgba(0,0,0,.35); font-size: 13px; line-height: 1.4; }
    .strip.min { width: auto; padding: 0; border-radius: 20px; }
    .strip.min button { background: none; border: 0; color: #fff; padding: 8px 14px; font-weight: 600; }
    .top { display: flex; align-items: center; gap: 8px; }
    .x { background: none; border: 0; color: #c5ced8; padding: 2px 6px; font-size: 12px; }
    .x:hover { color: #fff; }
    .bar { height: 6px; background: #46566a; border-radius: 3px; overflow: hidden; margin: 7px 0 6px; }
    .fill { height: 100%; background: #3cb371; }
    .fill.warn { background: #f0ad2e; } .fill.over { background: #ff6b52; }
    .dim { color: #d3dbe3; } .bad { color: #ff9c8a; } .good { color: #7fdca4; }
    .prod { border-top: 1px solid #46566a; margin-top: 9px; padding-top: 9px; }
    .prod .hold { margin-top: 7px; background: #3a4a5d; border: 1px solid #5f7186; color: #fff; border-radius: 6px; padding: 5px 11px; }
    .prod .hold:hover { background: #4a5c71; }
    .back { position: fixed; inset: 0; z-index: 2147483600; background: rgba(15,20,27,.62); display: flex; align-items: center; justify-content: center; padding: 16px; }
    .dlg { width: 430px; max-width: 100%; max-height: 100%; overflow: auto; background: #fff; color: #1d2630; border-radius: 12px; padding: 22px 24px; box-shadow: 0 14px 50px rgba(0,0,0,.45); font-size: 14px; line-height: 1.5; }
    .brand { display: flex; align-items: center; gap: 8px; margin: -22px -24px 18px; padding: 10px 24px; background: #232f3e; color: #fff; font-size: 14px; font-weight: 700; }
    .brand span { font-weight: 400; font-size: 12px; color: #c5ced8; margin-left: auto; }
    .strip .name { display: flex; align-items: center; gap: 6px; font-size: 12px; color: #d3dbe3; flex: 1; }
    .strip .sum { font-size: 15px; font-weight: 700; margin-top: 5px; }
    .dlg h2 { font-size: 20px; line-height: 1.3; margin-bottom: 10px; }
    .dlg .name { color: #4d5966; margin-top: -6px; margin-bottom: 14px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .math { background: #f3f5f7; border-radius: 8px; padding: 11px 13px; margin-bottom: 14px; }
    .math .row { display: flex; justify-content: space-between; gap: 12px; }
    .math .res { font-weight: 700; border-top: 1px solid #d5dbe1; margin-top: 7px; padding-top: 7px; }
    .math .res.over { color: #b3200a; }
    .note { color: #4d5966; margin-bottom: 14px; }
    .skip { width: 100%; background: #ff9900; border: 0; border-radius: 8px; padding: 11px; font-size: 15px; font-weight: 700; color: #111; }
    .skip:hover { background: #ec8d00; }
    .lbl { font-weight: 600; margin: 15px 0 7px; }
    .days { display: flex; flex-wrap: wrap; gap: 7px; }
    .days button { flex: 1 1 auto; background: #fff; border: 1px solid #b6c0ca; border-radius: 7px; padding: 8px 9px; color: #1d2630; }
    .days button:hover { border-color: #232f3e; background: #f3f5f7; }
    .days button:disabled { opacity: .45; cursor: default; }
    .items { max-height: 150px; overflow: auto; border: 1px solid #d5dbe1; border-radius: 7px; margin-bottom: 8px; }
    .items label { display: flex; align-items: center; gap: 9px; padding: 7px 10px; font-size: 13px; cursor: pointer; }
    .items label + label { border-top: 1px solid #e6eaee; }
    .items .t { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .items input { width: 15px; height: 15px; flex-shrink: 0; accent-color: #ff9900; }
    .any { display: block; width: 100%; margin-top: 16px; background: #fff; border: 1px solid #8a97a5; border-radius: 8px; padding: 9px; font-size: 14px; color: #1d2630; }
    .any:hover:not(:disabled) { background: #f3f5f7; border-color: #232f3e; }
    .any:disabled { color: #5d6975; background: #f3f5f7; border-color: #d5dbe1; cursor: default; }
    .wait { min-height: 20px; margin-top: 5px; text-align: center; font-size: 12px; color: #4d5966; }
  `;

  function ensureRoot() {
    if (root && root.host.isConnected) return root;
    const host = document.createElement('div');
    host.id = 'cartwatch-root';
    root = host.attachShadow({ mode: 'open' });
    root.append(el('style', { textContent: CSS }));
    document.documentElement.append(host);
    return root;
  }

  // --- Budget strip ---

  function renderStrip() {
    root?.querySelector('.strip')?.remove();
    if (!state?.settings.strip) return;
    const s = state.summary;
    const product = readProduct();
    lastProductKey = productKey(product);
    if (!s && !product) return;

    if (state.stripMin) {
      const label = s ? `CartWatch ${Math.round(s.pct)}%` : 'CartWatch';
      ensureRoot().append(el('div', { class: 'strip min' },
        el('button', { title: 'Show CartWatch budget', onclick: () => chrome.storage.local.set({ stripMin: false }) }, label)));
      return;
    }

    const hide = el('button', { class: 'x', title: 'Make smaller', onclick: () => chrome.storage.local.set({ stripMin: true }) }, 'Hide');
    const box = el('div', { class: 'strip', role: 'region', 'aria-label': 'CartWatch budget' },
      el('div', { class: 'top' }, el('div', { class: 'name' }, logo(16), 'CartWatch'), hide));
    if (s) {
      const fill = el('div', { class: 'fill' + (s.pct > 100 ? ' over' : s.pct >= 75 ? ' warn' : '') });
      fill.style.width = Math.min(100, s.pct) + '%';
      box.append(
        el('div', { class: 'sum' }, `${money(s.spent)} of ${money(s.budget)}`),
        el('div', { class: 'bar' }, fill),
        el('div', { class: s.remaining < 0 ? 'bad' : 'dim' },
          `${money(s.remaining)} ${s.remaining < 0 ? 'over budget' : 'left'}, ${s.daysLeft} ${s.daysLeft === 1 ? 'day' : 'days'} to go`));
    }
    if (product) box.append(productPanel(product));
    ensureRoot().append(box);
  }

  function productPanel(p) {
    const wrap = el('div', { class: 'prod' });
    const last = L.lastPurchase(state.orders, p.asin);
    if (last) {
      wrap.append(el('div', {}, last.amount !== null
        ? `You paid ${money(last.amount)} on ${prettyDate(last.date)} (order total).`
        : `You last bought this on ${prettyDate(last.date)}.`));
    }
    const hold = L.activeHold(state.holds, p.asin);
    if (hold) {
      wrap.append(el('div', {}, hold.status === 'due'
        ? 'Your wait is over. Still want it?'
        : `On hold until ${prettyDate(L.ymd(new Date(hold.dueAt)))}.`));
      if (hold.price !== null && p.price !== null && p.price !== hold.price) {
        const down = p.price < hold.price;
        wrap.append(el('div', { class: down ? 'good' : 'bad' },
          `Price is ${down ? 'down' : 'up'} ${money(p.price - hold.price)} since you held it.`));
      }
    } else {
      wrap.append(el('button', { class: 'hold', onclick: () => openDialog({ kind: 'hold', product: p }) }, 'Hold this for later'));
    }
    return wrap;
  }

  const productKey = p => (p ? `${p.asin}|${p.price}` : '');
  const prettyDate = iso => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: y === new Date().getFullYear() ? undefined : 'numeric' });
  };

  // Amazon swaps size and color without a page load, so watch for a new product or price.
  setInterval(() => {
    if (state && !document.hidden && productKey(readProduct()) !== lastProductKey) renderStrip();
  }, 1500);

  // --- Pause dialog ---

  document.addEventListener('click', e => {
    if (bypass || !state) return;
    try {
      const buy = e.target.closest?.(BUY_NOW);
      const checkout = !buy && e.target.closest?.(CHECKOUT);
      if (!buy && !checkout) return;
      const product = buy ? readProduct() : null;
      const items = checkout ? readCartItems() : [];
      const amount = buy ? (product?.total ?? null) : readCartTotal(checkout, items);
      const hold = product && L.activeHold(state.holds, product.asin);
      if (!L.shouldPause({ settings: state.settings, price: amount, summary: state.summary, hold })) {
        if (hold) markBought([product.asin]);
        return;
      }
      openDialog({ kind: buy ? 'buy' : 'cart', product, items, amount, hold, button: buy || checkout });
      e.preventDefault();
      e.stopImmediatePropagation();
    } catch (err) {
      console.warn('[CartWatch] pause skipped:', err);
    }
  }, true);

  function closeDialog() {
    root?.querySelector('.back')?.remove();
    document.removeEventListener('keydown', onKey, true);
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.stopPropagation(); closeDialog(); }
  }

  function openDialog({ kind, product, items = [], amount, hold, button }) {
    closeDialog();
    const s = state.summary;
    const dlg = el('div', { class: 'dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'CartWatch purchase pause' },
      el('div', { class: 'brand' }, logo(20), 'CartWatch', el('span', {}, 'Your budget extension')));

    dlg.append(el('h2', {}, kind === 'hold' ? 'How long do you want to wait?' : kind === 'cart' ? 'Ready to check out?' : 'Do you need this now?'));
    if (product) dlg.append(el('div', { class: 'name' }, product.title));

    if (kind !== 'hold' && s) {
      const math = el('div', { class: 'math' },
        el('div', { class: 'row' }, el('span', {}, 'Spent this month'), el('span', {}, `${money(s.spent)} of ${money(s.budget)}`)));
      if (amount !== null) {
        const after = s.remaining - amount;
        math.append(
          el('div', { class: 'row' }, el('span', {}, kind === 'cart' ? 'This cart' : 'This purchase'), el('span', {}, money(amount))),
          el('div', { class: 'row res' + (after < 0 ? ' over' : '') },
            el('span', {}, after < 0 ? 'Over budget by' : 'Left after this'), el('span', {}, money(after))));
      } else {
        math.append(el('div', { class: 'row res' + (s.remaining < 0 ? ' over' : '') },
          el('span', {}, s.remaining < 0 ? 'Already over budget by' : 'Left this month'), el('span', {}, money(s.remaining))));
      }
      dlg.append(math);
    }
    if (hold) dlg.append(el('p', { class: 'note' }, `You put this on hold until ${prettyDate(L.ymd(new Date(hold.dueAt)))}.`));
    else if (product) {
      const last = L.lastPurchase(state.orders, product.asin);
      if (last) dlg.append(el('p', { class: 'note' }, `You already bought this on ${prettyDate(last.date)}.`));
    }

    let focusTarget;
    if (kind !== 'hold') {
      focusTarget = el('button', { class: 'skip', onclick: () => { if (product) recordSkip(product, amount); closeDialog(); } },
        kind === 'cart' ? 'Go back' : 'Skip it');
      dlg.append(focusTarget);
    }

    if (product && !hold) {
      if (kind !== 'hold') dlg.append(el('div', { class: 'lbl' }, 'Or hold it and decide later'));
      const days = el('div', { class: 'days' }, ...HOLD_CHOICES.map(([n, label]) =>
        el('button', { onclick: () => { addHolds([product], n); closeDialog(); } }, label)));
      dlg.append(days);
      focusTarget ||= days.firstChild;
    }

    if (kind === 'cart') dlg.append(...cartHoldSection(items, dlg));

    if (kind === 'hold') {
      dlg.append(el('button', { class: 'any', onclick: closeDialog }, 'Never mind'));
    } else {
      let left = Math.max(0, state.settings.pauseSeconds);
      const text = kind === 'cart' ? 'Continue to checkout' : 'Buy anyway';
      const any = el('button', { class: 'any', onclick: () => {
        markBought(product ? [product.asin] : items.map(i => i.asin));
        closeDialog();
        replay(button);
      } }, text);
      // A bare countdown looks like it will continue by itself, so say that it won't.
      const wait = el('p', { class: 'wait' });
      const tick = () => {
        any.disabled = left > 0;
        wait.textContent = left > 0 ? `Take a moment. You can click this in ${left} ${left === 1 ? 'second' : 'seconds'}.` : '';
        if (left-- > 0) setTimeout(() => { if (any.isConnected) tick(); }, 1000);
      };
      tick();
      dlg.append(any, wait);
    }

    ensureRoot().append(el('div', { class: 'back', onclick: e => { if (e.target === e.currentTarget) closeDialog(); } }, dlg));
    document.addEventListener('keydown', onKey, true);
    focusTarget?.focus();
  }

  // Lets the user put cart items on hold. CartWatch never edits the cart itself, so
  // afterwards it explains how to keep the held items out of this order.
  function cartHoldSection(items, dlg) {
    const free = items.filter(i => !L.activeHold(state.holds, i.asin));
    const label = el('div', { class: 'lbl' }, 'Or hold something and decide later');
    if (!free.length) {
      return items.length ? [] : [label, el('p', { class: 'note' }, 'Open the item\'s Amazon page and click "Hold this for later" in the CartWatch box.')];
    }
    const boxes = free.map(i => el('input', { type: 'checkbox', checked: free.length === 1 }));
    const days = el('div', { class: 'days' }, ...HOLD_CHOICES.map(([n, text]) => el('button', {
      onclick: () => {
        const chosen = free.filter((i, k) => boxes[k].checked);
        addHolds(chosen, n);
        const one = chosen.length === 1;
        const done = el('button', { class: 'skip', onclick: closeDialog }, 'Back to my cart');
        dlg.replaceChildren(dlg.firstChild,
          el('h2', {}, `${one ? '1 item' : `${chosen.length} items`} on hold for ${text}`),
          el('p', { class: 'note' }, `${one ? "It's" : "They're"} still in your cart. Click "Save for later" under ${one ? 'it' : 'each one'} so ${one ? "it isn't" : "they aren't"} part of this order. CartWatch will ask you again when the time is up.`),
          done);
        done.focus();
      },
    }, text)));
    const sync = () => { const none = !boxes.some(b => b.checked); for (const b of days.children) b.disabled = none; };
    boxes.forEach(b => b.addEventListener('change', sync));
    sync();
    return [label,
      el('div', { class: 'items' }, ...free.map((i, k) => el('label', { title: i.title }, boxes[k],
        el('span', { class: 't' }, i.title), i.total !== null && el('span', {}, money(i.total))))),
      days];
  }

  function replay(button) {
    const target = button.matches('input, button, a') ? button : button.querySelector('input, button, a') || button;
    bypass = true;
    try { target.click(); } finally { bypass = false; }
  }

  function addHolds(products, days) {
    updateHolds(holds => [...holds, ...products.map(p => L.makeHold({ ...p, symbol, origin, days }))]);
  }

  function markBought(asins) {
    updateHolds(holds => L.markBought(holds, origin, asins));
  }

  function recordSkip(p, amount) {
    updateHolds(holds => {
      const rest = holds.filter(h => !(h.asin === p.asin && h.origin === origin && h.status !== 'bought'));
      return [...rest, { ...L.makeHold({ ...p, price: amount ?? p.price, symbol, origin, days: 0 }), status: 'skipped' }];
    });
  }

  load();
  send({ type: 'pageVisit', origin });
})();
