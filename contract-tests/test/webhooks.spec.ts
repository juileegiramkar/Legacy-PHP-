import { randomUUID } from 'node:crypto';
import { databaseUrl } from '@checkout/stack';
import { Client } from 'pg';
import { cartWith, send, sendWebhook, type Send, stripeCharges, type Version } from '../support/contract';
import { DATABASE } from '../support/global-setup';

const service: Send = (...request) => send('service', ...request);

const checkout = (cart_id: string, key?: string, payment_method = 'pm_card_visa', version: Version = 'service') =>
  send(
    version,
    'POST',
    '/api/checkout',
    { cart_id, email: 'jo@example.com', state: 'CA', payment_method },
    key === undefined ? {} : { 'idempotency-key': key },
  );

const cartStatus = async (cart: string) => (await service('GET', `/api/carts/${cart}`)).body.status;
const orderStatus = async (order: string) => (await service('GET', `/api/orders/${order}`)).body.status;
const chargesFor = async (cart: string) => (await stripeCharges()).filter((charge) => charge.cartId === cart);

describe('Stripe webhooks', () => {
  const db = new Client({ connectionString: databaseUrl(DATABASE) });
  beforeAll(() => db.connect());
  afterAll(() => db.end());

  /** A checkout that Stripe took the money for, but whose answer never arrived. */
  async function unresolvedCheckout(key?: string) {
    const cart = await cartWith(service, [[1, 1]]);
    expect((await checkout(cart, key, 'pm_stub_drop_50')).status).toBe(502);
    expect(await cartStatus(cart)).toBe('processing');
    const { rows } = await db.query<{ id: string }>('SELECT id FROM orders WHERE cart_id = $1', [cart]);
    const [charge] = await chargesFor(cart);
    return { cart, order: rows[0]!.id, payment: { id: charge!.id, metadata: { cart_id: cart, order_id: rows[0]!.id } } };
  }

  it('completes an order whose answer from Stripe was lost, however often the event arrives', async () => {
    const key = randomUUID();
    const { cart, order, payment } = await unresolvedCheckout(key);
    const statuses = await Promise.all(Array.from({ length: 5 }, () => sendWebhook('payment_intent.succeeded', payment)));
    expect(statuses).toEqual([200, 200, 200, 200, 200]);
    expect(await cartStatus(cart)).toBe('converted');

    const retry = await checkout(cart, key, 'pm_stub_drop_50');
    expect(retry).toMatchObject({ status: 201, body: { id: order, status: 'paid', payment_intent_id: payment.id } });
    expect(await chargesFor(cart)).toHaveLength(1);
  });

  it('works for a checkout without an idempotency key', async () => {
    const { cart, order, payment } = await unresolvedCheckout();
    await sendWebhook('payment_intent.succeeded', payment);
    expect(await orderStatus(order)).toBe('paid');
    expect((await checkout(cart)).status).toBe(409);
  });

  it('answers a waiting customer with the order if the webhook gets there first', async () => {
    const cart = await cartWith(service, [[1, 1]]);
    const waiting = checkout(cart, randomUUID(), 'pm_stub_drop_2');
    while ((await chargesFor(cart)).length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
    const { rows } = await db.query<{ id: string }>('SELECT id FROM orders WHERE cart_id = $1', [cart]);
    const [charge] = await chargesFor(cart);
    await sendWebhook('payment_intent.succeeded', { id: charge!.id, metadata: { order_id: rows[0]!.id } });
    expect(await waiting).toMatchObject({ status: 201, body: { id: rows[0]!.id, status: 'paid' } });
  });

  it('reopens the cart and returns the stock when the payment failed', async () => {
    const stock = async () =>
      Number((await db.query('SELECT sum(delta) AS n FROM inventory_movements WHERE product_id = 13')).rows[0].n);
    await db.query(`INSERT INTO products (id, sku, name, price, category_id) VALUES (13, 'HOOK-13', 'Hook', 9.00, 1)`);
    await db.query(`INSERT INTO inventory_movements (product_id, delta, reason) VALUES (13, 5, 'opening')`);

    const cart = await cartWith(service, [[13, 2]]);
    await checkout(cart, randomUUID(), 'pm_stub_drop_50');
    expect(await stock()).toBe(3);
    const { rows } = await db.query<{ id: string }>('SELECT id FROM orders WHERE cart_id = $1', [cart]);
    const failed = { id: 'pi_failed', metadata: { order_id: rows[0]!.id } };
    await sendWebhook('payment_intent.payment_failed', failed);
    await sendWebhook('payment_intent.payment_failed', failed);

    expect(await orderStatus(rows[0]!.id)).toBe('payment_failed');
    expect(await cartStatus(cart)).toBe('open');
    expect(await stock()).toBe(5);
  });

  it.each<Version>(['service', 'legacy'])('marks an order refunded when %s took the payment', async (version) => {
    const { body: order } = await checkout(await cartWith(service, [[1, 1]]), undefined, 'pm_card_visa', version);
    const charge = { payment_intent: order.payment_intent_id, metadata: {} };

    await sendWebhook('charge.refunded', { ...charge, refunded: false, amount_refunded: 100 });
    expect(await orderStatus(order.id)).toBe('paid');
    await sendWebhook('charge.refunded', { ...charge, refunded: true });
    expect((await send('legacy', 'GET', `/api/orders/${order.id}`)).body).toEqual({ ...order, status: 'refunded' });
  });

  it('copes with a refund that arrives before the payment', async () => {
    const { order, payment } = await unresolvedCheckout();
    await sendWebhook('charge.refunded', { payment_intent: payment.id, refunded: true, metadata: payment.metadata });
    await sendWebhook('payment_intent.succeeded', payment);
    expect(await orderStatus(order)).toBe('refunded');
  });

  it('refuses events that Stripe did not just sign', async () => {
    const { order, payment } = await unresolvedCheckout(randomUUID());
    expect(await sendWebhook('charge.refunded', payment, { secret: 'whsec_wrong' })).toBe(400);
    expect(await sendWebhook('payment_intent.payment_failed', payment, { secret: 'whsec_wrong' })).toBe(400);
    expect(await sendWebhook('payment_intent.payment_failed', payment, { ageSeconds: 600 })).toBe(400);
    expect((await service('POST', '/api/webhooks/stripe', { type: 'payment_intent.payment_failed' })).status).toBe(400);
    expect(await orderStatus(order)).not.toBe('payment_failed');
  });

  it('accepts and ignores events that are not about one of our orders', async () => {
    expect(await sendWebhook('customer.created', { id: 'cus_1' })).toBe(200);
    expect(await sendWebhook('payment_intent.succeeded', { id: 'pi_php', metadata: { cart_id: randomUUID() } })).toBe(200);
    expect(await sendWebhook('payment_intent.succeeded', { id: 'pi_x', metadata: { order_id: randomUUID() } })).toBe(200);
    expect(await sendWebhook('payment_intent.succeeded', { id: 'pi_y', metadata: { order_id: 'nonsense' } })).toBe(200);
  });
});
