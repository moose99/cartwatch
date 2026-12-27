// Reads one order's own page for the price of each item. CartWatch opens that page when an
// order with several items is opened in its window, because the order list has only totals.
// Nothing else on the page is read: no address, payment details or invoice.

(function () {
  const L = globalThis.CartWatchLib;
  const text = n => n?.textContent.replace(/\s+/g, ' ').trim() || '';

  // Each item is a picture beside a block with its name, seller and price. A number over
  // the picture is how many were bought, and the price is for one.
  function readItems() {
    const page = document.querySelector('#orderDetails');
    return [...(page?.querySelectorAll('.a-col-right a[href*="/dp/"], .a-col-right a[href*="/gp/product/"]') || [])].flatMap(a => {
      const block = a.closest('.a-col-right'), name = text(a);
      if (!name) return [];
      const price = L.parseAmount(text(block.querySelector('.a-price .a-offscreen')));
      const picture = block.closest('.a-fixed-left-grid-inner')?.querySelector('.a-col-left');
      return [{ name, price, count: Number(text(picture).match(/^\d{1,3}$/)?.[0]) || 1 }];
    });
  }

  const started = Date.now();
  (function check() {
    const items = readItems();
    if (!items.some(i => i.price !== null) && Date.now() - started < 6000) { setTimeout(check, 300); return; }
    chrome.runtime.sendMessage({ type: 'orderScraped', items });
  })();
})();
