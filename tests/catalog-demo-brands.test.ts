import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

type DemoRow = Record<string, unknown> & { name: string; shop_name: string };

test('fictional demo branding migration is repeatable and preserves inventory, ownership and user-edited names', async () => {
  const db = new PGlite();
  try {
    await db.exec(await readFile('services/catalog/migrations/001_catalog.sql', 'utf8'));
    await db.exec("UPDATE catalog_products SET price=41000,on_hand=17 WHERE id='p-1'; UPDATE catalog_products SET name='Seller edited product' WHERE id='p-2'");
    const query = "SELECT p.*,s.name AS shop_name,s.owner_user_id FROM catalog_products p JOIN catalog_shops s ON s.id=p.shop_id ORDER BY p.id";
    const before = (await db.query<DemoRow>(query)).rows;
    const migration = await readFile('services/catalog/migrations/002_demo_brand_names.sql', 'utf8');
    await db.exec(migration);
    const after = (await db.query<DemoRow>(query)).rows;
    assert.equal(after[0].name, 'Kopi Rumpun Arabika 200 g');
    assert.equal(after[0].shop_name, 'Kedai Rumpun');
    assert.equal(after[1].name, 'Seller edited product');
    assert.equal(after[1].shop_name, 'Rumah Laras');
    const withoutNames = (rows: typeof before) => rows.map(({name,shop_name,...data}) => data);
    assert.deepEqual(withoutNames(after), withoutNames(before));
    await db.exec(migration);
    assert.deepEqual((await db.query<DemoRow>(query)).rows, after);
  } finally { await db.close(); }
});
