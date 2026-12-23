-- no transaction
-- Built concurrently so the live shop can keep writing while they are created.
CREATE INDEX CONCURRENTLY IF NOT EXISTS cart_items_cart_id ON cart_items (cart_id);

-- Covers the stock sum, so it can be answered from the index alone.
CREATE INDEX CONCURRENTLY IF NOT EXISTS inventory_movements_stock ON inventory_movements (product_id) INCLUDE (delta);

CREATE INDEX CONCURRENTLY IF NOT EXISTS price_tiers_product_id ON price_tiers (product_id, min_qty DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS order_items_order_id ON order_items (order_id);

-- Only the orders that count towards a coupon's redemption limit.
CREATE INDEX CONCURRENTLY IF NOT EXISTS orders_coupon_redemptions ON orders (coupon_code)
    WHERE coupon_code IS NOT NULL AND status IN ('paid', 'pending');
