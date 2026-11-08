CREATE TABLE IF NOT EXISTS catalog_reservations (
  id text PRIMARY KEY,
  order_id text NOT NULL UNIQUE,
  shop_id text NOT NULL REFERENCES catalog_shops(id),
  shop_owner_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('ACTIVE', 'COMMITTED', 'RELEASED', 'EXPIRED')),
  total_amount bigint NOT NULL CHECK (total_amount >= 0),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  commit_deadline timestamptz NOT NULL,
  CHECK (expires_at > created_at),
  CHECK (commit_deadline > expires_at)
);

CREATE TABLE IF NOT EXISTS catalog_reservation_items (
  reservation_id text NOT NULL REFERENCES catalog_reservations(id),
  product_id text NOT NULL REFERENCES catalog_products(id),
  name varchar(120) NOT NULL,
  unit_price integer NOT NULL CHECK (unit_price >= 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  subtotal bigint NOT NULL CHECK (subtotal >= 0),
  PRIMARY KEY (reservation_id, product_id)
);

CREATE INDEX IF NOT EXISTS catalog_reservations_expiry_idx
  ON catalog_reservations(commit_deadline) WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS catalog_reservation_items_product_idx
  ON catalog_reservation_items(product_id);
