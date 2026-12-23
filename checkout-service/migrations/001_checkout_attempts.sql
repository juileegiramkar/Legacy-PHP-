-- One row per checkout attempt that reached the point of taking payment.
CREATE TABLE checkout_attempts (
    idempotency_key text PRIMARY KEY,
    request_hash    text NOT NULL,
    cart_id         uuid NOT NULL,
    order_id        uuid NOT NULL UNIQUE,
    payment_method  text NOT NULL,
    status          text NOT NULL CHECK (status IN ('in_progress', 'unresolved', 'completed')),
    -- When an unfinished attempt may be picked up by someone other than its owner.
    recover_after   timestamptz NOT NULL,
    response_status integer,
    response_body   json,
    created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX checkout_attempts_unfinished ON checkout_attempts (recover_after) WHERE status <> 'completed';
