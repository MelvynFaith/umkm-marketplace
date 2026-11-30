import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createPostgresStoreWithDatabase } from '../services/catalog/src/store.js';
import type { CatalogDatabase, CatalogQuerySession } from '../services/catalog/src/store.js';

const ORDER_ID = '44444444-4444-4444-8444-444444444444';
const NOW = new Date('2026-11-02T10:00:00.000Z');

function pgliteDatabase(pg: PGlite): CatalogDatabase {
  const query = async <Result extends object = Record<string, unknown>>(
    sql: string, values: unknown[] = [],
  ): Promise<(Result & Record<string, unknown>)[]> =>
    (await pg.query<Result & Record<string, unknown>>(sql, values)).rows;
  const session: CatalogQuerySession = { query };
  return {
    query,
    async transaction(run) {
      await pg.query('BEGIN');
      try {
        const result = await run(session);
        await pg.query('COMMIT');
        return result;
      } catch (error) {
        await pg.query('ROLLBACK');
        throw error;
      }
    },
    close: () => pg.close(),
  };
}

test('FR-CAT-02, NFR-REL-04: Postgres product creation enforces shop ownership and soft delete preserves reservation history', async () => {
  const pg = new PGlite();
  const database = pgliteDatabase(pg);
  try {
    for (const migration of ['001_catalog.sql', '004_stock_reservations.sql', '005_product_soft_delete.sql', '007_product_image_url.sql', '007_product_image_url.sql']) {
      await pg.exec(await readFile(`services/catalog/migrations/${migration}`, 'utf8'));
    }
    const store = createPostgresStoreWithDatabase(database);
    assert.equal((await store.get('p-1'))?.onHand, 10);
    assert.equal((await store.createShop('shop-new', 'Toko Baru', 'seller-new'))?.name, 'Toko Baru');
    assert.deepEqual(await store.shopByOwner('seller-new'), { id: 'shop-new', name: 'Toko Baru', ownerUserId: 'seller-new' });
    assert.equal((await store.updateShopByOwner('seller-new', 'Toko Diperbarui'))?.name, 'Toko Diperbarui');
    assert.deepEqual(await store.shopByOwner('seller-new'), { id: 'shop-new', name: 'Toko Diperbarui', ownerUserId: 'seller-new' });
    assert.equal(await store.updateShopByOwner('seller-other', 'Toko Asing'), null);
    assert.equal(await store.shopByOwner('seller-without-shop'), null);
    assert.equal(await store.createShop('shop-new-2', 'Toko Kedua', 'seller-new'), null);
    const created = await store.createProduct('created-food', 'demo:seller-d', {
      shopId: 'shop-d', category: 'FOOD', name: 'Produk Baru', price: 24000, onHand: 5, expiryDate: '2027-01-01',
      imageUrl: 'https://cdn.example.com/produk-baru.jpg',
    });
    assert.equal(created?.id, 'created-food');
    assert.equal(created?.imageUrl, 'https://cdn.example.com/produk-baru.jpg');
    assert.equal((await store.get('created-food'))?.imageUrl, 'https://cdn.example.com/produk-baru.jpg');
    assert.equal(await store.createProduct('cross-shop', 'demo:seller-other', {
      shopId: 'shop-d', category: 'FOOD', name: 'Bukan Miliknya', price: 1, onHand: 1, expiryDate: '2027-01-01',
    }), null);

    const reserved = await store.reserve(ORDER_ID, 'reservation-product', [{ productId: 'created-food', quantity: 1 }], NOW);
    assert.equal(reserved.kind, 'created');
    assert.equal(await store.deleteProduct('created-food', 'demo:seller-d'), 'active-reservation');
    const released = await store.actOnReservation('reservation-product', ORDER_ID, 'release', NOW);
    assert.equal(released.kind, 'success');

    assert.equal(await store.deleteProduct('created-food', 'demo:seller-d'), 'deleted');
    assert.equal(await store.get('created-food'), null);
    assert.equal((await store.list({}, 50, '')).some(product => product.id === 'created-food'), false);
    assert.equal(await store.update('created-food', 'demo:seller-d', { name: 'Tidak bisa diubah' }), null);
    assert.equal(await store.updateStock('created-food', 'shop-d', 5), null);
    assert.equal((await store.reserve('55555555-5555-4555-8555-555555555555', 'reservation-deleted', [
      { productId: 'created-food', quantity: 1 },
    ], NOW)).kind, 'product-not-found');
    const preserved = await pg.query<{ deleted_at: Date | null; total: number }>(`SELECT p.deleted_at,
      (SELECT count(*)::int FROM catalog_reservation_items i WHERE i.product_id=p.id) AS total
      FROM catalog_products p WHERE p.id='created-food'`);
    assert.ok(preserved.rows[0].deleted_at);
    assert.equal(preserved.rows[0].total, 1);
  } finally { await database.close(); }
});
