// Local copies only. Answers "Check Amazon pages" (see check-window.js) by trying
// CartWatch's own page readers on the page and saying what worked. It never clicks
// anything. Results hold counts only: no names, products, prices or order numbers.

(() => {
  if (chrome.runtime.getManifest().update_url || window.top !== window) return;

  const readers = () => globalThis.CartWatchReaders || {};
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const line = (result, text) => ({ result, text }); // result: 'OK', 'NOTE' or 'PROBLEM'

  async function until(test, ms) {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) if (test()) return;
  }

  // "Order date: read on 9 of 10". needAll: whether missing just one is a problem.
  function share(label, n, of, needAll) {
    return line(n === of ? 'OK' : n === 0 || needAll ? 'PROBLEM' : 'NOTE', `${label}: read on ${n} of ${of}`);
  }

  async function checkOrders() {
    const R = readers().orders;
    if (!R) return { lines: [line('PROBLEM', 'The order reader did not start on this page')] };
    await new Promise(done => R.waitForDecryptedOrders(done));
    if (!R.isOrdersPage()) return { lines: [line('PROBLEM', 'Not recognized as the orders page')] };

    const cards = R.orderCards(), total = R.getTotalCount();
    if (!cards.length && !total) return { empty: true, lines: [line('NOTE', 'No orders listed for this year')] };
    const expected = Math.min(10, total || 0), n = cards.length;
    const lines = [
      line(total === null ? 'PROBLEM' : 'OK', total === null ? 'Number of orders in the year: not found' : 'Number of orders in the year: found'),
      line(!n || n < expected ? 'PROBLEM' : 'OK', `Orders found on the page: ${n}${expected ? ` of ${expected}` : ''}`),
    ];
    if (!n) return { lines };

    const orders = cards.map(R.parseOrderCard), read = orders.filter(Boolean);
    const count = test => read.filter(test).length;
    lines.push(share('Order date', read.length, n, true));
    if (read.length) {
      const of = read.length;
      lines.push(
        share('Order number', count(o => o.id), of, true),
        share('Order total', count(o => !o.totalMissing), of),
        share('Product name', count(o => o.productName), of),
        share('Product link', count(o => o.asins.length), of),
        share('Who it was sent to', count(o => o.shipTo), of),
      );
    }
    const refunds = orders.filter((o, i) => o && /refund/i.test(cards[i].innerText));
    if (refunds.length) {
      const known = refunds.filter(o => o.refundedAmount > 0 || o.refundComplete || o.refundUnknown || o.returnStarted || o.cancelled).length;
      lines.push(line(known === refunds.length ? 'OK' : 'NOTE', `Orders that mention a refund: understood ${known} of ${refunds.length}`));
    }
    if (total > 10 && !R.getNextUrl()) lines.push(line('NOTE', 'Link to the next page: not found'));
    // Used to pick a product page to open. Never part of the report.
    return { lines, products: [...new Set(read.flatMap(o => o.asins))].slice(0, 3) };
  }

  async function checkBalance() {
    const R = readers().balance;
    if (!R) return { lines: [line('PROBLEM', 'The balance reader did not start on this page')] };
    await until(R.getTable, 6000);
    if (!R.getTable()) return { lines: [line('PROBLEM', 'List of balance activity: not found')] };
    const rows = [...R.getTable().querySelectorAll('tr')].filter(tr => tr.querySelector('td')).length;
    if (!rows) return { lines: [line('NOTE', 'The list of balance activity is empty')] };
    const entries = R.readEntries(), used = entries.filter(e => e.kind === 'used');
    const lines = [line('OK', 'List of balance activity: found'), share('Balance lines', entries.length, rows)];
    if (used.length) lines.push(share('Order number on lines where the balance was used', used.filter(e => e.orderId).length, used.length));
    return { lines };
  }

  async function checkReturns() {
    const R = readers().returns;
    if (!R) return { lines: [line('PROBLEM', 'The returns reader did not start on this page')] };
    await until(() => R.getCards().length, 6000);
    if (!R.getList()) return { lines: [line('PROBLEM', 'List of returns: not found')] };
    const n = R.getCards().length, items = R.readItems(), refunded = items.filter(r => r.state === 'refunded');
    if (!n) return { lines: [line('NOTE', 'No returns in the last 3 months')] };
    const lines = [line('OK', 'List of returns: found'), share('Returns', items.length, n, true)];
    if (items.length) lines.push(share('Order number', items.filter(r => r.orderId).length, items.length), share('Product name', items.filter(r => r.name).length, items.length));
    // Amazon leaves the amount out for some items that didn't have to be sent back.
    if (refunded.length) lines.push(share('Refund amount', refunded.filter(r => r.card + r.balance + r.other > 0).length, refunded.length));
    return { lines };
  }

  // Reads the product page a second time, the way the Compare tab gets it: as text, before
  // Amazon's own scripts have run.
  async function checkCompare() {
    const res = await fetch(location.href, { credentials: 'include', signal: AbortSignal.timeout(15000) }).catch(() => null);
    const d = res?.ok ? globalThis.CartWatchProduct.readDetails(new DOMParser().parseFromString(await res.text(), 'text/html')) : null;
    if (!d) return [line('PROBLEM', `Compare: the product page could not be read (${res?.status || 'no answer'})`)];
    const say = (label, ok) => line(ok ? 'OK' : 'NOTE', `Compare, ${label}: ${ok ? 'read' : 'not read'}`);
    return [say('score', d.score !== null), say('number of reviews', d.reviews !== null), say('share of low reviews', !!d.stars), say('seller', !!d.seller), say('features', !!(d.facts || d.points))];
  }

  async function checkSearch() {
    const P = globalThis.CartWatchProduct;
    const cards = () => [...document.querySelectorAll(P.CARD)];
    await until(() => cards().length && document.querySelector('.cartwatch-compare'), 8000);
    const n = cards().length;
    if (!n) return { lines: [line('PROBLEM', 'Products in the search results: none found')] };
    const read = cards().map(c => P.readCard(c, location.origin)).filter(Boolean), count = test => read.filter(test).length;
    const { settings } = await chrome.storage.local.get({ settings: {} });
    const wanted = globalThis.CartWatchLib.settingsFor(location.origin, settings).compare;
    return { lines: [
      share('Product name', read.length, n),
      share('Price', count(p => p.price !== null), n), share('Score', count(p => p.score !== null), n),
      share('Number of reviews', count(p => p.reviews !== null), n), share('Picture', count(p => p.image), n),
      wanted ? share('Compare button', document.querySelectorAll('.cartwatch-compare').length, n) : line('NOTE', 'Compare button: turned off in Settings'),
    ] };
  }

  async function checkProduct() {
    const R = readers().shop;
    if (!R) return { lines: [line('PROBLEM', 'The shopping page reader did not start')] };
    const button = () => document.querySelector(R.BUY_NOW);
    await until(() => R.readProduct()?.price != null && button() && R.strip() !== 'loading', 8000);
    const product = R.readProduct(), strip = R.strip();
    const soldOut = !!document.querySelector('#outOfStock') || /currently unavailable/i.test(document.querySelector('#availability')?.innerText || '');
    const missing = soldOut ? 'NOTE' : 'PROBLEM', why = soldOut ? ' (the item is unavailable)' : '';
    return {
      good: !!product && product.price !== null && !!button(),
      lines: [
        line(product ? 'OK' : 'PROBLEM', `Product name: ${product ? 'read' : 'not read'}`),
        product?.price != null ? line('OK', 'Price: read') : line(missing, `Price: not read${why}`),
        // Some products really have no Buy Now button, so this alone is not a problem.
        button() ? line('OK', 'Buy Now button: found, so the pause can work') : line('NOTE', `Buy Now button: not found${why}`),
        strip === 'shown' ? line('OK', 'Budget strip: shown') : strip === 'off' ? line('NOTE', 'Budget strip: turned off in Settings') : line('PROBLEM', 'Budget strip: not shown'),
        ...await checkCompare(),
      ],
    };
  }

  async function checkCart() {
    const R = readers().shop;
    if (!R) return { lines: [line('PROBLEM', 'The shopping page reader did not start')] };
    const button = () => document.querySelector(R.CHECKOUT);
    const isEmpty = () => /\bcart is empty\b/i.test(document.body.innerText);
    await until(() => (R.readCartItems().length && button()) || isEmpty(), 8000);
    const items = R.readCartItems();
    if (!items.length && isEmpty()) return { lines: [line('NOTE', 'Your cart is empty, so there was nothing to check. Add any item and run this again.')] };
    if (!items.length) return { lines: [line('PROBLEM', 'Items in the cart: none could be read')] };
    const total = R.readCartTotal(button(), []);
    const priced = items.filter(i => i.total !== null);
    const lines = [
      line('OK', 'Items in the cart: found'),
      share('Item price', priced.length, items.length, true),
      line(total === null ? 'PROBLEM' : 'OK', `Cart total: ${total === null ? 'not read' : 'read'}`),
      line(button() ? 'OK' : 'PROBLEM', `Checkout button: ${button() ? 'found, so the pause can work' : 'not found'}`),
    ];
    if (total !== null && priced.length === items.length) {
      const same = Math.abs(items.reduce((s, i) => s + i.total, 0) - total) < 0.01;
      lines.push(line(same ? 'OK' : 'NOTE', same ? 'Item prices add up to the cart total' : "Item prices don't add up to the cart total (a discount can cause this)"));
    }
    return { lines };
  }

  const CHECKS = { orders: checkOrders, balance: checkBalance, returns: checkReturns, search: checkSearch, product: checkProduct, cart: checkCart };

  async function run(page) {
    // Amazon wants a person here. Stop, and leave it to the user.
    if (document.querySelector('form[action*="validateCaptcha" i], #captchacharacters')) return { stop: 'Amazon asked to confirm you are human. Open Amazon, answer that, then try again.' };
    const lang = document.documentElement.lang;
    const result = await CHECKS[page]();
    if (lang && !/^en/i.test(lang)) result.lines.unshift(line('PROBLEM', 'Amazon is not set to English'));
    return result;
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type !== 'checkPage' || !CHECKS[msg.page]) return;
    // The kind of error is enough. Its message could quote the page.
    run(msg.page).then(sendResponse, e => sendResponse({ lines: [line('PROBLEM', `The check itself failed (${e?.name || 'error'})`)] }));
    return true;
  });
})();
