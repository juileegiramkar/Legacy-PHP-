<?php

namespace App\Http\Controllers;

use App\Models\Order;
use App\Services\PriceCalculator;
use Illuminate\Support\Str;

class OrderController extends Controller
{
    public function show(string $order)
    {
        $order = Str::isUuid($order) ? Order::find($order) : null;
        if (! $order) {
            return $this->error(404, 'Order not found.');
        }

        return response()->json(self::present($order));
    }

    public static function present(Order $order): array
    {
        return [
            'id' => $order->id,
            'cart_id' => $order->cart_id,
            'status' => $order->status,
            'email' => $order->email,
            'currency' => $order->currency,
            'items' => $order->items()->get()->map(fn ($item) => [
                'product_id' => $item->product_id,
                'sku' => $item->sku,
                'name' => $item->name,
                'quantity' => $item->quantity,
                'unit_price' => PriceCalculator::money($item->unit_price),
                'line_total' => PriceCalculator::money($item->line_total),
                'discount' => PriceCalculator::money($item->discount),
                'tax' => PriceCalculator::money($item->tax),
            ])->all(),
            'coupon_code' => $order->coupon_code,
            'subtotal' => PriceCalculator::money($order->subtotal),
            'discount' => PriceCalculator::money($order->discount),
            'tax' => PriceCalculator::money($order->tax),
            'shipping' => PriceCalculator::money($order->shipping),
            'total' => PriceCalculator::money($order->total),
            'payment_intent_id' => $order->payment_intent_id,
            'created_at' => $order->created_at->format('Y-m-d H:i:s'),
        ];
    }
}
