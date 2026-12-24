// Made-up orders and holds for the store images. This repo is public: never use real ones.
const TODAY = '2026-12-18';
const AMAZON = 'https://www.amazon.com';
const PEOPLE = ['Pat Doe', 'Sam Doe', 'Alex Doe'];
const BUDGET = 600;

const orders = {};
function add(date, amount, names, extra = {}) {
  const productNames = [].concat(names);
  const id = `000-0000000-${String(Object.keys(orders).length + 1).padStart(7, '0')}`;
  orders[id] = {
    id, date, amount, productNames, productName: productNames[0], asins: [],
    shipTo: PEOPLE[Object.keys(orders).length % 3], refundedAmount: 0, origin: AMAZON, ...extra,
  };
}

// This month adds up to $412.35.
add('2026-12-17', 32.86, 'Acme Dog Food, 24 lb');
add('2026-12-17', 18.49, 'Acme Snowflake Mittens');
add('2026-12-15', 129.0, 'Acme Desk Chair');
add('2026-12-13', 27.08, ['Acme Body Wash, 32 oz', 'Acme Bar Soap', 'Acme Hand Cream']);
add('2026-12-11', 64.95, 'Acme Building Bricks, 900 Pieces');
add('2026-12-09', 42.5, 'Acme Yoga Mat', { returnStarted: true });
add('2026-12-08', 38.0, 'Acme Desk Lamp', { refundedAmount: 38.0, refundComplete: true });
add('2026-12-05', 59.99, 'Acme Rain Jacket', { returnStarted: true });
add('2026-12-03', 21.49, 'Acme Paperback Novel');
add('2026-12-02', 15.99, 'Acme Phone Stand');

// Bought again and again, for the Prices tab.
const repeat = (name, asin, list, extra) => list.forEach(([date, amount]) => add(date, amount, name, { asins: [asin], ...extra }));
repeat('Acme Coffee Beans, Dark Roast, 2 lb', 'B0ACMECOF1', [
  ['2026-01-14', 16.5], ['2026-03-12', 16.99], ['2026-05-15', 18.25], ['2026-07-13', 18.99], ['2026-09-12', 21.49], ['2026-11-12', 23.99],
], { subscribeSave: true });
repeat('Acme Paper Towels, 12 Rolls', 'B0ACMETOW1', [
  ['2026-02-06', 19.98], ['2026-05-08', 21.49], ['2026-08-07', 21.49], ['2026-11-06', 24.99],
]);
repeat('Acme Dental Chews for Dogs, 40 Count', 'B0ACMECHW1', [
  ['2026-04-10', 14.68], ['2026-07-10', 15.4], ['2026-10-09', 17.96],
]);
repeat('Acme Laundry Detergent, 64 Loads', 'B0ACMEDET1', [
  ['2026-03-20', 12.97], ['2026-10-16', 11.94],
]);

add('2026-11-21', 54.99, 'Acme Running Shoes', { refundedAmount: 54.99, refundComplete: true });
add('2026-11-09', 24.0, 'Acme Throw Pillow', { refundedAmount: 24.0, refundComplete: true });

// Fills earlier months up to these totals.
Object.entries({
  '2026-11': [31, 742.18], '2026-10': [24, 538.4], '2026-09': [22, 486.75], '2026-08': [27, 655.2], '2026-07': [29, 811.36], '2026-06': [21, 497.6],
  '2026-05': [23, 560.1], '2026-04': [20, 471.3], '2026-03': [22, 590.0], '2026-02': [19, 433.9], '2026-01': [18, 402.25], '2025-12': [33, 890.5],
}).forEach(([month, [count, total]]) => {
  const sofar = Object.values(orders).filter(o => o.date.startsWith(month));
  const left = Math.round((total - sofar.reduce((sum, o) => sum + o.amount - o.refundedAmount, 0)) * 100);
  const n = count - sofar.length;
  for (let i = 0; i < n; i++) {
    const cents = Math.floor(left / n) + (i < left % n ? 1 : 0);
    add(`${month}-${String(1 + (i % 28)).padStart(2, '0')}`, cents / 100, `Acme Item ${month} ${i + 1}`);
  }
});

const at = (date, time = '10:00') => new Date(`${date}T${time}:00`).getTime();
const hold = h => ({
  symbol: '$', origin: AMAZON, url: `${AMAZON}/dp/${h.asin}`, addedAt: at('2026-12-04'), status: 'waiting', priceNow: null, checkedAt: null, ...h,
});
const holds = [
  hold({ id: 'a', asin: 'B0ACMEBLN1', title: 'Acme Countertop Blender, 64 oz', price: 89.99, status: 'due', dueAt: at('2026-12-18', '08:00'), priceNow: 74.99, checkedAt: at('2026-12-18', '08:00') }),
  hold({ id: 'b', asin: 'B0ACMEWAT1', title: 'Acme Fitness Watch, Black', price: 159.0, dueAt: at('2026-12-25') }),
  hold({ id: 'c', asin: 'B0ACMESPK1', title: 'Acme Bluetooth Speaker', price: 118.5, status: 'skipped', dueAt: at('2026-12-01') }),
  hold({ id: 'd', asin: 'B0ACMEDRN1', title: 'Acme Camera Drone', price: 219.0, status: 'skipped', dueAt: at('2026-12-01') }),
];

const completedMonths = {};
for (const o of Object.values(orders)) completedMonths[`${AMAZON}|${o.date.slice(0, 7)}`] = { at: at(TODAY), total: 9 };

module.exports = { TODAY, storage: { orders, holds, budget: BUDGET, completedMonths, lastScan: at(TODAY, '09:41'), amazonOrigin: AMAZON } };
