// Service worker: manages a hidden browser tab to scan Amazon order history.
// Amazon encrypts order data client-side, so fetch+DOMParser cannot read it.
//
// Scan strategy:
//   Phase 'discover' - binary search over startIndex to find the first page where
//     the oldest order on the page is at or before the target month.
//   Phase 'collect'  - linear scan forward from that boundary, collecting target-month
//     orders, until we hit an order older than the target month.
//   Phase 'returns'  - only for "Update returns": reads Amazon's Your Returns page.
//   Phase 'balance'  - reads the gift card balance page, if any order could involve it.

importScripts('lib.js');
const L = globalThis.CartWatchLib;

const BASE_URL = 'https://www.amazon.com';
const PAGE_SIZE = 10;
const PAGE_CHECK_MS = 10000; // how often to check on a page that has not been read yet
let scanState = null;
let pageTimer = null;
let pendingScan = null; // a scan the user asked for while another was running

// On every service worker (re)start, close any scan tab left open by a previous
// instance that was killed mid-scan. The tab id is persisted to storage so it
// survives the service worker being terminated.
chrome.storage.local.get({ scanTabId: null, scanStatus: null }, ({ scanTabId, scanStatus }) => {
  if (scanTabId === null) return;
  chrome.tabs.remove(scanTabId, () => { void chrome.runtime.lastError; }); // suppress "no such tab"
  const update = { scanTabId: null };
  if (scanStatus?.scanning) {
    update.scanStatus = { scanning: false, info: 'Previous scan was interrupted.' };
  }
  chrome.storage.local.set(update, () => { void chrome.runtime.lastError; });
});

// --- Dev copy marker ---

// The Web Store adds update_url to the manifest, so a copy without one was loaded
// from a folder. Give it a purple icon and its own tooltip to tell the two apart.
// Chrome forgets a drawn icon when it restarts, so this runs on every start.
function markDevCopy() {
  const manifest = chrome.runtime.getManifest();
  if (manifest.update_url) return;
  chrome.action.setTitle({ title: `CartWatch ${manifest.version} Dev` });

  // Same drawing as icons/icon16.svg, with a purple background.
  const draw = size => {
    const c = new OffscreenCanvas(size, size).getContext('2d');
    c.scale(size / 16, size / 16);
    c.fillStyle = '#9333ea';
    c.beginPath(); c.roundRect(0, 0, 16, 16, 3); c.fill();
    c.fillStyle = '#ffb02e';
    c.fillRect(7, 8, 6, 2);
    c.strokeStyle = c.fillStyle = '#fff';
    c.lineWidth = 1.5;
    c.lineCap = c.lineJoin = 'round';
    c.stroke(new Path2D('M2 5 L5 5 L7 10 L13 10 L14 6 L7 6'));
    for (const x of [8, 12]) { c.beginPath(); c.arc(x, 13, 1.5, 0, 7); c.fill(); }
    return c.getImageData(0, 0, size, size);
  };
  chrome.action.setIcon({ imageData: { 16: draw(16), 32: draw(32), 48: draw(48) } });
}

// --- CartWatch window management ---

// Chrome stops this worker when it is idle, so the open window's id is kept in
// session storage. Otherwise the next click would open a second window.
let watchWindowId = null;
const watchWindowReady = chrome.storage.session.get({ watchWindowId: null }).then(d => { watchWindowId ??= d.watchWindowId; });
function setWatchWindow(id) {
  watchWindowId = id;
  chrome.storage.session.set({ watchWindowId: id });
}

chrome.action.onClicked.addListener(() => openWatchWindow());

async function openWatchWindow(tab) {
  await watchWindowReady;
  if (watchWindowId !== null) {
    try {
      await chrome.windows.update(watchWindowId, { focused: true, state: 'normal' });
      if (tab) chrome.runtime.sendMessage({ type: 'showTab', tab }, () => { void chrome.runtime.lastError; });
      return;
    } catch (e) {
      setWatchWindow(null);
    }
  }
  const { winBounds } = await chrome.storage.local.get({ winBounds: { width: 420, height: 620 } });
  const createOpts = {
    url: chrome.runtime.getURL('popup.html') + (tab ? `#${tab}` : ''),
    type: 'popup',
    width: winBounds.width,
    height: winBounds.height,
    focused: true,
  };
  if (winBounds.left !== undefined) {
    createOpts.left = winBounds.left;
    createOpts.top  = winBounds.top;
  }
  let win;
  try {
    win = await chrome.windows.create(createOpts);
  } catch (e) {
    // Chrome refuses a saved position that is off screen (for example after a
    // monitor is unplugged). Open at the default size and place instead.
    console.warn('[CartWatch] saved window position rejected:', e.message);
    await chrome.storage.local.remove('winBounds');
    win = await chrome.windows.create({ url: createOpts.url, type: 'popup', width: 420, height: 620, focused: true });
  }
  setWatchWindow(win.id);
}

chrome.windows.onRemoved.addListener(async id => {
  await watchWindowReady;
  if (id === watchWindowId) setWatchWindow(null);
  gameWindowIds.delete(id);
});

chrome.windows.onBoundsChanged.addListener(async win => {
  await watchWindowReady;
  if (win.id === watchWindowId) {
    // Windows reports a minimized window at -32000, -32000. Do not save that.
    if (win.state !== 'normal') return;
    chrome.storage.local.set(
      { winBounds: { width: win.width, height: win.height, left: win.left, top: win.top } },
      () => { void chrome.runtime.lastError; }
    );
    return;
  }
  // Enforce minimum size on game windows. Chrome has no native "non-resizable"
  // option, so we snap the window back if the user drags it below the minimum.
  if (gameWindowIds.has(win.id)) {
    if (win.width < GAME_MIN_W || win.height < GAME_MIN_H) {
      chrome.windows.update(win.id, {
        width: Math.max(win.width, GAME_MIN_W),
        height: Math.max(win.height, GAME_MIN_H),
      }, () => { void chrome.runtime.lastError; });
    }
  }
});

// --- Game window management ---

const GAME_MIN_W = 360;
const GAME_MIN_H = 540;
const gameWindowIds = new Set();

async function openGameWindow() {
  const win = await chrome.windows.create({
    url: chrome.runtime.getURL('game.html'),
    type: 'popup',
    width: GAME_MIN_W,
    height: GAME_MIN_H,
    focused: true,
  });
  gameWindowIds.add(win.id);
}

function isStale(s) {
  return Date.now() - (s.startedAt || 0) > 5 * 60 * 1000;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'startScan') {
    beginScan(msg.baseUrl || BASE_URL, msg.targetMonth, msg.startMonth, { force: !!msg.force, all: !!msg.all, returns: !!msg.returns }).catch(console.error);
  }
  if (msg.type === 'pageScraped' && scanState && !scanState.extra && sender.tab?.id === scanState.tabId) {
    handlePageScraped(msg).catch(console.error);
  }
  if (msg.type === 'balanceScraped' && scanState?.phase === 'balance' && sender.tab?.id === scanState.tabId) {
    handleBalancePage(msg).catch(console.error);
  }
  if (msg.type === 'returnsScraped' && scanState?.phase === 'returns' && sender.tab?.id === scanState.tabId) {
    finishReturns(msg.found, msg.items).catch(console.error);
  }
  if (msg.type === 'pageLoaded' && scanState && sender.tab?.id === scanState.tabId) {
    armPageTimer(); // it loaded, so give it the full time again to show the orders
    scanState.loadMs += Date.now() - scanState.askedAt;
    if (scanState.phase === 'discover' && !scanState.pages && !scanState.loaded) {
      scanState.loaded = true;
      chrome.storage.local.set({ scanStatus: runningStatus() });
    }
  }
  if (msg.type === 'wait') { // the scan tab's own timers are slowed down, see content.js
    setTimeout(sendResponse, Math.min(msg.ms, 1000));
    return true;
  }
  if (msg.type === 'clearData') {
    clearData().then(() => sendResponse({ ok: true }), e => { console.error(e); sendResponse({ ok: false }); });
    return true;
  }
  if (msg.type === 'isScanActive') {
    sendResponse({ active: scanState !== null });
    return true;
  }
  if (msg.type === 'pageVisit') {
    autoRefresh(msg.origin).catch(console.error);
  }
  if (msg.type === 'checkPrice') {
    checkHoldPrice(msg.id).then(priceNow => sendResponse({ priceNow }), () => sendResponse({ priceNow: null }));
    return true;
  }
  if (msg.type === 'orderScraped') orderPage?.read(sender.tab?.id, msg.items);
  if (msg.type === 'readItemPrices') {
    readItemPrices(msg.origin, msg.id).then(sendResponse, e => { console.error(e); sendResponse({ ok: false }); });
    return true;
  }
  if (msg.type === 'openCompare') {
    openWatchWindow('compare').catch(console.error);
  }
  if (msg.type === 'openGame') {
    openGameWindow().catch(console.error);
  }
});

// Top-level listener (registered once) handles the user closing the scan tab.
chrome.tabs.onRemoved.addListener((tabId) => {
  if (!scanState || tabId !== scanState.tabId) return;
  const scanned = (scanState.cumScanned || 0) + (scanState.scanned || 0);
  chrome.storage.local.set(
    { scanStatus: { scanning: false, scanned }, scanTabId: null },
    () => { void chrome.runtime.lastError; }
  );
  scanState = null;
  pendingScan = null; // closing the tab means stop, so do not start the next one
});

// Started for every page and again once that page has loaded. After 10 seconds it only
// looks for a sign-in page; after 20 it loads the page once more, then gives up.
function armPageTimer(step = 1) {
  clearPageTimer();
  pageTimer = setTimeout(() => pageOverdue(step).catch(console.error), PAGE_CHECK_MS);
}

async function pageOverdue(step) {
  if (!scanState) return;
  const timer = pageTimer, scan = scanState;
  const tab = await chrome.tabs.get(scan.tabId).catch(() => null);
  if (scanState !== scan || pageTimer !== timer) return; // the page arrived meanwhile
  // The orders are already saved, so a missing returns or balance page never fails the scan.
  if (scan.extra && (step >= 2 || /\/(ap|gp\/sign-in)\//i.test(tab?.url || ''))) {
    return scan.phase === 'returns' ? finishReturns(false) : finishBalance(false);
  }
  if (tab?.url && /\/(ap\/signin|ap\/identifierselect|gp\/sign-in)/i.test(tab.url)) {
    return failScan('You are not signed in to Amazon. Please sign in to Amazon in any tab, then try again.', true);
  }
  if (step < 2) return armPageTimer(step + 1);
  const page = `${scan.year}/${scan.currentStartIndex}`;
  if (scan.slowPage !== page) {
    scan.slowPage = page;
    scan.reloads++;
    return navigateToStartIndex(scan.currentStartIndex);
  }
  await failScan(`Amazon took too long to load page ${scan.currentStartIndex / PAGE_SIZE + 1} of your ${scan.year} orders. Try again in a moment.`);
}

// Stops any scan first, or it would save the orders it is holding all over again. Each
// scan step checks that its scan is still the current one before it saves.
async function clearData() {
  const tabId = scanState?.tabId;
  clearPageTimer();
  scanState = null;
  pendingScan = null;
  await chrome.storage.local.clear();
  if (tabId) { try { await chrome.tabs.remove(tabId); } catch (e) {} }
}

// What the CartWatch window and the scan tab show while a scan is running.
const runningStatus = () => ({
  scanning: true,
  scanned: scanState.cumScanned + scanState.scanned,
  monthFound: scanState.cumMonthFound + scanState.monthFound,
  total: scanState.total,
  phase: 'orders',
  startedAt: scanState.startedAt,
  targetMonth: scanState.overallTargetMonth,
  startMonth: scanState.overallStartMonth,
  recheck: scanState.recheck,
  currentScanMonth: scanState.currentScanMonth,
  pages: scanState.pages,
  // What is happening before the first order is read, when there is no progress to show yet.
  step: scanState.phase !== 'discover' || scanState.cumScanned ? null : scanState.pages ? 'finding' : scanState.loaded ? 'loading' : 'opening',
  progress: L.scanProgress({
    start: scanState.overallStartMonth, target: scanState.overallTargetMonth,
    partStart: scanState.startMonth, partTarget: scanState.targetMonth, oldest: scanState.oldestDate,
  }),
});

// Shown when pointing at "Updated", to see how long scans really take.
const scanStats = () => ({
  pages: scanState.pages, reloads: scanState.reloads, slowest: Math.round(scanState.slowest),
  seconds: Math.round((Date.now() - scanState.begunAt) / 1000), loading: Math.round(scanState.loadMs / 1000),
});

// Ends a scan that could not finish. Nothing is marked as read.
async function failScan(info, needsLogin = false) {
  clearPageTimer();
  if (!scanState) return;
  const { tabId, quiet } = scanState;
  const stats = scanStats();
  scanState = null;
  pendingScan = null; // it would most likely fail the same way
  // A refresh the user did not ask for should not raise an alert.
  await chrome.storage.local.set({
    scanStatus: { scanning: false, info, needsLogin, needsAttention: !quiet, errorAt: Date.now(), ...stats },
    scanTabId: null,
  });
  if (tabId) { try { await chrome.tabs.remove(tabId); } catch (e) {} }
}

function clearPageTimer() {
  if (pageTimer) { clearTimeout(pageTimer); pageTimer = null; }
}

function buildUrl(baseUrl, year, startIndex) {
  return `${baseUrl}/your-orders/orders?timeFilter=year-${year}&startIndex=${startIndex}`;
}

// Returns all 'YYYY-MM' strings from start to end inclusive.
function monthsBetween(start, end) {
  const months = [];
  let [y, m] = start.split('-').map(Number);
  const [ey, em] = end.split('-').map(Number);
  while (y < ey || (y === ey && m <= em)) {
    months.push(`${y}-${String(m).padStart(2, '0')}`);
    if (++m > 12) { m = 1; y++; }
  }
  return months;
}

// Splits a [start, end] month range into per-calendar-year segments, since Amazon's
// order history page (timeFilter=year-N) only ever covers a single year.
function splitIntoYearSegments(startMonth, endMonth) {
  const segments = [];
  let [sy] = startMonth.split('-').map(Number);
  const [ey] = endMonth.split('-').map(Number);
  for (let y = sy; y <= ey; y++) {
    segments.push({
      year: y,
      startMonth: y === sy ? startMonth : `${y}-01`,
      targetMonth: y === ey ? endMonth : `${y}-12`,
    });
  }
  return segments;
}

// force: read the months again even if nothing seems to have changed, except settled
//   ones (see lib.js), which cannot change any more.
// all: read the settled ones too.
// quiet: started by a page visit, not by the user.
// returns: read Amazon's returns page too.
async function beginScan(baseUrl, targetMonth, startMonth, { force = false, all = false, quiet = false, returns = false } = {}) {
  if (!startMonth) startMonth = targetMonth;
  if (scanState && !isStale(scanState)) {
    // Busy. Remember what the user asked for and run it next; a background refresh can wait.
    if (!quiet) pendingScan = [baseUrl, targetMonth, startMonth, { force, all, returns }];
    return;
  }

  // Set before anything is awaited, so a second request always sees this one.
  const scan = scanState = {
    force,
    quiet,
    returns,
    extra: false,              // true once the orders are done and only the returns or balance page is left
    baseUrl,
    startedAt: Date.now(),
    begunAt: Date.now(),
    requestedStart: startMonth, // before settled months are skipped
    overallStartMonth: startMonth,
    overallTargetMonth: targetMonth,
    segments: [],              // remaining year-segments, oldest first
    cumScanned: 0,
    cumMonthFound: 0,
    cumUnread: 0,              // orders that could not be read
    pages: 0,
    loaded: false,             // the first page has opened, though its orders may still be filling in
    reloads: 0,
    loadMs: 0,                 // time spent waiting for Amazon to send pages
    slowest: 0,                // seconds from asking for a page to having read it
    slowPage: null,            // the page already loaded a second time for being too slow
    skippedMonths: 0,
    retriesLeft: 3,            // reloads that may fail to help before giving up on them
    shortPagesOk: false,       // true once a page is known to list fewer orders than expected
    didWork: false, // true once any segment actually scans (not just quick-exits)
    recheck: false,            // true when this scan also corrects the months read by 1.3.3
    tabId: null,
  };

  // The first scan after updating from 1.3.3 covers every month that has saved orders.
  const { recheck } = await chrome.storage.local.get({ recheck: null });
  if (scanState !== scan) return;
  if (recheck?.origin === baseUrl) {
    const current = L.ymd(new Date()).slice(0, 7);
    scan.recheck = true;
    if (recheck.from < startMonth) startMonth = recheck.from;
    if (current > targetMonth) targetMonth = current;
    Object.assign(scan, { requestedStart: startMonth, overallStartMonth: startMonth, overallTargetMonth: targetMonth });
  }

  if (!all) {
    const d = await chrome.storage.local.get({ completedMonths: {}, orders: {} });
    if (scanState !== scan) return;
    const from = L.skipSettled(startMonth, targetMonth, d.completedMonths, L.ordersForSite(d.orders, baseUrl), baseUrl);
    scan.skippedMonths = monthsBetween(startMonth, from).length - 1;
    scan.overallStartMonth = startMonth = from;
  }
  scan.segments = splitIntoYearSegments(startMonth, targetMonth);

  await startSegment();
}

// Pulls the next queued year-segment into the active per-segment scan fields and
// navigates the scan tab to that year's first page (creating the tab on the first call;
// later segments reuse the same tab since it's just a URL change to a different year).
async function startSegment() {
  const scan = scanState;
  const seg = scan.segments.shift();
  const data = await chrome.storage.local.get({ orders: {}, completedMonths: {} });
  if (scanState !== scan) return;

  // Load this segment's orders into memory. collectStep does a read-modify-write
  // when saving, so orders outside this range are preserved.
  const stored = {};
  for (const [k, v] of Object.entries(L.ordersForSite(data.orders, scanState.baseUrl))) {
    const mo = v.date?.slice(0, 7);
    if (mo && mo >= seg.startMonth && mo <= seg.targetMonth) stored[k] = v;
  }

  // Every month after this one has been read, so how many orders they had says about how
  // far down the list this one starts.
  const current = L.ymd(new Date()).slice(0, 7), yearEnd = `${seg.year}-12`;
  const last = current < yearEnd ? current : yearEnd;
  const later = seg.targetMonth < last ? monthsBetween(L.offsetMonth(seg.targetMonth, 1), last) : [];
  const newer = later.every(m => data.completedMonths[L.monthKey(scanState.baseUrl, m)])
    ? Object.values(L.ordersForSite(data.orders, scanState.baseUrl)).filter(o => later.includes(o.date?.slice(0, 7))).length : 0;

  Object.assign(scanState, {
    newer,
    year: seg.year,
    targetMonth: seg.targetMonth,
    startMonth: seg.startMonth,
    stored,
    scanned: 0,
    monthFound: 0,
    total: null,
    completedMonths: data.completedMonths, // full map so quick-exit can check every month in range
    currentScanMonth: seg.targetMonth,
    oldestDate: null,          // how far back this segment has been read, for the progress bar

    // Binary search state
    phase: 'discover',
    lo: 0,
    hi: null,                  // shrinks during binary search
    lastPageIndex: null,       // fixed end-of-year boundary used by collect phase
    currentStartIndex: 0,
    retried: false,            // one reload is allowed when a page comes back empty
    reloadedIndex: null,       // the page being read a second time because orders were missing
    cards: [],                 // month of every order seen while collecting, null if unreadable
    probes: 0,                 // count of discover-phase page loads
  });

  await chrome.storage.local.set({
    scanStatus: runningStatus()
  });
  if (scanState !== scan) return;

  const url = buildUrl(scanState.baseUrl, seg.year, 0);
  scanState.askedAt = Date.now();
  if (scanState.tabId) {
    scanState.currentStartIndex = 0;
    await chrome.tabs.update(scanState.tabId, { url });
  } else {
    // Chrome MV3 doesn't allow truly hidden tabs:
    //   - tabs.create({ windowId: popupWindowId }) is silently redirected away from popup windows
    //   - windows.create() creates a separate taskbar entry
    // The least intrusive option is a background tab in the user's main browser
    // window: it appears in the tab strip but doesn't take focus.
    const tab = await chrome.tabs.create({ url, active: false });
    if (scanState !== scan) { chrome.tabs.remove(tab.id, () => { void chrome.runtime.lastError; }); return; }
    scanState.tabId = tab.id;
    // Persist tab id before the tab loads so the orphan-cleanup on next SW startup can
    // close it if this service worker instance is terminated before the scan finishes.
    await chrome.storage.local.set({ scanTabId: tab.id });
  }
  armPageTimer();
}

async function navigateToStartIndex(startIndex) {
  scanState.currentStartIndex = startIndex;
  scanState.askedAt = Date.now();
  const url = buildUrl(scanState.baseUrl, scanState.year, startIndex);
  await chrome.tabs.update(scanState.tabId, { url });
  armPageTimer();
}

async function handlePageScraped({ orders, cards, totalCount, isOrdersPage, year, startIndex, lang }) {
  // A late answer from a page we have already moved on from.
  if ((year && year !== scanState.year) || (startIndex !== null && startIndex !== scanState.currentStartIndex)) return;
  clearPageTimer();
  scanState.pages++;
  scanState.slowest = Math.max(scanState.slowest, (Date.now() - scanState.askedAt) / 1000);
  scanState.startedAt = Date.now(); // still making progress, so not stale
  // Capture year total from the first page
  if (totalCount !== null && scanState.total === null) {
    scanState.total = totalCount;
    const lastPage = Math.max(0, Math.floor((totalCount - 1) / PAGE_SIZE) * PAGE_SIZE);
    scanState.lastPageIndex = lastPage;
    scanState.hi = lastPage;

    // Quick-exit this segment when every month in its range is still fresh. Other
    // queued segments (a different calendar year) may still need scanning, so this
    // only ends the current segment.
    if (!scanState.force && monthsBetween(scanState.startMonth, scanState.targetMonth)
          .every(m => L.monthIsFresh(m, scanState.completedMonths[L.monthKey(scanState.baseUrl, m)], totalCount))) {
      return finalizeSegment({ upToDate: true });
    }
  }

  // CartWatch knows Amazon's English wording only.
  if (lang && !/^en/i.test(lang) && !orders.length && (cards.length || totalCount === null)) {
    return failScan('CartWatch can only read Amazon in English. Change the language at the top of the Amazon page, then try again.');
  }

  // Not the order list at all. Stop and say so instead of reporting "no orders".
  if (!isOrdersPage && cards.length === 0 && totalCount === null) {
    return failScan('Amazon showed a different page instead of your orders. It may want you to sign in or confirm you are not a robot. Open your orders on Amazon, then try again.');
  }

  // Some orders did not load. Read the page once more before going on without them.
  const expected = scanState.total === null ? 0 : Math.max(0, Math.min(PAGE_SIZE, scanState.total - scanState.currentStartIndex));
  const short = cards.length < expected && !scanState.shortPagesOk;
  if (short || cards.includes(null)) {
    if (scanState.reloadedIndex !== scanState.currentStartIndex && scanState.retriesLeft > 0) {
      scanState.reloadedIndex = scanState.currentStartIndex;
      scanState.retried = true;
      scanState.reloads++;
      return navigateToStartIndex(scanState.currentStartIndex);
    }
    if (scanState.reloadedIndex === scanState.currentStartIndex) {
      scanState.retriesLeft--;
      if (short && cards.length > 0) scanState.shortPagesOk = true; // the same twice: that is how Amazon lists them
    }
  }

  scanState.scanned += orders.length;
  scanState.pageCards = cards;

  if (orders.length === 0) {
    if (cards.length > 0) {
      // Orders are there but none could be read. Step over this page; the binary
      // search cannot use it, so walk forward from the last known position instead.
      if (scanState.phase === 'collect') return collectStep(orders);
      scanState.phase = 'collect';
      return scanState.lo === scanState.currentStartIndex ? collectStep(orders) : navigateToStartIndex(scanState.lo);
    }
    // Amazon says there are orders, but the page came up empty. That is a page that
    // did not load, not an empty month, unless it is the very last page of the year.
    const lastPage = scanState.currentStartIndex > 0 && scanState.currentStartIndex >= scanState.lastPageIndex;
    if (scanState.total && !scanState.retried) {
      scanState.retried = true;
      return navigateToStartIndex(scanState.currentStartIndex);
    }
    if (scanState.total && !(lastPage && scanState.scanned > 0)) {
      return failScan("Amazon didn't show your orders this time. Try again in a moment.");
    }
    return finalizeSegment();
  }

  if (scanState.phase === 'discover') {
    // Update progress during discover phase (no order writes yet)
    const scan = scanState;
    await chrome.storage.local.set({
      scanStatus: runningStatus()
    });
    if (scanState !== scan) return;
    return discoverStep(orders);
  }
  return collectStep(orders);
}

// Binary search: find the smallest startIndex where the page's oldest order
// has month <= targetMonth. (Orders are sorted newest-first.)
async function discoverStep(orders) {
  scanState.probes++;
  const { targetMonth, currentStartIndex } = scanState;
  const lastMonth = orders[orders.length - 1].date?.slice(0, 7);

  if (orders[0].date?.slice(0, 7) > targetMonth && lastMonth <= targetMonth) {
    // Newer orders at the top and target-or-older ones at the bottom: this is the boundary.
    scanState.lo = scanState.hi = currentStartIndex;
  } else if (lastMonth <= targetMonth || scanState.pageCards.at(-1) === null) {
    // If the page's last order is unreadable, it may already be from the target month.
    // page contains target-or-older orders; boundary is here or earlier
    scanState.hi = currentStartIndex;
  } else {
    // entire page is newer than target; boundary is later (older orders)
    scanState.lo = currentStartIndex + PAGE_SIZE;
  }

  if (scanState.lo >= scanState.hi) {
    scanState.phase = 'collect';

    if (currentStartIndex === scanState.hi) {
      // We're already on the converged page - process it now.
      return collectStep(orders);
    }
    return navigateToStartIndex(scanState.hi);
  }

  // Probe the midpoint, aligned to a page boundary
  let mid = Math.floor((scanState.lo + scanState.hi) / (2 * PAGE_SIZE)) * PAGE_SIZE;
  // The second page to look at is the one where the month should start, if that is known.
  // When all of it is that month or older, the page before it settles where the month starts.
  const guess = Math.floor(scanState.newer / PAGE_SIZE) * PAGE_SIZE;
  if (scanState.probes === 1 && scanState.newer && guess >= scanState.lo && guess < scanState.hi) mid = guess;
  if (scanState.probes === 2 && scanState.newer && guess === currentStartIndex && scanState.hi === guess) mid = guess - PAGE_SIZE;
  // Defensive: ensure mid moves forward, otherwise we'd loop forever
  const next = (mid === currentStartIndex) ? currentStartIndex + PAGE_SIZE : mid;
  return navigateToStartIndex(next);
}

// Linear scan forward collecting orders in [startMonth, targetMonth] until we cross before startMonth.
async function collectStep(orders) {
  const scan = scanState;
  const { stored, startMonth, targetMonth } = scan;
  scanState.cards.push(...scanState.pageCards);
  const targetOrders = orders.filter(o => {
    const m = o.date?.slice(0, 7);
    return m && m >= startMonth && m <= targetMonth;
  });
  const passedMonth = orders.some(o => {
    const m = o.date?.slice(0, 7);
    return m && m < startMonth;
  });

  targetOrders.forEach(o => {
    const key = o.id || `${o.date}_${o.amount}`;
    const existing = stored[key] || {};
    stored[key] = {
      ...existing, ...o,
      origin: scanState.baseUrl,
      productName: o.productName || existing.productName || null,
      productNames: o.productNames || existing.productNames || null,
      itemAsins: o.productNames ? o.itemAsins : existing.itemAsins || null,
      asins: o.asins?.length ? o.asins : (existing.asins || []),
      subscribeSave: !!(o.subscribeSave || existing.subscribeSave),
      shipTo: o.shipTo || existing.shipTo || null,
      paymentMethod: o.paymentMethod || existing.paymentMethod || null,
      // refund amount: prefer the latest scan (refunds can be issued after the order)
      refundedAmount: o.refundedAmount !== undefined ? o.refundedAmount : (existing.refundedAmount || 0),
    };
  });

  scanState.monthFound += targetOrders.length;
  scanState.oldestDate = orders.at(-1)?.date || scanState.oldestDate;

  // Track the oldest month touched on this page so the UI can show which month is being processed.
  if (targetOrders.length > 0) {
    const oldest = targetOrders[targetOrders.length - 1].date?.slice(0, 7);
    if (oldest) scanState.currentScanMonth = oldest;
  }

  // Read the full order history, merge this month's updates, then write everything
  // in a single call. scanState.stored holds only the target month so we must
  // merge rather than replace.
  const { orders: allOrders, returns } = await chrome.storage.local.get({ orders: {}, returns: {} });
  if (scanState !== scan) return;
  await chrome.storage.local.set({
    orders: L.applyReturns(L.withoutDoubles({ ...allOrders, ...stored }), scan.baseUrl, returns[scan.baseUrl]?.items),
    lastScan: Date.now(),
    scanStatus: runningStatus(),
  });
  if (scanState !== scan) return;

  if (passedMonth) {
    return finalizeSegment();
  }

  const nextIndex = scanState.currentStartIndex + PAGE_SIZE;
  if (scanState.lastPageIndex !== null && nextIndex > scanState.lastPageIndex) {
    return finalizeSegment();
  }
  return navigateToStartIndex(nextIndex);
}

// Completes the current year-segment: persists its completedMonths (skipped on a
// quick-exit, since nothing changed) and folds its counts into the running totals. If more
// segments remain (the requested range spanned multiple calendar years), advances to the next
// one; otherwise ends the whole scan.
async function finalizeSegment(opts = {}) {
  const scan = scanState;
  clearPageTimer();
  scanState.cumScanned += scanState.scanned || 0;
  scanState.cumMonthFound += scanState.monthFound || 0;
  if (!opts.upToDate) scanState.didWork = true;

  // Mark this segment's months as fully scanned, with the year's order count. Only happens
  // on a clean finalize (not on timeout/tab-close, and not on a quick-exit where nothing
  // changed), so an interrupted scan won't falsely mark months complete.
  const unread = L.unreadMonths(scanState.cards, scanState.startMonth, scanState.targetMonth);
  scanState.cumUnread += unread.count;
  if (!opts.upToDate && scanState.total !== null) {
    const { completedMonths } = await chrome.storage.local.get({ completedMonths: {} });
    if (scanState !== scan) return;
    const monthUpdates = {};
    // A month that may be missing an unreadable order is not finished.
    monthsBetween(scanState.startMonth, scanState.targetMonth).filter(m => !unread.months.has(m)).forEach(m => {
      monthUpdates[L.monthKey(scanState.baseUrl, m)] = { at: Date.now(), total: scanState.total, full: true };
    });
    await chrome.storage.local.set({ completedMonths: { ...completedMonths, ...monthUpdates } });
    if (scanState !== scan) return;
  }

  if (scanState.segments.length > 0) {
    return startSegment();
  }
  return scanState.returns ? startReturns() : startBalance();
}

// --- Amazon's returns page ---

async function startReturns() {
  const scan = scanState;
  Object.assign(scan, { phase: 'returns', extra: true });
  await chrome.storage.local.set({ scanStatus: { ...runningStatus(), returns: true } });
  if (scanState !== scan) return;
  await openExtraPage(`${scan.baseUrl}/your-returns`);
}

async function finishReturns(ok, items = []) {
  const scan = scanState;
  clearPageTimer();
  scan.startedAt = Date.now();
  if (ok) {
    scan.pages++;
    scan.phase = 'returnsRead'; // the page may answer only once
    const { orders, returns } = await chrome.storage.local.get({ orders: {}, returns: {} });
    if (scanState !== scan) return;
    const all = L.mergeReturns(returns[scan.baseUrl]?.items, items);
    await chrome.storage.local.set({
      returns: { ...returns, [scan.baseUrl]: { at: Date.now(), items: all } },
      orders: L.applyReturns(orders, scan.baseUrl, all),
    });
    if (scanState !== scan) return;
  } else {
    scan.returnsFailed = true;
  }
  return startBalance();
}

// --- Gift card balance ---

// After the orders, reads the gift card balance page if any order could involve it: one
// that cost nothing, or one that was refunded. Goes back as far as the scan was asked to.
async function startBalance() {
  const scan = scanState;
  const { baseUrl, didWork } = scan;
  if (!didWork || !L.ORIGINS[baseUrl]?.balancePage) return finishScan();
  const { orders, balance } = await chrome.storage.local.get({ orders: {}, balance: {} });
  if (scanState !== scan) return;
  if (!Object.values(L.ordersForSite(orders, baseUrl)).some(o => L.isFreeOfCharge(o) || o.refundedAmount > 0)) return finishScan();
  const saved = balance[baseUrl] || { from: null, entries: [] };
  Object.assign(scanState, {
    phase: 'balance',
    extra: true,
    ledger: { saved, known: new Set(saved.entries.map(L.balanceKey)), read: [], pages: 0, want: `${scanState.requestedStart}-01` },
  });
  await chrome.storage.local.set({ scanStatus: { ...runningStatus(), balance: true } });
  if (scanState !== scan) return;
  await openExtraPage(`${baseUrl}/gc/balance`);
}

async function openExtraPage(url) {
  scanState.askedAt = Date.now();
  await chrome.tabs.update(scanState.tabId, { url });
  armPageTimer();
}

async function handleBalancePage({ found, entries, next }) {
  clearPageTimer();
  const { ledger, baseUrl } = scanState;
  scanState.pages++;
  scanState.startedAt = Date.now();
  if (!found) return finishBalance(false);
  ledger.pages++;
  ledger.read.push(...entries);
  ledger.met ||= entries.some(e => ledger.known.has(L.balanceKey(e)));
  const oldest = entries.at(-1)?.date;
  // Stop once this reaches back far enough and leaves no gap before what was saved.
  const covered = ledger.met && ledger.saved.from <= ledger.want;
  const reached = covered || (oldest && oldest < ledger.want && (ledger.met || !ledger.known.size));
  if (reached || !next || !entries.length || ledger.pages >= 40 || !next.startsWith(`${baseUrl}/gc/balance`)) {
    return finishBalance(true, covered || reached || !next);
  }
  return openExtraPage(next);
}

// complete: whether it was read all the way back, so the next scan can stop early.
async function finishBalance(ok, complete = false) {
  const scan = scanState;
  clearPageTimer();
  if (ok) {
    const { baseUrl, ledger } = scanState;
    const { orders, balance, returns } = await chrome.storage.local.get({ orders: {}, balance: {}, returns: {} });
    if (scanState !== scan) return;
    const entries = L.mergeBalance(ledger.saved.entries, ledger.read);
    const from = !complete ? ledger.saved.from : ledger.saved.from && ledger.saved.from < ledger.want ? ledger.saved.from : ledger.want;
    await chrome.storage.local.set({
      balance: { ...balance, [baseUrl]: { from: from || '9999-99-99', entries } },
      orders: L.applyReturns(L.applyBalance(orders, baseUrl, entries), baseUrl, returns[baseUrl]?.items),
    });
    if (scanState !== scan) return;
  } else {
    scanState.balanceFailed = true;
  }
  return finishScan();
}

// Ends the overall (possibly multi-year) scan: closes the tab and writes the final status.
async function finishScan() {
  const scan = scanState;
  const tabId = scan.tabId;
  // Clear tabId before removing the tab: chrome.tabs.remove() fires onRemoved
  // synchronously, and that listener nulls scanState if tabId still matches.
  scanState.tabId = null;
  if (tabId) { try { await chrome.tabs.remove(tabId); } catch (e) {} }
  if (scanState !== scan) return;
  const { cumScanned: scanned, cumMonthFound: monthFound, overallStartMonth, overallTargetMonth, didWork, cumUnread, skippedMonths, balanceFailed, returnsFailed } = scanState;
  const storageUpdate = { scanTabId: null };
  if (!didWork) {
    storageUpdate.scanStatus = { scanning: false, upToDate: true };
  } else {
    const finalStatus = {
      scanning: false, scanned, monthFound, targetMonth: overallTargetMonth, startMonth: overallStartMonth,
      ...scanStats(),
    };
    if (skippedMonths) finalStatus.info = `Skipped ${skippedMonths} older ${skippedMonths === 1 ? 'month' : 'months'} already read in full.`;
    if (balanceFailed) finalStatus.info = "Couldn't read your gift card balance page, so refunds to your balance may be missing from your spending.";
    if (returnsFailed) finalStatus.info = "Couldn't read Amazon's returns page, so this list may be missing some returns and amounts. Try again later.";
    if (cumUnread) finalStatus.info = `${cumUnread} ${cumUnread === 1 ? 'order' : 'orders'} couldn't be read, so your totals may be too low. Try again later.`;
    if (monthFound === 0) {
      const label = overallStartMonth === overallTargetMonth ? overallTargetMonth : `${overallStartMonth} to ${overallTargetMonth}`;
      finalStatus.info = `No orders found for ${label}.`;
    }
    storageUpdate.scanStatus = finalStatus;
  }
  const { baseUrl } = scanState;
  if (scan.recheck) storageUpdate.recheck = null; // done; a scan that was cut short tries again next time
  await chrome.storage.local.set(storageUpdate);
  if (scanState !== scan) return;
  scanState = null;
  await closeBoughtHolds(baseUrl);

  if (pendingScan) {
    const next = pendingScan;
    pendingScan = null;
    await beginScan(...next);
  }
}

// Stops reminders for held items that have since been ordered, on any device.
async function closeBoughtHolds(origin) {
  const { holds, orders } = await chrome.storage.local.get({ holds: [], orders: {} });
  const asins = L.heldAsinsOrdered(holds, orders, origin);
  if (asins.length) await chrome.storage.local.set({ holds: L.markBought(holds, origin, asins) });
}

// --- Item prices ---

// The order list has only totals, so the price of each item comes from the order's own
// page. It is opened when someone opens that order in the CartWatch window, one at a time,
// and what it said is saved. Kept apart from the orders, which a scan writes in full.
let orderPage = null;
let orderQueue = Promise.resolve();

function readItemPrices(origin, id) {
  if (!L.ORIGINS[origin] || !id) return Promise.resolve({ ok: false });
  const result = orderQueue.then(() => openOrderPage(origin, id));
  orderQueue = result.catch(() => {});
  return result;
}

async function openOrderPage(origin, id) {
  const tab = await chrome.tabs.create({ url: L.orderUrl(origin, id), active: false });
  let onUpdated, onRemoved, timer;
  const answer = await new Promise(resolve => {
    orderPage = { read: (tabId, items) => { if (tabId === tab.id) resolve({ items }); } };
    onUpdated = (tabId, change) => { if (tabId === tab.id && /\/(ap|gp\/sign-in)\//i.test(change.url || '')) resolve({ signIn: true }); };
    onRemoved = tabId => { if (tabId === tab.id) resolve({}); };
    timer = setTimeout(() => resolve({}), 25000);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
  });
  orderPage = null;
  clearTimeout(timer);
  chrome.tabs.onUpdated.removeListener(onUpdated);
  chrome.tabs.onRemoved.removeListener(onRemoved);
  await chrome.tabs.remove(tab.id).catch(() => {});
  const items = (answer.items || []).filter(i => i.price !== null);
  if (!items.length) return { ok: false, signIn: !!answer.signIn };
  const { itemPrices, orders } = await chrome.storage.local.get({ itemPrices: {}, orders: {} });
  // The data may have been cleared while the page was loading.
  if (!Object.values(orders).some(o => o.id === id)) return { ok: false };
  await chrome.storage.local.set({ itemPrices: { ...itemPrices, [L.monthKey(origin, id)]: items } });
  return { ok: true };
}

// --- Background refresh ---

// Keeps the on-page totals current without the user opening CartWatch: at most
// every 12 hours, and only after they have scanned this Amazon site themselves.
async function autoRefresh(origin) {
  const d = await chrome.storage.local.get({ settings: {}, lastScan: 0, lastAutoRefresh: 0, amazonOrigin: null, orders: {} });
  if (!L.settingsFor(origin, d.settings).autoRefresh) return;
  if (!d.lastScan || d.amazonOrigin !== origin) return;
  const age = 12 * 60 * 60 * 1000;
  if (Date.now() - Math.max(d.lastScan, d.lastAutoRefresh) < age) return;
  await chrome.storage.local.set({ lastAutoRefresh: Date.now() });
  await beginScan(origin, L.ymd(new Date()).slice(0, 7), L.refreshStartMonth(L.ordersForSite(d.orders, origin)), { quiet: true });
}

// --- Holds: reminders and price checks ---

chrome.alarms.get('holds', a => {
  if (!a) chrome.alarms.create('holds', { delayInMinutes: 1, periodInMinutes: 30 });
});
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'holds') checkHolds().catch(console.error); });
chrome.runtime.onStartup.addListener(() => { checkHolds().catch(console.error); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.holds) updateBadge(changes.holds.newValue || []);
});

// Notifications are optional: the API only exists once the user turns them on, and it
// can stay around, refusing every call, after they turn them off again.
const canNotify = async () => !!chrome.notifications && chrome.permissions.contains({ permissions: ['notifications'] });

function onNotificationClick(id) {
  chrome.notifications.clear(id);
  openWatchWindow('holds').catch(console.error);
}
function listenForNotificationClicks() {
  chrome.notifications?.onClicked.addListener(onNotificationClick);
}
listenForNotificationClicks();
chrome.permissions.onAdded.addListener(listenForNotificationClicks);

function updateBadge(holds) {
  const due = holds.filter(h => h.status === 'due').length;
  chrome.action.setBadgeBackgroundColor({ color: '#cc2200' });
  chrome.action.setBadgeText({ text: due ? String(due) : '' });
}

// Re-reads before writing so a change made during a price check is not lost.
async function patchHold(id, patch) {
  const { holds } = await chrome.storage.local.get({ holds: [] });
  await chrome.storage.local.set({ holds: holds.map(h => (h.id === id ? { ...h, ...patch } : h)) });
}

// Names saved from the cart by earlier versions could hold the same name twice.
async function tidyHoldNames() {
  const { holds } = await chrome.storage.local.get({ holds: [] });
  if (holds.some(h => h.title !== L.cleanTitle(h.title))) {
    await chrome.storage.local.set({ holds: holds.map(h => ({ ...h, title: L.cleanTitle(h.title) })) });
  }
}

async function checkHolds() {
  const { holds } = await chrome.storage.local.get({ holds: [] });
  updateBadge(holds);
  for (const h of holds.filter(h => h.status === 'waiting' && h.dueAt !== null && h.dueAt <= Date.now())) {
    await patchHold(h.id, { status: 'due' });
    const priceNow = await checkHoldPrice(h.id).catch(() => null);
    if (!await canNotify()) continue;
    let message = 'Open CartWatch to decide.';
    if (priceNow !== null && h.price !== null) {
      const now = L.fmtMoney(h.symbol, priceNow), diff = L.fmtMoney(h.symbol, priceNow - h.price);
      message = priceNow === h.price ? `Still ${now}.` : `Now ${now}, ${priceNow < h.price ? 'down' : 'up'} ${diff}.`;
    }
    chrome.notifications.create(h.id, {
      type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title: `Still want this? ${h.title.slice(0, 60)}`, message,
    });
  }
}

async function checkHoldPrice(id) {
  const { holds } = await chrome.storage.local.get({ holds: [] });
  const h = holds.find(x => x.id === id);
  if (!h || !L.ORIGINS[h.origin]) return null;
  let priceNow = null;
  try {
    const res = await fetch(h.url, { signal: AbortSignal.timeout(15000) });
    if (res.ok) priceNow = L.parsePriceFromHtml(await res.text());
  } catch (e) { /* offline or blocked: shown as "could not check" */ }
  await patchHold(id, { priceNow, checkedAt: Date.now() });
  return priceNow;
}

// 2.0 fixed how dates, refunds and some totals are read. Forget which months were
// finished; saved orders stay, and the next scan reads their months again (recheck)
// and corrects them in place.
// Orders saved before 2.0 also get the site they came from.
async function afterUpdate(previousVersion) {
  const [major, minor] = (previousVersion || '').split('.').map(Number);
  if (major !== 1 || minor >= 4) return;
  await chrome.storage.local.remove(['completedMonths', 'yearTotals']);
  const { orders, amazonOrigin } = await chrome.storage.local.get({ orders: {}, amazonOrigin: BASE_URL });
  const origin = amazonOrigin || BASE_URL;
  for (const o of Object.values(orders)) o.origin ||= origin;
  const oldest = Object.values(orders).map(o => o.date?.slice(0, 7)).filter(Boolean).sort()[0];
  await chrome.storage.local.set({ orders, ...(oldest && { recheck: { origin, from: oldest } }) });
}
chrome.runtime.onInstalled.addListener(({ reason, previousVersion }) => {
  if (reason === 'update') afterUpdate(previousVersion).catch(console.error);
  tidyHoldNames().then(checkHolds).catch(console.error);
});

// Last, and guarded, so a cosmetic problem can never stop the extension working.
try { markDevCopy(); } catch (e) { console.warn('[CartWatch] dev icon failed:', e); }
