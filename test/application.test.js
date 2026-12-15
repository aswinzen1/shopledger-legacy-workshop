const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { JSDOM } = require('jsdom');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'shopledger-qa-'));
process.env.SHOPLEDGER_DATA = directory;
const password = crypto.randomUUID();
for (const role of ['MANAGER', 'CASHIER', 'ACCOUNTANT']) process.env['SHOPLEDGER_' + role] = password;
const app = require('../server');
const store = require('../lib/store');
const invoice = require('../lib/invoice');
const config = require('../config');
const seed = JSON.stringify(require('../data/demo.json'));
const legacy = path.join(directory, 'db.json');
let server, url;

before(async () => {
  fs.writeFileSync(legacy, seed);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
});

function auth(role) {
  return 'Basic ' + Buffer.from(role + ':' + password).toString('base64');
}

async function call(route, expected, body, role = 'manager', key = crypto.randomUUID()) {
  const headers = {};
  if (role) headers.Authorization = auth(role);
  if (key) headers['Idempotency-Key'] = key;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(url + route, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.text();
  assert.equal(res.status, expected, route + ' ' + data.slice(0, 120));
  return res.headers.get('content-type').includes('json') ? JSON.parse(data) : data;
}

test('local sign-in, manager export and read-only accountant', async () => {
  await call('/', 401, null, null);
  await call('/api/orders', 401, null, 'unknown');
  await call('/api/admin/export', 403, null, 'cashier');
  await call('/api/orders/1001/cancel', 403, {}, 'cashier');
  await call('/api/customers/1/settle', 403, { amount: 2 }, 'accountant');
  await call('/api/orders', 400, {}, 'manager', null);
  assert.equal((await call('/api/admin/export', 200)).orders.length, 8);
  assert.match(await call('/orders/1001/invoice', 200, null, 'accountant'), /₹676.90/);
});

test('preview and checkout reject invalid quantities and coupon codes', async () => {
  for (const route of ['/api/pricing/preview', '/api/orders']) {
    for (const qty of [0, -1, 'x', 1.2, null]) await call(route, 400, { items: [{ id: 1, qty }] });
    await call(route, 400, { items: [{ id: 1, qty: 2 }], coupon: 'DIWALI20' });
    await call(route, 409, { items: [{ id: 6, qty: 1 }, { id: 6, qty: 1 }] });
  }
  for (const bad of [{ status: 'cancelled' }, { paymentMode: 'other' }, { customerId: 999 }]) {
    await call('/api/orders', 400, { ...bad, items: [{ id: 1, qty: 1 }] });
  }
  await call('/api/orders?from=2025-03-01&to=2025-01-01', 400);
  await call('/api/orders?from=2025-02-30', 400);
  assert.equal(store.read().orders.length, 8);
});

test('failed credit check changes no balances or stock', async () => {
  const before = store.read();
  await call('/api/orders', 409, { paymentMode: 'khata', customerId: 1, items: [{ id: 1, qty: 10 }] });
  assert.deepEqual(store.read(), before);
});

test('preview, checkout, retry, dispatch and cancellation', async () => {
  const draft = { items: [{ id: 5, qty: 1 }, { id: 5, qty: 1 }], coupon: 'save10',
    customerId: 1, paymentMode: 'khata', status: 'pending' };
  const before = store.read();
  const preview = await call('/api/pricing/preview', 200, draft);
  const saved = await call('/api/orders', 201, draft, 'cashier', 'sale-0001');
  assert.equal(saved.total, preview.totals.total);
  assert.equal(saved.total, 2194.50);
  assert.equal(saved.items.length, 1);
  assert.deepEqual(await call('/api/orders', 201, draft, 'cashier', 'sale-0001'), saved);
  await call('/api/orders', 409, { ...draft, coupon: '' }, 'cashier', 'sale-0001');
  const route = '/api/orders/' + saved.id;
  await call(route + '/complete', 200, {}, 'cashier');
  await call(route + '/complete', 409, {});
  assert.equal(store.read().products[4].stock, before.products[4].stock - 2);
  await call(route + '/cancel', 200, {});
  await call(route + '/cancel', 400, {});
  const db = store.read();
  assert.deepEqual(db.products, before.products);
  assert.deepEqual(db.customers, before.customers);
  assert.equal(db.auditLog[0].operator, 'manager');
  assert.equal(db.orders.length, before.orders.length + 1);
});

test('duplicate repayment posts once and rejected input leaves it unchanged', async () => {
  const route = '/api/customers/1/settle';
  const payment = { amount: '500', mode: 'upi' };
  const result = await call(route, 201, payment, 'cashier', 'payment-0001');
  assert.equal(result.customer.totalSettled, 1700);
  await call(route, 201, payment, 'cashier', 'payment-0001');
  await call(route, 400, { amount: 'NaN' });
  assert.equal(store.read().customers[0].balance, 732.01);
});

test('SQLite persists snapshots, rejects stale writes and preserves input JSON', () => {
  const first = store.read();
  const stale = store.read();
  store.write(first);
  assert.throws(() => store.write(stale), /Refresh and retry/);
  store.close();
  const saved = store.read();
  assert.deepEqual(saved, first);
  assert.equal(fs.readFileSync(legacy, 'utf8'), seed);
  const rate = config.tax.hsnSlabs['1508'];
  const discount = config.coupons.SAVE10.value;
  try {
    config.tax.hsnSlabs['1508'] = 80;
    config.coupons.SAVE10.value = 1;
    for (const order of saved.orders) assert.equal(invoice.computeInvoiceFigures(order).total, order.total);
  } finally {
    config.tax.hsnSlabs['1508'] = rate;
    config.coupons.SAVE10.value = discount;
  }
});

test('DOM checkout, stale previews, escaped labels, reset and cancellation', async t => {
  const dom = new JSDOM(await call('/', 200), { url, runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const w = dom.window;
  w.AbortSignal = AbortSignal; // Node fetch needs a signal from the same realm.
  const el = id => w.document.getElementById(id);
  const pending = new Set();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let slow = true;
  w.fetch = (route, options) => {
    const request = fetch(url + route, { ...options, headers: { ...options.headers, Authorization: auth('manager') } });
    pending.add(request);
    request.finally(() => pending.delete(request));
    if (route.endsWith('/preview') && slow) {
      slow = false;
      return gate.then(() => request);
    }
    return request;
  };
  async function until(condition) {
    for (let i = 0; i < 200; i++) {
      if (condition()) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail('Timed out waiting for ' + condition + ' ' + el('request-error').textContent);
  }
  w.eval(await call('/js/app.js', 200));
  await until(() => el('qty-1') && el('promo-chips').children.length && el('customer-select').options.length > 1);
  w.stepQty(1, 1);
  w.stepQty(1, 1);
  await until(() => el('preview-total').textContent === '₹1344.00');
  release();
  await until(() => !pending.size);
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(el('preview-total').textContent, '₹1344.00');
  el('customer').value = 'A <b>shop</b>';
  el('coupon').value = 'SAVE10';
  el('order-status').value = 'pending';
  el('payment-mode').value = 'upi';
  el('place').click();
  assert.equal(el('place').disabled, true);
  await until(() => el('msg').textContent.includes('placed!'));
  assert.equal(el('coupon').value, '');
  assert.equal(el('customer').value, '');
  assert.equal(el('order-status').value, 'completed');
  assert.equal(el('payment-mode').value, 'cash');
  el('tab-orders').click();
  await until(() => el('orders').textContent.includes('A <b>shop</b>'));
  assert.equal(el('orders').querySelector('b'), null);
  const id = store.read().orders.at(-1).id;
  w.changeOrder(id, false, el('orders').querySelector('button'));
  await until(() => el('orders-action-msg').textContent.includes('restored'));
  await until(() => !pending.size);
  assert.equal(store.read().orders.at(-1).status, 'cancelled');
});
