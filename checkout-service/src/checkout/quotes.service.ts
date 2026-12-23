import { Injectable } from '@nestjs/common';
import { type Cart, CartsService } from '../carts/carts.service';
import { CatalogService } from '../catalog/catalog.service';
import { apiError } from '../common/errors';
import { Database, type Queryable } from '../database/database.service';
import { formatCents } from '../pricing/money';
import { priceCart, type Quote, subtotalOf } from '../pricing/pricing';

export interface StockedQuote extends Quote {
  /** Product ids that cannot be supplied in the quantity asked for. */
  shortages: Set<number>;
}

@Injectable()
export class QuotesService {
  constructor(
    private readonly db: Database,
    private readonly carts: CartsService,
    private readonly catalog: CatalogService,
  ) {}

  async quote(cartId: string, state: string) {
    const cart = await this.carts.findOpen(cartId);
    const quote = await this.price(cart, state);
    return {
      cart_id: cart.id,
      currency: 'usd',
      items: quote.lines.map((line) => ({
        ...presentLine(line),
        in_stock: !quote.shortages.has(line.productId),
      })),
      ...presentTotals(quote),
    };
  }

  async price(cart: Cart, state: string, db: Queryable = this.db): Promise<StockedQuote> {
    const items = await this.carts.items(cart.id, db);
    if (items.length === 0) throw apiError(422, 'Cart is empty.');

    // One at a time: inside a transaction these share a single connection.
    const coupon = await this.catalog.usableCoupon(cart.coupon_code, subtotalOf(items), db);
    const rates = await this.catalog.taxRates(state, db);
    const stock = await this.catalog.stock(
      items.map((item) => item.product.id),
      db,
    );
    const short = items.filter((item) => (stock.get(item.product.id) ?? 0) < item.quantity);
    return { ...priceCart(items, coupon, rates), shortages: new Set(short.map((item) => item.product.id)) };
  }
}

export function presentLine(line: Quote['lines'][number]) {
  return {
    product_id: line.productId,
    sku: line.sku,
    name: line.name,
    quantity: line.quantity,
    unit_price: formatCents(line.unitPriceCents),
    line_total: formatCents(line.lineTotalCents),
    discount: formatCents(line.discountCents),
    tax: formatCents(line.taxCents),
  };
}

export function presentTotals(quote: Omit<Quote, 'lines'>) {
  return {
    coupon_code: quote.couponCode,
    subtotal: formatCents(quote.subtotalCents),
    discount: formatCents(quote.discountCents),
    tax: formatCents(quote.taxCents),
    shipping: formatCents(quote.shippingCents),
    total: formatCents(quote.totalCents),
  };
}
