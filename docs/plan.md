# Migration plan

1. **Legacy baseline** – recreate the Laravel checkout, including the habits that
   make it slow and unsafe to retry.
2. **Routing layer** – a gateway in front of it that sends 100% of traffic to PHP.
3. **Service: read side** – carts, coupons and quotes in NestJS, held to the PHP
   behaviour by contract tests.
4. **Service: checkout** – idempotent order creation and Stripe payments.
5. **Performance** – indexes, query tuning and Redis caching, measured stage by stage.
6. **Cutover** – replay traffic while the flags ramp from 0% to 100%.
7. **CI and containers.**

Both versions share one PostgreSQL database for the whole migration, so any
request can be served by either and a flag can be turned back at any time.

Performance goal: checkout API p95 from about 480 ms to about 140 ms. This is a
target. Measured numbers are recorded with the benchmark that produced them.
