-- Rename only the known synthetic demo fixtures. Preserve identity, ownership,
-- category, price, inventory, expiration and size; safe on repeated migrations.
UPDATE catalog_shops SET name = 'Kedai Rumpun'
WHERE id = 'shop-d' AND owner_user_id = 'demo:seller-d' AND name = 'Toko Kopi D';
UPDATE catalog_shops SET name = 'Rumah Laras'
WHERE id = 'shop-other' AND owner_user_id = 'demo:seller-other' AND name = 'Toko Busana';
UPDATE catalog_products SET name = 'Kopi Rumpun Arabika 200 g'
WHERE id = 'p-1' AND shop_id = 'shop-d' AND category = 'FOOD' AND name = 'Kopi UMKM';
UPDATE catalog_products SET name = 'Kaos Laras Katun'
WHERE id = 'p-2' AND shop_id = 'shop-other' AND category = 'CLOTHING' AND name = 'Kaos UMKM';
