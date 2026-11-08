ALTER TABLE catalog_products
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS catalog_products_active_idx
  ON catalog_products(id) WHERE deleted_at IS NULL;
