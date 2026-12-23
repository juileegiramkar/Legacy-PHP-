<?php

return [
    // Use an sk_test_ key. STRIPE_API_BASE points at the local stub in tests and benchmarks.
    'secret' => env('STRIPE_SECRET_KEY'),
    'api_base' => env('STRIPE_API_BASE') ?: 'https://api.stripe.com',
];
