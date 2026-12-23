import { cartWith, expectSameContract, type Send } from '../support/contract';

const details = { email: 'jo@example.com', state: 'CA', payment_method: 'pm_card_visa' };
const checkout = (send: Send, cart_id: unknown, changes: object = {}) =>
  send('POST', '/api/checkout', { cart_id, ...details, ...changes });

describe('checkout', () => {
  it('creates a paid order that can be read back, once', async () => {
    const replies = await expectSameContract(async (send) => {
      const cart = await cartWith(send, [[1, 6], [3, 1], [4, 2]], 'ODD15');
      await send('GET', `/api/checkout/${cart}/quote?state=ny`);
      const { body } = await checkout(send, cart, { state: 'ny' });
      await send('GET', `/api/orders/${body.id}`);
      await checkout(send, cart);
      await send('GET', `/api/carts/${cart}`);
      await send('GET', `/api/checkout/${cart}/quote?state=ny`);
      await send('POST', `/api/carts/${cart}/items`, { product_id: 1, quantity: 1 });
    });
    const [quote, order, readBack, again] = replies.slice(-7);
    expect(order).toMatchObject({ status: 201, body: { status: 'paid', total: quote!.body.total } });
    expect(readBack!.body).toEqual(order!.body);
    expect(again!.status).toBe(409);
  });

  it.each(['pm_card_visa_chargeDeclined', 'pm_card_authenticationRequired', 'pm_nonsense'])(
    'leaves the cart open when the payment method is %s',
    async (payment_method) => {
      const replies = await expectSameContract(async (send) => {
        const cart = await cartWith(send, [[2, 1]]);
        await checkout(send, cart, { payment_method });
        await send('GET', `/api/carts/${cart}`);
        await checkout(send, cart);
      });
      expect(replies.at(-2)!.body.status).toBe('open');
      expect(replies.at(-1)!.status).toBe(201);
    },
  );

  it.each([
    [{ email: undefined, state: undefined, payment_method: undefined }],
    [{ email: 'nobody' }],
    [{ email: ' jo@example.com ' }],
    [{ email: `${'a'.repeat(250)}@example.com` }],
    [{ email: 5 }],
    [{ state: 'CAL' }],
    [{ payment_method: '' }],
    [{ payment_method: ['pm_card_visa'] }],
  ])('validates %j', (changes) =>
    expectSameContract(async (send) => {
      await checkout(send, await cartWith(send, [[7, 1]]), changes);
    }),
  );

  it('refuses carts that are missing or empty', () =>
    expectSameContract(async (send) => {
      await checkout(send, undefined);
      await checkout(send, 12);
      await checkout(send, 'nope');
      await checkout(send, '00000000-0000-4000-8000-000000000000');
      await checkout(send, await cartWith(send, []));
    }));
});
