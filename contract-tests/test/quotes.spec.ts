import { cartWith, expectSameContract } from '../support/contract';

describe('quotes', () => {
  it.each(['CA', 'ny', 'TX', 'WA', 'OR', 'California', 'C', '', 'ßa'])('prices a cart for state %j', (state) =>
    expectSameContract(async (send) => {
      const cart = await cartWith(send, [[1, 3], [3, 2], [4, 1]], 'ODD15');
      await send('GET', `/api/checkout/${cart}/quote?state=${encodeURIComponent(state)}`);
    }),
  );

  it('requires a state and a cart with something in it', () =>
    expectSameContract(async (send) => {
      const cart = await cartWith(send, []);
      await send('GET', `/api/checkout/${cart}/quote`);
      await send('GET', `/api/checkout/${cart}/quote?state=CA`);
    }));

  it('drops a coupon the cart no longer qualifies for', async () => {
    const replies = await expectSameContract(async (send) => {
      const cart = await cartWith(send, [[6, 1], [1, 1]], 'BIGSPEND');
      const { body } = await send('GET', `/api/carts/${cart}`);
      await send('GET', `/api/checkout/${cart}/quote?state=CA`);
      await send('DELETE', `/api/carts/${cart}/items/${body.items[0].id}`);
      await send('GET', `/api/checkout/${cart}/quote?state=CA`);
    });
    expect(replies.at(-3)!.body.discount).toBe('40.00');
    expect(replies.at(-1)!.body).toMatchObject({ discount: '0.00', coupon_code: null });
  });

  it('spreads a tiny discount the same way, leftovers included', () =>
    expectSameContract(async (send) => {
      const cart = await cartWith(send, [[11, 1], [5, 1], [7, 1], [1, 1]], 'ODD15');
      await send('GET', `/api/checkout/${cart}/quote?state=NY`);
    }));

  it('charges shipping on the exact-$100.00 orders where PHP does', async () => {
    const replies = await expectSameContract(async (send) => {
      const cart = await cartWith(send, [[3, 4], [5, 6], [7, 7]], 'EDGE');
      await send('GET', `/api/checkout/${cart}/quote?state=CA`);
    });
    expect(replies.at(-1)!.body).toMatchObject({ subtotal: '129.39', discount: '29.39', shipping: '13.99' });
  });

  // A fixed seed keeps the carts the same on every run.
  const random = generator(20190304);
  const pick = <T>(options: T[]): T => options[Math.floor(random() * options.length)]!;
  const carts = Array.from({ length: 60 }, () => ({
    state: pick(['CA', 'NY', 'TX', 'WA']),
    coupon: pick([undefined, 'SAVE10', 'ODD15', 'FIVEOFF', 'BIGSPEND', 'LIMITED']),
    items: [1, 2, 3, 4, 5, 6, 7, 8, 11]
      .filter(() => random() < 0.45)
      .map((id): [number, number] => [id, 1 + Math.floor(random() * 30)]),
  }));

  it.each(carts)('agrees on random cart $# ($state, $coupon)', ({ state, coupon, items }) =>
    expectSameContract(async (send) => {
      const cart = await cartWith(send, items, coupon);
      await send('GET', `/api/checkout/${cart}/quote?state=${state}`);
    }),
  );
});

/** mulberry32 */
function generator(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
