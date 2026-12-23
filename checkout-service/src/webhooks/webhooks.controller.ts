import { Controller, Headers, HttpCode, Post, type RawBodyRequest, Req } from '@nestjs/common';
import type { Request } from 'express';
import { apiError } from '../common/errors';
import { PaymentsService } from '../payments/payments.service';
import { WebhooksService } from './webhooks.service';

@Controller('api/webhooks/stripe')
export class WebhooksController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly webhooks: WebhooksService,
  ) {}

  /** Any answer but 2xx makes Stripe send the event again later. */
  @Post()
  @HttpCode(200)
  async receive(@Req() request: RawBodyRequest<Request>, @Headers('stripe-signature') signature: string | undefined) {
    // The signature covers the exact bytes Stripe sent, so the parsed body will not do.
    const event = this.payments.verifyEvent(request.rawBody, signature);
    if (!event) throw apiError(400, 'Invalid signature.');
    await this.webhooks.handle(event);
    return { received: true };
  }
}
