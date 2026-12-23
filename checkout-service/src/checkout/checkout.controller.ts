import { Controller, Get, Param, Query } from '@nestjs/common';
import { normaliseState } from '../common/state';
import { length, string, validate } from '../common/validation';
import { QuotesService } from './quotes.service';

@Controller('api/checkout')
export class CheckoutController {
  constructor(private readonly quotes: QuotesService) {}

  @Get(':cart/quote')
  quote(@Param('cart') cart: string, @Query() query: unknown) {
    const input = validate(query, { state: [string, length(2)] });
    return this.quotes.quote(cart, normaliseState(input.state as string));
  }
}
