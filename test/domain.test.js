const { test } = require('node:test');
const assert = require('node:assert/strict');
const demo = require('../data/demo.json');
const invoice = require('../lib/invoice');
const reports = require('../lib/reports');
const orders = require('../lib/orders');
const ledger = require('../lib/ledger');
const dates = require('../lib/dates');
const inventory = require('../lib/inventory');
const pricing = require('../lib/pricing');
const cart = require('../lib/cart');

for (const order of demo.orders) {
  test('invoice and checkout reconcile #' + order.id, () => {
    const calc = invoice.computeInvoiceFigures(order);
    const quote = pricing.computeTotals(order.items, order.coupon);
    for (const key of ['subtotal', 'discount', 'tax', 'total']) {
      assert.equal(calc[key], order[key]);
      assert.equal(quote[key], order[key]);
    }
    assert.match(invoice.render(order), /Legacy invoice/);
    assert.ok(invoice.render(order).includes('₹' + order.total.toFixed(2)));
  });
}

test('tax-only differences are visible in both reports and print view', () => {
  const order = { ...demo.orders[0], tax: 50 };
  const report = reports.getGstReconciliation({ orders: [order] });
  assert.equal(report.taxVariance, 16.9);
  assert.equal(report.mismatchCount, 1);
  assert.match(invoice.render(order), /tax difference ₹16.90/);
});

test('allocate every paisa and preserve explicitly zero GST', () => {
  const items = [1,2,3].map(id => ({ id, price: 100, qty: 1, gstRate: 0 }));
  const result = pricing.computeTotals(items, 'flat50');
  assert.equal(result.tax, 0);
  assert.equal(result.lines.reduce((sum, line) => sum + Math.round(line.discount * 100), 0), 5000);
  assert.equal(result.total, 250);
});

test('restoring a cancelled khata sale leaves reservations unchanged and reverses once', () => {
  const db = structuredClone(demo);
  const before = db.products[0].stock;
  assert.ok(orders.cancel(db, 1004).ok);
  assert.equal(db.products[4].stock, 11);
  assert.equal(db.products[4].reserved, 1);
  assert.equal(db.customers[4].totalBilled, 0);
  assert.equal(orders.cancel(db, 1004).ok, false);
  assert.equal(db.products[4].stock, 11);
  assert.equal(db.products[0].stock, before);
});

test('no partial reversal for missing products or accounts', () => {
  for (const key of ['customers', 'products']) {
    const db = structuredClone(demo);
    db[key] = [];
    const before = structuredClone(db);
    assert.equal(orders.cancel(db, 1001).ok, false);
    assert.deepEqual(db, before);
  }
});

test('settlement conversion, precision and account limits', () => {
  const db = structuredClone(demo);
  const c = db.customers[0];
  for (const amount of [null, 0, -1, 'bad', '1.001', Infinity, true, [], '1e4']) {
    assert.equal(ledger.recordSettlement(db, 1, amount).ok, false);
  }
  ledger.recordSettlement(db, 1, '500');
  assert.equal(c.totalSettled, 1700);
  assert.equal(c.balance, 732.01);
  ledger.recordSettlement(db, 1, '0.01');
  assert.equal(c.balance, 732);
  c.creditLimit = 0;
  assert.equal(ledger.listCustomers(db)[0].creditLimit, 0);
  assert.equal(ledger.chargeOrderToKhata(db, 1, 1).ok, false);
  delete c.creditLimit;
  assert.equal(ledger.chargeOrderToKhata(db, 1, 4268.01).ok, false);
  assert.equal(ledger.chargeOrderToKhata(db, 1, 4268).ok, true);
});

test('last sellable unit, duplicate lines and reorder level', () => {
  const items = [{ id: 11, qty: 1 }];
  const db = structuredClone(demo);
  assert.equal(cart.quote(db.products, { items: items.concat(items) }).status, 409);
  const quote = cart.quote(db.products, { items });
  inventory.reserve(db.products, quote.items);
  assert.equal(db.products[10].stock, 3);
  assert.equal(inventory.health(db.products[10]), 'out');
  assert.equal(inventory.health(db.products[4]), 'low');
});

test('date boundaries, invalid dates and tie breaking', () => {
  const list = orders.list(demo, { from: '2021-12-28', to: '2022-01-14' });
  assert.deepEqual(list.map(o => o.id), [1003, 1002, 1001]);
  assert.equal(orders.list(demo)[0].id, 1008);
  assert.equal(dates.normalizeDateKey('31/02/2024'), '');
  assert.equal(dates.getFiscalYear('bad date'), null);
  assert.equal(dates.getFiscalYear('01/04/2025'), 'FY25-26');
  assert.equal(dates.getFiscalYear('31/03/2025'), 'FY24-25');
  const tied = [1, 2].map(id => ({ id, date: '01/04/2025' }));
  assert.equal(orders.list({ orders: tied })[0].id, 2);
});

test('flag unmatched imported receipts without changing balances', () => {
  const customers = ledger.listCustomers(demo);
  assert.equal(customers[0].receiptDifference, 0);
  assert.equal(customers[1].receiptDifference, 200);
  assert.equal(customers[1].balance, 120);
});

test('pending order becomes completed exactly once without new charges', () => {
  const db = structuredClone(demo);
  const summary = reports.getDashboardSummary(db);
  assert.equal(summary.grossRevenue, 7171.72);
  assert.equal(summary.pendingRevenue, 1407);
  assert.equal(summary.reconciliationMismatchCount, 0);
  assert.ok(orders.complete(db, 1007).ok);
  assert.equal(orders.complete(db, 1007).ok, false);
  assert.deepEqual(db.products, demo.products);
  assert.deepEqual(db.customers, demo.customers);
  assert.equal(reports.getDashboardSummary(db).grossRevenue, 8578.72);
});
