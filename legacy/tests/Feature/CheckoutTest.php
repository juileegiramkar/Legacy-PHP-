<?php

namespace Tests\Feature;

use App\Models\Order;
use App\Services\PriceCalculator;
use Tests\TestCase;

class CheckoutTest extends TestCase
{
    public function test_quote_applies_discount_tax_and_shipping(): void
    {
        $cart = $this->cartWith([1 => 2, 3 => 1, 4 => 1]); // 25.00 + 18.35 + 27.05
        $this->postJson("/api/carts/$cart/coupon", ['code' => 'SAVE10'])->assertOk();

        $this->getJson("/api/checkout/$cart/quote?state=ca")->assertOk()->assertJson([
            'subtotal' => '70.40',
            'discount' => '7.04',
            'tax' => '1.80', // 22.50 at 7.25% + 16.51 at 1% + books exempt
            'shipping' => '7.49',
            'total' => '72.65',
        ]);
    }

    public function test_orders_of_100_ship_free(): void
    {
        $cart = $this->cartWith([8 => 1]);
        $this->getJson("/api/checkout/$cart/quote?state=TX")->assertOk()->assertJsonPath('shipping', '0.00');
    }

    public function test_checkout_charges_the_total_and_creates_an_order(): void
    {
        $cart = $this->cartWith([2 => 2]);
        $order = $this->checkout($cart)->assertCreated()->assertJsonPath('status', 'paid')->json();

        $this->assertSame((int) round($order['total'] * 100), $this->stripe->requests[0]['amount']);
        $this->assertSame(999998, app(PriceCalculator::class)->stock(2));
        $this->getJson("/api/orders/{$order['id']}")->assertOk()->assertExactJson($order);
    }

    public function test_a_finished_cart_cannot_be_checked_out_again(): void
    {
        $cart = $this->cartWith([1 => 1]);
        $this->checkout($cart)->assertCreated();
        $this->checkout($cart)->assertStatus(409);
        $this->assertCount(1, $this->stripe->requests);
    }

    public function test_a_declined_card_creates_no_order(): void
    {
        $cart = $this->cartWith([1 => 1]);
        $this->checkout($cart, 'pm_card_visa_chargeDeclined')->assertStatus(402);
        $this->assertSame(0, Order::count());
        $this->checkout($cart)->assertCreated();
    }

    /** Documents the bug that the new service has to fix. */
    public function test_known_bug_overlapping_checkouts_charge_twice(): void
    {
        $cart = $this->cartWith([1 => 1]);
        $this->stripe->duringCharge = fn () => $this->checkout($cart)->assertCreated();
        $this->checkout($cart)->assertCreated();

        $this->assertCount(2, $this->stripe->requests);
        $this->assertSame(2, Order::where('cart_id', $cart)->count());
    }
}
