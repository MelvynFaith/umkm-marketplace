ALTER TABLE catalog_products
  ADD COLUMN IF NOT EXISTS image_url text
  CHECK (image_url IS NULL OR (char_length(image_url) <= 2048 AND image_url ~ '^https://'));
