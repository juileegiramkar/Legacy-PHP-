# Gateway

Sits in front of both versions and decides, per endpoint, which one answers.

```bash
npm run flag                     # show the flags
npm run flag checkout.quote 25   # send 25% of quotes to the service
npm run flag all 0               # send everything back to PHP
```

Flags live in Redis and take effect within a second. Each response carries
`X-Served-By: legacy` or `X-Served-By: service`.

- **A cart stays on one side.** Its id is hashed into one of 100 buckets, so
  raising a flag only ever moves carts forward.
- **Checkout retries are pinned.** The first `POST /api/checkout` for a cart
  records which version handled it, and retries go back there even if the flag
  has moved. If the pin cannot be read, the gateway answers 503 rather than risk
  a second charge.
- **Stripe webhooks always go to the service.** PHP has no endpoint for them, so
  there is no flag.
- **Reads fall back to PHP** if the service cannot be reached. Writes do not,
  because the service may already have acted on them.

Needs Redis 7 or newer (`SET … NX GET`).
