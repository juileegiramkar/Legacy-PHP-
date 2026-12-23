import { Client } from 'pg';
import { databaseUrl } from '@checkout/stack';
import { cartWith, send, type Send } from '../support/contract';
import { DATABASE } from '../support/global-setup';

const service: Send = (...request) => send('service', ...request);

describe('cached catalogue', () => {
  const db = new Client({ connectionString: databaseUrl(DATABASE) });
  let product: number;

  beforeAll(async () => {
    await db.connect();
    const { rows } = await db.query(
      `INSERT INTO products (id, sku, name, price, category_id) VALUES (500, 'NEW-500', 'Repriced', 20.00, 3) RETURNING id`,
    );
    product = Number(rows[0].id);
    await db.query(`INSERT INTO inventory_movements (product_id, delta, reason) VALUES ($1, 100, 'opening')`, [product]);
  });
  afterAll(() => db.end());

  it('may quote a price that has just changed, but charges the current one', async () => {
    const cart = await cartWith(service, [[product, 1]]);
    const quote = () => service('GET', `/api/checkout/${cart}/quote?state=CA`);
    expect((await quote()).body.subtotal).toBe('20.00');
    await new Promise((resolve) => setTimeout(resolve, 100)); // the cache is written after the reply

    await db.query('UPDATE products SET price = 25.00 WHERE id = $1', [product]);
    expect((await quote()).body.subtotal).toBe('20.00');

    const order = await service('POST', '/api/checkout', {
      cart_id: cart, email: 'jo@example.com', state: 'CA', payment_method: 'pm_card_visa',
    });
    expect(order).toMatchObject({ status: 201, body: { subtotal: '25.00' } });
  });

  it('never caches stock', async () => {
    const cart = await cartWith(service, [[product, 3]]);
    const inStock = async () => (await service('GET', `/api/checkout/${cart}/quote?state=CA`)).body.items[0].in_stock;
    expect(await inStock()).toBe(true);
    await db.query(`INSERT INTO inventory_movements (product_id, delta, reason) VALUES ($1, -98, 'damaged')`, [product]);
    expect(await inStock()).toBe(false);
  });
});
