# Chrome Web Store listing draft for 2.0

Nothing here is live. The title and short description come from `name` and `description` in `manifest.json`, which still hold the old text.

## Title (75 characters max)

CartWatch: Stop Impulse Buying on Amazon, Budget & Spending Tracker

## Short description (132 characters max)

Pause before you buy on Amazon. See your monthly budget as you shop, add items to Buy later, and track returns and price increases.

## Full description

Spending more on Amazon than you meant to? CartWatch shows what's left in your monthly budget while you shop, and gives you a moment to think before you buy.

STOP IMPULSE BUYS
• See your budget on every Amazon page
• When a larger purchase brings you close to your budget, or over it, Buy Now, Add to delivery and Proceed to checkout pause first and show what it does to your month
• Not sure? Add the item to Buy later, with a reminder in 2 days, 1 week, 2 weeks or 1 month, or none
• On that date, CartWatch asks if you still want it and checks whether the price changed
• See how much money you kept by not buying

COMPARE BEFORE YOU CHOOSE
• Click Compare on the products you like in Amazon's search results
• See price, review score, number of reviews, share of 1 and 2 star reviews, seller and features side by side, and sort by any of them

KNOW WHERE YOUR MONEY GOES
• Monthly spending against your budget, after refunds
• Trends for the last 3, 6 or 12 months
• Filter by recipient or payment method

CATCH THINGS THAT COST YOU
• Returns still waiting for a refund
• Items you buy repeatedly, including Subscribe & Save, with a small graph of what you paid each time

EXPORT YOUR ORDERS
• Download a CSV or copy straight into a spreadsheet, for your budget or your records

PRIVATE
• Your orders, budget, Buy later and Compare items stay in your browser
• No account, no ads, no tracking

GOOD TO KNOW
• Works in Chrome on a computer. It can't pause purchases in the Amazon phone app, but those orders still count toward your budget.
• Money counts when it leaves your bank or card. Balance reloads count when you buy them; purchases paid with your balance, a gift card or points count as $0.
• You're always in control: choose how close to your budget the pause starts, change the minimum amount, or turn the pause off in Settings.
• Supports amazon.com, amazon.co.uk, amazon.ca, amazon.com.au and amazon.in, in English.

CartWatch is an independent project and is not affiliated with Amazon.

## Permission explanations (Privacy tab)

- **alarms** (new): checks twice an hour whether an item in Buy later has reached the date the user picked.
- **notifications** (new, optional): shows a notification for Buy later reminders. Only requested if the user turns on "Show a notification for Buy later reminders" in Settings.
- **Amazon site access** (same sites as before, now used on more pages): shows the budget strip, pauses purchase buttons, reads order history and gift card balance activity (when the user asks, and by itself at most twice a day unless turned off in Settings), reads the Your Returns page (only when the user clicks "Update returns"), reads one order's page for its item prices (only when the user opens an order with several items), checks the price of items in Buy later, and adds a Compare button to search results and reads the pages of products the user adds to Compare.

## Before publishing

1. Try the branch on real Amazon pages (see README).
2. Merge to `main` first, so the updated privacy policy is live.
3. Take new screenshots and update the promo images. The current ones show the old navy look, without the strip, pause or Buy later. Use made-up orders, not real ones.
4. Zip without `tests/`, `tools/`, `docs/` and `.claude/`.
