var express = require('express');
var store = require('../lib/store');
var inventory = require('../lib/inventory');
const cart = require('../lib/cart');
const dates = require('../lib/dates');
var orders = require('../lib/orders');
var ledger = require('../lib/ledger');

const { mutation } = require('../lib/access');
var router = express.Router();

router.get('/orders', function (req, res) {
  var db = store.read();
  var filters = {
    status: req.query.status || 'all',
    search: req.query.search || '',
    from: req.query.from || '',
    to: req.query.to || ''
  };
  const from = dates.normalizeDateKey(filters.from);
  const to = dates.normalizeDateKey(filters.to);
  if ((filters.from && !from) || (filters.to && !to) || (from && to && from > to)) {
    return res.status(400).json({ error: 'Invalid date range' });
  }
  res.json(orders.list(db, filters));
});

router.get('/orders/:id', function (req, res) {
  var db = store.read();
  var o = orders.get(db, req.params.id);
  if (!o) return res.status(404).json({ error: 'Order not found' });
  res.json(o);
});

router.post('/orders', mutation, function (req, res) {
  const db = req.db;
  var body = req.body || {};
  const quote = cart.quote(db.products, body);
  if (quote.error) return res.status(quote.status || 400).json({ error: quote.error });
  const { items, totals, couponStatus } = quote;
  const paymentMode = body.paymentMode ?? 'cash';
  const status = body.status ?? 'completed';
  if (!['cash', 'upi', 'khata'].includes(paymentMode) || !['completed', 'pending'].includes(status) ||
      (body.customer != null && typeof body.customer !== 'string')) {
    return res.status(400).json({ error: 'Invalid customer, status or payment mode' });
  }
  let customerName = (body.customer || '').trim() || 'Walk-in';
  const customerId = body.customerId ?? null;
  if (customerId !== null) {
    const customer = Number.isSafeInteger(customerId) && ledger.findCustomer(db, customerId);
    if (!customer) return res.status(400).json({ error: 'Unknown customer' });
    customerName = customer.name;
  }

  if (paymentMode === 'khata') {
    if (!customerId) {
      return res.status(400).json({ error: 'Select a registered Khata customer account for credit billing' });
    }
    var khataRes = ledger.chargeOrderToKhata(db, customerId, totals.total);
    if (!khataRes.ok) {
      return res.status(409).json({ error: khataRes.error });
    }
  }

  inventory.reserve(db.products, items);

  var order = orders.add(db, {
    customer: customerName,
    customerId: customerId,
    paymentMode: paymentMode,
    status,
    pricing: { version: 1, ...totals },
    items: items,
    coupon: couponStatus.code,
    subtotal: totals.subtotal,
    discount: totals.discount,
    tax: totals.tax,
    total: totals.total
  });

  store.appendAudit(db, 'ORDER_CREATED', 'Order #' + order.id + ' (' + customerName + ') ₹' + order.total.toFixed(2));
  req.commit(201, order);
});

router.post('/orders/:id/cancel', mutation, function (req, res) {
  const db = req.db;
  var reason = (req.body && req.body.reason) ? req.body.reason : 'Cancelled from order desk';
  var result = orders.cancel(db, req.params.id, reason);

  if (!result.ok) {
    return res.status(400).json({ error: result.error });
  }

  store.appendAudit(db, 'ORDER_CANCELLED', 'Order #' + result.order.id + ' cancelled');
  req.commit(200, result.order);
});

router.post('/orders/:id/complete', mutation, function (req, res) {
  const db = req.db;
  const result = orders.complete(db, req.params.id);
  if (!result.ok) return res.status(409).json({ error: result.error });
  store.appendAudit(db, 'ORDER_COMPLETED', 'Order #' + result.order.id);
  req.commit(200, result.order);
});

module.exports = router;
