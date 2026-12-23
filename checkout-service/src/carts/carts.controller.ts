import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { integer, max, maxLength, min, string, toInteger, validate } from '../common/validation';
import { CartsService } from './carts.service';

@Controller('api/carts')
export class CartsController {
  constructor(private readonly carts: CartsService) {}

  @Post()
  create() {
    return this.carts.create();
  }

  @Get(':cart')
  show(@Param('cart') cart: string) {
    return this.carts.show(cart);
  }

  @Post(':cart/items')
  addItem(@Param('cart') cart: string, @Body() body: unknown) {
    const input = validate(body, { product_id: [integer], quantity: [integer, min(1), max(99)] });
    return this.carts.addItem(cart, toInteger(input.product_id)!, toInteger(input.quantity)!);
  }

  @Delete(':cart/items/:item')
  removeItem(@Param('cart') cart: string, @Param('item') item: string) {
    return this.carts.removeItem(cart, item);
  }

  @Post(':cart/coupon')
  @HttpCode(200)
  applyCoupon(@Param('cart') cart: string, @Body() body: unknown) {
    const input = validate(body, { code: [string, maxLength(64)] });
    return this.carts.applyCoupon(cart, input.code as string);
  }
}
