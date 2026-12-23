<?php

namespace App\Services;

use App\Models\Cart;
use App\Models\Coupon;
use App\Models\InventoryMovement;
use App\Models\Order;
use App\Models\PriceTier;
use App\Models\Product;
use App\Models\TaxRate;

/**
 * Cart pricing. Every lookup is its own query per cart line, and money is a
 * float rounded to two decimals at each step.
 */
class PriceCalculator
{
    public function unitPrice(Product $product, int $quantity): float
    {
        $tier = PriceTier::where('product_id', $product->id)
            ->where('min_qty', '<=', $quantity)
            ->orderByDesc('min_qty')
            ->first();

        return (float) ($tier ? $tier->price : $product->price);
    }

    public function stock(int $productId): int
    {
        return (int) InventoryMovement::where('product_id', $productId)->sum('delta');
    }

    public function subtotal(Cart $cart): float
    {
        $subtotal = 0.0;
        foreach ($cart->items()->get() as $item) {
            $subtotal += round($this->unitPrice($item->product, $item->quantity) * $item->quantity, 2);
        }

        return round($subtotal, 2);
    }

    /** Returns the coupon if it can be used for this subtotal, otherwise null. */
    public function usableCoupon(?string $code, float $subtotal): ?Coupon
    {
        if ($code === null) {
            return null;
        }

        $coupon = Coupon::whereRaw('LOWER(code) = ?', [strtolower($code)])->first();

        if (! $coupon || ! $coupon->active) {
            return null;
        }
        if ($coupon->expires_at !== null && now()->gte($coupon->expires_at)) {
            return null;
        }
        if ($subtotal < (float) $coupon->min_subtotal) {
            return null;
        }
        if ($coupon->max_redemptions !== null) {
            $used = Order::where('coupon_code', $coupon->code)->where('status', 'paid')->count();
            if ($used >= $coupon->max_redemptions) {
                return null;
            }
        }

        return $coupon;
    }

    public function quote(Cart $cart, string $state): array
    {
        $lines = [];
        $units = 0;
        foreach ($cart->items()->get() as $item) {
            $product = $item->product;
            $unitPrice = $this->unitPrice($product, $item->quantity);
            $units += $item->quantity;
            $lines[] = [
                'product_id' => $product->id,
                'sku' => $product->sku,
                'name' => $product->name,
                'quantity' => $item->quantity,
                'unit_price' => $unitPrice,
                'line_total' => round($unitPrice * $item->quantity, 2),
                'tax_class' => $product->category->tax_class,
                'in_stock' => $this->stock($product->id) >= $item->quantity,
            ];
        }

        $subtotal = round(array_sum(array_column($lines, 'line_total')), 2);
        $coupon = $this->usableCoupon($cart->coupon_code, $subtotal);
        $discount = 0.0;
        if ($coupon) {
            $discount = $coupon->type === 'percent'
                ? round($subtotal * (float) $coupon->value / 100, 2)
                : min((float) $coupon->value, $subtotal);
        }

        // The discount is spread over the lines by value; the last line takes
        // whatever rounding leaves over.
        $remaining = $discount;
        $tax = 0.0;
        $last = count($lines) - 1;
        foreach ($lines as $i => &$line) {
            $line['discount'] = $i === $last
                ? round($remaining, 2)
                : round($line['line_total'] * $discount / $subtotal, 2);
            $remaining -= $line['discount'];

            $rate = TaxRate::where('state', $state)->where('tax_class', $line['tax_class'])->first();
            $line['tax'] = round(($line['line_total'] - $line['discount']) * (float) ($rate->rate ?? 0), 2);
            $tax += $line['tax'];
        }
        unset($line);

        $shipping = $subtotal - $discount >= 100 ? 0.0 : round(5.99 + 0.50 * ($units - 1), 2);

        return [
            'lines' => $lines,
            'coupon_code' => $coupon?->code,
            'subtotal' => $subtotal,
            'discount' => $discount,
            'tax' => round($tax, 2),
            'shipping' => $shipping,
            'total' => round($subtotal - $discount + $tax + $shipping, 2),
        ];
    }

    public static function money(float|string $amount): string
    {
        return number_format((float) $amount, 2, '.', '');
    }
}
