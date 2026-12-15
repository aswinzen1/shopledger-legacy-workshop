const inventory = require('./inventory');
const pricing = require('./pricing');
const coupons = require('./coupons');

exports.quote = function (products, body) {
  if (!Array.isArray(body.items) || !body.items.length) return { error: 'Pick at least one item' };
  const quantities = new Map();
  for (const item of body.items) {
    if (!item || !Number.isSafeInteger(item.id) || !Number.isSafeInteger(item.qty) || item.qty < 1) {
      return { error: 'Use a valid product ID and a positive whole quantity' };
    }
    quantities.set(item.id, (quantities.get(item.id) || 0) + item.qty);
  }
  const items = [];
  for (const [id, qty] of quantities) {
    const p = inventory.find(products, id);
    if (!p) return { error: 'Unknown product ID ' + id };
    items.push({ id, qty, name: p.name, sku: p.sku, price: p.price, hsn: p.hsn, gstRate: p.gstRate });
  }
  const stock = inventory.check(products, items);
  if (!stock.ok) return { error: stock.msg, status: 409 };
  if (body.coupon != null && typeof body.coupon !== 'string') return { error: 'Invalid coupon' };
  const couponStatus = coupons.validate(body.coupon, pricing.subtotal(items));
  if (!couponStatus.valid) return { error: couponStatus.error };
  return { items, couponStatus, totals: pricing.computeTotals(items, couponStatus.code) };
};
