# Demo page

A small shop on top of the gateway. Every request shows up in the column of the
version that answered it, and the flags can be moved while you shop.

![The demo after paying five times at once through PHP](../docs/demo.png)

`docker compose up --build` starts it on <http://localhost:8081>. Without Docker,
with the setup from the [main README](../README.md#develop):

```bash
createdb checkout_demo
npm run demo
```

## Things to try

| Do this | PHP | Service |
| --- | --- | --- |
| **Pay 5 times at once** | several orders and charges, up to five | one of each |
| Pay with **Visa, but Stripe’s answer gets lost** | charged, no order, and paying again charges twice | one order, one charge |
| Pay with the **declined card**, then a working one | one order | one order |

Start a **new cart** after switching versions. A cart that has tried to pay stays
with the version it started on, which is what keeps retries safe.

The number of charges comes from the Stripe stub, not from either version. With
Stripe's own test mode the page cannot see it, so it only counts orders, and the
lost-answer card is not offered.

The page can move flags and has no login, so it only listens on this computer.
Do not run it next to a real shop.
