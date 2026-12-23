import { Injectable } from '@nestjs/common';
import { apiError } from '../common/errors';
import { isUuid } from '../common/ids';
import { Database, type Queryable } from '../database/database.service';

@Injectable()
export class OrdersService {
  constructor(private readonly db: Database) {}

  async show(id: string, db: Queryable = this.db) {
    const { rows } = isUuid(id)
      ? await db.query(
          `SELECT id, cart_id, status, email, currency, coupon_code, subtotal, discount, tax, shipping, total,
                  payment_intent_id, to_char(created_at, 'YYYY-MM-DD HH24:MI:SS') AS created_at
           FROM orders WHERE id = $1`,
          [id],
        )
      : { rows: [] };
    const order = rows[0];
    if (!order) throw apiError(404, 'Order not found.');

    const { rows: items } = await db.query(
      `SELECT product_id, sku, name, quantity, unit_price, line_total, discount, tax
       FROM order_items WHERE order_id = $1 ORDER BY id`,
      [id],
    );
    return { ...order, items: items.map((item) => ({ ...item, product_id: Number(item.product_id) })) };
  }
}
