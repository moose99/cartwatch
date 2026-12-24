// Local copies only: "Check Amazon pages" in the More menu. Opens a few real Amazon
// pages in background tabs, one at a time, asks check.js on each whether CartWatch can
// read it, and shows a report to copy. Loaded before popup.js, which wires the closing
// of every overlay.

(() => {
  if (chrome.runtime.getManifest().update_url) return;

  const L = globalThis.CartWatchLib;
  const { el } = globalThis.CartWatchUI;
  const PAGE_MS = 45000; // the longest to wait for one page
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  const status = el('p', { class: 'export-summary', role: 'status' });
  const report = el('pre', { class: 'check-report', tabIndex: 0 });
  const start = el('button', { id: 'check-start', class: 'btn btn-main', onclick: run }, 'Start');
  const copy = el('button', { id: 'check-copy', class: 'btn btn-line', hidden: true, onclick: copyReport }, 'Copy report');
  const overlay = el('div', { id: 'check-overlay', class: 'overlay', role: 'dialog', 'aria-label': 'Check Amazon pages' },
    el('div', { class: 'modal' },
      el('header', { class: 'modal-head' }, el('h1', {}, 'Check Amazon pages'),
        el('button', { class: 'nav-btn overlay-close', 'aria-label': 'Close', 'data-icon': 'close', 'data-size': '17' })),
      el('div', { class: 'modal-body' }, status, report,
        el('div', { class: 'btn-row' }, start, copy),
        el('p', { class: 'fine' }, 'Opens your orders, gift card balance, one product and your cart in background tabs, then closes them. It only looks: nothing is clicked, bought or changed. The report has no names, products, prices or order numbers.'))));
  overlay.style.display = 'none';
  document.getElementById('confirm-overlay').before(overlay);

  const READY = 'See whether CartWatch can read Amazon today.';
  status.textContent = READY;
  document.getElementById('play-game-btn').before(
    el('button', { id: 'check-btn', class: 'menu-item', onclick: () => { overlay.style.display = 'flex'; } }, 'Check Amazon pages'));

  // Stops the whole check. Its message is shown to the user.
  class Stop extends Error {}

  async function checkPage(page, url) {
    const tab = await chrome.tabs.create({ url, active: false });
    try {
      for (const end = Date.now() + PAGE_MS; Date.now() < end; await sleep(500)) {
        const now = await chrome.tabs.get(tab.id).catch(() => null);
        if (!now) throw new Stop('The tab was closed, so the check stopped.');
        if (/\/(ap|gp\/sign-in)\//i.test(now.url || '')) throw new Stop('Amazon wants you to sign in. Sign in to Amazon in any tab, then try again.');
        if (now.status !== 'complete') continue;
        // Fails while the page is still starting or moving on to another address.
        const answer = await chrome.tabs.sendMessage(tab.id, { type: 'checkPage', page }).catch(() => null);
        if (answer?.stop) throw new Stop(answer.stop);
        if (answer) return answer;
      }
      return { lines: [{ result: 'PROBLEM', text: 'The page took too long to load' }] };
    } finally {
      await chrome.tabs.remove(tab.id).catch(() => {});
    }
  }

  // The window starts an update by itself when it opens. Let that finish first.
  async function waitForScan() {
    for (const end = Date.now() + 10 * 60 * 1000; Date.now() < end; await sleep(1000)) {
      const scan = await chrome.runtime.sendMessage({ type: 'isScanActive' }).catch(() => null);
      if (!scan?.active) return;
      status.textContent = 'Waiting for the order update to finish...';
    }
    throw new Stop('An order update is still running. Try again when it has finished.');
  }

  async function run() {
    start.disabled = true;
    copy.hidden = true;
    report.textContent = '';
    const { amazonOrigin } = await chrome.storage.local.get({ amazonOrigin: null });
    const site = L.ORIGINS[amazonOrigin] ? amazonOrigin : Object.keys(L.ORIGINS)[0];
    const chromeVersion = navigator.userAgent.match(/Chrome\/(\d+)/)?.[1] || '?';
    const out = [`CartWatch ${chrome.runtime.getManifest().version} Dev, ${site.replace('https://www.', '')}, Chrome ${chromeVersion}, ${L.ymd(new Date())}`];
    let problems = 0;
    const add = (title, { lines }) => {
      out.push('', title, ...lines.map(l => `${l.result}: ${l.text}`));
      problems += lines.filter(l => l.result === 'PROBLEM').length;
      report.textContent = out.join('\n');
    };
    const say = text => { status.textContent = text; };

    try {
      await waitForScan();
      say('Checking your orders page...');
      const year = new Date().getFullYear();
      const ordersPage = y => checkPage('orders', `${site}/your-orders/orders?timeFilter=year-${y}&startIndex=0`);
      let orders = await ordersPage(year);
      if (orders.empty) orders = await ordersPage(year - 1); // early January
      add('ORDERS PAGE', orders);

      if (L.ORIGINS[site].balancePage) {
        say('Checking your gift card balance page...');
        add('GIFT CARD BALANCE PAGE', await checkPage('balance', `${site}/gc/balance`));
      }

      say('Checking a product page...');
      let product = null;
      // An old purchase may no longer be sold, so try up to three.
      for (const asin of orders.products || []) {
        product = await checkPage('product', `${site}/dp/${asin}`);
        if (product.good) break;
      }
      add('PRODUCT PAGE', product || { lines: [{ result: 'NOTE', text: 'Not checked, because no product was found on the orders page' }] });

      say('Checking your cart...');
      add('CART PAGE', await checkPage('cart', `${site}/gp/cart/view.html`));
      say(problems ? `Found ${problems} ${problems === 1 ? 'problem' : 'problems'}.` : 'No problems found.');
      out.push('', problems ? `RESULT: ${problems} ${problems === 1 ? 'problem' : 'problems'}` : 'RESULT: no problems');
    } catch (e) {
      const why = e instanceof Stop ? e.message : 'Something went wrong. Try again.';
      if (!(e instanceof Stop)) console.error('[CartWatch] check failed:', e);
      say(why);
      out.push('', `STOPPED: ${why}`);
    }
    report.textContent = out.join('\n');
    start.textContent = 'Run again';
    start.disabled = false;
    copy.hidden = false;
  }

  async function copyReport() {
    try {
      await navigator.clipboard.writeText(report.textContent);
      copy.textContent = 'Copied';
      setTimeout(() => { copy.textContent = 'Copy report'; }, 2000);
    } catch (e) {
      status.textContent = "Couldn't copy. Select the report and press Ctrl+C.";
    }
  }
})();
