# Contract tests

`npm run test:contract` starts PHP, the service and the Stripe stub against one
seeded database, then runs every scenario four times:

1. all requests to PHP
2. all requests to the service
3. alternating, PHP first
4. alternating, service first

Every status and body has to match, apart from generated ids and timestamps. The
alternating runs show that either version can pick up a cart the other started.

They need PostgreSQL with a `checkout_contract` database (override with the usual
`PG*` variables or `CONTRACT_DATABASE`). Set `DEBUG_STACK=1` to see server output.

## PHP behaviour kept on purpose

- The free-shipping check runs on float dollars, so some discounted orders of
  exactly $100.00 still pay for shipping.
- Rounding a discount across lines can leave the last line with a discount of
  minus a cent or two.
- Numeric strings and `true` are accepted as integers.

## Differences allowed on purpose

- Malformed JSON gets 400 from the service. Laravel ignores the body and answers 422.
- Quoted local parts and IP-address domains in emails are refused by the service.
