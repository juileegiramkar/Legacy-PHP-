<?php

namespace App\Http\Controllers;

use App\Models\Cart;
use App\Services\PriceCalculator;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Str;
use Symfony\Component\HttpKernel\Exception\HttpException;

abstract class Controller
{
    public function __construct(protected PriceCalculator $prices) {}

    protected function findCart(mixed $id): Cart
    {
        $cart = Str::isUuid($id) ? Cart::find($id) : null;
        if (! $cart) {
            throw new HttpException(404, 'Cart not found.');
        }

        return $cart;
    }

    protected function findOpenCart(mixed $id): Cart
    {
        $cart = $this->findCart($id);
        if ($cart->status !== 'open') {
            throw new HttpException(409, 'Cart has already been checked out.');
        }

        return $cart;
    }

    protected function error(int $status, string $message): JsonResponse
    {
        return response()->json(['message' => $message], $status);
    }
}
