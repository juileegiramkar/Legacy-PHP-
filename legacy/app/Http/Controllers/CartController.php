<?php

namespace App\Http\Controllers;

use App\Models\Cart;
use App\Models\CartItem;
use App\Models\Product;
use App\Services\PriceCalculator;
use Illuminate\Http\Request;

class CartController extends Controller
{
    public function store()
    {
        $cart = Cart::create(['status' => 'open']);

        return response()->json($this->present($cart), 201);
    }

    public function show(string $cart)
    {
        return response()->json($this->present($this->findCart($cart)));
    }

    public function addItem(Request $request, string $cart)
    {
        $data = $request->validate([
            'product_id' => 'bail|required|integer',
            'quantity' => 'bail|required|integer|min:1|max:99',
        ]);
        $cart = $this->findOpenCart($cart);

        $product = Product::find((int) $data['product_id']);
        if (! $product || ! $product->active) {
            return $this->error(422, 'Product is not available.');
        }

        $item = CartItem::where('cart_id', $cart->id)->where('product_id', $product->id)->first();
        $quantity = (int) $data['quantity'] + ($item->quantity ?? 0);
        if ($quantity > 99) {
            return $this->error(422, 'No more than 99 of one product can be ordered.');
        }
        if ($this->prices->stock($product->id) < $quantity) {
            return $this->error(422, 'Insufficient stock.');
        }

        if ($item) {
            $item->update(['quantity' => $quantity]);
        } else {
            CartItem::create(['cart_id' => $cart->id, 'product_id' => $product->id, 'quantity' => $quantity]);
        }

        return response()->json($this->present($cart), 201);
    }

    public function removeItem(string $cart, string $item)
    {
        $cart = $this->findOpenCart($cart);
        $row = ctype_digit($item) && strlen($item) < 19
            ? CartItem::where('cart_id', $cart->id)->where('id', $item)->first()
            : null;
        if (! $row) {
            return $this->error(404, 'Cart item not found.');
        }
        $row->delete();

        return response()->json($this->present($cart));
    }

    public function applyCoupon(Request $request, string $cart)
    {
        $data = $request->validate(['code' => 'bail|required|string|max:64']);
        $cart = $this->findOpenCart($cart);

        $coupon = $this->prices->usableCoupon($data['code'], $this->prices->subtotal($cart));
        if (! $coupon) {
            return $this->error(422, 'Coupon is not valid for this cart.');
        }
        $cart->update(['coupon_code' => $coupon->code]);

        return response()->json($this->present($cart));
    }

    private function present(Cart $cart): array
    {
        $items = [];
        $subtotal = 0.0;
        foreach ($cart->items()->get() as $item) {
            $unitPrice = $this->prices->unitPrice($item->product, $item->quantity);
            $lineTotal = round($unitPrice * $item->quantity, 2);
            $subtotal += $lineTotal;
            $items[] = [
                'id' => $item->id,
                'product_id' => $item->product_id,
                'sku' => $item->product->sku,
                'name' => $item->product->name,
                'quantity' => $item->quantity,
                'unit_price' => PriceCalculator::money($unitPrice),
                'line_total' => PriceCalculator::money($lineTotal),
            ];
        }

        return [
            'id' => $cart->id,
            'status' => $cart->status,
            'coupon_code' => $cart->coupon_code,
            'items' => $items,
            'subtotal' => PriceCalculator::money($subtotal),
        ];
    }
}
