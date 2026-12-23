<?php

namespace App\Http\Controllers;

use App\Models\InventoryMovement;
use App\Models\Order;
use App\Models\OrderItem;
use App\Services\PriceCalculator;
use Illuminate\Http\Request;
use Stripe\Exception\ApiErrorException;
use Stripe\Exception\CardException;
use Stripe\Exception\InvalidRequestException;
use Stripe\StripeClient;

class CheckoutController extends Controller
{
    public function quote(Request $request, string $cart)
    {
        $data = $request->validate(['state' => 'bail|required|string|size:2']);
        $cart = $this->findOpenCart($cart);
        $quote = $this->prices->quote($cart, strtoupper($data['state']));
        if ($quote['lines'] === []) {
            return $this->error(422, 'Cart is empty.');
        }

        return response()->json([
            'cart_id' => $cart->id,
            'currency' => 'usd',
            'items' => array_map(fn ($line) => [
                'product_id' => $line['product_id'],
                'sku' => $line['sku'],
                'name' => $line['name'],
                'quantity' => $line['quantity'],
                'unit_price' => PriceCalculator::money($line['unit_price']),
                'line_total' => PriceCalculator::money($line['line_total']),
                'discount' => PriceCalculator::money($line['discount']),
                'tax' => PriceCalculator::money($line['tax']),
                'in_stock' => $line['in_stock'],
            ], $quote['lines']),
            'coupon_code' => $quote['coupon_code'],
            'subtotal' => PriceCalculator::money($quote['subtotal']),
            'discount' => PriceCalculator::money($quote['discount']),
            'tax' => PriceCalculator::money($quote['tax']),
            'shipping' => PriceCalculator::money($quote['shipping']),
            'total' => PriceCalculator::money($quote['total']),
        ]);
    }

    /**
     * Known problem: the cart is read, charged and only then marked converted.
     * Nothing holds it in between, so two overlapping requests both pass the
     * status check and the card is charged twice.
     */
    public function store(Request $request, StripeClient $stripe)
    {
        $data = $request->validate([
            'cart_id' => 'bail|required|string',
            'email' => 'bail|required|string|max:255|email:filter',
            'state' => 'bail|required|string|size:2',
            'payment_method' => 'bail|required|string|max:255',
        ]);
        $cart = $this->findOpenCart($data['cart_id']);
        $state = strtoupper($data['state']);
        $quote = $this->prices->quote($cart, $state);
        if ($quote['lines'] === []) {
            return $this->error(422, 'Cart is empty.');
        }
        foreach ($quote['lines'] as $line) {
            if (! $line['in_stock']) {
                return $this->error(422, 'Insufficient stock.');
            }
        }

        try {
            $payment = $stripe->paymentIntents->create([
                'amount' => (int) round($quote['total'] * 100),
                'currency' => 'usd',
                'payment_method' => $data['payment_method'],
                'confirm' => true,
                'automatic_payment_methods' => ['enabled' => true, 'allow_redirects' => 'never'],
                'metadata' => ['cart_id' => $cart->id],
            ]);
        } catch (CardException) {
            return $this->error(402, 'Your card was declined.');
        } catch (InvalidRequestException) {
            return $this->error(422, 'The payment method is invalid.');
        } catch (ApiErrorException $e) {
            report($e);

            return $this->error(502, 'Payment provider unavailable. Please retry.');
        }
        if ($payment->status !== 'succeeded') {
            return $this->error(402, 'Payment requires additional authentication.');
        }

        $order = Order::create([
            'cart_id' => $cart->id,
            'email' => $data['email'],
            'state' => $state,
            'status' => 'paid',
            'currency' => 'usd',
            'subtotal' => $quote['subtotal'],
            'discount' => $quote['discount'],
            'tax' => $quote['tax'],
            'shipping' => $quote['shipping'],
            'total' => $quote['total'],
            'coupon_code' => $quote['coupon_code'],
            'payment_intent_id' => $payment->id,
        ]);
        foreach ($quote['lines'] as $line) {
            OrderItem::create([
                'order_id' => $order->id,
                'product_id' => $line['product_id'],
                'sku' => $line['sku'],
                'name' => $line['name'],
                'quantity' => $line['quantity'],
                'unit_price' => $line['unit_price'],
                'line_total' => $line['line_total'],
                'discount' => $line['discount'],
                'tax' => $line['tax'],
            ]);
            InventoryMovement::create([
                'product_id' => $line['product_id'],
                'delta' => -$line['quantity'],
                'reason' => 'order',
            ]);
        }
        $cart->update(['status' => 'converted']);

        return response()->json(OrderController::present($order), 201);
    }
}
