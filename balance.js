// Reads the gift card balance page during a scan, to learn which orders were paid from
// the balance and which refunds went back to it. Gift card codes on the page are never
// read out or saved: only the date, kind, amount, closing balance and order number.

(function () {
  const L = globalThis.CartWatchLib;
  chrome.runtime.sendMessage({ type: 'pageLoaded' });

  const started = Date.now();
  (function check() {
    const table = document.querySelector('#gc-balance-ledger-table');
    if (!table && Date.now() - started < 5000) { setTimeout(check, 300); return; }
    const entries = [...(table?.querySelectorAll('tr') || [])].flatMap(tr => {
      const cells = [...tr.querySelectorAll('td')];
      if (cells.length < 4) return [];
      const date = L.parseOrderDate(cells[0].textContent), amount = L.parseAmount(cells[2].textContent);
      if (!date || amount === null) return [];
      return [{
        date, amount,
        kind: L.balanceKind(cells[1].textContent, cells[2].textContent),
        closing: L.parseAmount(cells[3].textContent),
        orderId: cells[1].querySelector('a')?.textContent.trim().match(/^[A-Z0-9]{3}-\d{7}-\d{7}$/)?.[0] || null,
      }];
    });
    const next = document.querySelector('#gc-balance-ledger-pagination .a-last:not(.a-disabled) a')?.href || null;
    chrome.runtime.sendMessage({ type: 'balanceScraped', found: !!table, entries, next });
  })();
})();
