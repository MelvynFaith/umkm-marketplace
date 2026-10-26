CREATE TABLE IF NOT EXISTS catalog_shops (
  id text PRIMARY KEY,
  name varchar(120) NOT NULL CHECK (length(trim(name)) > 0),
  owner_user_id text NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS catalog_products (
  id text PRIMARY KEY,
  shop_id text NOT NULL REFERENCES catalog_shops(id),
  category text NOT NULL CHECK (category IN ('FOOD', 'CLOTHING')),
  name varchar(120) NOT NULL CHECK (length(trim(name)) > 0),
  price integer NOT NULL CHECK (price >= 0),
  on_hand integer NOT NULL CHECK (on_hand >= 0),
  reserved integer NOT NULL DEFAULT 0 CHECK (reserved >= 0 AND reserved <= on_hand),
  expiry_date date,
  size varchar(20),
  CHECK ((category = 'FOOD' AND expiry_date IS NOT NULL AND size IS NULL)
    OR (category = 'CLOTHING' AND expiry_date IS NULL AND size IS NOT NULL AND length(trim(size)) > 0))
);

CREATE INDEX IF NOT EXISTS catalog_products_shop_idx ON catalog_products(shop_id, id);
CREATE INDEX IF NOT EXISTS catalog_products_category_idx ON catalog_products(category, id);

-- Synthetic demo users and products, not real customer data.
INSERT INTO catalog_shops(id, name, owner_user_id) VALUES
  ('shop-d', 'Toko Kopi D', 'demo:seller-d'),
  ('shop-other', 'Toko Busana', 'demo:seller-other')
ON CONFLICT (id) DO NOTHING;

INSERT INTO catalog_products(id, shop_id, category, name, price, on_hand, expiry_date, size) VALUES
  ('p-1', 'shop-d', 'FOOD', 'Kopi UMKM', 35000, 10, '2027-12-31', NULL),
  ('p-2', 'shop-other', 'CLOTHING', 'Kaos UMKM', 75000, 5, NULL, 'M')
ON CONFLICT (id) DO NOTHING;
