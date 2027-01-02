# Browser tests

These load the extension into Chromium against mock versions of Amazon that run on this
computer. They never contact the real site: every launch must keep both the
`--host-resolver-rules` and `--no-proxy-server` arguments, or requests can leak out.

```
cd tests/e2e
npm install
npm run setup     # once, downloads Chromium
npm test          # everything, about ten minutes
node scanning.js  # or one at a time
```

`openssl` has to be on the PATH (Git for Windows includes it). Screenshots go to
`cartwatch-e2e` in the system's temp folder.

- `basics.js` - scan, strip, pause, holds, export, settings
- `behavior.js` - failures and edge cases found in code review
- `scanning.js` - slow, missing and unreadable orders, sign-in, bot check, skipped months
- `countries.js` - all five Amazon sites, gift card balance, Amazon not in English
- `amazon-pages.js` - screenshots of the strip and dialogs in every state
- `screens.js` - screenshots of every tab and window in every state
- `check.js` - the "Check Amazon pages" report: good pages, changed pages, sign-in, nothing private in it
- `check-button.js` - the "Check a buy button" report: panel, frame, closed-off part, stopped clicks, nothing private in it
- `strip.js` - dragging the strip
- `returns.js` - "Update returns": Amazon's Your Returns page, refunds to the card or the balance, and the page missing
- `search.js` - search by name on each tab, and showing the Prices items left out
- `compare.js` - Compare buttons on search results, the Compare tab, and Amazon not giving a product page
- `item-prices.js` - looking up each item's price when an order is opened, and when Amazon doesn't show them
- `people.js` - the people menus on Returns and Prices list only those with something there
- `months.js` - months not scanned yet, what the Update button says, Trends rows, gift cards in Prices
- `welcome.js` - the budget offered when the window opens without one
- `small-purchases.js` - what pauses and what doesn't
- `progress-export.js` - scan progress and the save window
- `updates.js` - pages left open during an update, cancelled items, clearing data, older months after 1.3.3
- `holds.js` - removing a hold, the notification switch, review link
- `buy-now-panels.js` - Buy Now and Add to delivery buttons outside the product page, such as the side panel on Buy Again

The mock pages copy Amazon's layout as it was in December 2026. Passing here does not
prove the real site still looks the same. Use made-up orders only; this repo is public.
