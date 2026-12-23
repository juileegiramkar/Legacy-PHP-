<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;

class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        $this->call(CatalogSeeder::class);
        if (env('SEED_HISTORY')) {
            $this->call(HistorySeeder::class);
        }
    }
}
