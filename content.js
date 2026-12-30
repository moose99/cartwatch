// Scrapes Amazon order history and reports to background.js via message.
// Waits for Amazon's client-side decryption to complete before reading the DOM.

(function () {
  const L = globalThis.CartWatchLib;
  const query = new URLSearchParams(location.search);
  let reported = false;

  function init() {
    chrome.runtime.sendMessage({ type: 'pageLoaded' });
    waitForDecryptedOrders(() => {
      if (reported) return;
      reported = true;

      const parsed = orderCards().map(parseOrderCard);
      chrome.runtime.sendMessage({
        type: 'pageScraped',
        orders: parsed.filter(Boolean),
        cards: parsed.map(o => (o ? o.date.slice(0, 7) : null)), // null: an order that could not be read
        nextUrl: getNextUrl(),
        totalCount: getTotalCount(),
        isOrdersPage: isOrdersPage(),
        lang: document.documentElement.lang || '',
        // Which page this is, when Amazon keeps that in the address.
        year: parseInt(query.get('timeFilter')?.match(/^year-(\d{4})$/)?.[1], 10) || null,
        startIndex: query.has('startIndex') ? parseInt(query.get('startIndex'), 10) || 0 : null,
      });
    });

    chrome.storage.local.get({ scanStatus: null }, ({ scanStatus }) => {
      if (scanStatus && scanStatus.scanning) updateBanner(scanStatus);
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.scanStatus) return;
      const s = changes.scanStatus.newValue;
      if (s && s.scanning) updateBanner(s);
      else removeBanner();
    });
  }

  const orderCards = () => [...document.querySelectorAll('.order-card')].filter(c => !c.parentElement.closest('.order-card'));

  // How many orders this page should list, or 0 when Amazon does not show a count.
  function expectedCards() {
    const start = parseInt(query.get('startIndex'), 10) || 0;
    return Math.max(0, Math.min(10, (getTotalCount() || 0) - start));
  }

  // Chrome lets a background tab's own timers run only once a second, which would add up over
  // many pages. The extension's background is not slowed down, so it does the timing. The
  // tab's own timer is there in case no answer comes.
  function wait(ms) {
    return new Promise(done => {
      setTimeout(done, ms + 1000);
      try {
        chrome.runtime.sendMessage({ type: 'wait', ms }, () => { if (!chrome.runtime.lastError) done(); });
      } catch (e) { /* the extension was reloaded */ }
    });
  }

  // Amazon fills in the orders one by one after the page loads. Wait until all of them are
  // readable and have stopped changing for a moment. An order without a product may still be
  // filling in, so those get longer. If some never become readable, go on once nothing has
  // changed for two seconds, but wait at most 8 seconds.
  async function waitForDecryptedOrders(callback) {
    const start = Date.now();
    let seen = '', changedAt = start, allSince = null;
    for (;;) {
      const cards = orderCards(), now = Date.now();
      const ready = cards.filter(c => c.querySelector('li.order-header__header-list-item')).length;
      const look = `${ready}/${cards.length}/${cards.map(c => c.textContent.length)}`;
      if (look !== seen) { seen = look; changedAt = now; }
      const all = ready > 0 && ready === cards.length && ready >= expectedCards();
      allSince = all ? allSince ?? now : null;
      const named = cards.every(c => c.querySelector('.yohtmlc-product-title a, a[href*="/dp/"], a[href*="/gp/product/"]'));
      const quiet = now - changedAt;
      if (all && (quiet >= (named ? 300 : 1000) || now - allSince > 2000)) break;
      if ((ready > 0 && quiet > 2000) || now - start > 8000) break;
      await wait(100);
    }
    callback();
  }

  // Tells a year with no orders from some other page, such as "confirm you're human".
  function isOrdersPage() {
    if (document.querySelector('form[action*="validateCaptcha" i], #captchacharacters')) return false;
    return !!document.querySelector('.order-card, [name="timeFilter"], #time-filter, .your-orders-content-container, #ordersContainer')
      || /\borders?\s+placed\b|\bplaced any orders\b|\bno orders\b/i.test(document.body.innerText);
  }

  function getNextUrl() {
    const nextLi = document.querySelector('.a-pagination .a-last');

    if (!nextLi || nextLi.classList.contains('a-disabled')) {
      const nextByText = Array.from(document.querySelectorAll('a')).find(a => /^\s*next\s*(page)?\s*$|next\s*→/i.test(a.textContent));
      if (nextByText) return nextByText.href;
      return null;
    }
    const a = nextLi.querySelector('a');
    return a ? a.href : null;
  }

  const REFUND_DONE = /\b(?:Your refund has been issued|Return complete|Refund issued|Refund complete|Refund received)\b/i;

  const CANCEL_NOTE = /^\s*Cancelled\s*$|\bYou have not been charged\b/i;

  // Whether the refund or cancelled messages on a card apply to all of its products. Each
  // message belongs to the smallest block around it that also contains a product (a shipment).
  // ifNotFound: the answer when no single piece of text holds the whole message.
  function coversAll(message, card, titleEls, ifNotFound) {
    const titles = titleEls.filter(t => t.textContent.trim());
    if (new Set(titles.map(t => t.textContent.trim())).size <= 1) return true;
    const covered = new Set();
    let found = false;
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (!message.test(walker.currentNode.textContent)) continue;
      found = true;
      let block = walker.currentNode.parentElement;
      while (block !== card && !titles.some(t => block.contains(t))) block = block.parentElement;
      titles.filter(t => block.contains(t)).forEach(t => covered.add(t));
    }
    return found ? titles.every(t => covered.has(t)) : ifNotFound;
  }

  function parseOrderCard(card) {
    const idEl = card.querySelector('.yohtmlc-order-id span[dir="ltr"]');
    const id = idEl ? idEl.textContent.trim() : null;

    let titleEls = Array.from(card.querySelectorAll('.yohtmlc-product-title a'));
    if (titleEls.length === 0) {
      titleEls = Array.from(card.querySelectorAll('a[href*="/dp/"], a[href*="/gp/product/"]'));
    }
    const asins = [...new Set(titleEls.map(el => L.asinFromUrl(el.href)).filter(Boolean))];
    let productName = null;
    let productNames = null;
    let itemAsins = null; // the product each name links to, in the same order as productNames
    if (titleEls.length > 0) {
      let items = titleEls.map(el => ({ name: el.textContent.trim(), asin: L.asinFromUrl(el.href) })).filter(i => i.name);

      // For multi-item orders, bubble items from a "Return started" shipment block
      // to the front so the badge lands on the correct product.
      if (items.length > 1) {
        const returningNames = new Set();
        titleEls.forEach(el => {
          let p = el.parentElement;
          while (p && p !== card) {
            if (Array.from(p.children).some(c => /^\s*Return started\s*$/i.test(c.textContent))) {
              returningNames.add(el.textContent.trim());
              break;
            }
            p = p.parentElement;
          }
        });
        if (returningNames.size > 0) {
          items = [
            ...items.filter(i => returningNames.has(i.name)),
            ...items.filter(i => !returningNames.has(i.name)),
          ];
        }
      }

      const names = items.map(i => i.name);
      if (names.length > 0) {
        productNames = names;
        itemAsins = items.map(i => i.asin);
        productName = names.slice(0, 2).join(', ');
        if (names.length > 2) productName += ` +${names.length - 2} more`;
      }
    }

    // pickup/in-store orders (e.g. Whole Foods) have no product title text;
    // use the "Purchased at X" store heading as the order name.
    if (!productName) {
      const m = (card.innerText || '').match(/Purchased at ([^\n\r]+)/i);
      if (m) {
        productName = m[1].trim();
        productNames = [productName];
      }
    }

    let dateText = null;
    let totalText = null;
    let pickupLocation = null;
    card.querySelectorAll('li.order-header__header-list-item').forEach(item => {
      const allRows = item.querySelectorAll('.a-row');
      if (allRows.length < 2) return;
      const label = allRows[0].textContent.trim().toLowerCase();
      const value = allRows[1].textContent.trim();
      if (!dateText && label.includes('order placed')) dateText = value;
      if (!totalText && label === 'total') totalText = value;
      if (!pickupLocation && label.includes('pickup at')) pickupLocation = value;
    });

    // Strategy A: sum explicit "Refund... $X.XX" amounts (handles partial refunds)
    const innerText = card.innerText || '';
    let refundedAmount = L.sumRefunds(innerText);
    // Strategy B: full-refund indicator without an explicit $ amount
    // (e.g. "Your refund has been issued" + "Return complete"). If it covers every
    // item, fill in the order total as the refund once it's parsed, below. If it covers
    // only some items, the amount is unknown: do not write off the whole order.
    const refundText = refundedAmount === 0 && REFUND_DONE.test(innerText);
    const fullRefundIndicator = refundText && coversAll(REFUND_DONE, card, titleEls, false);
    const refundUnknown = refundText && !fullRefundIndicator;

    // Only when every item was cancelled. Otherwise the rest of the order still costs money.
    const cancelled = /\bCancelled\b/i.test(innerText) && /\bYou have not been charged\b/i.test(innerText)
      && coversAll(CANCEL_NOTE, card, titleEls, true);
    const returnStarted = !cancelled && (/\bReturn started\b/i.test(innerText) || /\bYour refund will be processed when we receive\b/i.test(innerText));

    // payment method - visible on the order card for some account/page layouts
    let paymentMethod = null;
    const cardText = (card.innerText || '').replace(/\s+/g, ' ');

    // Strategy 1: known brand + "ending in XXXX" / "•••• XXXX"
    const pmtMatch = cardText.match(
      /\b((?:(?:Amazon|Chase|Citi|Capital One|Bank of America|Costco|Synchrony)\s+)?(?:Visa|Mastercard|MasterCard|American\s+Express|Amex|Discover|JCB|Diners)[^:,\n·•]{0,30}?(?:ending in|[•*\.]{2,}\s*)\d{4})/i
    );
    if (pmtMatch) {
      const raw = pmtMatch[1].replace(/[\s·•\-|]+$/, '').trim();
      const last4 = raw.match(/(\d{4})$/)?.[1];
      if (last4) {
        const brand = raw.replace(/\s*(?:ending\s+in\s+|[•*\.·]{1,}\s*)\d{4}$/i, '').trim();
        paymentMethod = `${brand || 'Card'} ending in ${last4}`;
      } else {
        paymentMethod = raw;
      }
    }

    // Strategy 2: fallback - generic "<word(s)> ending in XXXX" anywhere on the card.
    // Catches brands not listed above (e.g. Wells Fargo, Apple, store-brand cards).
    if (!paymentMethod) {
      const m2 = cardText.match(/([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,3})\s+ending in (\d{4})/);
      if (m2) {
        paymentMethod = `${m2[1].trim()} ending in ${m2[2]}`;
      } else {
        const m3 = cardText.match(/ending in (\d{4})/i);
        if (m3) paymentMethod = `Card ending in ${m3[1]}`;
      }
    }

    // shipping recipient name - "Delivered to John Smith", "Ships to Jane Doe", etc.
    // For pickup orders, use the pickup location with a "(pickup)" suffix.
    let shipTo = null;
    if (pickupLocation) {
      const cityName = pickupLocation.split(/[\r\n,\d]/)[0].trim();
      shipTo = `${cityName || pickupLocation} (pickup)`;
    } else {
      const recipientLink = card.querySelector('.recipient a, [class*="recipient"] a');
      if (recipientLink) {
        shipTo = recipientLink.textContent.trim() || null;
      }
      if (!shipTo) {
        const ct = (card.innerText || '').replace(/[ \t]+/g, ' ');
        const sm = ct.match(/(?:Deliver(?:ed|ing|s)?\s+to|Dispatch(?:ed|ing)?\s+to|Ship(?:ped|ping)?\s+to)[:\s]+([A-Z][A-Za-z\s.'`\-]{2,50}?)(?:\n|$)/im);
        if (sm) shipTo = sm[1].trim() || null;
      }
    }

    // Subscribe & Save deliveries. Plain "Subscribe & Save" is not enough, because
    // Amazon also prints it on offers to subscribe.
    const subscribeSave = /\bauto-?delivered\b|\bsubscribe\s*(?:&|and)\s*save\s+(?:order|delivery|subscription)\b/i.test(innerText);

    if (!dateText) {
      console.warn('[ABT-content] parseOrderCard: missing dateText. id:', id, 'card snippet:', card.outerHTML.slice(0, 600));
      return null;
    }
    const date = L.parseOrderDate(dateText);
    if (!date) {
      console.warn('[ABT-content] parseOrderCard: unparseable date. raw:', dateText, 'id:', id);
      return null;
    }
    // Allow $0.00 orders (gift cards, fully discounted, store credit) and missing total
    const amount = totalText ? L.parseAmount(totalText) : 0;
    if (amount === null) {
      console.warn('[ABT-content] parseOrderCard: unparseable amount. raw:', totalText, 'id:', id);
      return null;
    }
    if (fullRefundIndicator || cancelled) refundedAmount = amount || 0;
    return { id, date, amount: amount || 0, totalMissing: !totalText, productName, productNames, asins, itemAsins, shipTo, paymentMethod, refundedAmount, refundComplete: fullRefundIndicator, refundUnknown, cancelled, returnStarted, subscribeSave };
  }

  function getTotalCount() {
    const m = document.body.innerText.match(/(\d[\d,]*)\s+orders?\s+placed/i);
    return m ? parseInt(m[1].replace(/,/g, ''), 10) : null;
  }

  // --- Banner ---

  function updateBanner(status) {
    const b = getBanner();
    if (status.phase === 'orders') {
      b.textContent = `CartWatch: reading your orders... (${status.scanned} so far)`;
    }
  }

  function getBanner() {
    let b = document.getElementById('abt-banner');
    if (!b) {
      b = document.createElement('div');
      b.id = 'abt-banner';
      b.style.cssText = [
        'position:fixed', 'top:0', 'left:50%', 'transform:translateX(-50%)',
        'background:#123B33', 'color:#fff', 'padding:8px 18px', 'border-radius:0 0 8px 8px',
        'font:14px/1.4 Arial,sans-serif', 'z-index:99999', 'box-shadow:0 2px 8px rgba(0,0,0,.4)'
      ].join(';');
      document.body.appendChild(b);
    }
    return b;
  }

  function removeBanner() {
    const b = document.getElementById('abt-banner');
    if (b) {
      b.style.transition = 'opacity .5s';
      b.style.opacity = '0';
      setTimeout(() => b.remove(), 550);
    }
  }

  // For check.js, which tests these on real pages.
  globalThis.CartWatchReaders = { ...globalThis.CartWatchReaders, orders: { waitForDecryptedOrders, orderCards, parseOrderCard, getTotalCount, getNextUrl, isOrdersPage } };

  init();
})();
