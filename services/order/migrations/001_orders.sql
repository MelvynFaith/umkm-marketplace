-- Order-only schema (ADR-0006, ADR-0009). Migration runner owns the transaction.
CREATE TABLE order_orders (
  id uuid PRIMARY KEY,
  buyer_id text NOT NULL CHECK (char_length(buyer_id) BETWEEN 1 AND 200),
  shop_id text NOT NULL CHECK (char_length(shop_id) BETWEEN 1 AND 100),
  -- Shop owner at checkout, from the Catalog reservation. Lets the seller see and ship the order.
  seller_id text NOT NULL CHECK (char_length(seller_id) BETWEEN 1 AND 200),
  reservation_id uuid NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'PENDING_PAYMENT'
    CHECK (status IN ('PENDING_PAYMENT', 'PAID', 'SHIPPED', 'COMPLETED', 'CANCELLED', 'EXPIRED')),
  total_amount integer NOT NULL CHECK (total_amount >= 0),
  currency text NOT NULL DEFAULT 'IDR' CHECK (currency = 'IDR'),
  expires_at timestamptz NOT NULL,
  commit_deadline timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  shipped_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancellation_reason text CHECK (cancellation_reason IN ('BUYER_CANCELLED', 'PAYMENT_FAILED')),
  requires_reconciliation boolean NOT NULL DEFAULT false,
  -- Increases with every change; copied to the event envelope as aggregateVersion.
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  CHECK (commit_deadline > expires_at AND expires_at > created_at),
  CHECK (updated_at >= created_at),
  CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL AND cancellation_reason IS NOT NULL)),
  CHECK (status NOT IN ('PAID', 'SHIPPED', 'COMPLETED') OR paid_at IS NOT NULL),
  CHECK (status NOT IN ('SHIPPED', 'COMPLETED') OR shipped_at IS NOT NULL),
  CHECK ((status = 'COMPLETED') = (completed_at IS NOT NULL))
);
CREATE INDEX order_orders_buyer_page ON order_orders(buyer_id, created_at DESC, id DESC);
CREATE INDEX order_orders_seller_page ON order_orders(seller_id, created_at DESC, id DESC);
-- Expiry and auto-complete jobs scan only open orders.
CREATE INDEX order_orders_pending_deadline ON order_orders(commit_deadline) WHERE status = 'PENDING_PAYMENT';
CREATE INDEX order_orders_shipped_at ON order_orders(shipped_at) WHERE status = 'SHIPPED';

-- Price snapshot taken from Catalog at checkout; never from the client body.
CREATE TABLE order_items (
  order_id uuid NOT NULL REFERENCES order_orders(id) ON DELETE RESTRICT,
  product_id text NOT NULL CHECK (char_length(product_id) BETWEEN 1 AND 100),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  unit_price integer NOT NULL CHECK (unit_price >= 0),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 100),
  subtotal integer NOT NULL CHECK (subtotal = unit_price * quantity),
  PRIMARY KEY (order_id, product_id)
);

-- One row per buyer and Idempotency-Key. order_id is fixed before Catalog is called,
-- so a retry after a timeout replays the same reservation instead of creating a second one.
CREATE TABLE order_idempotency_keys (
  buyer_id text NOT NULL CHECK (char_length(buyer_id) BETWEEN 1 AND 200),
  idempotency_key uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  order_id uuid NOT NULL UNIQUE,
  state text NOT NULL DEFAULT 'IN_PROGRESS' CHECK (state IN ('IN_PROGRESS', 'COMPLETED')),
  locked_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (buyer_id, idempotency_key)
);

-- Transactional outbox: written in the same transaction as the business change.
CREATE TABLE order_outbox (
  event_id uuid PRIMARY KEY,
  event_type text NOT NULL CHECK (event_type IN ('order.created', 'order.cancelled')),
  aggregate_id uuid NOT NULL REFERENCES order_orders(id) ON DELETE RESTRICT,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  CHECK (sent_at IS NULL OR sent_at >= created_at)
);
CREATE INDEX order_outbox_unsent ON order_outbox(created_at) WHERE sent_at IS NULL;

-- Inbox for payment events; the primary key makes a redelivered event a no-op.
CREATE TABLE order_inbox (
  consumer_name text NOT NULL CHECK (char_length(consumer_name) BETWEEN 1 AND 100),
  event_id uuid NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer_name, event_id)
);
