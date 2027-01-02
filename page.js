// Runs on Amazon pages. Shows the budget strip and pauses purchases at Buy Now, Add to delivery
// and Proceed to checkout. If anything here fails, Amazon's own click goes through.

(() => {
  const L = globalThis.CartWatchLib, P = globalThis.CartWatchProduct;
  const origin = location.origin;
  if (!L.ORIGINS[origin] || window.top !== window) return;
  if (/\/(your-orders|gp\/css\/order-history|gp\/your-account\/order-history)/.test(location.pathname)) return;

  const BUY_NOW = '#buy-now-button, #buyNow';
  const BUTTONS = 'button, a, input[type="submit"], input[type="button"], [role="button"], .a-button';
  const CHECKOUT = '[name="proceedToRetailCheckout"], #sc-buy-box-ptc-button';
  const PRICE_BLOCKS = ['#corePriceDisplay_desktop_feature_div', '#corePrice_feature_div', '#corePrice_desktop'];
  const REMIND = 'When should we remind you?';
  const HOLD_CHOICES = [[2, '2 days'], [7, '1 week'], [14, '2 weeks'], [30, '1 month']];
  const symbol = L.ORIGINS[origin].symbol;
  const money = n => L.fmtMoney(symbol, n);

  let state = null;    // null until storage has loaded; clicks pass through until then
  let bypass = false;  // true while we replay a click the user confirmed
  let root = null;
  let lastProductKey = '';

  // --- Storage ---

  const KEYS = { orders: {}, budget: 0, amazonOrigin: null, settings: {}, holds: [], compare: [], stripMin: false, stripPos: null };

  function load() {
    chrome.storage.local.get(KEYS, d => {
      if (chrome.runtime.lastError) return;
      state = { ...d, orders: L.ordersForSite(d.orders, origin), settings: L.settingsFor(origin, d.settings) };
      // Totals belong to one Amazon site. Do not show dollars on a page priced in pounds.
      state.summary = d.budget > 0 && (!d.amazonOrigin || d.amazonOrigin === origin)
        ? L.budgetSummary(state.orders, d.budget) : null;
      renderStrip();
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && Object.keys(changes).some(k => k in KEYS)) load();
  });

  // When Chrome updates CartWatch, pages already open keep running the old copy, which
  // can no longer save anything. Its buttons still have to work until the page is refreshed.
  const connected = () => !!chrome.runtime?.id;

  function send(msg) {
    try { chrome.runtime.sendMessage(msg, () => void chrome.runtime.lastError); } catch (e) { /* extension was reloaded */ }
  }

  function updateHolds(fn) {
    if (!connected()) return;
    chrome.storage.local.get({ holds: [] }, d => chrome.storage.local.set({ holds: fn(d.holds) }));
  }

  // How the strip looks and where it is.
  function saveStrip(change) {
    if (connected()) { chrome.storage.local.set(change); return; }
    Object.assign(state, change);
    renderStrip();
  }

  // --- Reading the page ---

  // a-text-price marks crossed-out list prices and per-ounce prices.
  const LIVE_PRICE = '.a-price:not(.a-text-price):not([data-a-strike="true"])';

  function priceIn(n) {
    const shown = L.parseAmount(n.querySelector('.a-offscreen')?.textContent);
    if (shown !== null) return shown;
    const whole = L.parseAmount(n.querySelector('.a-price-whole')?.textContent);
    return whole === null ? null : whole + (parseInt(n.querySelector('.a-price-fraction')?.textContent, 10) || 0) / 100;
  }

  // The live price on a product page.
  function readPrice() {
    for (const sel of PRICE_BLOCKS) {
      for (const n of document.querySelectorAll(`${sel} ${LIVE_PRICE}`)) {
        const price = priceIn(n);
        if (price !== null) return price;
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

  const saysOn = n => [n.textContent, n.value, n.getAttribute('aria-label'), n.title];
  const isDelivery = n => saysOn(n).some(L.isAddToDeliveryLabel);

  // The button that was clicked, if it buys right away, or null. Panels such as the one on Buy
  // Again have their own buttons, so anything that works as a button and says "Buy now" counts,
  // and so does "Add to delivery".
  function findBuyNow(target) {
    const known = target.closest?.(BUY_NOW);
    if (known) return known;
    for (let n = target.closest?.(BUTTONS); n; n = n.parentElement?.closest(BUTTONS)) {
      if (isDelivery(n)) return n;
      const says = saysOn(n).some(L.isBuyNowLabel);
      // Ads have "Buy now" links that only open another page. Let those through.
      const href = n.matches('a') && n.getAttribute('href');
      if (says) return href && !/^(#|javascript:)|buy-?now|checkout|\/buy\//i.test(href) ? null : n;
    }
    return null;
  }

  // What a Buy Now button outside the usual product page is for. Only trusts what comes
  // before the button, because "similar items" with their own prices and links follow it.
  // A price or product that isn't clear is left out, never guessed.
  function readAround(button) {
    const isBefore = n => !!(n.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING);
    // Per-ounce prices are written "($0.34/load)", some without a-text-price.
    const isUnit = n => [n.parentElement, n.parentElement.parentElement].some(p =>
      /^\s*(\/|per\b)/i.test(p?.textContent.split(n.textContent)[1] || ''));
    // The panel on Buy Again also holds hidden prices, for ways to buy that are not chosen.
    const isShown = n => n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden';
    // "Coupon price $10.51" counts only once its box is ticked.
    const isCoupon = n => {
      let coupon = false;
      for (let p = n.parentElement; p && p.querySelectorAll(LIVE_PRICE).length === 1; p = p.parentElement) {
        coupon ||= /\bcoupon( price)?:?\s*$/i.test(p.textContent.split(n.textContent)[0]);
        if (coupon && p.querySelector('input[type="checkbox"]:checked')) return false;
      }
      return coupon;
    };
    const prices = box => [...box.querySelectorAll(LIVE_PRICE)].filter(n => isBefore(n) && isShown(n) && !isUnit(n) && !isCoupon(n) && priceIn(n) !== null);
    // Another product's button: the prices around it are not only about this one.
    const isOther = n => !n.contains(button) && !button.contains(n) && isShown(n) && isDelivery(n) === isDelivery(button) && !!findBuyNow(n);

    const above = [];
    for (let n = button.parentElement; n && n !== document.body; n = n.parentElement) above.push(n);
    // A side panel or window is about one product. Elsewhere, use the largest part of the
    // page that adds no other prices, so a list of products is not mixed up.
    let box = above.find(n => n.matches('[role="dialog"], [aria-modal="true"]') || getComputedStyle(n).position === 'fixed');
    if (!box) {
      const start = above.findIndex(n => [...n.querySelectorAll(LIVE_PRICE)].some(p => !isCoupon(p)));
      if (start < 0 || [...above[start].querySelectorAll(BUTTONS)].some(isOther)) return { price: null, total: null, product: null };
      const count = n => n.querySelectorAll(LIVE_PRICE).length;
      box = above.slice(start).filter(n => count(n) === count(above[start])).pop();
    }

    const last = prices(box).pop();
    const price = last ? priceIn(last) : null;
    const qty = parseInt(box.querySelector('select[name*="quantity" i]')?.value, 10) || 1;
    const total = price === null ? null : price * qty;

    const links = [...box.querySelectorAll('a[href]')].filter(isBefore);
    const linkAsin = a => L.asinFromUrl(a.getAttribute('href'));
    const valid = v => (/^[A-Z0-9]{10}$/.test(v || '') ? v : null);
    const own = above.slice(0, above.indexOf(box) + 1).map(n => valid(n.dataset.asin)).find(Boolean)
      || valid(button.closest('form')?.querySelector('input[name="ASIN" i]')?.value);
    const found = new Set(own ? [own] : [
      ...[...box.querySelectorAll('[data-asin], input[name="ASIN" i]')].filter(isBefore).map(n => valid(n.dataset.asin || n.value)),
      ...links.map(linkAsin),
    ].filter(Boolean));
    if (found.size !== 1) return { price, total, product: null };
    const [asin] = found;

    const names = [
      box.querySelector('#productTitle')?.textContent,
      ...[...box.querySelectorAll('h1, h2, h3, h4')].filter(isBefore).map(n => n.textContent),
      ...links.filter(a => linkAsin(a) === asin).map(a => a.textContent),
      ...[...box.querySelectorAll('img[alt]')].filter(isBefore).map(n => n.alt),
    ];
    // Skips short text that is not a name, such as "4.5" or "7,884".
    const title = names.map(t => (t || '').replace(/\s+/g, ' ').trim()).find(t => /[a-z]{3}/i.test(t) && !/out of 5|^\W*\d[\d,.]* (ratings|reviews)/i.test(t));
    return { price, total, product: title ? { asin, title, price, total } : null };
  }

  // What is being bought: the product if it is known, and the amount if it could be read.
  function readPurchase(button) {
    const page = readProduct();
    if (page && button.matches(BUY_NOW)) return { product: page, amount: page.total };
    const near = readAround(button);
    // Product pages repeat the button, for example in a bar that follows you down the page.
    if (page && (near.product ? near.product.asin === page.asin : near.total === null || near.total === page.total)) {
      return { product: page, amount: page.total };
    }
    return { product: near.product, amount: near.total };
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
      const name = n.querySelector('.sc-product-title');
      const title = L.cleanTitle((name?.querySelector('.a-truncate-full') || name)?.textContent)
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
      svg('rect', { width: 16, height: 16, rx: 3.2, fill: '#1F5448' }),
      svg('rect', { x: 7, y: 8, width: 6, height: 2, rx: 1, fill: '#FFB02E' }),
      svg('path', { d: 'M2 5 L5 5 L7 10 L13 10 L14 6 L7 6', fill: 'none', stroke: '#fff', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
      svg('circle', { cx: 8, cy: 13, r: 1.5, fill: '#fff' }),
      svg('circle', { cx: 12, cy: 13, r: 1.5, fill: '#fff' }));
  }

  // Colors match :root in popup.css. Fonts are the computer's own, because a shadow
  // root cannot load the ones that come with the extension.
  const CSS = `
    :host {
      all: initial;
      --brand: #123B33; --brand-2: #1F5448; --link: #1F5448; --accent: #FFB02E; --accent-soft: #FFF6E3;
      --over-on-brand: #FF9B7D; --over-text: #A8330F; --under-text: #1C6B45; --cream: #F3F0E4;
      --text: #14211D; --muted: #50605A; --muted-on-brand: #C9DAD3; --line: #E3E8E4; --chip: #EEF3EF;
      --stripes: repeating-linear-gradient(-55deg, #FF7F5C 0 7px, #F0694A 7px 12px);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    .strip, .back { font: 13px/1.45 'Segoe UI', system-ui, -apple-system, Arial, sans-serif; color: var(--text); }
    button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; }
    button:focus-visible, input:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
    strong { font-weight: 600; }
    .bar { display: flex; gap: 3px; overflow: hidden; background: var(--brand-2); }
    .seg { min-width: 4px; }
    .seg-within { background: var(--cream); } .seg-buy { background: var(--accent); }
    .seg-over, .seg-buyOver { background: var(--stripes); }
    .main { width: 100%; border-radius: 10px; background: var(--accent); color: var(--text); font-weight: 600; }
    .main:hover { background: #F7A51C; }

    .strip { position: fixed; z-index: 2147483000; width: 256px; max-width: calc(100vw - 16px); padding: 9px 12px 12px; border-radius: 13px; background: var(--brand); color: #fff; font-size: 12px; box-shadow: 0 8px 24px rgba(12, 42, 37, .32); touch-action: none; user-select: none; }
    .strip.moving, .strip.moving * { cursor: grabbing; }
    .strip.min { width: auto; padding: 0; border-radius: 18px; }
    .strip.min button { display: flex; align-items: center; gap: 6px; padding: 6px 12px 6px 8px; border-radius: 18px; font-weight: 600; }
    .strip.min .bad { color: var(--over-on-brand); }
    .top { display: flex; align-items: center; gap: 7px; font-weight: 600; cursor: grab; }
    .x { margin-left: auto; height: 24px; padding: 0 4px; border-radius: 6px; font-weight: 400; color: var(--muted-on-brand); }
    .x:hover { color: #fff; text-decoration: underline; }
    .sum { margin-top: 4px; font-size: 23px; font-weight: 700; line-height: 1.15; letter-spacing: -.02em; }
    .sum.over { color: var(--over-on-brand); }
    .of { margin: 2px 0 8px; color: var(--muted-on-brand); }
    .strip .bar { height: 9px; border-radius: 5px; }
    .prod { margin-top: 10px; padding: 8px; border-radius: 10px; background: var(--brand-2); }
    .prod .up { color: var(--over-on-brand); } .prod .down { color: #A9E5C3; }
    .prod .hold { height: 32px; border-radius: 8px; font-size: 13px; }
    .prod div + .hold { margin-top: 8px; }
    .line { width: 100%; height: 32px; margin-top: 8px; border: 1px solid #5E8277; border-radius: 8px; color: #fff; font-size: 13px; font-weight: 600; }
    .line:hover { background: #29695A; }

    .back { position: fixed; inset: 0; z-index: 2147483600; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(12, 30, 26, .62); font-size: 14px; }
    .dlg { display: flex; flex-direction: column; width: 500px; max-width: 100%; max-height: 100%; border-radius: 20px; overflow: hidden; background: #fff; box-shadow: 0 24px 70px rgba(6, 22, 18, .5); }
    .dhead { flex-shrink: 0; padding: 18px 24px 22px; background: var(--brand); color: #fff; }
    .brand { display: flex; align-items: center; gap: 9px; margin-bottom: 16px; font-weight: 600; }
    .brand span { margin-left: auto; font-size: 13px; font-weight: 400; color: var(--muted-on-brand); }
    h2 { font-size: 28px; font-weight: 700; line-height: 1.12; letter-spacing: -.02em; }
    .name { margin-top: 6px; color: var(--muted-on-brand); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .dhead .bar { height: 18px; margin-top: 20px; border-radius: 9px; }
    .legend { display: flex; justify-content: space-between; gap: 12px; margin-top: 7px; font-size: 12px; line-height: 1.35; color: var(--muted-on-brand); }
    .legend b { display: block; font-size: 14px; font-weight: 600; color: #fff; }
    .legend .k-over b, .legend .k-buyOver b { color: var(--over-on-brand); } .legend .k-buy b { color: #FFC45E; }
    .legend > :last-child:not(:first-child) { text-align: right; }
    .dbody { padding: 20px 24px 22px; overflow-y: auto; }
    .effect { margin-bottom: 16px; font-size: 16px; }
    .effect .bad { font-weight: 700; color: var(--over-text); } .effect .good { font-weight: 700; color: var(--under-text); }
    .note { margin-bottom: 14px; }
    .skip { min-height: 50px; padding: 8px 14px; border-radius: 12px; font-size: 16px; font-weight: 700; }
    .lbl { margin: 20px 0 9px; font-weight: 600; }
    .days { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
    .days button { padding: 10px 2px 9px; border: 1px solid #E5CB8C; border-radius: 12px; background: var(--accent-soft); font-size: 15px; font-weight: 600; }
    .days button span { display: block; margin-top: 1px; font-size: 12px; font-weight: 400; color: #5C5338; }
    .days .none { grid-column: 1 / -1; padding: 9px; }
    .days button:hover:not(:disabled) { background: #FFECC4; border-color: #C9A24A; }
    .days button:disabled { opacity: .5; cursor: default; }
    .items { max-height: 150px; overflow: auto; margin-bottom: 8px; border: 1px solid var(--line); border-radius: 12px; }
    .items label { display: flex; align-items: center; gap: 10px; padding: 8px 12px; font-size: 13px; cursor: pointer; }
    .items label + label { border-top: 1px solid var(--line); }
    .items .t { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .items input { width: 17px; height: 17px; flex-shrink: 0; accent-color: var(--brand); }
    .never { display: block; width: 100%; height: 42px; margin-top: 12px; border-radius: 10px; font-weight: 500; color: var(--link); }
    .never:hover { text-decoration: underline; }
    .last { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-top: 20px; padding-top: 16px; border-top: 1px solid var(--line); }
    .wait { flex: 1; font-size: 13px; color: var(--muted); }
    .any { height: 42px; flex-shrink: 0; padding: 0 16px; border: 1px solid #AEBBB3; border-radius: 10px; font-weight: 600; }
    .any:hover:not(:disabled) { background: var(--chip); }
    .any:disabled { background: var(--chip); border-color: var(--chip); color: #5A6A63; cursor: default; }
    h2.long { font-size: 24px; line-height: 1.2; }
    .held { margin: 0 0 14px; padding-left: 18px; }
    @media (max-width: 480px) { .days { grid-template-columns: repeat(2, minmax(0, 1fr)); } h2 { font-size: 24px; } }
  `;

  function budgetBar(parts, label) {
    return el('div', { class: 'bar', role: 'img', 'aria-label': label }, ...parts.map(p => {
      const seg = el('div', { class: `seg seg-${p.kind}` });
      seg.style.width = p.pct + '%';
      return seg;
    }));
  }

  function ensureRoot() {
    if (root && root.host.isConnected) return root;
    const host = document.createElement('div');
    host.id = 'cartwatch-root';
    // Amazon's side panels close when you press outside them, and this is outside.
    for (const type of ['pointerdown', 'mousedown', 'click', 'focusin']) host.addEventListener(type, e => e.stopPropagation());
    root = host.attachShadow({ mode: 'open' });
    root.append(el('style', { textContent: CSS }));
    document.documentElement.append(host);
    return root;
  }

  // --- Budget strip ---

  // --- Moving the strip ---

  // The place is kept as a distance from the two nearest edges, so it stays in its
  // corner when the window changes size or the strip is made smaller.
  let moving = false;

  function placeStrip(box) {
    const { x, dx, y, dy } = state.stripPos || { x: 'left', dx: 16, y: 'bottom', dy: 16 };
    const keep = (d, size, room) => `${Math.max(8, Math.min(d, room - size - 8))}px`;
    box.style.left = box.style.right = box.style.top = box.style.bottom = 'auto';
    box.style[x] = keep(dx, box.offsetWidth, document.documentElement.clientWidth);
    box.style[y] = keep(dy, box.offsetHeight, innerHeight);
  }

  // Dragging works from anywhere on the strip, buttons included. A press that barely
  // moves is still a click.
  function letDrag(box) {
    box.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      const r = box.getBoundingClientRect(), grabX = e.clientX - r.left, grabY = e.clientY - r.top;
      const onMove = m => {
        if (!moving && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 5) return;
        moving = true;
        box.classList.add('moving');
        const w = document.documentElement.clientWidth;
        const left = m.clientX - grabX, top = m.clientY - grabY, right = w - left - r.width, bottom = innerHeight - top - r.height;
        state.stripPos = {
          x: left <= right ? 'left' : 'right', dx: Math.max(8, Math.min(left, right)),
          y: top <= bottom ? 'top' : 'bottom', dy: Math.max(8, Math.min(top, bottom)),
        };
        placeStrip(box);
      };
      const stop = () => {
        removeEventListener('pointermove', onMove, true);
        removeEventListener('pointerup', stop, true);
        removeEventListener('pointercancel', stop, true);
        if (!moving) return;
        box.classList.remove('moving');
        // Let the click that follows a drag pass by before buttons work again.
        setTimeout(() => { moving = false; saveStrip({ stripPos: state.stripPos }); }, 0);
      };
      addEventListener('pointermove', onMove, true);
      addEventListener('pointerup', stop, true);
      addEventListener('pointercancel', stop, true);
    });
    box.addEventListener('click', e => { if (moving) { e.preventDefault(); e.stopPropagation(); } }, true);
  }

  function showStrip(box) {
    ensureRoot().append(box);
    placeStrip(box);
    letDrag(box);
  }

  addEventListener('resize', () => { const box = root?.querySelector('.strip'); if (box && state) placeStrip(box); });

  function renderStrip() {
    if (moving) return;
    root?.querySelector('.strip')?.remove();
    if (!state?.settings.strip) return;
    const s = state.summary;
    const product = readProduct();
    lastProductKey = productKey(product);
    const comparing = state.compare.length;
    if (!s && !product && !(comparing && document.querySelector(P.CARD))) return;

    const over = s && s.remaining < 0;
    if (state.stripMin) {
      showStrip(el('div', { class: 'strip min' },
        el('button', { title: 'Show CartWatch budget. Drag to move.', onclick: () => saveStrip({ stripMin: false }) },
          logo(17), 'CartWatch', s && el('span', { class: over ? 'bad' : '' }, `${Math.round(s.pct)}%`))));
      return;
    }

    const hide = el('button', { class: 'x', title: 'Make smaller', onclick: () => saveStrip({ stripMin: true }) }, 'Hide');
    const box = el('div', { class: 'strip', role: 'region', 'aria-label': 'CartWatch budget' },
      el('div', { class: 'top', title: 'Drag to move' }, logo(18), 'CartWatch', hide));
    if (s) {
      box.append(
        el('div', { class: 'sum' + (over ? ' over' : '') }, `${money(s.remaining)} ${over ? 'over' : 'left'}`),
        el('div', { class: 'of' }, `${money(s.spent)} of ${budgetText(s)}, ${s.daysLeft} ${s.daysLeft === 1 ? 'day' : 'days'} to go`),
        budgetBar(L.budgetParts(s.spent, s.budget), `Spending is ${Math.round(s.pct)}% of the budget`));
    }
    if (product) box.append(productPanel(product));
    if (comparing) box.append(el('button', { class: 'line open', title: 'Open the Compare tab', onclick: () => send({ type: 'openCompare' }) }, comparing === 1 ? '1 product in Compare' : `Compare ${comparing} products`));
    showStrip(box);
  }

  const budgetText = s => (Number.isInteger(s.budget) ? L.fmtWhole(symbol, s.budget) : money(s.budget));

  function productPanel(p) {
    const wrap = el('div', { class: 'prod' });
    const last = L.lastPurchase(state.orders, p.asin);
    if (last) {
      wrap.append(last.amount !== null
        ? el('div', {}, 'You paid ', el('strong', {}, money(last.amount)), ` on ${prettyDate(last.date)} (order total).`)
        : el('div', {}, `You last bought this on ${prettyDate(last.date)}.`));
    }
    const hold = L.activeHold(state.holds, p.asin);
    if (hold) {
      wrap.append(el('div', {}, hold.status === 'due'
        ? 'You asked to be reminded about this. Still want it?'
        : hold.dueAt === null ? 'In your Buy later list.' : `In Buy later. Reminder ${remindDay(hold.dueAt)}.`));
      if (hold.price !== null && p.price !== null && p.price !== hold.price) {
        const down = p.price < hold.price;
        wrap.append(el('div', { class: down ? 'down' : 'up' },
          `Price is ${down ? 'down' : 'up'} ${money(p.price - hold.price)} since you added it.`));
      }
    } else {
      wrap.append(el('button', { class: 'main hold', onclick: () => openDialog({ kind: 'hold', product: p }) }, 'Add to Buy later'));
    }
    if (!state.compare.some(i => L.sameCompare(i, { asin: p.asin, origin }))) {
      wrap.append(el('button', { class: 'line cmp', onclick: () => addToCompare(p) }, 'Add to Compare'));
    }
    return wrap;
  }

  // The page is already open, so its details are read from it right away.
  function addToCompare(p) {
    if (!connected()) return;
    const item = { asin: p.asin, origin, symbol, title: p.title, price: p.price }, details = P.readDetails(document);
    P.change(all => {
      const added = L.addCompare(all, item);
      return details?.stars ? L.fillCompare(added, item, details) : added;
    });
  }

  const productKey = p => (p ? `${p.asin}|${p.price}` : '');
  const prettyDate = iso => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(L.LOCALE, { month: 'short', day: 'numeric', year: y === new Date().getFullYear() ? undefined : 'numeric' });
  };

  // Reminders are at most a month away, so the year would only be noise.
  const remindDay = ts => new Date(ts).toLocaleDateString(L.LOCALE, { month: 'short', day: 'numeric' });

  // Amazon swaps size and color without a page load, so watch for a new product or price.
  setInterval(() => {
    if (state && !document.hidden && productKey(readProduct()) !== lastProductKey) renderStrip();
  }, 1500);

  // --- Pause dialog ---

  document.addEventListener('click', e => {
    if (bypass || !state) return;
    if (e.target.id === 'cartwatch-root') return; // the pause's own buttons
    try {
      // The first entry is the real target, also when Amazon wraps it in a web component.
      const target = e.composedPath()[0] || e.target;
      const buy = findBuyNow(target);
      const checkout = !buy && target.closest?.(CHECKOUT);
      if (!buy && !checkout) return;
      const items = checkout ? readCartItems() : [];
      const { product, amount } = buy ? readPurchase(buy) : { product: null, amount: readCartTotal(checkout, items) };
      const hold = product && L.activeHold(state.holds, product.asin);
      // Items in Buy later follow the same rule as any other purchase.
      if (!L.shouldPause({ settings: state.settings, summary: state.summary, price: amount })) {
        if (hold) markBought([product.asin]);
        return;
      }
      openDialog({ kind: buy ? 'buy' : 'cart', delivery: !!buy && isDelivery(buy), product, items, amount, hold, button: buy || checkout });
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

  function openDialog({ kind, delivery, product, items = [], amount, hold, button }) {
    closeDialog();
    const s = state.summary;
    const month = new Date().toLocaleDateString(L.LOCALE, { month: 'long' });
    const head = el('div', { class: 'dhead' },
      el('div', { class: 'brand' }, logo(24), 'CartWatch', el('span', {}, 'Your budget extension')),
      el('h2', {}, kind === 'hold' ? REMIND : kind === 'cart' ? 'Ready to check out?' : 'Do you need this now?'),
      product && el('p', { class: 'name' }, product.title));
    const body = el('div', { class: 'dbody' });
    const dlg = el('div', { class: 'dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': kind === 'hold' ? 'Add to Buy later' : 'CartWatch purchase pause' }, head, body);

    if (kind !== 'hold' && s) {
      head.append(...pauseBar(s, amount, kind));
      const after = s.remaining - (amount ?? 0);
      const does = kind === 'cart' ? 'Checking out' : 'Buying it';
      body.append(el('p', { class: 'effect' },
        amount === null ? (after < 0 ? "You're already " : 'You have ') : after < 0 ? `${does} puts you ` : `${does} leaves you `,
        el('span', { class: after < 0 ? 'bad' : 'good' }, `${money(after)}${after < 0 ? ' over' : amount === null ? ' left' : ''}`),
        ` for ${month}.`));
    }

    if (delivery) body.append(el('p', { class: 'note' }, '"Add to delivery" orders this right away. There is no checkout page.'));

    const last = product && L.lastPurchase(state.orders, product.asin);
    const bought = last && ['You already bought this on ', el('strong', {}, prettyDate(last.date)), '.'];
    if (hold) body.append(el('p', { class: 'note' }, hold.dueAt === null || hold.status === 'due' ? 'This is in your Buy later list.' : `This is in Buy later, with a reminder on ${remindDay(hold.dueAt)}.`));
    else if (kind === 'hold') body.append(el('p', { class: 'note' }, ...(bought || []), `${bought ? ' ' : ''}It goes in your Buy later list either way.`));
    else if (bought) body.append(el('p', { class: 'note' }, ...bought));

    const waiting = kind === 'cart' ? waitingIn(items) : [];
    if (waiting.length) {
      body.append(el('p', { class: 'note' }, waiting.length === 1
        ? `This cart has an item in Buy later, with a reminder on ${remindDay(waiting[0].dueAt)}: ${waiting[0].title}`
        : `This cart has ${waiting.length} items in Buy later.`));
    }

    let focusTarget;
    if (kind !== 'hold') {
      focusTarget = el('button', { class: 'main skip', onclick: () => { if (product) recordSkip(product, amount); closeDialog(); } },
        kind === 'cart' ? 'Cancel checkout' : amount === null ? 'Cancel the purchase' : `Cancel the purchase and keep ${money(amount)}`);
      body.append(focusTarget);
    }

    if (product && !hold) {
      if (kind !== 'hold') body.append(el('div', { class: 'lbl' }, `Or add this to Buy later. ${REMIND}`));
      const days = dayButtons(n => { addHolds([product], n); closeDialog(); });
      body.append(days);
      focusTarget ||= days.querySelector('button');
    }
    if (kind === 'buy' && !product) body.append(el('p', { class: 'note' }, 'To buy it later instead, open the item\'s own Amazon page and click "Add to Buy later" in the CartWatch box.'));
    if (kind === 'cart') body.append(...cartHoldSection(items, head, body));

    if (kind === 'hold') {
      body.append(el('button', { class: 'never', onclick: closeDialog }, 'Never mind'));
    } else {
      let left = Math.max(0, state.settings.pauseSeconds);
      const any = el('button', { class: 'any', onclick: () => {
        if (!button.isConnected) {
          any.disabled = true;
          wait.textContent = 'Amazon changed this page. Close this and click the button again.';
          return;
        }
        markBought(product ? [product.asin] : items.map(i => i.asin));
        closeDialog();
        replay(button);
      } }, kind === 'cart' ? 'Continue to checkout' : delivery ? 'Add to delivery anyway' : 'Buy anyway');
      // A bare countdown looks like it will continue by itself, so say that it won't.
      const wait = el('p', { class: 'wait' });
      const tick = () => {
        any.disabled = left > 0;
        wait.textContent = left > 0 ? `Take a moment. You can click this in ${left} ${left === 1 ? 'second' : 'seconds'}.` : '';
        if (left-- > 0) setTimeout(() => { if (any.isConnected) tick(); }, 1000);
      };
      tick();
      body.append(el('div', { class: 'last' }, wait, any));
    }

    ensureRoot().append(el('div', { class: 'back', onclick: e => { if (e.target === e.currentTarget) closeDialog(); } }, dlg));
    document.addEventListener('keydown', onKey, true);
    focusTarget?.focus();
  }

  // The bar at the top of the pause: what is spent, what this adds, and what goes over.
  function pauseBar(s, amount, kind) {
    const parts = L.budgetParts(s.spent, s.budget, amount ?? 0);
    const alreadyOver = s.remaining < 0;
    const legend = [
      alreadyOver ? ['within', 'Budget', s.budget] : ['within', 'Spent this month', s.spent],
      alreadyOver && ['over', 'Already over', -s.remaining],
      amount !== null && ['buy', kind === 'cart' ? 'This cart' : 'This purchase', amount],
      !alreadyOver && amount !== null && amount > s.remaining && ['buyOver', 'Over budget', amount - s.remaining],
      !alreadyOver && !(amount !== null && amount > s.remaining) && ['left', amount === null ? 'Left' : 'Left after', s.remaining - (amount ?? 0)],
    ].filter(Boolean);
    return [
      budgetBar(parts, legend.map(([, label, n]) => `${label} ${money(n)}`).join(', ')),
      el('div', { class: 'legend' }, ...legend.map(([k, label, n]) => el('span', { class: `k-${k}` }, label, el('b', {}, money(n))))),
    ];
  }

  // When to be reminded: four choices, each with its date, or not at all.
  function dayButtons(onPick) {
    // A hold that cannot be saved must not look as if it was, so don't offer one.
    const refresh = () => el('p', { class: 'note', role: 'alert' }, 'CartWatch was just updated. Refresh this page to use Buy later.');
    if (!connected()) return refresh();
    const days = el('div', { class: 'days' }, ...HOLD_CHOICES.map(([n, label]) => el('button', { onclick: () => pick(n) }, label,
      el('span', {}, new Date(Date.now() + n * L.DAY).toLocaleDateString(L.LOCALE, { weekday: 'short', month: 'short', day: 'numeric' })))),
      el('button', { class: 'none', onclick: () => pick(null) }, 'No reminder'));
    // The update can also come while the buttons are showing.
    const pick = n => {
      if (connected()) onPick(n);
      else days.replaceWith(refresh());
    };
    return days;
  }

  // The cart itself, where each item has "Save for later". Not the page Amazon shows
  // after "Add to cart", which is /cart/smart-wagon.
  const CART_PATH = '/gp/cart/view.html';
  const onCartPage = () => /\/(gp\/cart\/view\.html|cart)(\/ref=[^/]*)?\/?$/.test(location.pathname);

  // Lets the user put cart items on hold. CartWatch never edits the cart itself, so
  // afterwards it explains how to keep the held items out of this order.
  function cartHoldSection(items, head, body) {
    const free = items.filter(i => !L.activeHold(state.holds, i.asin));
    const label = el('div', { class: 'lbl' }, 'Add an item to Buy later and decide then if you want to buy it');
    if (!free.length) {
      return items.length ? [] : [label, el('p', { class: 'note' }, 'Open the item\'s Amazon page and click "Add to Buy later" in the CartWatch box.')];
    }
    const boxes = free.map(i => el('input', { type: 'checkbox', checked: free.length === 1 }));
    const days = dayButtons(n => {
      const chosen = free.filter((i, k) => boxes[k].checked);
      addHolds(chosen, n);
      const one = chosen.length === 1;
      const here = onCartPage(), it = one ? 'it' : 'them';
      const done = el('button', { class: 'main skip', onclick: () => { closeDialog(); if (!here) location.assign(origin + CART_PATH); } },
        here ? 'Back to my cart' : 'Open my cart');
      head.replaceChildren(head.firstChild, el('h2', { class: one ? 'long' : '' }, `${one ? L.shortTitle(chosen[0].title) : `${chosen.length} items`} added to Buy later`));
      body.replaceChildren(...[
        !one && el('ul', { class: 'held' }, ...chosen.map(c => el('li', { title: c.title }, L.shortTitle(c.title)))),
        el('p', { class: 'note' }, `${one ? 'This is' : 'These are'} still in your Amazon cart, so you'd buy ${it} if you check out now. To leave ${it} out, ${here ? '' : 'open your cart and '}click Amazon's "Save for later" under ${one ? 'it' : 'each one'}.${n === null ? '' : ` CartWatch will remind you on ${remindDay(Date.now() + n * L.DAY)}.`}`),
        done].filter(Boolean));
      done.focus();
    });
    const sync = () => { const none = !boxes.some(b => b.checked); for (const b of days.children) b.disabled = none; };
    boxes.forEach(b => b.addEventListener('change', sync));
    sync();
    return [label,
      el('div', { class: 'items' }, ...free.map((i, k) => el('label', { title: i.title }, boxes[k],
        el('span', { class: 't' }, i.title), i.total !== null && el('span', {}, money(i.total))))),
      el('div', { class: 'lbl' }, REMIND), days];
  }

  function replay(button) {
    const target = button.matches('input, button, a') ? button : button.querySelector('input, button, a') || button;
    bypass = true;
    try { target.click(); } finally { bypass = false; }
  }

  const waitingIn = items => items.map(i => L.activeHold(state.holds, i.asin)).filter(h => h?.status === 'waiting' && h.dueAt !== null);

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

  // For check.js and check-button.js, which test these on real pages. They never click anything.
  globalThis.CartWatchReaders = { ...globalThis.CartWatchReaders, shop: {
    BUY_NOW, CHECKOUT, readProduct, readCartItems, readCartTotal, findBuyNow, readPurchase,
    settings: () => state?.settings || null,
    budget: price => (!state.summary ? 'not set for this site' : L.reachesLimit(state.summary, price, state.settings.pauseAt) ? 'would reach the pause level' : 'would stay BELOW the pause level'),
    wouldPause: price => L.shouldPause({ settings: state.settings, summary: state.summary, price }),
    strip: () => (!state ? 'loading' : !state.settings.strip ? 'off' : root?.querySelector('.strip') ? 'shown' : 'missing'),
  } };

  load();
  send({ type: 'pageVisit', origin });
})();
