import { createHash, randomUUID } from 'node:crypto';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import { CartsService } from '../carts/carts.service';
import { apiError } from '../common/errors';
import { isUuid } from '../common/ids';
import { CONFIG, type Config } from '../config';
import { Database, type Queryable } from '../database/database.service';
import { OrdersService } from '../orders/orders.service';
import { type Charge, type ChargeResult, PaymentsService } from '../payments/payments.service';
import { toCents } from '../pricing/money';
import { QuotesService } from './quotes.service';

export interface CheckoutRequest {
  cartId: string;
  email: string;
  state: string;
  paymentMethod: string;
}

export interface CheckoutResponse {
  status: number;
  body: unknown;
  replayed: boolean;
}

interface AttemptRow {
  request_hash: string;
  order_id: string;
  status: 'in_progress' | 'unresolved' | 'completed';
  owned: boolean;
  response_status: number;
  response_body: unknown;
}

const IN_PROGRESS = 'This checkout is already being processed.';

/** Stripe forgets idempotency keys after 24 hours. Past this age a retry could charge again. */
const SAFE_RETRY_WINDOW = '23 hours';

/**
 * Checkout in three steps, so that no database lock is held while Stripe works
 * and a crash at any point can be picked up again:
 *
 *   1. claim   – one transaction records the attempt, takes the cart, creates a
 *                pending order and reserves the stock
 *   2. charge  – Stripe is called with an idempotency key made from the order id
 *   3. settle  – one transaction marks the order paid, or undoes step 1
 *
 * If step 2 gives no clear answer the attempt stays unresolved and keeps the
 * cart. A retry or the recovery job repeats steps 2 and 3 for the same order,
 * unless Stripe's webhook reports the outcome first.
 */
@Injectable()
export class CheckoutService {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly db: Database,
    private readonly carts: CartsService,
    private readonly quotes: QuotesService,
    private readonly orders: OrdersService,
    private readonly payments: PaymentsService,
  ) {}

  async checkout(request: CheckoutRequest, clientKey: string | undefined): Promise<CheckoutResponse> {
    if (!isUuid(request.cartId)) throw apiError(404, 'Cart not found.');
    const cartId = request.cartId.toLowerCase();
    // Without a key from the client, the cart itself identifies the attempt.
    const key = clientKey === undefined ? `cart:${cartId}` : `key:${clientKey}`;

    const claim = await this.claim(key, { ...request, cartId });
    if ('response' in claim) return claim.response;
    return this.chargeAndSettle(key, claim.charge);
  }

  /** Finishes attempts whose owner crashed or never got an answer from Stripe. */
  async recover(): Promise<number> {
    const { rows } = await this.db.query<{ idempotency_key: string; order_id: string }>(
      `UPDATE checkout_attempts SET status = 'in_progress', recover_after = now() + make_interval(secs => $1)
       WHERE idempotency_key IN (
         SELECT idempotency_key FROM checkout_attempts
         WHERE status <> 'completed' AND recover_after < now() AND created_at > now() - $2::interval
         ORDER BY recover_after LIMIT 20 FOR UPDATE SKIP LOCKED)
       RETURNING idempotency_key, order_id`,
      [this.config.recoveryDelaySeconds, SAFE_RETRY_WINDOW],
    );
    for (const row of rows) {
      try {
        await this.chargeAndSettle(row.idempotency_key, await this.chargeFor(row.order_id, this.db));
      } catch (error) {
        console.error(`recovery of order ${row.order_id} failed, will try again:`, (error as Error).message);
      }
    }
    return rows.length;
  }

  private async claim(key: string, request: CheckoutRequest): Promise<{ response: CheckoutResponse } | { charge: Charge }> {
    const hash = createHash('sha256')
      .update(JSON.stringify([request.cartId, request.email, request.state, request.paymentMethod]))
      .digest('hex');

    return this.db.transaction(async (tx) => {
      const orderId = randomUUID();
      // A second request with the same key waits here until the first commits.
      const { rowCount } = await tx.query(
        `INSERT INTO checkout_attempts
           (idempotency_key, request_hash, cart_id, order_id, payment_method, status, recover_after)
         VALUES ($1, $2, $3, $4, $5, 'in_progress', now() + make_interval(secs => $6))
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [key, hash, request.cartId, orderId, request.paymentMethod, this.config.recoveryDelaySeconds],
      );
      if (!rowCount) return this.resume(tx, key, hash);

      await this.placeOrder(tx, orderId, request);
      return { charge: await this.chargeFor(orderId, tx) };
    });
  }

  private async resume(tx: Queryable, key: string, hash: string): Promise<{ response: CheckoutResponse } | { charge: Charge }> {
    const { rows } = await tx.query<AttemptRow & { expired: boolean }>(
      `SELECT request_hash, order_id, status, response_status, response_body,
              status = 'in_progress' AND recover_after > now() AS owned,
              created_at < now() - $2::interval AS expired
       FROM checkout_attempts WHERE idempotency_key = $1 FOR UPDATE`,
      [key, SAFE_RETRY_WINDOW],
    );
    const attempt = rows[0];
    // The attempt we collided with was removed when it finished, or is a different cart payment in flight.
    if (!attempt || (key.startsWith('cart:') && attempt.request_hash !== hash)) throw apiError(409, IN_PROGRESS);
    if (attempt.request_hash !== hash) {
      throw apiError(422, 'This idempotency key was already used for a different request.');
    }
    if (attempt.status === 'completed') {
      return { response: { status: attempt.response_status, body: attempt.response_body, replayed: true } };
    }
    if (attempt.owned) throw apiError(409, IN_PROGRESS);
    if (attempt.expired) throw apiError(409, 'This checkout needs a manual review. Please contact support.');

    await tx.query(
      `UPDATE checkout_attempts SET status = 'in_progress', recover_after = now() + make_interval(secs => $2)
       WHERE idempotency_key = $1`,
      [key, this.config.recoveryDelaySeconds],
    );
    return { charge: await this.chargeFor(attempt.order_id, tx) };
  }

  private async placeOrder(tx: Queryable, orderId: string, request: CheckoutRequest): Promise<void> {
    const cart = await this.carts.findOpen(request.cartId, tx, true);
    // Checkouts that share a product or a limited coupon take turns from here,
    // so the last unit or redemption cannot be given away twice.
    await tx.query(
      `SELECT id FROM products WHERE id IN (SELECT product_id FROM cart_items WHERE cart_id = $1)
       ORDER BY id FOR NO KEY UPDATE`,
      [cart.id],
    );
    await tx.query('SELECT id FROM coupons WHERE code = $1 AND max_redemptions IS NOT NULL FOR NO KEY UPDATE', [
      cart.coupon_code,
    ]);
    const quote = await this.quotes.price(cart, request.state, tx);
    if (quote.shortages.size > 0) throw apiError(422, 'Insufficient stock.');

    const dollars = (cents: number) => cents / 100;
    await tx.query(
      `INSERT INTO orders (id, cart_id, email, state, status, currency, subtotal, discount, tax, shipping, total,
                           coupon_code, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'pending', 'usd', $5, $6, $7, $8, $9, $10,
               now() AT TIME ZONE 'utc', now() AT TIME ZONE 'utc')`,
      [
        orderId,
        cart.id,
        request.email,
        request.state,
        ...[quote.subtotalCents, quote.discountCents, quote.taxCents, quote.shippingCents, quote.totalCents].map(dollars),
        quote.couponCode,
      ],
    );
    await tx.query(
      `INSERT INTO order_items (order_id, product_id, sku, name, quantity, unit_price, line_total, discount, tax)
       SELECT $1, * FROM unnest($2::bigint[], $3::text[], $4::text[], $5::int[],
                                $6::numeric[], $7::numeric[], $8::numeric[], $9::numeric[])`,
      [
        orderId,
        quote.lines.map((line) => line.productId),
        quote.lines.map((line) => line.sku),
        quote.lines.map((line) => line.name),
        quote.lines.map((line) => line.quantity),
        quote.lines.map((line) => dollars(line.unitPriceCents)),
        quote.lines.map((line) => dollars(line.lineTotalCents)),
        quote.lines.map((line) => dollars(line.discountCents)),
        quote.lines.map((line) => dollars(line.taxCents)),
      ],
    );
    await this.moveStock(tx, orderId, -1, 'order');
    // PHP treats any status but "open" as already checked out, so it will not
    // touch the cart while this payment is under way.
    await this.setCartStatus(tx, cart.id, 'processing');
  }

  private async chargeAndSettle(key: string, charge: Charge): Promise<CheckoutResponse> {
    const result = await this.payments.charge(charge);
    if (result.outcome !== 'unknown') return this.settle(charge.orderId, result);

    console.error(`payment for order ${charge.orderId} is unresolved: ${result.reason}`);
    const { rowCount } = await this.db.query(
      `UPDATE checkout_attempts SET status = 'unresolved', recover_after = now() + make_interval(secs => $2)
       WHERE idempotency_key = $1 AND order_id = $3 AND status = 'in_progress'`,
      [key, this.config.recoveryDelaySeconds, charge.orderId],
    );
    if (!rowCount) {
      // A webhook settled the order while we were waiting for the lost answer.
      const order = await this.orders.show(charge.orderId);
      if (order.status === 'paid') return { status: 201, body: order, replayed: false };
    }
    throw apiError(502, 'Payment provider unavailable. Please retry.');
  }

  /**
   * Records how a payment ended. The request that made it, the recovery job and
   * Stripe's webhook may all report the same payment, in any order. The first
   * one settles the order and the others change nothing.
   */
  async settle(orderId: string, result: Exclude<ChargeResult, { outcome: 'unknown' }>): Promise<CheckoutResponse> {
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query<AttemptRow & { idempotency_key: string }>(
        `SELECT idempotency_key, status, response_status, response_body
         FROM checkout_attempts WHERE order_id = $1 FOR UPDATE`,
        [orderId],
      );
      const attempt = rows[0];
      if (attempt?.status === 'completed') {
        this.warnIfPaidAfterFailure(orderId, result, attempt.response_status !== 201);
        return { status: attempt.response_status, body: attempt.response_body, replayed: false };
      }

      const paid = result.outcome === 'paid';
      const { rows: settled } = await tx.query<{ cart_id: string }>(
        `UPDATE orders SET status = $2, payment_intent_id = $3, updated_at = now() AT TIME ZONE 'utc'
         WHERE id = $1 AND status = 'pending' RETURNING cart_id`,
        [orderId, paid ? 'paid' : 'payment_failed', paid ? result.paymentIntentId : null],
      );
      if (settled[0]) {
        if (!paid) await this.moveStock(tx, orderId, 1, 'payment_failed');
        await this.setCartStatus(tx, settled[0].cart_id, paid ? 'converted' : 'open');
      }

      const order = await this.orders.show(orderId, tx);
      this.warnIfPaidAfterFailure(orderId, result, order.status === 'payment_failed');
      const status = paid ? 201 : result.status;
      const body = paid ? order : { message: result.message };
      if (attempt?.idempotency_key.startsWith('cart:')) {
        // Nobody can ask for this response again: the next request is judged by the cart's status.
        await tx.query('DELETE FROM checkout_attempts WHERE order_id = $1', [orderId]);
      } else {
        await tx.query(
          `UPDATE checkout_attempts SET status = 'completed', response_status = $2, response_body = $3
           WHERE order_id = $1`,
          [orderId, status, JSON.stringify(body)],
        );
      }
      return { status, body, replayed: false };
    });
  }

  /** Should never happen. If it does, someone has paid for an order that was given up, and needs a refund. */
  private warnIfPaidAfterFailure(orderId: string, result: ChargeResult, failed: boolean): void {
    if (result.outcome === 'paid' && failed) {
      console.error(`order ${orderId} failed but payment ${result.paymentIntentId} succeeded: refund it by hand`);
    }
  }

  private async chargeFor(orderId: string, db: Queryable): Promise<Charge> {
    const { rows } = await db.query<{ cart_id: string; total: string; payment_method: string }>(
      `SELECT o.cart_id, o.total, a.payment_method
       FROM orders o JOIN checkout_attempts a ON a.order_id = o.id WHERE o.id = $1`,
      [orderId],
    );
    const row = rows[0];
    if (!row) throw new HttpException({ message: 'Server Error' }, 500);
    return { orderId, cartId: row.cart_id, amountCents: toCents(row.total), paymentMethod: row.payment_method };
  }

  private async moveStock(tx: Queryable, orderId: string, sign: 1 | -1, reason: string): Promise<void> {
    await tx.query(
      `INSERT INTO inventory_movements (product_id, delta, reason, created_at)
       SELECT product_id, $2 * quantity, $3, now() AT TIME ZONE 'utc' FROM order_items WHERE order_id = $1`,
      [orderId, sign, reason],
    );
  }

  private async setCartStatus(tx: Queryable, cartId: string, status: string): Promise<void> {
    await tx.query(`UPDATE carts SET status = $2, updated_at = now() AT TIME ZONE 'utc' WHERE id = $1`, [cartId, status]);
  }
}
