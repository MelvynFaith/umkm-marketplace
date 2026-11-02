-- Fictional demo assortment: 10 FOOD and 10 CLOTHING products including p-1/p-2.
-- Additive only: repeated runs preserve seller edits, stock and reservations.
INSERT INTO catalog_products(id, shop_id, category, name, price, on_hand, expiry_date, size) VALUES
  ('demo-food-01', 'shop-d', 'FOOD', 'Kopi Rumpun Robusta 200 g', 28000, 11, '2027-12-31', NULL),
  ('demo-food-02', 'shop-d', 'FOOD', 'Kopi Rumpun Arabika 500 g', 80000, 12, '2027-12-31', NULL),
  ('demo-food-03', 'shop-d', 'FOOD', 'Kopi Rumpun Robusta 500 g', 65000, 13, '2027-12-31', NULL),
  ('demo-food-04', 'shop-d', 'FOOD', 'Kopi Rumpun Blend 200 g', 32000, 14, '2027-12-31', NULL),
  ('demo-food-05', 'shop-d', 'FOOD', 'Kopi Rumpun Tubruk 100 g', 18000, 15, '2027-12-31', NULL),
  ('demo-food-06', 'shop-d', 'FOOD', 'Kopi Rumpun Arabika 100 g', 20000, 16, '2027-12-31', NULL),
  ('demo-food-07', 'shop-d', 'FOOD', 'Kopi Rumpun Robusta 100 g', 16000, 17, '2027-12-31', NULL),
  ('demo-food-08', 'shop-d', 'FOOD', 'Kopi Rumpun Blend 500 g', 72000, 18, '2027-12-31', NULL),
  ('demo-food-09', 'shop-d', 'FOOD', 'Kopi Rumpun Drip Bag 5 Sachet', 40000, 19, '2027-12-31', NULL),
  ('demo-clothing-01', 'shop-other', 'CLOTHING', 'Kaos Laras Katun Putih', 75000, 9, NULL, 'L'),
  ('demo-clothing-02', 'shop-other', 'CLOTHING', 'Kaos Laras Katun Hitam', 75000, 10, NULL, 'XL'),
  ('demo-clothing-03', 'shop-other', 'CLOTHING', 'Kemeja Laras Linen', 145000, 11, NULL, 'M'),
  ('demo-clothing-04', 'shop-other', 'CLOTHING', 'Kemeja Laras Lengan Panjang', 155000, 12, NULL, 'L'),
  ('demo-clothing-05', 'shop-other', 'CLOTHING', 'Blus Laras Katun', 120000, 13, NULL, 'M'),
  ('demo-clothing-06', 'shop-other', 'CLOTHING', 'Celana Laras Chino', 175000, 14, NULL, 'L'),
  ('demo-clothing-07', 'shop-other', 'CLOTHING', 'Rok Laras Midi', 135000, 15, NULL, 'M'),
  ('demo-clothing-08', 'shop-other', 'CLOTHING', 'Jaket Laras Kanvas', 225000, 16, NULL, 'XL'),
  ('demo-clothing-09', 'shop-other', 'CLOTHING', 'Tunik Laras Polos', 150000, 17, NULL, 'L')
ON CONFLICT (id) DO NOTHING;
