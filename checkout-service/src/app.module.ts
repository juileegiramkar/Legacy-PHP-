import { Module } from '@nestjs/common';
import { CartsController } from './carts/carts.controller';
import { CartsService } from './carts/carts.service';
import { CatalogService } from './catalog/catalog.service';
import { CheckoutController } from './checkout/checkout.controller';
import { CheckoutService } from './checkout/checkout.service';
import { QuotesService } from './checkout/quotes.service';
import { RecoveryService } from './checkout/recovery.service';
import { CONFIG, loadConfig } from './config';
import { Database } from './database/database.service';
import { HealthController } from './health.controller';
import { OrdersController } from './orders/orders.controller';
import { OrdersService } from './orders/orders.service';
import { PaymentsService } from './payments/payments.service';

@Module({
  controllers: [CartsController, CheckoutController, OrdersController, HealthController],
  providers: [
    { provide: CONFIG, useFactory: () => loadConfig() },
    Database,
    CatalogService,
    CartsService,
    QuotesService,
    OrdersService,
    PaymentsService,
    CheckoutService,
    RecoveryService,
  ],
})
export class AppModule {}
