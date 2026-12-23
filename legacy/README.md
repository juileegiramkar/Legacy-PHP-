# Legacy checkout (Laravel)

The checkout as it was before the migration. It works, and it is slow and unsafe
to retry for reasons that are common in older code:

- every cart line runs its own queries for product, price tier, category, tax rate and stock
- stock is summed from an unindexed ledger; coupon usage is counted from an unindexed orders table
- the card is charged before anything marks the cart as taken, so overlapping
  requests charge twice (`test_known_bug_overlapping_checkouts_charge_twice`)

```bash
cp .env.example .env
composer install
php artisan key:generate
php artisan migrate --seed                      # small fixed catalogue
SEED_HISTORY=1 php artisan migrate:fresh --seed # adds 500k stock movements and 100k orders
php artisan serve
php artisan test                                # needs a checkout_test database
```

| Endpoint | |
| --- | --- |
| `POST /api/carts` | create a cart |
| `GET /api/carts/{cart}` | show it |
| `POST /api/carts/{cart}/items` | add `product_id`, `quantity` |
| `DELETE /api/carts/{cart}/items/{item}` | remove a line |
| `POST /api/carts/{cart}/coupon` | apply `code` |
| `GET /api/checkout/{cart}/quote?state=CA` | price the cart |
| `POST /api/checkout` | charge `payment_method` and create the order |
| `GET /api/orders/{order}` | show an order |
