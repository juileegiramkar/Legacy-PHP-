import { randomUUID } from 'node:crypto';
import { cartWith, type Reply, send, type Send } from '../support/contract';
import { PORTS } from '../support/stack';

/** What the service adds on top of the PHP contract: a retry never charges twice. */

const service: Send = (...request) => send('service', ...request);
const legacy: Send = (...request) => send('legacy', ...request);

const checkout = (cart_id: string, key?: string, payment_method = 'pm_card_visa', via = service) =>
  via(
    'POST',
    '/api/checkout',
    { cart_id, email: 'jo@example.com', state: 'CA', payment_method },
    key === undefined ? {} : { 'idempotency-key': key },
  );

async function chargesFor(cartId: string): Promise<{ id: string; amount: number }[]> {
  const response = await fetch(`http://127.0.0.1:${PORTS.stripe}/stub/charges`);
  const charges = (await response.json()) as { id: string; amount: number; cartId: string }[];
  return charges.filter((charge) => charge.cartId === cartId);
}

const cartStatus = async (cart: string) => (await service('GET', `/api/carts/${cart}`)).body.status;
const statuses = (replies: Reply[]) => replies.map((reply) => reply.status).sort();

describe('idempotent checkout', () => {
  it('replays the same order for a repeated key', async () => {
    const cart = await cartWith(service, [[1, 1]]);
    const key = randomUUID();
    const first = await checkout(cart, key);
    const second = await checkout(cart, key);
    expect(first.status).toBe(201);
    expect(second).toEqual(first);
    expect(await chargesFor(cart)).toEqual([
      expect.objectContaining({ id: first.body.payment_intent_id, amount: Math.round(first.body.total * 100) }),
    ]);
  });

  it.each([
    ['one key', () => 'shared'],
    ['a different key each', () => randomUUID()],
    ['no key', () => undefined],
  ])('charges once when 12 checkouts overlap with %s', async (_, keyFor) => {
    const cart = await cartWith(service, [[1, 1]]);
    const key = () => (keyFor() === 'shared' ? `shared-${cart}` : keyFor());
    const replies = await Promise.all(Array.from({ length: 12 }, () => checkout(cart, key())));

    const orders = new Set(replies.filter((r) => r.status === 201).map((r) => r.body.id));
    expect(orders.size).toBe(1);
    expect(statuses(replies).every((status) => status === 201 || status === 409)).toBe(true);
    expect(await chargesFor(cart)).toHaveLength(1);
  });

  it('refuses a key that was used for something else', async () => {
    const key = randomUUID();
    await checkout(await cartWith(service, [[1, 1]]), key);
    const other = await cartWith(service, [[1, 1]]);
    expect((await checkout(other, key)).status).toBe(422);
    expect(await chargesFor(other)).toHaveLength(0);
  });

  it.each([['with', randomUUID()], ['without', undefined]])(
    'does not charge again when the first answer from Stripe was lost (%s a key)',
    async (_, key) => {
      const cart = await cartWith(service, [[1, 1]]);
      const lost = await checkout(cart, key, 'pm_stub_drop_2');
      expect(lost.status).toBe(502);
      expect(await cartStatus(cart)).toBe('processing');

      const retry = await checkout(cart, key, 'pm_stub_drop_2');
      expect(retry).toMatchObject({ status: 201, body: { status: 'paid' } });
      expect(await chargesFor(cart)).toHaveLength(1);
    },
  );

  it('keeps PHP away from a cart whose payment is unresolved', async () => {
    const cart = await cartWith(service, [[1, 1]]);
    await checkout(cart, randomUUID(), 'pm_stub_drop_50');
    expect((await checkout(cart, undefined, 'pm_card_visa', legacy)).status).toBe(409);
    expect(await chargesFor(cart)).toHaveLength(1);
  });

  it('finishes an abandoned checkout in the background', async () => {
    const cart = await cartWith(service, [[1, 1]]);
    const key = randomUUID();
    await checkout(cart, key, 'pm_stub_drop_2');
    for (let i = 0; i < 60 && (await cartStatus(cart)) === 'processing'; i++) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    expect(await cartStatus(cart)).toBe('converted');
    expect(await checkout(cart, key, 'pm_stub_drop_2')).toMatchObject({ status: 201 });
    expect(await chargesFor(cart)).toHaveLength(1);
  }, 20_000);

  it('gives the stock back after a decline, and never sells the last unit twice', async () => {
    const rare = 10; // one in stock
    const carts = await Promise.all(Array.from({ length: 6 }, () => cartWith(service, [[rare, 1]])));

    expect((await checkout(carts[0]!, randomUUID(), 'pm_card_visa_chargeDeclined')).status).toBe(402);
    expect(await cartStatus(carts[0]!)).toBe('open');

    const replies = await Promise.all(carts.map((cart) => checkout(cart, randomUUID())));
    expect(statuses(replies)).toEqual([201, 422, 422, 422, 422, 422]);
  });

  it.each(['', 'k'.repeat(256)])('rejects an unusable key', async (key) => {
    expect((await checkout(await cartWith(service, [[1, 1]]), key)).status).toBe(422);
  });
});
