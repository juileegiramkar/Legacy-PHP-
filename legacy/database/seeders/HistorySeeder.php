<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

/**
 * Trading history for benchmarks: 5,000 products (ids 1001-6000), 500,000
 * stock movements, 100,000 orders and their carts. The values come from the
 * row number, so every run produces the same data.
 */
class HistorySeeder extends Seeder
{
    public function run(): void
    {
        DB::unprepared(<<<'SQL'
            INSERT INTO products (id, sku, name, price, category_id, active)
            SELECT 1000 + n, 'SKU-' || n, 'Product ' || n, 1 + (n * 7919 % 9000) / 100.0, 1 + n % 3, true
            FROM generate_series(1, 5000) n;

            INSERT INTO price_tiers (product_id, min_qty, price)
            SELECT p.id, t.min_qty, round(p.price * t.factor, 2)
            FROM products p, (VALUES (5, 0.95), (20, 0.90)) t(min_qty, factor)
            WHERE p.id > 1000;

            INSERT INTO inventory_movements (product_id, delta, reason, created_at)
            SELECT 1000 + n, 100000, 'opening', timestamp '2024-01-01' FROM generate_series(1, 5000) n;
            INSERT INTO inventory_movements (product_id, delta, reason, created_at)
            SELECT 1001 + (n * 7919::bigint) % 5000, CASE WHEN n % 5 = 0 THEN 20 ELSE -1 - n % 4 END,
                   CASE WHEN n % 5 = 0 THEN 'restock' ELSE 'order' END,
                   timestamp '2024-01-01' + n * interval '1 minute'
            FROM generate_series(1, 495000) n;

            INSERT INTO carts (id, status, created_at, updated_at)
            SELECT md5('cart' || n)::uuid, 'converted', timestamp '2024-01-01' + n * interval '5 minutes',
                   timestamp '2024-01-01' + n * interval '5 minutes'
            FROM generate_series(1, 100000) n;
            INSERT INTO cart_items (cart_id, product_id, quantity)
            SELECT md5('cart' || (1 + n % 100000))::uuid, 1001 + (n * 31::bigint) % 5000, 1 + n % 4
            FROM generate_series(1, 200000) n;

            INSERT INTO orders (id, cart_id, email, state, status, subtotal, discount, tax, shipping, total,
                                coupon_code, payment_intent_id, created_at, updated_at)
            SELECT md5('order' || n)::uuid, md5('cart' || n)::uuid, 'customer' || n || '@example.com', 'CA', 'paid',
                   50, 0, 3.63, 6.49, 60.12, CASE WHEN n % 10 = 0 THEN 'LIMITED' END, 'pi_seed_' || n,
                   timestamp '2024-01-01' + n * interval '5 minutes', timestamp '2024-01-01' + n * interval '5 minutes'
            FROM generate_series(1, 100000) n;
            INSERT INTO order_items (order_id, product_id, sku, name, quantity, unit_price, line_total, discount, tax)
            SELECT md5('order' || n)::uuid, 1001 + n % 5000, 'SKU', 'Product', 1, 50, 50, 0, 3.63
            FROM generate_series(1, 100000) n;
        SQL);
        DB::unprepared('VACUUM ANALYZE');
    }
}
