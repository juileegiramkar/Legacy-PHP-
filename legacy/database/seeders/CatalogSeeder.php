<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

/**
 * A small fixed catalogue. The tests refer to these ids, and the prices are
 * chosen to land on awkward roundings.
 */
class CatalogSeeder extends Seeder
{
    public function run(): void
    {
        DB::table('categories')->insert([
            ['id' => 1, 'name' => 'Homeware', 'tax_class' => 'standard'],
            ['id' => 2, 'name' => 'Groceries', 'tax_class' => 'reduced'],
            ['id' => 3, 'name' => 'Books', 'tax_class' => 'exempt'],
        ]);

        $products = [
            // id, sku, name, price, category, active
            [1, 'MUG-01', 'Stoneware mug', 12.50, 1, true],
            [2, 'LAMP-02', 'Desk lamp', 39.99, 1, true],
            [3, 'COFFEE-03', 'Coffee beans 1kg', 18.35, 2, true],
            [4, 'BOOK-04', 'Refactoring notes', 27.05, 3, true],
            [5, 'PEN-05', 'Gel pen', 0.99, 1, true],
            [6, 'CHAIR-06', 'Office chair', 249.00, 1, true],
            [7, 'TEA-07', 'Loose leaf tea', 7.15, 2, true],
            [8, 'RUG-08', 'Wool rug', 119.95, 1, true],
            [9, 'OLD-09', 'Discontinued vase', 15.00, 1, false],
            [10, 'RARE-10', 'Last one in stock', 64.10, 1, true],
            [11, 'CLIP-11', 'Paper clip', 0.05, 1, true],
            [12, 'GONE-12', 'Sold out clock', 33.33, 1, true],
        ];
        foreach ($products as [$id, $sku, $name, $price, $category, $active]) {
            DB::table('products')->insert(compact('id', 'sku', 'name', 'price', 'active') + ['category_id' => $category]);
            DB::table('inventory_movements')->insert([
                'product_id' => $id,
                'delta' => match ($id) {
                    10 => 1, 12 => 0, default => 1000000
                },
                'reason' => 'opening',
            ]);
        }

        DB::table('price_tiers')->insert([
            ['product_id' => 1, 'min_qty' => 6, 'price' => 11.25],
            ['product_id' => 1, 'min_qty' => 24, 'price' => 9.95],
            ['product_id' => 5, 'min_qty' => 10, 'price' => 0.85],
        ]);

        $rates = [
            'CA' => ['standard' => 0.0725, 'reduced' => 0.01],
            'NY' => ['standard' => 0.08875, 'reduced' => 0.04],
            'TX' => ['standard' => 0.0825, 'reduced' => 0.0625],
            'WA' => ['standard' => 0.065, 'reduced' => 0.065],
        ];
        foreach ($rates as $state => $classes) {
            foreach ($classes + ['exempt' => 0] as $class => $rate) {
                DB::table('tax_rates')->insert(['state' => $state, 'tax_class' => $class, 'rate' => $rate]);
            }
        }

        $coupon = fn (array $c) => DB::table('coupons')->insert($c + [
            'min_subtotal' => 0, 'max_redemptions' => null, 'expires_at' => null, 'active' => true,
        ]);
        $coupon(['code' => 'SAVE10', 'type' => 'percent', 'value' => 10]);
        $coupon(['code' => 'ODD15', 'type' => 'percent', 'value' => 15.5]);
        $coupon(['code' => 'FIVEOFF', 'type' => 'fixed', 'value' => 5]);
        // Takes a 129.39 cart to exactly 100.00, which floats make 99.99999999999999.
        $coupon(['code' => 'EDGE', 'type' => 'fixed', 'value' => 29.39]);
        $coupon(['code' => 'BIGSPEND', 'type' => 'fixed', 'value' => 40, 'min_subtotal' => 200]);
        $coupon(['code' => 'EXPIRED', 'type' => 'percent', 'value' => 50, 'expires_at' => '2020-01-01 00:00:00']);
        $coupon(['code' => 'PAUSED', 'type' => 'percent', 'value' => 50, 'active' => false]);
        $coupon(['code' => 'USEDUP', 'type' => 'fixed', 'value' => 5, 'max_redemptions' => 0]);
        $coupon(['code' => 'LIMITED', 'type' => 'fixed', 'value' => 5, 'max_redemptions' => 1000000]);
    }
}
