-- no transaction
-- Refund webhooks find the order by its Stripe payment.
CREATE INDEX CONCURRENTLY IF NOT EXISTS orders_payment_intent_id ON orders (payment_intent_id);
