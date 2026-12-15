# ShopLedger

A local retail billing, inventory and customer credit register. Requires Node 24.15+ on the 24.x line or Node 26+.

## Start and test

Run npm ci, then npm test and npm start in this directory. Open http://localhost:3000.
The server binds to IPv4 loopback. PORT overrides 3000. The tests use an isolated temporary directory,
a disposable HTTP listener and jsdom. They do not open your shop database.

For an interactive local session with no configured accounts, the terminal displays a random
manager password valid for that process. Enter manager and that password at the browser prompt.
For a service, set one or more environment variables through your secret manager before starting.

| Username | Password variable | Permissions |
| --- | --- | --- |
| manager | SHOPLEDGER_MANAGER | All operations, including cancellation and export |
| cashier | SHOPLEDGER_CASHIER | Browse, order, dispatch and record payments |
| accountant | SHOPLEDGER_ACCOUNTANT | Read records, print invoices and preview totals |

Only configured roles are available when any password is set. These are shared role accounts.
Audit entries identify a role, not an individual. Use private browsing to end a cached Basic Auth session.
Keep the service on loopback. Do not expose Basic Auth over unencrypted networks.
The old export key is retired. Rotate it anywhere else it was reused.

## Upgrading and backups

Stop older servers and back up data/db.json before upgrading an existing checkout.
The legacy JSON is no longer tracked. A Git update can remove an unmodified tracked copy.
Place the backed-up file in data/db.json **before the first start** for an existing shop.
Otherwise the first start uses data/demo.json, a sanitized example.
SHOPLEDGER_DATA can point to a separate existing directory containing db.json.

The first database open creates shopledger.sqlite in the data directory and imports once.
It snapshots reconstructed line pricing with the recorded discounts and current HSN mapping,
leaves the recorded totals unchanged and flags differences for review. Never treat a reconstructed
invoice as evidence of the original tax rules. The JSON input is never overwritten or reimported.
Stop the app before copying the SQLite database for backup or restoring a verified backup.
Do not run the older JSON writer alongside this release. Old Git history can still contain customer data.

SQLite stores the complete JSON document and a revision counter in one row. Each update commits
stock, order, ledger, audit and retry records together. A stale writer gets HTTP 409.
Reads and writes still process the whole document. This design targets small local datasets.
Keep access to the directory restricted and arrange regular backups. Audit and retry history are retained.

## Code map and business rules

- server.js mounts the API, static UI and printable HTML invoices. Print to PDF in the browser.
- lib/access.js handles sign-in, roles and retry keys. All mutating POSTs require application/json
  and a unique Idempotency-Key (8–100 letters, numbers, underscores or hyphens). Reuse it only
  when retrying the same payload and route. A different payload with the same key returns 409.
- lib/cart.js resolves catalog prices and combines duplicate lines for preview and checkout.
  lib/pricing.js, tax.js and coupons.js allocate discounts before item GST. New orders retain pricing snapshots.
- routes/orders.js creates completed or pending orders. Both commit physical stock and Khata immediately.
  POST /api/orders/:id/complete moves pending to completed without charging again.
  POST /api/orders/:id/cancel reverses stock and Khata exactly once. No payment gateway or refund is involved.
- lib/inventory.js excludes wholesale reservations and permits selling the last unreserved unit.
- lib/ledger.js records payments in paise before updating rupee totals. Zero credit limit is enforced,
  missing limit defaults to ₹5,000. Overpayments remain customer credit. A receipt gap indicates
  incomplete history or an adjustment. Investigate against source receipts before changing balances.
- lib/reports.js excludes pending amounts from completed revenue and shows them separately.
  Reconciliation includes pending orders but skips cancellations.
- GET /api/customers?history=all and /api/reports/dashboard?history=all return complete settlement
  and audit history respectively. Manager-only GET /api/admin/export returns the business records.
- public/js/app.js manages the cart, order register, Khata, audit views and retries within the current page.
  Verify the register before retrying after a page reload.
