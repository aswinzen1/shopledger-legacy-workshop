var express = require('express');
var store = require('../lib/store');
var ledger = require('../lib/ledger');

const { mutation } = require('../lib/access');
var router = express.Router();

router.get('/customers', function (req, res) {
  var db = store.read();
  res.json({
    customers: ledger.listCustomers(db),
    settlements: req.query.history === 'all' ? db.settlements : db.settlements.slice(0, 25)
  });
});

router.post('/customers/:id/settle', mutation, function (req, res) {
  const db = req.db;
  var body = req.body || {};

  var result = ledger.recordSettlement(
    db,
    req.params.id,
    body.amount,
    body.mode || 'upi',
    body.note || ''
  );

  if (!result.ok) {
    return res.status(400).json({ error: result.error });
  }

  store.appendAudit(
    db,
    'KHATA_SETTLEMENT',
    result.customer.name + ' settled ₹' + body.amount + ' via ' + (body.mode || 'upi').toUpperCase()
  );
  req.commit(201, result);
});

module.exports = router;
