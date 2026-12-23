import { formatCents, multiplyDivide, toCents, toScaled } from '../src/pricing/money';
import { type Coupon, priceCart, type Product } from '../src/pricing/pricing';

const product = (id: number, priceCents: number, extra: Partial<Product> = {}): Product => ({
  id, sku: `P${id}`, name: `Product ${id}`, priceCents, taxClass: 'standard', active: true, tiers: [], ...extra,
});
const coupon = (type: Coupon['type'], value: number): Coupon => ({
  code: 'C', type, value, minSubtotalCents: 0, maxRedemptions: null, expiresAt: null, active: true,
});

describe('money', () => {
  it('reads and writes decimals without going through floats', () => {
    expect(toCents('12.50')).toBe(1250);
    expect(toCents('7')).toBe(700);
    expect(toScaled('0.08875', 5)).toBe(8875);
    expect(() => toCents('1.999')).toThrow();
    expect([5, 0, -1, 123456].map(formatCents)).toEqual(['0.05', '0.00', '-0.01', '1234.56']);
  });

  it('rounds halves away from zero, exactly', () => {
    expect(multiplyDivide(200, 8250, 100_000)).toBe(17); // 16.5
    expect(multiplyDivide(-200, 8250, 100_000)).toBe(-17);
    expect(multiplyDivide(9_999_999_999, 9_999_999_999, 9_999_999_999)).toBe(9_999_999_999);
  });
});

describe('priceCart', () => {
  it('uses the best price tier the quantity reaches', () => {
    const mug = product(1, 1250, { tiers: [{ minQty: 24, priceCents: 995 }, { minQty: 6, priceCents: 1125 }] });
    const unit = (quantity: number) => priceCart([{ product: mug, quantity }], null, {}).lines[0]!.unitPriceCents;
    expect([5, 6, 23, 24].map(unit)).toEqual([1250, 1125, 1125, 995]);
  });

  it('gives the last line whatever the rounded shares leave over', () => {
    const cart = [1, 2, 3, 4].map((id) => ({ product: product(id, 5), quantity: 1 }));
    const quote = priceCart(cart, coupon('fixed', 2), {});
    expect(quote.lines.map((line) => line.discountCents)).toEqual([1, 1, 1, -1]);
    expect(quote.discountCents).toBe(2);
  });

  it('never discounts more than the subtotal', () => {
    expect(priceCart([{ product: product(1, 300), quantity: 1 }], coupon('fixed', 500), {}).discountCents).toBe(300);
  });

  it('keeps PHP’s free-shipping boundary, float error included', () => {
    const shipping = (subtotal: number, discount: number) =>
      priceCart([{ product: product(1, subtotal), quantity: 1 }], coupon('fixed', discount), {}).shippingCents;
    expect(shipping(10_500, 500)).toBe(0);
    expect(shipping(9_999, 0)).toBe(599);
    expect(shipping(28_278, 18_278)).toBe(599); // 282.78 - 182.78 = 99.99999999999997 in both languages
  });
});
