<?php

namespace App\Providers;

use Illuminate\Support\ServiceProvider;
use Stripe\StripeClient;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bind(StripeClient::class, fn () => new StripeClient([
            'api_key' => config('stripe.secret'),
            'api_base' => config('stripe.api_base'),
        ]));
    }
}
