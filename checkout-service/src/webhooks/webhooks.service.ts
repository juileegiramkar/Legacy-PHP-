import { Injectable } from '@nestjs/common';
import type Stripe from 'stripe';
import { CheckoutService } from '../checkout/checkout.service';
import { OrdersService } from '../orders/orders.service';
import type { ChargeResult } from '../payments/payments.service';

/**
 * Applies Stripe's account of a payment to our orders. Stripe may send an event
 * more than once, late or out of order, so every change here only moves an order
 * forward from the one state it applies to, and repeating it does nothing.
 *
 * Events that do not belong to an order of ours are accepted and ignored. That
 * includes payments taken by PHP, which records them itself before answering.
 */
@Injectable()
export class WebhooksService {
  constructor(
    private readonly checkouts: CheckoutService,
    private readonly orders: OrdersService,
  ) {}

  async handle(event: Stripe.Event): Promise<void> {
    switch (event.type) {
      case 'payment_intent.succeeded': {
        const payment = event.data.object;
        return this.settle(payment.metadata.order_id, { outcome: 'paid', paymentIntentId: payment.id });
      }
      case 'payment_intent.payment_failed':
        return this.settle(event.data.object.metadata.order_id, {
          outcome: 'rejected',
          status: 402,
          message: 'Your card was declined.',
        });
      case 'charge.refunded':
        return this.refund(event.data.object);
    }
  }

  private async refund(charge: Stripe.Charge): Promise<void> {
    const paymentIntentId = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;
    // `refunded` is only true once the whole amount has gone back.
    if (!charge.refunded || !paymentIntentId) return;
    // A refund can overtake the news of the payment itself. It proves the payment happened.
    await this.settle(charge.metadata.order_id, { outcome: 'paid', paymentIntentId });
    await this.orders.markRefunded(paymentIntentId);
  }

  private async settle(orderId: string | undefined, result: Exclude<ChargeResult, { outcome: 'unknown' }>): Promise<void> {
    if (orderId && (await this.orders.exists(orderId))) await this.checkouts.settle(orderId, result);
  }
}
