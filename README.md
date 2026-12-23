# Legacy PHP checkout → TypeScript microservice

A Laravel checkout, recreated with its flaws, and its step-by-step replacement by
a NestJS service using the strangler pattern. A gateway sends each endpoint to
one version or the other behind feature flags, so either can serve customers at
any point and a flag can be turned back.

```
             ┌─────────┐   flag off   ┌──────────────┐
 customer ──▶│ gateway │─────────────▶│ legacy (PHP) │──┐
             │         │   flag on    ├──────────────┤  ├─▶ PostgreSQL, Stripe
             │         │─────────────▶│ service (TS) │──┘
             └────┬────┘              └──────┬───────┘
                  └── flags, pins ── Redis ──┘ price cache
```

## Results

| | |
| --- | --- |
| Checkout API p95 | **689 ms → 23 ms** on a local benchmark ([conditions](results/benchmark.md), [what helped](docs/performance.md)) |
| Cutover replay | **800 sessions, 7,602 requests, 0 failed orders**, flags moving and one rollback included ([report](results/cutover.md)) |
| Contract tests | every scenario gives the same answer on PHP, on the service, and with requests alternating between them ([details](contract-tests/README.md)) |

Traffic is generated and Stripe is a local stub in both measurements.

## Try it

```bash
docker compose up --build
```

Open <http://localhost:8081> for the [demo page](demo/README.md): fill a cart, pay
with a test card, and move traffic between the two versions. Paying five times at
once shows why the checkout had to be replaced.

![The demo after paying five times at once through PHP](docs/demo.png)

Or use the API directly:

```bash
curl -i -X POST http://localhost:8080/api/carts     # X-Served-By: legacy
docker compose exec gateway node gateway/dist/cli.js all 100
curl -i -X POST http://localhost:8080/api/carts     # X-Served-By: service
```

## Develop

Needs Node 22, PHP 8.3 with Composer, PostgreSQL 16 and Redis 7, with a
`checkout` role that can create databases.

```bash
npm install
composer install --working-dir=legacy
for db in checkout_test checkout_contract checkout_bench checkout_replay checkout_demo; do createdb "$db"; done

(cd legacy && php artisan test)
npm test            # unit and contract tests
npm run bench       # about five minutes
npm run replay      # about one minute
npm run demo        # the demo page, without Docker
```

## What is where

| | |
| --- | --- |
| [`legacy`](legacy/README.md) | the Laravel checkout |
| [`gateway`](gateway/README.md) | routing, flags and checkout pinning |
| [`checkout-service`](checkout-service/README.md) | the replacement, and how retries stay safe |
| [`contract-tests`](contract-tests/README.md) | the same scenarios against both versions |
| [`demo`](demo/README.md) | the demo page |
| `tools` | Stripe stub, benchmark, cutover replay |
| [`docs/cutover.md`](docs/cutover.md) | how to move traffic, and how to go back |

## Limits

- There are no customer accounts. Anyone who knows a cart or order id can read it.
- 3-D Secure is not covered. A card that needs extra authentication is refused.
- Refunds are made in Stripe. A full refund shows up on the order; a partial one does not.
- Both versions share one database. Splitting it would be the next step.
