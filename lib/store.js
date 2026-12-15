const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const directory = process.env.SHOPLEDGER_DATA || path.join(__dirname, '..', 'data');
let connection;
const revision = Symbol('revision');

// Keep the legacy document shape. Only the first open imports JSON.
// Each commit atomically replaces one revision, including audit and retry records.
function open() {
  if (connection) return connection;
  const db = new DatabaseSync(path.join(directory, 'shopledger.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout = 3000; CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, document TEXT NOT NULL)');
    if (!db.prepare('SELECT 1 FROM state').get()) {
      const legacy = path.join(directory, 'db.json');
      const source = fs.existsSync(legacy) ? legacy : path.join(__dirname, '../data/demo.json');
      const raw = fs.readFileSync(source, 'utf8');
      const document = JSON.parse(raw);
      validate(document);
      for (const order of document.orders) {
        if (!order.pricing) {
          const pricing = require('./pricing').computeTotals(order.items, '', order.discount);
          order.pricing = { version: 1, reconstructed: true, ...pricing };
        }
      }
      db.prepare('INSERT OR IGNORE INTO state VALUES (1, 1, ?)').run(JSON.stringify(document));
    }
    connection = db;
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

function validate(db) {
  for (const key of ['products', 'orders', 'customers', 'settlements', 'auditLog']) {
    if (!Array.isArray(db[key])) throw new Error('Invalid collection: ' + key);
  }
  for (const [key, records] of [['nextOrderId', db.orders], ['nextSettlementId', db.settlements]]) {
    if (!Number.isSafeInteger(db[key]) || records.some(r => r.id >= db[key])) throw new Error('Invalid counter: ' + key);
  }
}

exports.read = function () {
  const row = open().prepare('SELECT version, document FROM state WHERE id=1').get();
  const db = JSON.parse(row.document);
  db[revision] = row.version;
  return db;
};

exports.write = function (db) {
  validate(db);
  const result = open().prepare('UPDATE state SET document=?, version=version+1 WHERE id=1 AND version=?')
    .run(JSON.stringify(db), db[revision]);
  if (!result.changes) throw Object.assign(new Error('Data changed. Refresh and retry.'), { status: 409 });
  db[revision]++;
};

exports.appendAudit = function (db, action, details) {
  db.auditLog.unshift({ ts: new Date().toISOString(), action, details, operator: db.operator });
};

exports.close = function () {
  if (connection) connection.close();
  connection = undefined;
};
