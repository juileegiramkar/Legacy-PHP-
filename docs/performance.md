# What made checkout faster

p95 for the checkout API went from 689 ms to 23 ms in the benchmark
([full table and conditions](../results/benchmark.md)). The goal was 480 → 140 ms.

| Change | p95 |
| --- | --- |
| PHP, as it was | 689 ms |
| PHP + new indexes | 151 ms |
| Service without the indexes | 277 ms |
| Service + indexes | 24 ms |
| Service + indexes + Redis cache | 23 ms |

- **The indexes did most of the work.** They bring PHP itself down to 151 ms.
  Stock is a sum over a 500,000-row ledger, and without an index each sum scans
  all of it, once per cart line.
- **One query per request instead of one per line** is the next step: 151 → 24 ms,
  together with leaving Laravel's per-request start-up behind.
- **The Redis cache makes no real difference to latency here.** 24 and 23 ms are
  within run-to-run noise, because PostgreSQL is on the same machine and the
  cached rows are quick to read. What it does do is save up to three queries per
  quote (products, tax rates, coupon), which matters more when the database is
  busy or a network hop away. It is safe to turn off with `CATALOG_CACHE_SECONDS=0`.

Stock and coupon redemptions are never cached. Checkout reads every price from
PostgreSQL inside its transaction, so a cached price is never charged.

These numbers come from one shared 4-CPU machine and leave out Stripe's own
response time, which a real payment adds in full. Two runs of the PHP baseline
gave 665 and 689 ms, so treat differences of a few percent as noise.

Run it again with `npm run bench` (about five minutes).
