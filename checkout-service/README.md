# Checkout service

NestJS replacement for the Laravel checkout. It uses the same database and the
same API, and money is held in whole cents throughout.

```bash
npm run build
npm run migrate -w checkout-service   # after the Laravel migrations
STRIPE_SECRET_KEY=sk_test_… npm start -w checkout-service
```

| Folder | |
| --- | --- |
| `pricing` | pure functions: tiers, discounts, tax, shipping |
| `catalog` | products, stock, tax rates and coupons |
| `carts`, `checkout`, `orders` | the endpoints |
| `common` | validation and errors that match Laravel's |

## Checkout and retries

Send an `Idempotency-Key` header with `POST /api/checkout`. Repeating a request
with the same key returns the first response, marked `Idempotent-Replayed: true`,
and never takes a second payment.

1. **Claim.** One transaction records the attempt, takes the cart, creates a
   `pending` order and reserves the stock.
2. **Charge.** Stripe is called outside any transaction, with an idempotency key
   made from the order id.
3. **Settle.** One transaction marks the order `paid`, or releases the stock and
   reopens the cart.

| Situation | Answer |
| --- | --- |
| Same key, first request finished | the same response again |
| Same key, first request still running | 409, retry shortly |
| Same key, different body | 422 |
| Another key for a cart already being paid for | 409 |
| Card declined | 402; the cart is open again, use a new key |
| Stripe gave no clear answer | 502; retry with the same key |
| No key | the cart itself is the key, so it is still charged only once |

If the service dies between these steps, or the client never retries, a
background job finishes the attempt after `RECOVERY_DELAY_SECONDS`, using the
same Stripe key. That can complete an order a minute or so after the customer
saw an error. Attempts older than 23 hours are left for a person to check,
because Stripe may have forgotten the key by then:

```sql
SELECT * FROM checkout_attempts WHERE status <> 'completed' AND created_at < now() - interval '23 hours';
```

The service refuses to start with anything but a Stripe test-mode key.
