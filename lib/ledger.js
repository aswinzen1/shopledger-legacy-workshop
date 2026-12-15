var dates = require('./dates');

function round2(n) {
  return Math.round((Number(n) + 1e-9) * 100) / 100;
}

function findCustomer(db, id) {
  if (!id || !db.customers) return null;
  for (var i = 0; i < db.customers.length; i++) {
    if (db.customers[i].id == id) return db.customers[i];
  }
  return null;
}

exports.findCustomer = findCustomer;

exports.listCustomers = function (db) {
  const receipts = new Map();
  for (const entry of db.settlements || []) {
    receipts.set(entry.customerId, (receipts.get(entry.customerId) || 0) + Number(entry.amount));
  }
  return (db.customers || []).map(function (c) {
    return {
      id: c.id,
      name: c.name,
      phone: c.phone,
      type: c.type || 'Retail',
      gstin: c.gstin || '',
      creditLimit: c.creditLimit ?? 5000,
      openingBalance: c.openingBalance || 0,
      totalBilled: c.totalBilled || 0,
      totalSettled: c.totalSettled || 0,
      receiptDifference: round2((c.totalSettled || 0) - (receipts.get(c.id) || 0)),
      balance: round2((c.openingBalance || 0) + (c.totalBilled || 0) - (c.totalSettled || 0))
    };
  });
};

// Called when an order is placed with paymentMode === 'khata'
exports.chargeOrderToKhata = function (db, customerId, orderTotal) {
  var c = findCustomer(db, customerId);
  if (!c) return { ok: false, error: 'Customer account not found for Khata billing' };

  if (!Number.isFinite(c.totalSettled ?? 0) || !Number.isFinite(c.totalBilled ?? 0)) {
    return { ok: false, error: 'Review existing account totals before billing' };
  }
  var currentBalance = round2((c.openingBalance || 0) + (c.totalBilled || 0) - (c.totalSettled || 0));
  var projected = round2(currentBalance + Number(orderTotal));

  const limit = c.creditLimit ?? 5000;
  if (projected > limit) {
    return {
      ok: false,
      error: 'Khata credit limit exceeded for ' + c.name + ' (Limit: ₹' + limit + ', Projected: ₹' + projected.toFixed(2) + ')'
    };
  }

  c.totalBilled = round2((c.totalBilled || 0) + Number(orderTotal));
  c.balance = round2((c.openingBalance || 0) + c.totalBilled - (c.totalSettled || 0));
  return { ok: true, customer: c };
};

exports.reverseOrderDebit = function (db, customerId, orderTotal) {
  var c = findCustomer(db, customerId);
  if (!c || !Number.isFinite(c.totalSettled ?? 0) || !Number.isFinite(c.totalBilled) || c.totalBilled < orderTotal) return false;
  c.totalBilled = round2(c.totalBilled - orderTotal);
  c.balance = round2((c.openingBalance || 0) + c.totalBilled - (c.totalSettled || 0));
  return true;
};

// Records a customer payment settling their outstanding Khata balance
exports.recordSettlement = function (db, customerId, amount, mode = 'upi', note = '') {
  var c = findCustomer(db, customerId);
  if (!c) return { ok: false, error: 'Customer not found' };

  const raw = String(amount);
  if (!['number', 'string'].includes(typeof amount) || !/^\d+(\.\d{1,2})?$/.test(raw) ||
      !['upi', 'cash', 'neft'].includes(mode) || typeof note !== 'string') {
    return { ok: false, error: 'Check payment amount, channel and note' };
  }
  const payment = Math.round(Number(raw) * 100);
  const settled = Math.round((c.totalSettled ?? 0) * 100);
  if (payment <= 0 || !Number.isSafeInteger(payment + settled) ||
      (c.totalSettled != null && !Number.isFinite(c.totalSettled))) {
    return { ok: false, error: 'Invalid payment or existing balance. Review account.' };
  }
  c.totalSettled = (settled + payment) / 100;
  c.balance = round2((c.openingBalance || 0) + (c.totalBilled || 0) - c.totalSettled);

  var entry = {
    id: db.nextSettlementId++,
    customerId: c.id,
    customerName: c.name,
    date: dates.today(),
    amount: payment / 100,
    mode: mode || 'upi',
    note: note || 'Khata settlement'
  };

  if (!db.settlements) db.settlements = [];
  db.settlements.unshift(entry);

  return {
    ok: true,
    settlement: entry,
    customer: c
  };
};
