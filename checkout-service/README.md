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
| `carts`, `checkout`, `orders`, `webhooks` | the endpoints |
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

## Stripe webhooks

`POST /api/webhooks/stripe` takes Stripe's own reports of what happened. Point a
webhook endpoint at it (through the gateway) and set `STRIPE_WEBHOOK_SECRET`.

| Event | Effect |
| --- | --- |
| `payment_intent.succeeded` | completes the order if it is still pending |
| `payment_intent.payment_failed` | releases the stock and reopens the cart if the order is still pending |
| `charge.refunded` | marks a paid order `refunded`, whichever version took the payment. Partial refunds are ignored, and stock is not returned |

Usually the order is already settled and the event changes nothing. It matters
when Stripe's answer was lost: the order completes as soon as the event arrives,
without waiting for a retry or the recovery job, even after 23 hours.

- Only events signed by Stripe in the last five minutes are accepted.
- Repeated, late and out-of-order events are safe. An order only moves forward
  from the state an event applies to.
- If handling fails the answer is a 500 and Stripe sends the event again.

To try it with Stripe's test mode, using the
[Stripe CLI](https://docs.stripe.com/stripe-cli):

```bash
stripe listen --forward-to localhost:8080/api/webhooks/stripe \
  --events payment_intent.succeeded,payment_intent.payment_failed,charge.refunded
```

The service refuses to start with anything but a Stripe test-mode key.
