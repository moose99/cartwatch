# CartWatch - Amazon Budget Tracker

Chrome MV3 extension that tracks Amazon spending against a monthly budget and pauses impulse purchases.

**[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/limngcimckbjlplebehebajacgepcaca)**

## Files

- `manifest.json` - MV3 manifest
- `lib.js` - Shared logic with no page or extension dependencies (dates, money, returns, holds, export)
- `background.js` - Service worker; drives the scan via a background browser tab, plus hold reminders and price checks
- `page.js` - Injected into Amazon pages; budget strip and the pause at Buy Now, Add to delivery and checkout when a purchase gets close to the budget
- `compare-buttons.js` - Injected into Amazon pages; the Compare button on each search result
- `product.js` - Reads a product from a search result or a product page, for Compare
- `compare-view.js` - The Compare tab; reads the product pages of the items in it, one at a time
- `content.js` - Injected into order-list pages; scrapes order cards and sends data to background
- `balance.js` - Injected into the gift card balance page; reads which orders and refunds used the balance
- `order.js` - Injected into an order's own page; reads the price of each item when that order is opened in the window
- `returns.js` - Injected into the Your Returns page; reads each refund's amount and where it went
- `popup.js` / `popup.html` / `popup.css` - UI: budget progress bar, order list, recipient and payment filters, trends
- `check.js` / `check-window.js` - "Check Amazon pages" in the More menu of a local copy: opens real Amazon pages and reports whether CartWatch can still read them
- `check-button.js` - "Check a buy button" in the same menu: describes the button under the mouse and whether it would pause
- `ui.js` - Icons, category tiles, budget bars and dropdown menus for the window
- `views.js` - Buy later (called holds in the code), Returns and Prices tabs, plus the Export and Settings windows
- `tools/capture-layout.js` - Console script that saves an Amazon page's layout with personal text blanked out
- `gen-icons.js` - One-off icon generation utility
- `icons/` - PNG/SVG icons at 16/48/128px

## Architecture

CartWatch navigates Amazon order history pages using a content script which reads each page and sends order data back to the service worker to collect orders. After the orders it reads the gift card balance page, so a refund paid to the balance isn't treated as money back. Amazon doesn't say which order such a refund belongs to, so it is matched by amount and date (`matchBalance` in `lib.js`). "Update returns" also reads Amazon's Your Returns page, which says how much each item's refund was and where it went; what it says is added to the orders (`applyReturns`) and wins over the match by amount. Everything is stored locally in `chrome.storage.local`. The only network request CartWatch makes itself is to an Amazon product page, to check the price of an item on hold. No sensitive payment details are read, only Amazon's descriptive names (e.g. "Visa ending in 1234").

See privacy policy for details:
https://moose99.github.io/cartwatch/privacy-policy.html

See the source for implementation details.

## Look and feel

The window's colors are the variables at the top of `popup.css`. The strip and dialogs on Amazon have their own copy at the top of `CSS` in `page.js`. Fonts are bundled in `fonts/` under the SIL Open Font License.

## Trying a local copy

1. Open `chrome://extensions` and turn on Developer mode.
2. Turn off the Web Store version so the two don't both run.
3. Click "Load unpacked" and pick this folder. A local copy starts with empty data.

A local copy has a purple icon and says "CartWatch <version> Dev" when you hover over it. This is automatic and never appears in the Web Store version.

## Checking real Amazon pages

In a local copy, open the More menu (the three dots) and click "Check Amazon pages". It opens your orders, gift card balance, returns, a product you bought, a search for headphones and your cart, one background tab at a time, and closes each one. It only reads: it never clicks anything on Amazon and never changes your data. The report has counts and page names only, with no names, products, prices or order numbers, so it is safe to share.

"Check a buy button" is for a Buy now or Add to delivery button that may not pause. Click Start, then rest the mouse on the button without clicking. The report says how Amazon built the button and what CartWatch would do, with product codes and numbers blanked out.

The Web Store version contains the files but never shows the menu items.

## Tests

`node --test tests/lib.test.js` checks the shared logic in a second or two.

`tests/e2e` runs the whole extension in a browser against mock Amazon pages. See the README there.
