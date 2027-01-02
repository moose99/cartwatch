// The Compare tab. Products are added from Amazon's search results (compare-buttons.js) or
// a product page (page.js). The seller, low reviews and features are only on a product's
// own page, so while this tab is open those pages are read, one at a time.

globalThis.CartWatchCompare = (() => {
  const L = globalThis.CartWatchLib, P = globalThis.CartWatchProduct;
  const { el, icon, categoryTile, rowLinks, openItem } = globalThis.CartWatchUI;
  const $ = id => document.getElementById(id);
  const WAIT_MS = 1500; // between two product pages
  const key = i => `${i.origin}|${i.asin}`;
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  const opened = new Set(); // products whose features are showing
  let reading = null;       // the product being read now
  let stopped = false;      // Amazon didn't give a product page, so stop until asked again
  let removed = null;       // what "Remove all" took away, in case it was a mistake

  // --- Reading product pages ---

  async function readNext() {
    if (reading || stopped) return;
    const { compare } = await chrome.storage.local.get({ compare: [] });
    const item = compare.find(i => !i.readAt);
    if (!item || reading || stopped || !isOpen()) return;
    reading = key(item);
    render();
    try {
      const details = await readPage(item);
      if (details) await P.change(all => L.fillCompare(all, item, details));
      else stopped = true;
    } catch (e) {
      stopped = true; // offline, or Amazon was too slow
    }
    if (!stopped) await sleep(WAIT_MS);
    reading = null;
    render();
  }

  // Null when Amazon shows something else, such as its check for robots. That is for the
  // user to answer, so CartWatch doesn't try another way.
  async function readPage(item) {
    if (!L.ORIGINS[item.origin] || !/^[A-Z0-9]{10}$/.test(item.asin)) return { gone: true };
    const res = await fetch(`${item.origin}/dp/${item.asin}`, { credentials: 'include', signal: AbortSignal.timeout(20000) });
    if (res.status === 404) return { gone: true };
    if (!res.ok) return null;
    const html = await res.text();
    const details = P.readDetails(new DOMParser().parseFromString(html, 'text/html'));
    return details && { ...details, price: L.parsePriceFromHtml(html) };
  }

  function readAgain() {
    stopped = false;
    P.change(all => all.map(i => ({ ...i, readAt: null, gone: false }))).then(render);
  }

  // --- Showing them ---

  const isOpen = () => $('tab-compare').style.display !== 'none';
  const number = n => n.toLocaleString(L.LOCALE);

  function photo(i) {
    if (!i.image) return categoryTile(i.title);
    return el('img', { class: 'cmp-photo', src: i.image, alt: '', onerror: e => e.target.replaceWith(categoryTile(i.title)) });
  }

  function productRows(i, best, others) {
    const busy = reading === key(i), open = opened.has(key(i));
    const cell = (field, value, show, title) => el('td', { class: `num${value !== null && value === best[field] ? ' good' : ''}`, title },
      value !== null && value !== undefined ? show(value) : el('span', { class: 'cmp-none', title: busy ? 'Reading this from Amazon' : i.readAt ? "Amazon's page didn't show this" : 'Not read yet' }, busy ? '...' : '?'));
    const stars = i.stars && i.stars.map((n, at) => `${5 - at} stars: ${n}%`).join('\n');
    const notes = [
      i.gone ? 'This product is no longer on Amazon.' : i.seller ? `Sold by ${i.seller}` : busy ? 'Reading the product page...' : i.readAt ? 'Seller not shown' : 'Seller not read yet',
      i.soldOut && 'Currently unavailable',
      i.parent && others.some(o => o !== i && o.parent === i.parent && o.origin === i.origin) && 'Another color, size or version of it is in this list too',
    ].filter(Boolean);
    const features = L.shortFeatures(i), more = (i.facts?.length || 0) + (i.points?.length || 0) > 0;
    const toggle = () => { if (!opened.delete(key(i))) opened.add(key(i)); render(); };
    return el('tbody', { class: 'cmp' },
      el('tr', {},
        el('th', { scope: 'row' }, el('div', { class: 'cmp-product' }, photo(i), el('span', { class: 'cmp-name', title: i.title }, i.title))),
        cell('price', i.price, n => L.fmtMoney(i.symbol, n)),
        cell('score', i.score, n => n.toFixed(1), i.score == null ? undefined : `${i.score} out of 5`),
        cell('reviews', i.reviews, number),
        cell('low', L.lowReviews(i), n => `${n}%`, stars || undefined)),
      el('tr', {}, el('td', { colSpan: 5 },
        ...notes.map(n => el('div', { class: 'item-note' }, n)),
        !open && features.length > 0 && el('div', { class: 'cmp-features' }, features.join(' · ')),
        open && el('div', { class: 'cmp-all' },
          i.facts && el('dl', {}, ...i.facts.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])),
          i.points && el('ul', {}, ...i.points.map(p => el('li', {}, p)))),
        rowLinks(
          openItem(i.origin, i.asin),
          more && el('button', { class: 'text-btn cmp-more', 'aria-expanded': String(open), onclick: toggle }, icon('down', 15), open ? 'Fewer features' : 'All features'),
          el('button', { class: 'text-btn', 'aria-label': `Remove ${i.title}`, onclick: () => P.change(all => all.filter(o => !L.sameCompare(o, i))) }, icon('close', 15), 'Remove')))));
  }

  function headline(list) {
    const n = list.length, prices = list.map(i => i.price).filter(p => p != null);
    $('compare-headline').textContent = !n ? 'Nothing to compare yet' : n === 1 ? '1 product to compare' : `Compare ${n} products`;
    const from = Math.min(...prices), to = Math.max(...prices), money = p => L.fmtMoney(list[0].symbol, p);
    $('compare-sub').textContent = !n ? 'Search on Amazon and click "Compare" on the products you like.'
      : n === 1 ? 'Add one more to see how they differ.'
      : prices.length > 1 && from < to && new Set(list.map(i => i.origin)).size === 1 ? `Prices from ${money(from)} to ${money(to)}. The best of each is in green.`
      : 'The best of each is in green.';
  }

  async function render() {
    const { compare } = await chrome.storage.local.get({ compare: [] });
    const sort = $('compare-sort').value, [field, dir] = sort.split('-');
    headline(compare);
    if (compare.length) removed = null;
    $('compare-toolbar').hidden = $('compare-table').hidden = !compare.length;
    $('compare-empty').hidden = !!compare.length;
    $('compare-undo').hidden = !removed;
    $('compare-stopped').hidden = !stopped || !compare.some(i => !i.readAt);
    $('compare-again').disabled = !!reading;
    for (const b of document.querySelectorAll('#compare-table [data-field]')) {
      const active = b.dataset.field === field;
      b.classList.toggle('sort-active', active);
      b.parentElement.setAttribute('aria-sort', !active ? 'none' : dir === 'asc' ? 'ascending' : 'descending');
    }
    const best = L.bestCompare(compare);
    $('compare-table').querySelectorAll('tbody').forEach(n => n.remove());
    $('compare-table').append(...L.sortCompare(compare, sort).map(i => productRows(i, best, compare)));
    readNext();
  }

  function init() {
    const select = $('compare-sort');
    select.addEventListener('change', render);
    // A heading sorts by its column, best first. Clicking it again turns the order around,
    // where the list has both.
    for (const b of document.querySelectorAll('#compare-table [data-field]')) b.addEventListener('click', () => {
      const choices = [...select.options].map(o => o.value).filter(v => v.startsWith(`${b.dataset.field}-`));
      select.value = choices[(choices.indexOf(select.value) + 1) % choices.length];
      render();
    });
    $('compare-again').addEventListener('click', readAgain);
    $('compare-retry').addEventListener('click', () => { stopped = false; render(); });
    $('compare-clear').addEventListener('click', () => P.change(all => { removed = all; return []; }));
    $('compare-undo').addEventListener('click', () => {
      const back = removed || [];
      P.change(all => back.reduce((l, i) => (l.some(o => L.sameCompare(o, i)) ? l : [...l, i]), all));
    });
  }

  return { init, render };
})();
