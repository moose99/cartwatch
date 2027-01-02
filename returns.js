// Reads Amazon's Your Returns page when "Update returns" is clicked. The order list often
// leaves out how much was refunded and where it went, and this page says both.

(function () {
  const L = globalThis.CartWatchLib;
  chrome.runtime.sendMessage({ type: 'pageLoaded' });

  const getList = () => document.querySelector('#returns-history-section-content, .your-returns-history-container');
  const getCards = () => [...(getList()?.querySelectorAll('.item-return-history-card') || [])];

  function readCard(card) {
    const text = n => n?.textContent.replace(/\s+/g, ' ').trim() || '';
    const product = [...card.querySelectorAll('a[href*="/dp/"], a[href*="/gp/product/"]')].find(a => text(a));
    const link = card.querySelector('a[href*="orderId="]');
    const ids = link ? new URL(link.href, location.href).searchParams : new URLSearchParams();
    return L.parseReturn({
      status: text(card.querySelector('.a-size-medium.a-text-bold')),
      detail: [...card.querySelectorAll('.a-size-base-plus')].map(text).join(' '),
      price: text(card).match(/Item price:\s*(\D{0,5}\d[\d,]*(?:\.\d{1,2})?)/i)?.[1],
      orderId: ids.get('orderId'), itemId: ids.get('itemId'),
      name: text(product), url: product?.href,
    });
  }
  const readItems = () => getCards().map(readCard).filter(Boolean);

  // For check.js, which tests these on real pages.
  globalThis.CartWatchReaders = { ...globalThis.CartWatchReaders, returns: { getList, getCards, readItems } };

  // The list may fill in after the page has loaded, and it may also really be empty.
  const started = Date.now();
  (function check() {
    if (!getCards().length && Date.now() - started < 5000) { setTimeout(check, 300); return; }
    const count = getCards().length, items = readItems();
    chrome.runtime.sendMessage({ type: 'returnsScraped', found: !!getList() && (!count || items.length > 0), items });
  })();
})();
