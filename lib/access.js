const { randomBytes, timingSafeEqual, createHash } = require('node:crypto');
const store = require('./store');

const users = new Map();
for (const role of ['manager', 'cashier', 'accountant']) {
  const password = process.env['SHOPLEDGER_' + role.toUpperCase()];
  if (password) users.set(role, password);
}
if (!users.size) {
  const password = randomBytes(18).toString('base64url');
  users.set('manager', password);
  if (process.stdout.isTTY) {
    console.log('Local session only. User: manager  Password: ' + password);
  } else if (require.main?.filename === require.resolve('../server')) {
    throw new Error('Set SHOPLEDGER_MANAGER for non-interactive startup');
  }
}

function hash(value) {
  return createHash('sha256').update(value).digest();
}

exports.authenticate = function (req, res, next) {
  res.set('Cache-Control', 'no-store');
  res.set('X-Frame-Options', 'DENY');
  const credentials = /^Basic (.+)$/i.exec(req.get('Authorization') || '');
  const pair = credentials ? Buffer.from(credentials[1], 'base64').toString() : '';
  const role = pair.split(':', 1)[0];
  if (!users.has(role) || !timingSafeEqual(hash(pair), hash(role + ':' + users.get(role)))) {
    res.set('WWW-Authenticate', 'Basic realm="ShopLedger"');
    return res.status(401).json({ error: 'Sign in to ShopLedger' });
  }
  req.role = role;
  if (req.method === 'POST') {
    if (!req.is('application/json')) return res.status(415).json({ error: 'JSON required' });
    if (req.get('Origin') && req.get('Origin') !== req.protocol + '://' + req.get('host')) {
      return res.sendStatus(403);
    }
    if (req.path !== '/api/pricing/preview' && role !== 'manager' &&
        (role === 'accountant' || /\/cancel\/?$/i.test(req.path))) {
      return res.status(403).json({ error: 'Manager authorization required' });
    }
  }
  next();
};

// Persist the response together with the mutation. A retry never posts twice.
exports.mutation = function (req, res, next) {
  const db = store.read();
  Object.defineProperty(db, 'operator', { value: req.role });
  req.db = db;
  const key = req.get('Idempotency-Key');
  if (!key || !/^[a-zA-Z0-9_-]{8,100}$/.test(key)) {
    return res.status(400).json({ error: 'Invalid transaction identifier' });
  }
  const id = req.role + ':' + key;
  const fingerprint = hash(JSON.stringify([req.originalUrl, req.body])).toString('hex');
  db.requests ??= {};
  if (db.requests[id]) {
    const saved = db.requests[id];
    if (saved.fingerprint !== fingerprint) return res.status(409).json({ error: 'Transaction identifier already used' });
    return res.status(saved.status).json(saved.result);
  }
  req.commit = function (status, result) {
    db.requests[id] = { fingerprint, status, result };
    store.write(db);
    res.status(status).json(result);
  };
  next();
};
