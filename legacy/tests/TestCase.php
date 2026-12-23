<?php

namespace Tests;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Stripe\ApiRequestor;
use Tests\Support\FakeStripe;

abstract class TestCase extends BaseTestCase
{
    use RefreshDatabase;

    protected bool $seed = true;

    protected FakeStripe $stripe;

    protected function setUp(): void
    {
        parent::setUp();
        ApiRequestor::setHttpClient($this->stripe = new FakeStripe);
    }

    /** @param array<int, int> $items product id => quantity */
    protected function cartWith(array $items): string
    {
        $id = $this->postJson('/api/carts')->assertCreated()->json('id');
        foreach ($items as $productId => $quantity) {
            $this->postJson("/api/carts/$id/items", ['product_id' => $productId, 'quantity' => $quantity])->assertCreated();
        }

        return $id;
    }

    protected function checkout(string $cart, string $paymentMethod = 'pm_card_visa')
    {
        return $this->postJson('/api/checkout', [
            'cart_id' => $cart, 'email' => 'jo@example.com', 'state' => 'CA', 'payment_method' => $paymentMethod,
        ]);
    }
}
