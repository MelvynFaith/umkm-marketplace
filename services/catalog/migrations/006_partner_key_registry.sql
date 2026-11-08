CREATE TABLE IF NOT EXISTS catalog_partner_keys (
  id text PRIMARY KEY,
  key_hash char(64) NOT NULL UNIQUE CHECK (key_hash ~ '^[a-f0-9]{64}$'),
  shop_id text NOT NULL REFERENCES catalog_shops(id),
  scope text NOT NULL CHECK (scope = 'write:stock'),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE INDEX IF NOT EXISTS catalog_partner_keys_shop_idx
  ON catalog_partner_keys(shop_id, id);
