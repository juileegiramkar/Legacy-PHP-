import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { CatalogService } from '../catalog/catalog.service';
import { apiError } from '../common/errors';
import { isUuid } from '../common/ids';
import { Database, type Queryable } from '../database/database.service';
import { formatCents } from '../pricing/money';
import { type CartLine, subtotalOf, unitPrice } from '../pricing/pricing';

export interface Cart {
  id: string;
  status: string;
  coupon_code: string | null;
}

export interface CartItem extends CartLine {
  id: number;
}

const MAX_PER_PRODUCT = 99;

@Injectable()
export class CartsService {
  constructor(
    private readonly db: Database,
    private readonly catalog: CatalogService,
  ) {}

  async create() {
    const id = randomUUID();
    await this.db.query(
      `INSERT INTO carts (id, status, created_at, updated_at)
       VALUES ($1, 'open', now() AT TIME ZONE 'utc', now() AT TIME ZONE 'utc')`,
      [id],
    );
    return present({ id, status: 'open', coupon_code: null }, []);
  }

  async show(id: string) {
    const cart = await this.find(id);
    return present(cart, await this.items(cart.id));
  }

  async addItem(id: string, productId: number, quantity: number) {
    return this.db.transaction(async (tx) => {
      const cart = await this.findOpen(id, tx, true);
      const product = (await this.catalog.products([productId], tx)).get(productId);
      if (!product?.active) throw apiError(422, 'Product is not available.');

      const { rows } = await tx.query<{ id: string; quantity: number }>(
        'SELECT id, quantity FROM cart_items WHERE cart_id = $1 AND product_id = $2 ORDER BY id LIMIT 1',
        [cart.id, productId],
      );
      const existing = rows[0];
      const total = quantity + (existing?.quantity ?? 0);
      if (total > MAX_PER_PRODUCT) {
        throw apiError(422, `No more than ${MAX_PER_PRODUCT} of one product can be ordered.`);
      }
      const stock = (await this.catalog.stock([productId], tx)).get(productId) ?? 0;
      if (stock < total) throw apiError(422, 'Insufficient stock.');

      if (existing) {
        await tx.query('UPDATE cart_items SET quantity = $2 WHERE id = $1', [existing.id, total]);
      } else {
        await tx.query('INSERT INTO cart_items (cart_id, product_id, quantity) VALUES ($1, $2, $3)', [
          cart.id,
          productId,
          total,
        ]);
      }
      return present(cart, await this.items(cart.id, tx));
    });
  }

  async removeItem(id: string, itemId: string) {
    return this.db.transaction(async (tx) => {
      const cart = await this.findOpen(id, tx, true);
      const removed = /^\d{1,18}$/.test(itemId)
        ? await tx.query('DELETE FROM cart_items WHERE cart_id = $1 AND id = $2', [cart.id, itemId])
        : null;
      if (!removed?.rowCount) throw apiError(404, 'Cart item not found.');
      return present(cart, await this.items(cart.id, tx));
    });
  }

  async applyCoupon(id: string, code: string) {
    return this.db.transaction(async (tx) => {
      const cart = await this.findOpen(id, tx, true);
      const items = await this.items(cart.id, tx);
      const coupon = await this.catalog.usableCoupon(code, subtotalOf(items), tx);
      if (!coupon) throw apiError(422, 'Coupon is not valid for this cart.');
      await tx.query(`UPDATE carts SET coupon_code = $2, updated_at = now() AT TIME ZONE 'utc' WHERE id = $1`, [
        cart.id,
        coupon.code,
      ]);
      return present({ ...cart, coupon_code: coupon.code }, items);
    });
  }

  async find(id: string, db: Queryable = this.db, lock = false): Promise<Cart> {
    const { rows } = isUuid(id)
      ? await db.query<Cart>(`SELECT id, status, coupon_code FROM carts WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [id])
      : { rows: [] };
    if (!rows[0]) throw apiError(404, 'Cart not found.');
    return rows[0];
  }

  async findOpen(id: string, db: Queryable = this.db, lock = false): Promise<Cart> {
    const cart = await this.find(id, db, lock);
    if (cart.status !== 'open') throw apiError(409, 'Cart has already been checked out.');
    return cart;
  }

  async items(cartId: string, tx?: Queryable): Promise<CartItem[]> {
    const { rows } = await (tx ?? this.db).query<{ id: string; product_id: string; quantity: number }>(
      'SELECT id, product_id, quantity FROM cart_items WHERE cart_id = $1 ORDER BY id',
      [cartId],
    );
    if (rows.length === 0) return [];
    const products = await this.catalog.products(
      rows.map((row) => Number(row.product_id)),
      tx,
    );
    return rows.map((row) => {
      const product = products.get(Number(row.product_id));
      if (!product) throw new Error(`cart ${cartId} refers to missing product ${row.product_id}`);
      return { id: Number(row.id), product, quantity: row.quantity };
    });
  }
}

function present(cart: Cart, items: CartItem[]) {
  return {
    id: cart.id,
    status: cart.status,
    coupon_code: cart.coupon_code,
    items: items.map(({ id, product, quantity }) => ({
      id,
      product_id: product.id,
      sku: product.sku,
      name: product.name,
      quantity,
      unit_price: formatCents(unitPrice(product, quantity)),
      line_total: formatCents(unitPrice(product, quantity) * quantity),
    })),
    subtotal: formatCents(subtotalOf(items)),
  };
}
