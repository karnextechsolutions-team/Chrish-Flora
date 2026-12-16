# Chrish Flora POS — Local test update

**Reviewed base:** GitHub `karnextechsolutions-team/Chrish-Flora`, commit `002c2f4747ba819108c01439f0232a342b98de99` (main at review). The supplied 51 KB ZIP is an older storefront-only source; it does not contain the current POS. This package contains the actual update files and a hash-checked installer, not a bundled copy of the entire GitHub repository. No GitHub writes or deployment have been made.

## 1. Produce full updated source locally (Ubuntu)

Extract this ZIP in Downloads, then run:

```bash
cd ~/Downloads/Chrish-Flora-Local-Setup
bash setup_local.sh
```

Requires Python 3, Git, internet and access to the public repository. The installer clones the reviewed commit, checks the exact blob SHA of each original file before editing, and also exports `~/Downloads/Chrish-Flora-POS-Full-Source.zip`. It does not push, install dependencies, run SQL or deploy. If the target directory exists, select a new directory. To apply to an already checked-out, unmodified matching commit, omit `--clone`.

## 2. Database setup — test first

Back up the existing database. Prefer a separate Supabase test project/branch with the existing schema and sample data. For a fresh test DB, apply the repository's `supabase-schema.sql`, then existing `02-...sql` through `09-...sql` in order (and configure your existing auth/admin account). For a DB already on the existing current version, run **only** `10-pos-receipts.sql` from the updated project in Supabase SQL Editor. It must have the earlier POS/staff and PayHere columns. Do not rerun the base schema on a live DB. This migration adds columns and a sequence, preserves UUID primary keys, assigns sequential order numbers to historical rows in creation order, and uses a unique index and database trigger for all future orders. Sequence gaps after failed transactions are normal; numbers are not reused. Existing orders keep their previous payment method and status; unknown historical cash amounts remain null. Historical receipts without a saved branding snapshot use current settings.

## 3. Run on local machine

```bash
cd ~/Downloads/Chrish-Flora-POS-V3
cp /path/to/your/existing/.env.local .env.local
# Ensure .env.local points at the test DB, not production.
npm ci
npm run dev
```

Open http://localhost:3000/auth/login and sign in with your existing test admin. Set up `.env.local` using the test Supabase URL and anon key (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`) plus any existing server-only settings needed for the current project. Never commit `.env.local`. The installer does not archive real environment files; a blank .env.local.example is included. Local frontend still uses Supabase online; this is not a new offline POS.

## 4. What changed

- Admin Settings → POS Receipt Settings: upload an image (PNG/JPEG/WebP, resized locally and saved in DB), business name, title, tagline, address, contact numbers, email, website, footer, customer visibility, and 58/80mm receipt width. Default uses the bundled official Chrish logo provided in this chat, and the patch also replaces the site's favicon/PWA icon files with that logo. You can still upload a different receipt logo later. Click Save Settings.
- Admin POS: Cash, Bank, Card and existing QR. Cash received, quick tender buttons, Exact, change/shortage, validation, and manual confirmation for other methods. Bank/Card/QR are records of payments received externally, not a payment gateway or card-terminal integration.
- POS sale writes are transactional (stock lock, DB price validation, order/items and cash fields); stock and sale roll back together on error. In-store POS sales are saved directly in the system's dedicated final status (`Completed`) because the item is already handed over before the cashier closes the sale. The same request ID is used if a save is retried in the same open screen. Don't refresh/close after an uncertain error until checking Sales History. An existing web checkout still follows its original flow; this is not an audit of that flow.
- POS receipt and Sales History reprint use a shared escaped HTML print template, logo and settings, persisted cash/change, actual cashier and human-readable order number. Browser print dialog allows printing or saving as PDF. Select matching paper width, no headers/footers, and correct printer settings. No physical printer test has been performed.
- Admin Sales History search, CSV order label, payment filters/summary and Admin Orders labels use the new ID. WhatsApp receipt messages keep the new ID and include cash/change when available; their existing store text is not replaced by the printed-bill branding configuration. Other customer-facing views may still display the UUID-based reference; UUIDs remain necessary for routing and PayHere. Existing QR/Online/PayHere options preserved.

## 5. Verification checklist

1. Save a logo and customized receipt fields; reopen Settings and verify persistence.
2. Add a product worth LKR 3,750; customer name and phone; Cash 5,000 → change 1,250. Cash 3,000 → due 750 and Complete Sale disabled; Exact → change zero.
3. Complete sale once; order number should match `ch-0001` format (actual number depends on existing order count). Verify order/items, status=`Completed`, payment_status=paid, stock, cash_received=5000, change_amount=1250 in database. Reprint from Sales History. Change receipt settings and verify original sale preserves old branding.
4. Test Bank/Card/QR, with manual confirmation; no cash/change persisted. Verify Bank filter and payment chart.
5. Test two simultaneous cashiers purchasing the last stock: one should fail, without partial order/stock writes. Test changed DB price: sale should fail, then reload POS and review price. Try repeated same sale ID after a simulated response failure: should recover same order.
6. Print 58mm/80mm, long item names and multi-line bills. Verify browser preview and physical print. Test existing web order/PayHere checkout, existing Sales History reports, and staff role.
7. Before deploying: `npm run build` and `npx tsc --noEmit`; test all the above on test DB. This package has not run the actual full app/build in the assistant environment (network disabled); live database, auth and printer tests are pending. The existing public checkout and role/RLS policies were not comprehensively security-audited.

## 6. Read-only SQL verification (optional)

```sql
select order_number, status, payment_method, payment_status, total, cash_received, change_amount
from public.orders order by created_at desc limit 20;
select order_number, count(*) from public.orders group by order_number having count(*) > 1;
```

The second query should return no rows.


## 7. Added in this revision

- Bundled official Chrish logo from the user and set it as the default POS receipt logo.
- Replaced favicon/PWA app icon files and storefront header flower mark with the official logo asset.
- POS walk-in/store sales save directly as `Completed` with `payment_status=paid`. Online orders keep their existing flow. Order badges, filters, customer history and report summaries include the new status. Previously created orders are not automatically rewritten.

## Local setup notes

Run `bash setup_local.sh` once with internet access. It creates the full source directory and full source ZIP in Downloads without deploying or pushing. It does not install packages, execute SQL or connect to your database. If the destination already exists, pass a new directory as the first argument. `10-pos-receipts.sql` can be rerun on a test database that received the prior version. Full runtime, database and physical printer tests remain pending. The logo supplied is 148 × 148 pixels; larger icons are resampled, not high-resolution original artwork.
