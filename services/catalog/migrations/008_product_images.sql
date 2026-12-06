CREATE TABLE IF NOT EXISTS catalog_product_images (
  id text PRIMARY KEY,
  owner_user_id text NOT NULL,
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  data bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 2097152),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE catalog_products
  DROP CONSTRAINT IF EXISTS catalog_products_image_url_check;

ALTER TABLE catalog_products
  ADD CONSTRAINT catalog_products_image_url_check
  CHECK (
    image_url IS NULL
    OR (
      char_length(image_url) <= 2048
      AND (
        image_url ~ '^https://'
        OR image_url ~* '^/catalog/images/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      )
    )
  );
