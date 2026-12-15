var express = require('express');
const access = require('./lib/access');
var path = require('path');

var config = require('./config');
var store = require('./lib/store');
var orders = require('./lib/orders');
var invoice = require('./lib/invoice');

var productRoutes = require('./routes/products');
var orderRoutes = require('./routes/orders');
var customerRoutes = require('./routes/customers');
var reportRoutes = require('./routes/reports');

var app = express();
app.disable('x-powered-by');
app.set('query parser', 'simple');
app.use(access.authenticate);
app.use(express.json());
app.get('/api/session', (req, res) => res.json({ role: req.role }));
app.use(express.static(path.join(__dirname, 'public')));

app.use('/api', productRoutes);
app.use('/api', orderRoutes);
app.use('/api', customerRoutes);
app.use('/api', reportRoutes);

// Added Nov 2021 (Neha): Printable HTML invoice view for the accountant
app.get('/orders/:id/invoice', function (req, res) {
  var db = store.read();
  var o = orders.get(db, req.params.id);
  if (!o) return res.status(404).send('Order not found');
  res.send(invoice.render(o));
});

app.use(function (err, req, res, next) {
  if (res.headersSent) return next(err);
  const status = err.status || 500;
  if (status >= 500) console.error(err.message);
  res.status(status).json({ error: status === 409 ? err.message :
    status < 500 ? 'Invalid request' : 'Storage or server error. Check the server console.' });
});

if (require.main === module) {
  store.read();
  app.listen(config.port, '127.0.0.1', function () {
    console.log('ShopLedger listening on http://localhost:' + config.port);
  });
}

module.exports = app;
