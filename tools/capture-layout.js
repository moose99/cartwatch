// Copies the layout of the current Amazon page with personal text blanked out, so
// a new page (returns, Subscribe & Save, gift card balance) can be supported without sharing it.
//
// How to use: open the page, press F12, open Console, paste this whole file and
// press Enter. The result is saved to your downloads as a text file. Look it over before sharing.
(() => {
  // Only these words are kept. Every other letter becomes x and every digit becomes 9.
  const KEEP = new Set(('refund refunded return returns returned started complete completed issued received pending '
    + 'drop off by expected total item items price now was up down change changed increase increased save subscribe '
    + 'subscription subscriptions delivery deliveries next skip skipped cancel cancelled every week weeks month months '
    + 'gift card cards balance activity applied to from order orders amazon com reload reloaded added claimed credit closing date description amount total '
    + 'quantity qty unit edit view details status arriving jan feb mar apr may jun jul aug sep oct nov dec january '
    + 'february march april june july august september october november december').split(' '));
  const mask = t => t.replace(/\d/g, '9').replace(/\p{L}+/gu, w => (KEEP.has(w.toLowerCase()) ? w : 'x'.repeat(Math.min(w.length, 8))));
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'IFRAME', 'HEAD', 'HEADER', 'FOOTER', 'LINK', 'META', 'TEMPLATE']);
  const lines = [];
  (function walk(node, depth) {
    if (lines.length > 6000) return;
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent.trim();
      if (t) lines.push(' '.repeat(depth) + JSON.stringify(mask(t).slice(0, 120)));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || SKIP.has(node.tagName.toUpperCase()) || /^(nav|navFooter|cartwatch)/.test(node.id)) return;
    let tag = node.tagName.toLowerCase();
    if (node.id) tag += '#' + node.id.replace(/\d/g, '9');
    if (node.classList.length) tag += '.' + [...node.classList].join('.');
    const href = node.getAttribute('href');
    // The path with ids and any unknown words blanked, then the names of its settings without their values.
    if (href) {
      const u = new URL(href, location);
      tag += ` href=${u.pathname.split('/').map(p => (/^(dp|gp|gc|css|product|balance|order-details|your-account|your-returns|auto-deliveries|your-orders)$/.test(p) ? p : p.replace(/\w/g, '9'))).join('/')}`;
      if (u.search) tag += `?${[...u.searchParams.keys()].map(k => k.replace(/\d/g, '9')).join('&')}`;
    }
    lines.push(' '.repeat(depth) + tag);
    node.childNodes.forEach(c => walk(c, depth + 1));
  })(document.body, 0);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/plain' }));
  a.download = `layout-${location.pathname.split('/')[1] || 'page'}.txt`;
  a.click();
  console.log(`Saved ${lines.length} lines to your downloads.`);
})();
