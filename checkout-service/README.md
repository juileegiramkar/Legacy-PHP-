# Checkout service

NestJS replacement for the Laravel checkout. It uses the same database and the
same API, and money is held in whole cents throughout.

```bash
npm run build
DATABASE_URL=postgres://checkout:checkout@127.0.0.1:5432/checkout npm start -w checkout-service
```

| Folder | |
| --- | --- |
| `pricing` | pure functions: tiers, discounts, tax, shipping |
| `catalog` | products, stock, tax rates and coupons |
| `carts`, `checkout`, `orders` | the endpoints |
| `common` | validation and errors that match Laravel's |
