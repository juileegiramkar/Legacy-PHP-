import { Inject, Injectable } from '@nestjs/common';
import Stripe from 'stripe';
import { apiError } from '../common/errors';
import { CONFIG, type Config } from '../config';

export interface Charge {
  orderId: string;
  cartId: string;
  amountCents: number;
  paymentMethod: string;
}

/**
 * `unknown` means we cannot tell whether the card was charged. The only safe
 * next step is to ask again with the same idempotency key.
 */
export type ChargeResult =
  | { outcome: 'paid'; paymentIntentId: string }
  | { outcome: 'rejected'; status: 402 | 422; message: string }
  | { outcome: 'unknown'; reason: string };

/** Longest a single charge() call can take: two tries at this timeout, plus back-off. */
const TIMEOUT_MS = 10_000;

@Injectable()
export class PaymentsService {
  private readonly stripe: Stripe;
  private readonly webhookSecret: string | undefined;

  constructor(@Inject(CONFIG) config: Config) {
    if (!/^(sk|rk)_test_/.test(config.stripeSecretKey)) {
      throw new Error('STRIPE_SECRET_KEY must be a Stripe test-mode key (sk_test_…)');
    }
    this.webhookSecret = config.stripeWebhookSecret;
    const base = config.stripeApiBase ? new URL(config.stripeApiBase) : undefined;
    this.stripe = new Stripe(config.stripeSecretKey, {
      timeout: TIMEOUT_MS,
      maxNetworkRetries: 1,
      ...(base && { host: base.hostname, port: base.port, protocol: base.protocol === 'http:' ? 'http' : 'https' }),
    });
  }

  /** Safe to call any number of times for one order: Stripe takes the payment once. */
  async charge({ orderId, cartId, amountCents, paymentMethod }: Charge): Promise<ChargeResult> {
    try {
      const payment = await this.stripe.paymentIntents.create(
        {
          amount: amountCents,
          currency: 'usd',
          payment_method: paymentMethod,
          confirm: true,
          automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
          metadata: { cart_id: cartId, order_id: orderId },
        },
        { idempotencyKey: `checkout-order-${orderId}` },
      );
      return payment.status === 'succeeded'
        ? { outcome: 'paid', paymentIntentId: payment.id }
        : { outcome: 'rejected', status: 402, message: 'Payment requires additional authentication.' };
    } catch (error) {
      if (error instanceof Stripe.errors.StripeCardError) {
        return { outcome: 'rejected', status: 402, message: 'Your card was declined.' };
      }
      if (error instanceof Stripe.errors.StripeInvalidRequestError) {
        return { outcome: 'rejected', status: 422, message: 'The payment method is invalid.' };
      }
      return { outcome: 'unknown', reason: (error as Error).message };
    }
  }

  /** The event if Stripe signed it within the last five minutes, otherwise null. */
  verifyEvent(rawBody: Buffer | undefined, signature: string | undefined): Stripe.Event | null {
    if (!this.webhookSecret) throw apiError(503, 'Webhooks are not configured.');
    if (!rawBody || !signature) return null;
    try {
      return this.stripe.webhooks.constructEvent(rawBody, signature, this.webhookSecret);
    } catch (error) {
      if (error instanceof Stripe.errors.StripeSignatureVerificationError) return null;
      throw error;
    }
  }
}
