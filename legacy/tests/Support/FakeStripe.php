<?php

namespace Tests\Support;

use Stripe\HttpClient\ClientInterface;

/** Stands in for Stripe's HTTP API and records every request it gets. */
class FakeStripe implements ClientInterface
{
    public array $requests = [];

    /** @var callable|null runs while a charge is in flight */
    public $duringCharge = null;

    public function request($method, $absUrl, $headers, $params, $hasFile, $apiMode = 'v1', $maxNetworkRetries = null)
    {
        $this->requests[] = $params;
        if ($callback = $this->duringCharge) {
            $this->duringCharge = null;
            $callback();
        }
        if ($params['payment_method'] === 'pm_card_visa_chargeDeclined') {
            return [json_encode(['error' => ['type' => 'card_error', 'code' => 'card_declined', 'message' => 'Your card was declined.']]), 402, []];
        }

        return [json_encode([
            'id' => 'pi_'.count($this->requests),
            'object' => 'payment_intent',
            'status' => 'succeeded',
            'amount' => $params['amount'],
        ]), 200, []];
    }
}
