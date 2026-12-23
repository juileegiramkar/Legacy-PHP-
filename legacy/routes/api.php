<?php

use App\Http\Controllers\CartController;
use App\Http\Controllers\CheckoutController;
use App\Http\Controllers\OrderController;
use Illuminate\Support\Facades\Route;

Route::post('/carts', [CartController::class, 'store']);
Route::get('/carts/{cart}', [CartController::class, 'show']);
Route::post('/carts/{cart}/items', [CartController::class, 'addItem']);
Route::delete('/carts/{cart}/items/{item}', [CartController::class, 'removeItem']);
Route::post('/carts/{cart}/coupon', [CartController::class, 'applyCoupon']);

Route::get('/checkout/{cart}/quote', [CheckoutController::class, 'quote']);
Route::post('/checkout', [CheckoutController::class, 'store']);

Route::get('/orders/{order}', [OrderController::class, 'show']);
