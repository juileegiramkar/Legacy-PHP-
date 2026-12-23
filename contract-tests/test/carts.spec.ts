import { cartWith, expectSameContract } from '../support/contract';

const MISSING_CART = '00000000-0000-4000-8000-000000000000';

describe('carts', () => {
  it('builds up a cart', async () => {
    const replies = await expectSameContract(async (send) => {
      const cart = await cartWith(send, [[1, 4], [3, 1], [1, 2]]);
      await send('GET', `/api/carts/${cart}`);
      await send('GET', `/api/carts/${cart.toUpperCase()}`);
    });
    expect(replies.at(-1)!.body.items).toMatchObject([
      { product_id: 1, quantity: 6, unit_price: '11.25', line_total: '67.50' },
      { product_id: 3, quantity: 1 },
    ]);
  });

  it('removes items', () =>
    expectSameContract(async (send) => {
      const cart = await cartWith(send, [[1, 1], [2, 1]]);
      const { body } = await send('GET', `/api/carts/${cart}`);
      const path = `/api/carts/${cart}/items/${body.items[0].id}`;
      await send('DELETE', path);
      await send('DELETE', path);
      await send('DELETE', `/api/carts/${cart}/items/abc`);
      await send('DELETE', `/api/carts/${MISSING_CART}/items/1`);
    }));

  it.each([
    [{}],
    [{ product_id: 1 }],
    [{ product_id: 1, quantity: 0 }],
    [{ product_id: 1, quantity: 100 }],
    [{ product_id: 1, quantity: 1.5 }],
    [{ product_id: 1, quantity: 2.0 }],
    [{ product_id: '1', quantity: ' 3 ' }],
    [{ product_id: '01', quantity: '+3' }],
    [{ product_id: 1, quantity: true }],
    [{ product_id: 1, quantity: false }],
    [{ product_id: 1, quantity: 'two' }],
    [{ product_id: [1], quantity: [] }],
    [{ product_id: '', quantity: null }],
    [{ product_id: -1, quantity: 1 }],
    [{ product_id: 9, quantity: 1 }],
    [{ product_id: 10, quantity: 2 }],
    [{ product_id: 12, quantity: 1 }],
    [{ product_id: 999, quantity: 1 }],
  ])('handles adding %j', (item) =>
    expectSameContract(async (send) => {
      const cart = await cartWith(send, []);
      await send('POST', `/api/carts/${cart}/items`, item);
    }),
  );

  it('limits the quantity of one product', () =>
    expectSameContract(async (send) => {
      const cart = await cartWith(send, [[1, 60]]);
      await send('POST', `/api/carts/${cart}/items`, { product_id: 1, quantity: 39 });
      await send('POST', `/api/carts/${cart}/items`, { product_id: 1, quantity: 1 });
    }));

  it.each(['SAVE10', ' save10 ', 'EXPIRED', 'PAUSED', 'USEDUP', 'LIMITED', 'BIGSPEND', 'NOPE', '', null, 10, 'X'.repeat(65)])(
    'handles coupon %j',
    (code) =>
      expectSameContract(async (send) => {
        const cart = await cartWith(send, [[1, 1]]);
        await send('POST', `/api/carts/${cart}/coupon`, { code });
        await send('GET', `/api/carts/${cart}`);
      }),
  );

  it.each([MISSING_CART, 'not-a-uuid'])('reports cart %s as missing', (cart) =>
    expectSameContract(async (send) => {
      await send('GET', `/api/carts/${cart}`);
      await send('POST', `/api/carts/${cart}/items`, { product_id: 1, quantity: 1 });
      await send('POST', `/api/carts/${cart}/coupon`, { code: 'SAVE10' });
      await send('GET', `/api/checkout/${cart}/quote?state=CA`);
      await send('GET', `/api/orders/${cart}`);
    }),
  );
});
