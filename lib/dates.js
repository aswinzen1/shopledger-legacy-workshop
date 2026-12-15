// Date utilities for ShopLedger (Indian DD/MM/YYYY format)

function pad2(n) {
  return ('0' + n).slice(-2);
}

exports.today = function () {
  var d = new Date();
  return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear();
};

// Compare validated ISO dates. Keep display dates in DD/MM/YYYY.
exports.normalizeDateKey = function (value) {
  if (typeof value !== 'string') return '';
  const key = value.trim().replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, '$3-$2-$1');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return '';
  const d = new Date(key);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === key ? key : '';
};

exports.getFiscalYear = function (value) {
  const key = exports.normalizeDateKey(value);
  if (!key) return null;
  const [year, month] = key.split('-').map(Number);
  const start = month >= 4 ? year : year - 1;
  return 'FY' + pad2(start) + '-' + pad2(start + 1);
};
