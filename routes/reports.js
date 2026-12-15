var express = require('express');
var config = require('../config');
var store = require('../lib/store');
var reports = require('../lib/reports');
const cart = require('../lib/cart');

var router = express.Router();

router.get('/reports/dashboard', function (req, res) {
  var db = store.read();
  res.json({
    shop: config.shop,
    summary: reports.getDashboardSummary(db),
    recentAudit: req.query.history === 'all' ? db.auditLog : db.auditLog.slice(0, 12)
  });
});

router.get('/reports/gst-reconciliation', function (req, res) {
  var db = store.read();
  res.json(reports.getGstReconciliation(db));
});

// Cart live preview calculation for the POS drawer
router.post('/pricing/preview', function (req, res) {
  var db = store.read();
  var body = req.body || {};
  const quote = cart.quote(db.products, body);
  if (quote.error) return res.status(quote.status || 400).json({ error: quote.error });
  res.json({ totals: quote.totals, couponStatus: quote.couponStatus });
});

router.get('/admin/export', function (req, res) {
  if (req.role !== 'manager') return res.sendStatus(403);
  const { requests, ...data } = store.read();
  res.json(data);
});

module.exports = router;
