import { multiplyDivide } from './money';

export interface PriceTier {
  minQty: number;
  priceCents: number;
}

export interface Product {
  id: number;
  sku: string;
  name: string;
  priceCents: number;
  taxClass: string;
  active: boolean;
  /** Highest quantity first. */
  tiers: PriceTier[];
}

export interface Coupon {
  code: string;
  type: 'percent' | 'fixed';
  /** Hundredths: a percent coupon of 1550 is 15.5%, a fixed coupon of 500 is $5.00. */
  value: number;
  minSubtotalCents: number;
  maxRedemptions: number | null;
  /** Milliseconds since the epoch. */
  expiresAt: number | null;
  active: boolean;
}

/** Tax class → rate in hundred-thousandths, so 7.25% is 7250. */
export type TaxRates = Record<string, number>;

export interface CartLine {
  product: Product;
  quantity: number;
}

export interface QuoteLine {
  productId: number;
  sku: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  discountCents: number;
  taxCents: number;
}

export interface Quote {
  lines: QuoteLine[];
  couponCode: string | null;
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  shippingCents: number;
  totalCents: number;
}

export function unitPrice(product: Product, quantity: number): number {
  return product.tiers.find((tier) => tier.minQty <= quantity)?.priceCents ?? product.priceCents;
}

export function subtotalOf(lines: CartLine[]): number {
  return lines.reduce((sum, { product, quantity }) => sum + unitPrice(product, quantity) * quantity, 0);
}

/** Checks everything about a coupon except how often it has been redeemed. */
export function couponApplies(coupon: Coupon, subtotalCents: number, now: number): boolean {
  return (
    coupon.active &&
    (coupon.expiresAt === null || now < coupon.expiresAt) &&
    subtotalCents >= coupon.minSubtotalCents
  );
}

export function priceCart(cart: CartLine[], coupon: Coupon | null, rates: TaxRates): Quote {
  const subtotalCents = subtotalOf(cart);
  const discountCents = coupon ? discountFor(coupon, subtotalCents) : 0;

  // The discount is spread over the lines by value and the last line takes the
  // remainder. That remainder can be negative by a cent or two, as it was in PHP.
  let remaining = discountCents;
  const lines = cart.map(({ product, quantity }, index): QuoteLine => {
    const unitPriceCents = unitPrice(product, quantity);
    const lineTotalCents = unitPriceCents * quantity;
    const lineDiscount =
      index === cart.length - 1 ? remaining : multiplyDivide(lineTotalCents, discountCents, subtotalCents);
    remaining -= lineDiscount;
    return {
      productId: product.id,
      sku: product.sku,
      name: product.name,
      quantity,
      unitPriceCents,
      lineTotalCents,
      discountCents: lineDiscount,
      taxCents: multiplyDivide(lineTotalCents - lineDiscount, rates[product.taxClass] ?? 0, 100_000),
    };
  });

  const taxCents = lines.reduce((sum, line) => sum + line.taxCents, 0);
  const units = lines.reduce((sum, line) => sum + line.quantity, 0);
  const shippingCents = shipsFree(subtotalCents, discountCents) ? 0 : 599 + 50 * (units - 1);
  return {
    lines,
    couponCode: coupon?.code ?? null,
    subtotalCents,
    discountCents,
    taxCents,
    shippingCents,
    totalCents: subtotalCents - discountCents + taxCents + shippingCents,
  };
}

function discountFor(coupon: Coupon, subtotalCents: number): number {
  return coupon.type === 'percent'
    ? multiplyDivide(subtotalCents, coupon.value, 10_000)
    : Math.min(coupon.value, subtotalCents);
}

/**
 * Deliberately done in floating-point dollars. PHP compares it that way, so
 * some discounted orders of exactly $100.00 come out as 99.99999999999999 and
 * pay for shipping. Both versions have to agree while either can serve a cart;
 * once PHP is retired this can become a comparison in cents.
 */
function shipsFree(subtotalCents: number, discountCents: number): boolean {
  return subtotalCents / 100 - discountCents / 100 >= 100;
}
