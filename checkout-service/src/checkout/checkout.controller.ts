import { Body, Controller, Get, Headers, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { apiError } from '../common/errors';
import { normaliseState } from '../common/state';
import { email, length, maxLength, string, validate } from '../common/validation';
import { CheckoutService } from './checkout.service';
import { QuotesService } from './quotes.service';

@Controller('api/checkout')
export class CheckoutController {
  constructor(
    private readonly quotes: QuotesService,
    private readonly checkouts: CheckoutService,
  ) {}

  @Get(':cart/quote')
  quote(@Param('cart') cart: string, @Query() query: unknown) {
    const input = validate(query, { state: [string, length(2)] });
    return this.quotes.quote(cart, normaliseState(input.state as string));
  }

  @Post()
  async checkout(
    @Body() body: unknown,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (idempotencyKey !== undefined && (idempotencyKey === '' || idempotencyKey.length > 255)) {
      throw apiError(422, 'The Idempotency-Key header must be between 1 and 255 characters.');
    }
    const input = validate(body, {
      cart_id: [string],
      email: [string, maxLength(255), email],
      state: [string, length(2)],
      payment_method: [string, maxLength(255)],
    }) as Record<'cart_id' | 'email' | 'state' | 'payment_method', string>;

    const result = await this.checkouts.checkout(
      {
        cartId: input.cart_id,
        email: input.email,
        state: normaliseState(input.state),
        paymentMethod: input.payment_method,
      },
      idempotencyKey,
    );
    response.status(result.status);
    if (result.replayed) response.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }
}
