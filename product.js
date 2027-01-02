// Reads products for the Compare tab: from a search result, and from a product page.
// Used on Amazon pages and in the CartWatch window, which gets product pages as text.
// Anything that isn't found is null, and is shown as not known.

globalThis.CartWatchProduct = (() => {
  const L = globalThis.CartWatchLib;
  const CARD = '[data-component-type="s-search-result"][data-asin]:not([data-asin=""])';

  // Amazon puts scripts and styles in the middle of text.
  function text(n) {
    if (!n) return '';
    if (n.querySelector('script, style')) {
      n = n.cloneNode(true);
      n.querySelectorAll('script, style').forEach(s => s.remove());
    }
    return n.textContent.replace(/[\u200e\u200f]/g, '').replace(/\s+/g, ' ').trim();
  }
  const first = (root, selectors, read = text) => {
    for (const s of selectors) for (const n of root.querySelectorAll(s)) { const v = read(n); if (v) return v; }
    return null;
  };
  const score = t => { const m = String(t || '').match(/(\d(?:[.,]\d)?) out of 5/); return m ? parseFloat(m[1].replace(',', '.')) : null; };
  const picture = src => (/^https:\/\/[\w.-]+\.(media-amazon|ssl-images-amazon|images-amazon)\.com\//.test(src || '') ? src : null);

  // One product in a list of search results.
  function readCard(card, origin) {
    const asin = card.dataset.asin.toUpperCase(), img = card.querySelector('img.s-image, img[alt]');
    // Some results have the brand in a heading of its own, before the name.
    const names = [...card.querySelectorAll('h2')].map(text).sort((a, b) => b.length - a.length);
    const title = (names[0] || img?.alt || '').replace(/^Sponsored Ad\s*[-–]\s*/i, '').trim();
    if (!/^[A-Z0-9]{10}$/.test(asin) || !title) return null;
    return {
      asin, origin, symbol: L.ORIGINS[origin].symbol, title, image: picture(img?.src),
      price: L.parseAmount(first(card, ['.a-price:not(.a-text-price):not([data-a-strike="true"]) .a-offscreen'])),
      score: first(card, ['.a-icon-alt', '[aria-label*="out of 5"]'], n => score(text(n)) ?? score(n.getAttribute('aria-label'))),
      reviews: first(card, ['[aria-label*="rating" i]', 'a[href*="customerReviews"]'], n => L.parseCount(n.getAttribute('aria-label')) ?? L.parseCount(text(n))),
    };
  }

  // The percent of reviews with 5, 4, 3, 2 and 1 stars. Amazon has written these as "64 percent
  // of reviews have 5 stars", "5 stars represent 64% of rating" and "5 star 64%".
  function readStars(doc) {
    const stars = [0, 0, 0, 0, 0], seen = new Set();
    for (const n of doc.querySelectorAll('#histogramTable [aria-label], #histogramTable tr, #histogramTable li, [data-hook*="histogram"] [aria-label]')) {
      const says = n.getAttribute('aria-label') || text(n);
      const star = says.match(/([1-5])\s*stars?\b/i) || says.match(/([1-5])\s*star/i), pct = says.match(/(\d{1,3})\s*(?:%|percent)/i);
      if (!star || !pct || seen.has(star[1])) continue;
      seen.add(star[1]);
      stars[5 - star[1]] = Number(pct[1]);
    }
    // Rows that don't add up were not read properly.
    return Math.abs(stars.reduce((a, b) => a + b, 0) - 100) <= 4 ? stars : null;
  }

  function readSeller(doc) {
    const name = first(doc, ['#sellerProfileTriggerId', '#merchantInfoFeature_feature_div .offer-display-feature-text-message', '#tabular-buybox [tabular-attribute-name="Sold by"] .tabular-buybox-text']);
    return name || text(doc.querySelector('#merchant-info')).match(/sold by:?\s+(.+?)(?:\s+and\s|\.?$|\.\s)/i)?.[1] || null;
  }

  // Everything Compare shows, from a product page. Null if this isn't one.
  function readDetails(doc) {
    const title = text(doc.querySelector('#productTitle'));
    if (!title) return null;
    const cell = n => text(n?.querySelector('.a-truncate-full') || n);
    const facts = [
      ...[...doc.querySelectorAll('#productOverview_feature_div tr')].map(tr => [cell(tr.children[0]), cell(tr.children[1])]),
      ...[...doc.querySelectorAll('.product-facts-detail')].map(n => [cell(n.querySelector('.a-col-left')), cell(n.querySelector('.a-col-right'))]),
    ].filter(([k, v]) => k && v).slice(0, 12);
    const points = [...doc.querySelectorAll('#feature-bullets li:not(.aok-hidden) .a-list-item, #productFactsDesktopExpander li .a-list-item')]
      .map(n => text(n).slice(0, 300)).filter(Boolean).slice(0, 8);
    const scripts = [...doc.querySelectorAll('script:not([src])')].map(s => s.textContent);
    const img = doc.querySelector('#landingImage, #imgBlkFront');
    return {
      title, seller: readSeller(doc), stars: readStars(doc),
      image: picture(img?.getAttribute('data-old-hires')) || picture(img?.getAttribute('src')),
      score: first(doc, ['#acrPopover'], n => score(n.getAttribute('title'))) ?? first(doc, ['#averageCustomerReviews .a-icon-alt'], n => score(text(n))),
      reviews: first(doc, ['#acrCustomerReviewText'], n => L.parseCount(text(n))),
      facts: facts.length ? facts : null, points: points.length ? points : null,
      // Colors and sizes of one product have their own numbers, but share this one.
      parent: scripts.map(s => s.match(/["']?parentAsin["']?\s*:\s*["']([A-Z0-9]{10})["']/)?.[1]).find(Boolean) || null,
      soldOut: !!doc.querySelector('#outOfStock') || /currently unavailable/i.test(text(doc.querySelector('#availability'))),
    };
  }

  // Changes the saved list, one change at a time, so two quick clicks can't undo each other.
  let last = Promise.resolve();
  function change(fn) {
    last = last.catch(() => {}).then(async () => {
      const { compare } = await chrome.storage.local.get({ compare: [] });
      const next = fn(compare);
      if (next !== compare) await chrome.storage.local.set({ compare: next });
    });
    return last;
  }

  return { CARD, readCard, readDetails, change };
})();
