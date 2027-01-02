// Runs on Amazon pages. Puts a Compare button on each search result, and fills in the
// details of a product in the Compare list when its own page is opened.

(() => {
  const L = globalThis.CartWatchLib, P = globalThis.CartWatchProduct;
  const origin = location.origin;
  if (!L.ORIGINS[origin] || window.top !== window) return;

  let list = null, on = false; // the Compare list, and whether the buttons are wanted
  let tries = 0;
  const buttons = new Map(); // each search result's button: { host, button, asin }
  const connected = () => !!chrome.runtime?.id;
  const has = asin => list.some(i => L.sameCompare(i, { asin, origin }));

  // Colors match :root in popup.css.
  const CSS = `
    :host { all: initial; position: absolute; z-index: 5; top: 6px; right: 6px; }
    button { display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 11px 0 8px; border: 1px solid #123B33; border-radius: 15px; background: #fff; color: #123B33; font: 600 13px/1 'Segoe UI', system-ui, -apple-system, Arial, sans-serif; cursor: pointer; box-shadow: 0 1px 5px rgba(12, 42, 37, .25); }
    button:hover { background: #EEF3EF; }
    button:focus-visible { outline: 3px solid #FFB02E; outline-offset: 2px; }
    i { width: 14px; height: 14px; border: 1.5px solid #50605A; border-radius: 4px; box-sizing: border-box; }
    button[aria-pressed=true] { background: #123B33; color: #fff; }
    button[aria-pressed=true]:hover { background: #1F5448; }
    [aria-pressed=true] i { border-color: #fff; background: #fff url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10' fill='none' stroke='%23123B33' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M2 5.2 4.2 7.4 8 3'/%3E%3C/svg%3E") no-repeat center / 10px; }
  `;

  function addButton(card) {
    const product = P.readCard(card, origin);
    if (!product) return;
    const host = document.createElement('div'), root = host.attachShadow({ mode: 'open' });
    host.className = 'cartwatch-compare';
    const style = document.createElement('style'), button = document.createElement('button'), label = document.createElement('span');
    style.textContent = CSS;
    label.textContent = 'Compare';
    button.type = 'button';
    button.append(document.createElement('i'), label);
    button.setAttribute('aria-label', `Compare ${product.title}`);
    // Amazon's own links and menus around it must not hear these.
    for (const type of ['pointerdown', 'mousedown', 'click']) host.addEventListener(type, e => e.stopPropagation());
    button.addEventListener('click', e => {
      e.preventDefault();
      if (!connected()) { label.textContent = 'Refresh this page'; return; }
      // Read again, because prices on the page can change after it loads.
      if (has(product.asin)) P.change(all => all.filter(i => !L.sameCompare(i, product)));
      else P.change(all => L.addCompare(all, P.readCard(card, origin) || product));
    });
    root.append(style, button);
    const place = card.querySelector('.s-product-image-container') || card;
    if (getComputedStyle(place).position === 'static') place.style.position = 'relative';
    place.append(host);
    buttons.set(card, { host, button, asin: product.asin });
  }

  // Amazon changes the results without loading a new page when a filter is picked.
  function update() {
    if (!list || document.hidden) return;
    for (const [card, b] of buttons) {
      if (on && card.isConnected && b.host.isConnected && card.dataset.asin === b.asin) continue;
      b.host.remove();
      buttons.delete(card);
    }
    if (on && connected()) for (const card of document.querySelectorAll(P.CARD)) if (!buttons.has(card)) addButton(card);
    for (const { button, asin } of buttons.values()) {
      const added = String(has(asin));
      if (button.getAttribute('aria-pressed') === added) continue;
      button.setAttribute('aria-pressed', added);
      button.title = added === 'true' ? 'In your CartWatch Compare tab. Click to remove.' : 'Add to your CartWatch Compare tab';
    }
    fillIn();
  }

  // The reviews come last on a product page, so this looks a few times before it settles.
  function fillIn() {
    const asin = L.asinFromUrl(location.pathname), item = asin && list.find(i => L.sameCompare(i, { asin, origin }));
    if (!item || (item.readAt && item.stars) || tries >= 5 || !connected()) return;
    const details = P.readDetails(document);
    if (!details || (!details.stars && ++tries < 5)) return;
    tries = 5;
    P.change(all => L.fillCompare(all, item, details));
  }

  function load() {
    if (!connected()) return;
    chrome.storage.local.get({ compare: [], settings: {} }, d => {
      if (chrome.runtime.lastError) return;
      list = d.compare;
      on = L.settingsFor(origin, d.settings).compare;
      update();
    });
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.compare || changes.settings)) load();
  });
  setInterval(update, 1000);
  load();
})();
