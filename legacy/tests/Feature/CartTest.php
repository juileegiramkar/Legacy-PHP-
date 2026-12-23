<?php

namespace Tests\Feature;

use Tests\TestCase;

class CartTest extends TestCase
{
    public function test_adding_the_same_product_merges_lines_and_applies_the_price_tier(): void
    {
        $cart = $this->cartWith([1 => 4]);
        $this->postJson("/api/carts/$cart/items", ['product_id' => 1, 'quantity' => 2])
            ->assertCreated()
            ->assertJsonCount(1, 'items')
            ->assertJsonPath('items.0.quantity', 6)
            ->assertJsonPath('items.0.unit_price', '11.25')
            ->assertJsonPath('subtotal', '67.50');
    }

    public function test_items_can_be_removed(): void
    {
        $cart = $this->cartWith([1 => 1, 2 => 1]);
        $item = $this->getJson("/api/carts/$cart")->json('items.0.id');
        $this->deleteJson("/api/carts/$cart/items/$item")->assertOk()->assertJsonCount(1, 'items');
        $this->deleteJson("/api/carts/$cart/items/$item")->assertNotFound();
    }

    public function test_unavailable_products_are_refused(): void
    {
        $cart = $this->cartWith([]);
        foreach ([9 => 'Product is not available.', 999 => 'Product is not available.', 12 => 'Insufficient stock.'] as $id => $message) {
            $this->postJson("/api/carts/$cart/items", ['product_id' => $id, 'quantity' => 1])
                ->assertStatus(422)->assertJsonPath('message', $message);
        }
    }

    public function test_only_usable_coupons_are_accepted(): void
    {
        $cart = $this->cartWith([2 => 1]);
        foreach (['EXPIRED', 'PAUSED', 'USEDUP', 'BIGSPEND', 'NOPE'] as $code) {
            $this->postJson("/api/carts/$cart/coupon", ['code' => $code])->assertStatus(422);
        }
        $this->postJson("/api/carts/$cart/coupon", ['code' => 'save10'])->assertOk()->assertJsonPath('coupon_code', 'SAVE10');
    }

    public function test_unknown_carts_are_not_found(): void
    {
        $this->getJson('/api/carts/not-a-uuid')->assertNotFound()->assertJsonPath('message', 'Cart not found.');
    }
}
