// Local copies only. Answers "Check a buy button" (see check-window.js): describes how
// Amazon built the button under the pointer, and what CartWatch would do if it were
// clicked. It never clicks, and it stops clicks while it is waiting. The report has the
// page's building blocks only: no names, products, prices, codes or full addresses.

(() => {
  if (chrome.runtime.getManifest().update_url || window.top !== window) return;

  const L = globalThis.CartWatchLib;
  const WAIT_MS = 60000, HOLD_MS = 2500;
  const SAFE = ['id', 'class', 'role', 'type', 'name', 'data-action', 'data-testid', 'data-test-id', 'aria-modal'];
  const KNOWN = /^(buy|cart|gp|dp|checkout|product|handle-buy-box|your-orders|stores?|hz|ap|s|b|ref|buyagain|gcx|spr)$/i;

  // Product codes and numbers could say what is being bought.
  const mask = s => String(s).replace(/B0[A-Z0-9]{8}/gi, '#').replace(/\d{3,}/g, '#').replace(/\s+/g, ' ').trim().slice(0, 140);
  function address(url) {
    try {
      const u = new URL(url, location.href);
      if (!/^https?:$/.test(u.protocol)) return u.protocol;
      const path = u.pathname.split('/').filter(Boolean).slice(0, 4).map(p => (KNOWN.test(p) ? p : '*')).join('/');
      return `${u.origin === location.origin ? 'same site' : 'other site'} /${path}`;
    } catch (e) { return 'unreadable'; }
  }

  function describe(n) {
    const parts = [n.tagName.toLowerCase()];
    for (const a of SAFE) if (n.getAttribute(a)) parts.push(`${a}="${mask(n.getAttribute(a))}"`);
    for (const a of ['href', 'src', 'action']) if (n.hasAttribute(a)) parts.push(`${a}: ${address(n.getAttribute(a))}`);
    const others = n.getAttributeNames().filter(a => ![...SAFE, 'href', 'src', 'action'].includes(a)).map(mask).slice(0, 12);
    if (others.length) parts.push(`also has: ${others.join(' ')}`);
    if (getComputedStyle(n).position === 'fixed') parts.push('[fixed]');
    if (n.matches(':modal')) parts.push('[on top of everything]');
    const says = [['text', n.textContent], ['value', n.value], ['label', n.getAttribute('aria-label')], ['title', n.getAttribute('title')]];
    for (const [name, is] of [['Buy now', L.isBuyNowLabel], ['Add to delivery', L.isAddToDeliveryLabel]]) {
      const where = says.filter(([, t]) => is(t)).map(([k]) => k);
      if (where.length) parts.push(`[says ${name}: ${where.join(', ')}]`);
    }
    return parts.join(' ');
  }

  // The element under the pointer, looking inside closed-off parts and frames if possible.
  function deepest(target, x, y, notes) {
    for (let i = 0; i < 10; i++) {
      let inside = null;
      if (target.tagName === 'IFRAME') {
        notes.push(`In a frame: ${address(target.src)}`);
        const doc = target.contentDocument, r = target.getBoundingClientRect();
        if (!doc) { notes.push('CartWatch cannot look inside that frame'); return target; }
        x -= r.left; y -= r.top;
        inside = doc.elementFromPoint(x, y);
      } else {
        const shadow = target instanceof HTMLElement && chrome.dom?.openOrClosedShadowRoot(target);
        if (shadow) {
          inside = shadow.elementFromPoint(x, y);
          notes.push(`Went into a ${shadow.mode} part of the page`);
        }
      }
      if (!inside || inside === target) return target;
      target = inside;
    }
    return target;
  }

  // Goes up through closed-off parts and frames to the top of the page.
  function parentOf(n) {
    if (n.parentElement) return n.parentElement;
    const top = n.getRootNode();
    return top.host || top.defaultView?.frameElement || null;
  }

  // Returns the report, and the price for the user's eyes only.
  function report(seen, blocked) {
    let price;
    const R = globalThis.CartWatchReaders?.shop;
    const out = [`Page: ${address(location.href)}`];
    if (!R) return { lines: [...out, 'PROBLEM: CartWatch did not start on this page'] };
    const s = R.settings();
    out.push(s ? `Settings: pause ${s.pause ? 'on' : 'OFF'}, at or above ${s.pauseMin}, from ${s.pauseAt}% of the budget` : 'PROBLEM: CartWatch settings have not loaded');
    out.push(`A click was tried and stopped: ${blocked ? 'yes' : 'no'}`);

    const notes = [], point = deepest(seen.target, seen.x, seen.y, notes);
    out.push(...notes);
    const chain = [];
    for (let n = point; n && chain.length < 40; n = parentOf(n)) chain.push(n);

    // What the pause itself would do with a click here.
    try {
      const button = R.findBuyNow(seen.target);
      out.push(`Recognized as Buy now or Add to delivery: ${button ? 'yes' : 'NO'}`);
      if (button && s) {
        const { product, amount } = R.readPurchase(button);
        price = amount === null ? null : L.fmtMoney(L.ORIGINS[location.origin].symbol, amount);
        out.push(`Product: ${product ? 'read' : 'not read'}`,
          `Price: ${amount === null ? 'not read' : amount >= s.pauseMin ? 'read, high enough to pause' : 'read, BELOW the minimum'}`,
          `Budget: ${R.budget(amount)}`,
          `Would pause: ${R.wouldPause(product, amount) ? 'yes' : 'NO'}`);
      }
    } catch (e) { out.push(`PROBLEM: the pause failed (${e?.name || 'error'})`); }

    out.push('', 'BUTTON, from the inside out');
    chain.slice(0, 14).forEach((n, i) => out.push(`${i + 1}. ${describe(n)}`));

    // Where the panel keeps its price and product. Where they are, not what they are.
    const panel = chain.find((n, i) => i > 0 && (n.matches('[role="dialog"], [aria-modal="true"], dialog') || getComputedStyle(n).position === 'fixed')) || chain[Math.min(9, chain.length - 1)];
    const all = [...panel.querySelectorAll('*')];
    const unique = list => [...new Set(list)].slice(0, 8);
    const spot = n => `${n.tagName.toLowerCase()} class="${mask(n.getAttribute('class') || '')}" in ${n.parentElement?.tagName.toLowerCase()} class="${mask(n.parentElement?.getAttribute('class') || '')}"`;
    const ownText = n => [...n.childNodes].filter(c => c.nodeType === 3).map(c => c.data).join('');
    const level = R.settings()?.pauseMin ?? 0;
    const place = n => (!(n.compareDocumentPosition(point) & Node.DOCUMENT_POSITION_FOLLOWING) ? 'after' : 'before');
    out.push('', 'Price tags in the panel, in order:', ...all.filter(n => n.matches('.a-price')).slice(0, 25).map(n => {
      const amount = L.parseAmount(n.querySelector('.a-offscreen')?.textContent);
      return `${place(n)} the button, ${n.getClientRects().length ? 'showing' : 'hidden'}, ${amount === null ? 'no amount' : amount >= level ? 'at or above the minimum' : 'below the minimum'}, class="${mask(n.className)}"`;
    }));
    out.push('', `PANEL: ${describe(panel)}`, 'Prices are in:', ...unique(all.filter(n => /[$£₹]\s?\d/.test(ownText(n)) && !n.closest('script, style')).map(spot)),
      'Product codes are in:', ...unique(all.flatMap(n => n.getAttributeNames().filter(a => /\bB0[A-Z0-9]{8}\b/.test(n.getAttribute(a))).map(a => `${n.tagName.toLowerCase()} ${mask(a)}${n.getAttribute('name') ? ` name="${mask(n.getAttribute('name'))}"` : ''}`))),
      'Headings:', ...unique(all.filter(n => /^H[1-6]$/.test(n.tagName) || n.getAttribute('role') === 'heading').map(spot)));
    return { lines: out, price };
  }

  // Waits until the pointer rests on something.
  let stopLast = null;
  function watch() {
    stopLast?.();
    return new Promise(resolve => {
      const end = Date.now() + WAIT_MS;
      let seen = null, blocked = false;
      const onMove = e => {
        const target = e.composedPath()[0];
        if (!(target instanceof Element)) return;
        seen = { target, x: e.clientX, y: e.clientY, since: seen?.target === target ? seen.since : Date.now() };
      };
      const onPress = e => { blocked = true; e.preventDefault(); e.stopImmediatePropagation(); };
      const moves = ['pointermove', 'pointerover'], presses = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'];
      const stop = answer => {
        clearInterval(timer);
        moves.forEach(t => removeEventListener(t, onMove, true));
        presses.forEach(t => removeEventListener(t, onPress, true));
        stopLast = null;
        resolve(answer);
      };
      moves.forEach(t => addEventListener(t, onMove, true));
      presses.forEach(t => addEventListener(t, onPress, true));
      const timer = setInterval(() => {
        if (seen && Date.now() - seen.since >= HOLD_MS) {
          let answer;
          try { answer = report(seen, blocked); } catch (e) { answer = { lines: [`PROBLEM: the check itself failed (${e?.name || 'error'})`] }; }
          stop(answer);
        } else if (Date.now() > end) stop({ nothing: true });
      }, 250);
      stopLast = () => stop({ nothing: true });
    });
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'stopButtonCheck') stopLast?.();
    if (msg.type !== 'checkButton') return;
    watch().then(sendResponse);
    return true;
  });
})();
