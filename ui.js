// Shared building blocks for the CartWatch window: elements, icons, budget bars
// and dropdown menus. Used by views.js and popup.js.

globalThis.CartWatchUI = (() => {
  const L = globalThis.CartWatchLib;

  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null) continue;
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k in n) n[k] = v;
      else n.setAttribute(k, v);
    }
    n.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
    return n;
  }

  // All icons are drawn on a 20 x 20 grid. { fill: true } means solid, not outlined.
  const ICONS = {
    box: { d: 'M3 6.5 10 3l7 3.5v7L10 17l-7-3.5zM3 6.5l7 3.5 7-3.5M10 10v7' },
    chart: { d: 'M4 16v-5M10 16V4M16 16V8' },
    pause: { d: 'M8 7.5v5M12 7.5v5', c: [[10, 10, 7]] },
    scales: { d: 'M10 3.5v13M6.5 16.5h7M4.5 5.500h11M4.500 5.500 2.300 11.300a2.300 2.300 0 0 0 4.400 0zM15.500 5.500l-2.200 5.800a2.300 2.300 0 0 0 4.400 0z' },
    back: { d: 'M7 4 3.5 7.5 7 11M4 7.5h8a4.25 4.25 0 0 1 0 8.5H7' },
    tag: { d: 'M10.5 3H17v6.5L9.5 17 3 10.5z', c: [[13.7, 6.3, 1]] },
    left: { d: 'M12.5 4 6.5 10l6 6' },
    right: { d: 'm7.5 4 6 6-6 6' },
    down: { d: 'm5 7.5 5 5 5-5' },
    pencil: { d: 'm4 16 .7-3.7L13 4l3 3-8.300 8.300z' },
    sort: { d: 'M6.5 4v12M3.5 13l3 3 3-3M13.500 16V4M10.500 7l3-3 3 3' },
    refresh: { d: 'M16.8 10a6.800 6.800 0 1 1-2.200-5M16.800 2.500v3.700h-3.700' },
    cup: { d: 'M3.5 8H14v1.5a5.25 5 0 0 1-10.5 0zM13.9 8.8h1a1.95 1.95 0 0 1 0 3.9h-2.2M3 17h11.5M7 5.5c-1-1.1 1-1.7 0-3M10.6 5.5c-1-1.1 1-1.7 0-3' },
    sliders: { d: 'M3 6h7M14 6h3M3 14h3M10 14h7', c: [[12, 6, 2], [8, 14, 2]] },
    dots: { fill: true, c: [[4.5, 10, 1.6], [10, 10, 1.6], [15.5, 10, 1.6]] },
    open: { d: 'M8 5H4v11h11v-4M11 4h5v5M16 4l-7 7' },
    calendar: { d: 'M3.5 5h13v11.500h-13zM3.500 8.500h13M7 3v3M13 3v3' },
    clock: { d: 'M10 6v4l3 2', c: [[10, 10, 7]] },
    search: { d: 'M13.500 13.500l3.500 3.500', c: [[9, 9, 5.5]] },
    close: { d: 'm5 5 10 10M15 5 5 15' },
    // categories
    paw: { fill: true, c: [[4.8, 9, 1.7], [8, 5.5, 1.8], [12, 5.5, 1.8], [15.2, 9, 1.7]], d: 'M10 9c2.200 0 4.300 2.800 4.300 4.800 0 1.400-1 2-2.100 2-.9 0-1.400-.4-2.200-.4s-1.300.4-2.200.4c-1.100 0-2.100-.6-2.100-2C5.700 11.800 7.800 9 10 9z' },
    bottle: { d: 'M8 3h4v3H8zM8 6c-1 .5-1.500 1.500-1.500 2.500V16a1 1 0 0 0 1 1h5a1 1 0 0 0 1-1V8.500C13.500 7.500 13 6.500 12 6M6.500 11h3.500' },
    gift: { d: 'M3.500 8h13v3h-13zM4.500 11v5.500h11V11M10 8v8.500M10 8C6.500 8 5.500 6.800 6 5.200 6.700 3.300 9.500 4 10 8c.5-4 3.300-4.700 4-2.800.5 1.600-.5 2.800-4 2.800z' },
    flower: { c: [[10, 7.5, 1.7], [10, 4.5, 1.700], [13, 7.5, 1.700], [7, 7.5, 1.700], [10, 10.5, 1.700]], d: 'M10 12.200V17M10 16c2 0 3.500-.8 4-2.500' },
    heart: { d: 'M10 16.500S3.500 12.700 3.500 8.200A3.400 3.400 0 0 1 10 6.900a3.400 3.400 0 0 1 6.500 1.300c0 4.500-6.500 8.300-6.500 8.300z' },
    drop: { d: 'M10 3s5 5.300 5 8.800a5 5 0 0 1-10 0C5 8.300 10 3 10 3z' },
    spray: { d: 'M6 9.500C6 8.500 6.700 8 7.500 8h3c.8 0 1.500.5 1.500 1.500V17H6zM7.500 8V5h4.500M7.500 5V3.500H12V6l1.500.8M15.500 3.500v.1M15.500 6v.1M17 4.800v.1' },
    shirt: { d: 'M7.500 3 3 5.500l1.500 4L6.500 9v8h7V9l2 .5 1.500-4L12.500 3a2.500 2.500 0 0 1-5 0z' },
    pot: { d: 'M4 8.500h12V14a2.500 2.500 0 0 1-2.500 2.500h-7A2.500 2.500 0 0 1 4 14zM2 10.500h2M16 10.500h2M7 6V4.500M10 6V3.500M13 6V4.500' },
    food: { d: 'M10 17c-4 0-6-2.800-6-6.200C4 7 7 6.500 10 3c3 3.500 6 4 6 7.800C16 14.200 14 17 10 17zM10 8v5' },
    laptop: { d: 'M4.500 4.500h11v8h-11zM2.500 15.500h15' },
    mail: { d: 'M3 5.500h14v9H3zM3.500 6l6.500 5 6.500-5' },
    car: { d: 'M3 14.500V11l1.700-4.500h10.600L17 11v3.500zM3 11h14M5 14.500V16M15 14.500V16' },
    leaf: { d: 'M4 16C4 8.500 8.500 4 16.500 4 16.500 11.500 12 16 4 16zM4 16l7-7' },
    wrench: { d: 'M13.700 3.500a4 4 0 0 0-4.900 5.200L3.600 13.900a1.750 1.750 0 0 0 2.500 2.500l5.200-5.200a4 4 0 0 0 5.200-4.900L14 8.800 11.200 6z' },
    dumbbell: { d: 'M5.500 5.500v9M3 7.500v5M14.500 5.500v9M17 7.500v5M5.500 10h9' },
    blocks: { d: 'M3.500 11H9v5.500H3.500zM11 11h5.500v5.500H11zM7.200 3.500h5.600V9H7.200z' },
    book: { d: 'M10 5.500C8 4 5.500 4 3.500 4.500v11c2-.5 4.500-.5 6.500 1 2-1.500 4.500-1.500 6.500-1v-11c-2-.5-4.500-.5-6.500 1zM10 5.500v11' },
    house: { d: 'M4 9.500 10 4l6 5.500M5.500 8.500V16h9V8.500' },
  };

  function icon(name, size = 18) {
    const def = ICONS[name];
    const make = (tag, attrs) => {
      const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      return n;
    };
    const svg = make('svg', { viewBox: '0 0 20 20', width: size, height: size, 'aria-hidden': 'true', class: def.fill ? 'icon solid' : 'icon' });
    if (def.d) svg.append(make('path', { d: def.d }));
    for (const [cx, cy, r] of def.c || []) svg.append(make('circle', { cx, cy, r }));
    return svg;
  }

  // The switch between 3, 6 and 12 months at the top of a tab.
  function wireRange(tab, onChange) {
    const buttons = [...tab.querySelectorAll('.range-btn')];
    for (const btn of buttons) btn.addEventListener('click', () => {
      for (const b of buttons) {
        b.classList.toggle('range-active', b === btn);
        b.setAttribute('aria-pressed', b === btn);
        b.textContent = b === btn ? `${b.dataset.months} months` : b.dataset.months;
      }
      onChange(Number(btn.dataset.months));
    });
  }

  // The actions under a row. They look the same on every tab.
  const extLink = (href, glyph, text) => el('a', { href, target: '_blank', rel: 'noopener', class: 'text-btn' }, icon(glyph, 15), text);
  const rowLinks = (...links) => el('div', { class: 'row-links' }, ...links);
  const openOrder = (origin, id) => id && extLink(L.orderUrl(origin, id), 'box', 'Open Order');
  const openItem = (origin, asin) => asin && extLink(`${origin}/dp/${asin}`, 'open', 'Open Item');

  const CATEGORY_LOOK = {
    'Pets': ['paw', 'amber'], 'Baby': ['bottle', 'blue'], 'Gift cards': ['gift', 'purple'], 'Flowers & gifts': ['flower', 'rose'],
    'Health': ['heart', 'green'], 'Beauty & personal care': ['drop', 'rose'], 'Household supplies': ['spray', 'blue'],
    'Clothing & shoes': ['shirt', 'rose'], 'Kitchen': ['pot', 'amber'], 'Groceries': ['food', 'green'], 'Electronics': ['laptop', 'blue'],
    'Office & school': ['mail', 'purple'], 'Automotive': ['car', 'blue'], 'Garden & outdoor': ['leaf', 'green'],
    'Tools & home improvement': ['wrench', 'amber'], 'Sports & fitness': ['dumbbell', 'purple'], 'Toys & games': ['blocks', 'purple'],
    'Books & media': ['book', 'amber'], 'Home': ['house', 'amber'], 'Other': ['box', 'gray'],
  };
  function categoryTile(name) {
    const category = L.categorize(name);
    const [glyph, tone] = CATEGORY_LOOK[category] || CATEGORY_LOOK.Other;
    return el('span', { class: `tile tone-${tone}`, title: category === 'Other' ? undefined : category }, icon(glyph));
  }

  function budgetBar(parts, label) {
    const bar = el('div', { class: 'budget-bar', role: 'img', 'aria-label': label });
    for (const p of parts) {
      const seg = el('div', { class: `seg seg-${p.kind}` });
      seg.style.width = p.pct + '%';
      bar.append(seg);
    }
    return bar;
  }

  // --- Dropdown menus: one open at a time, closed by Escape or a click elsewhere ---

  let openMenu = null;
  function closeMenu(refocus) {
    if (!openMenu) return;
    openMenu.menu.hidden = true;
    openMenu.button.setAttribute('aria-expanded', 'false');
    if (refocus) openMenu.button.focus();
    openMenu = null;
  }
  function wireMenu(button, menu) {
    button.setAttribute('aria-haspopup', 'true');
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', () => {
      const wasOpen = openMenu?.menu === menu;
      closeMenu();
      if (wasOpen) return;
      menu.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      openMenu = { button, menu };
      menu.querySelector('input, button, a')?.focus();
    });
  }
  document.addEventListener('mousedown', e => {
    if (openMenu && !openMenu.menu.contains(e.target) && !openMenu.button.contains(e.target)) closeMenu();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(true); });

  // Fills a menu section with one tick box per name, plus an "all" box on top.
  // excluded is a Set of unticked names; stale names are dropped from it.
  function fillChecks(container, names, excluded, allLabel, onChange) {
    for (const n of excluded) if (!names.has(n)) excluded.delete(n);
    const focused = container.contains(document.activeElement) ? document.activeElement.dataset.name : null;
    const check = (name, checked, toggle) => {
      const cb = el('input', { type: 'checkbox', checked, onchange: e => { toggle(e.target.checked); onChange(); } });
      cb.dataset.name = name;
      return [cb, el('label', { class: 'menu-check' }, cb, el('span', {}, name))];
    };
    const [all, allRow] = check(allLabel, excluded.size === 0, on => { if (on) excluded.clear(); else names.forEach(n => excluded.add(n)); });
    all.indeterminate = excluded.size > 0 && excluded.size < names.size;
    allRow.classList.add('menu-check-all');
    container.replaceChildren(allRow, ...[...names].sort().map(n => check(n, !excluded.has(n), on => { if (on) excluded.delete(n); else excluded.add(n); })[1]));
    // The boxes were rebuilt, so put keyboard focus back where it was.
    if (focused !== null) [...container.querySelectorAll('input')].find(i => i.dataset.name === focused)?.focus();
  }

  function chipLabel(btn, text, on) {
    btn.replaceChildren(el('span', { class: 'label' }, text), icon('down', 12));
    btn.classList.toggle('on', !!on);
  }

  // "Everyone", one name, or "2 of 3 people"
  function peopleLabel(names, excluded) {
    const shown = [...names].filter(n => !excluded.has(n));
    if (shown.length === names.size) return 'Everyone';
    return shown.length === 1 ? shown[0] : `${shown.length} of ${names.size} people`;
  }

  // Puts icons into elements marked with data-icon="name" in popup.html.
  function placeIcons() {
    document.querySelectorAll('[data-icon]').forEach(n => n.prepend(icon(n.dataset.icon, Number(n.dataset.size) || 18)));
  }

  return { el, icon, extLink, rowLinks, openOrder, openItem, categoryTile, budgetBar, wireMenu, closeMenu, wireRange, fillChecks, chipLabel, peopleLabel, placeIcons };
})();
