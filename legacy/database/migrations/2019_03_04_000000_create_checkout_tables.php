<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * The legacy schema. The *_id columns were added as plain integers without
 * constraints, so PostgreSQL has no index on any of them.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('categories', function (Blueprint $table) {
            $table->id();
            $table->string('name');
            $table->string('tax_class')->default('standard');
        });

        Schema::create('products', function (Blueprint $table) {
            $table->id();
            $table->string('sku');
            $table->string('name');
            $table->decimal('price', 10, 2);
            $table->unsignedBigInteger('category_id');
            $table->boolean('active')->default(true);
        });

        Schema::create('price_tiers', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('product_id');
            $table->integer('min_qty');
            $table->decimal('price', 10, 2);
        });

        Schema::create('tax_rates', function (Blueprint $table) {
            $table->id();
            $table->string('state', 2);
            $table->string('tax_class');
            $table->decimal('rate', 6, 5);
        });

        Schema::create('coupons', function (Blueprint $table) {
            $table->id();
            $table->string('code');
            $table->string('type'); // percent | fixed
            $table->decimal('value', 10, 2);
            $table->decimal('min_subtotal', 10, 2)->default(0);
            $table->integer('max_redemptions')->nullable();
            $table->timestamp('expires_at')->nullable();
            $table->boolean('active')->default(true);
        });

        // Stock on hand is the sum of this ledger; there is no stored balance.
        Schema::create('inventory_movements', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('product_id');
            $table->integer('delta');
            $table->string('reason');
            $table->timestamp('created_at')->useCurrent();
        });

        Schema::create('carts', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('status')->default('open');
            $table->string('coupon_code')->nullable();
            $table->timestamps();
        });

        Schema::create('cart_items', function (Blueprint $table) {
            $table->id();
            $table->uuid('cart_id');
            $table->unsignedBigInteger('product_id');
            $table->integer('quantity');
        });

        Schema::create('orders', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->uuid('cart_id');
            $table->string('email');
            $table->string('state', 2);
            $table->string('status');
            $table->string('currency', 3)->default('usd');
            $table->decimal('subtotal', 10, 2);
            $table->decimal('discount', 10, 2);
            $table->decimal('tax', 10, 2);
            $table->decimal('shipping', 10, 2);
            $table->decimal('total', 10, 2);
            $table->string('coupon_code')->nullable();
            $table->string('payment_intent_id')->nullable();
            $table->timestamps();
        });

        Schema::create('order_items', function (Blueprint $table) {
            $table->id();
            $table->uuid('order_id');
            $table->unsignedBigInteger('product_id');
            $table->string('sku');
            $table->string('name');
            $table->integer('quantity');
            $table->decimal('unit_price', 10, 2);
            $table->decimal('line_total', 10, 2);
            $table->decimal('discount', 10, 2);
            $table->decimal('tax', 10, 2);
        });
    }

    public function down(): void
    {
        foreach (['order_items', 'orders', 'cart_items', 'carts', 'inventory_movements', 'coupons',
            'tax_rates', 'price_tiers', 'products', 'categories'] as $table) {
            Schema::dropIfExists($table);
        }
    }
};
