# Moving traffic

Move one flag at a time, watch errors and latency, then go on. Reads first,
payments last.

```bash
npm run flag checkout.quote 25
npm run flag checkout.quote 100
npm run flag carts.show 100
npm run flag orders.show 100
npm run flag carts.create 100      # then carts.items.add, carts.items.remove, carts.coupon
npm run flag checkout.create 5     # then 50, then 100
```

**To go back:** `npm run flag all 0`. New requests go to PHP within a second.
Keep the service running for a while after that. Carts whose checkout began there
are pinned to it, and it may still have payments to finish:

```sql
SELECT count(*) FROM checkout_attempts WHERE status <> 'completed';
```

**Before the first flag:** run the service's migrations. They only add a table
and indexes, so PHP is unaffected, and it gets faster too.

**After the last flag:** keep PHP available until no pinned checkouts remain
(pins last 7 days). Then PHP and the gateway can go, along with the behaviour
kept only for parity, listed in the [contract tests](../contract-tests/README.md).

`npm run replay` rehearses all of this, rollback included, and checks that every
cart ends with one order and one payment. [Latest result](../results/cutover.md).
