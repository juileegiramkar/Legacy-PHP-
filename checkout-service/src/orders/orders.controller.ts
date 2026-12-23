import { Controller, Get, Param } from '@nestjs/common';
import { OrdersService } from './orders.service';

@Controller('api/orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get(':order')
  show(@Param('order') order: string) {
    return this.orders.show(order);
  }
}
