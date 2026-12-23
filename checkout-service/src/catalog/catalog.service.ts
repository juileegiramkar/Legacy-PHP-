import { Injectable } from '@nestjs/common';
import { Database, type Queryable } from '../database/database.service';
import { toCents, toScaled } from '../pricing/money';
import { type Coupon, couponApplies, type Product, type TaxRates } from '../pricing/pricing';

interface ProductRow {
  id: string;
  sku: string;
  name: string;
  price: string;
  tax_class: string;
  active: boolean;
  tiers: { min_qty: number; price: string }[];
}

interface CouponRow {
  code: string;
  type: 'percent' | 'fixed';
  value: string;
  min_subtotal: string;
  max_redemptions: number | null;
  expires_at_ms: string | null;
  active: boolean;
}

/** Products, stock, tax rates and coupons, each read with one query per request. */
@Injectable()
export class CatalogService {
  constructor(private readonly db: Database) {}

  async products(ids: number[], db: Queryable = this.db): Promise<Map<number, Product>> {
    const { rows } = await db.query<ProductRow>(
      `SELECT p.id, p.sku, p.name, p.price, c.tax_class, p.active,
              COALESCE((SELECT json_agg(json_build_object('min_qty', t.min_qty, 'price', t.price::text)
                                        ORDER BY t.min_qty DESC)
                        FROM price_tiers t WHERE t.product_id = p.id), '[]') AS tiers
       FROM products p JOIN categories c ON c.id = p.category_id
       WHERE p.id = ANY($1)`,
      [ids],
    );
    return new Map(
      rows.map((row) => [
        Number(row.id),
        {
          id: Number(row.id),
          sku: row.sku,
          name: row.name,
          priceCents: toCents(row.price),
          taxClass: row.tax_class,
          active: row.active,
          tiers: row.tiers.map((tier) => ({ minQty: tier.min_qty, priceCents: toCents(tier.price) })),
        },
      ]),
    );
  }

  /** Units on hand. Products without any stock movements are missing from the map. */
  async stock(productIds: number[], db: Queryable = this.db): Promise<Map<number, number>> {
    const { rows } = await db.query<{ product_id: string; stock: string }>(
      'SELECT product_id, sum(delta) AS stock FROM inventory_movements WHERE product_id = ANY($1) GROUP BY product_id',
      [productIds],
    );
    return new Map(rows.map((row) => [Number(row.product_id), Number(row.stock)]));
  }

  async taxRates(state: string, db: Queryable = this.db): Promise<TaxRates> {
    const { rows } = await db.query<{ tax_class: string; rate: string }>(
      'SELECT tax_class, rate FROM tax_rates WHERE state = $1',
      [state],
    );
    return Object.fromEntries(rows.map((row) => [row.tax_class, toScaled(row.rate, 5)]));
  }

  /** The coupon if this cart can use it, otherwise null. */
  async usableCoupon(code: string | null, subtotalCents: number, db: Queryable = this.db): Promise<Coupon | null> {
    if (code === null) return null;
    const coupon = await this.coupon(code, db);
    if (!coupon || !couponApplies(coupon, subtotalCents, Date.now())) return null;
    if (coupon.maxRedemptions !== null && (await this.redemptions(coupon.code, db)) >= coupon.maxRedemptions) {
      return null;
    }
    return coupon;
  }

  private async coupon(code: string, db: Queryable): Promise<Coupon | null> {
    const { rows } = await db.query<CouponRow>(
      `SELECT code, type, value, min_subtotal, max_redemptions, active,
              extract(epoch FROM expires_at) * 1000 AS expires_at_ms
       FROM coupons WHERE lower(code) = lower($1) LIMIT 1`,
      [code],
    );
    const row = rows[0];
    return row
      ? {
          code: row.code,
          type: row.type,
          value: toCents(row.value),
          minSubtotalCents: toCents(row.min_subtotal),
          maxRedemptions: row.max_redemptions,
          expiresAt: row.expires_at_ms === null ? null : Number(row.expires_at_ms),
          active: row.active,
        }
      : null;
  }

  /** Orders still being paid for count too, so a limit holds while payments are in flight. */
  private async redemptions(code: string, db: Queryable): Promise<number> {
    const { rows } = await db.query<{ used: string }>(
      `SELECT count(*) AS used FROM orders WHERE coupon_code = $1 AND status IN ('paid', 'pending')`,
      [code],
    );
    return Number(rows[0]!.used);
  }
}
