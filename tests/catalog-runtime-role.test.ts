import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createPostgresStoreWithDatabase } from '../services/catalog/src/store.js';
import type { CatalogDatabase, CatalogQuerySession } from '../services/catalog/src/store.js';

// NFR-SEC-06: services/catalog/runtime-grants.sql must be enough for every store operation and nothing more.
// The migrations run as the owner; the store then runs as umkm_catalog_runtime, as the Worker would on Neon.
const ORDER = '44444444-4444-4444-8444-444444444444';
const NOW = new Date('2026-11-16T10:00:00.000Z');

function pgliteDatabase(pg: PGlite): CatalogDatabase {
  const query = async <Result extends object = Record<string, unknown>>(sql: string, values: unknown[] = []) =>
    (await pg.query<Result & Record<string, unknown>>(sql, values)).rows;
  const session: CatalogQuerySession = { query };
  return {
    query,
    async transaction(run) {
      await pg.query('BEGIN');
      try { const result = await run(session); await pg.query('COMMIT'); return result; }
      catch (error) { await pg.query('ROLLBACK'); throw error; }
    },
    close: () => pg.close(),
  };
}

async function setUp() {
  const pg = new PGlite();
  const directory = 'services/catalog/migrations';
  for (const name of (await readdir(directory)).filter(file => /^\d+.*\.sql$/.test(file)).sort()) {
    await pg.exec(await readFile(`${directory}/${name}`, 'utf8'));
  }
  await pg.exec('CREATE ROLE umkm_catalog_runtime NOLOGIN NOCREATEDB NOCREATEROLE NOBYPASSRLS');
  await pg.exec(await readFile('services/catalog/runtime-grants.sql', 'utf8'));
  await pg.exec('SET ROLE umkm_catalog_runtime');
  return pg;
}

test('NFR-SEC-06: the Catalog runtime grants cover every store operation', async () => {
  const pg = await setUp();
  const store = createPostgresStoreWithDatabase(pgliteDatabase(pg));
  try {
    assert.equal((await pg.query<{ user: string }>('SELECT current_user AS user')).rows[0].user, 'umkm_catalog_runtime');
    const shop = await store.createShop('shop-runtime', 'Toko Peran Runtime', 'user:runtime-seller');
    assert.equal(shop?.id, 'shop-runtime');
    assert.equal((await store.shopByOwner('user:runtime-seller'))?.id, 'shop-runtime');
    assert.equal((await store.updateShopByOwner('user:runtime-seller', 'Toko Peran Runtime 2'))?.name, 'Toko Peran Runtime 2');
    assert.equal((await store.shops(['shop-runtime'])).length, 1);

    const input = { shopId: 'shop-runtime', category: 'FOOD' as const, name: 'Produk Peran', price: 1000, onHand: 3, expiryDate: '2027-12-31' };
    assert.equal((await store.createProduct('p-runtime', 'user:runtime-seller', input))?.id, 'p-runtime');
    assert.equal((await store.createProduct('p-runtime-2', 'user:runtime-seller', { ...input, name: 'Produk Hapus' }))?.id, 'p-runtime-2');
    assert.ok((await store.list({ shopId: 'shop-runtime' }, 10, '', 'user:runtime-seller')).length >= 2);
    assert.equal((await store.update('p-runtime', 'user:runtime-seller', { price: 1500 }))?.price, 1500);
    assert.equal((await store.updateStock('p-runtime', 'shop-runtime', 4))?.onHand, 4);

    const key = { id: 'key-runtime', hash: 'a'.repeat(64), shopId: 'shop-runtime', scope: 'write:stock', expiresAt: '2027-01-01T00:00:00.000Z', revokedAt: null };
    assert.equal((await store.issuePartnerKey(key))?.id, 'key-runtime');
    assert.equal((await store.findPartnerKeyByHash('a'.repeat(64)))?.id, 'key-runtime');
    assert.equal((await store.rotatePartnerKey('key-runtime', 'key-runtime-2', 'b'.repeat(64), '2027-02-01T00:00:00.000Z'))?.id, 'key-runtime-2');
    assert.equal(await store.revokePartnerKey('key-runtime-2'), true);

    const reserved = await store.reserve(ORDER, 'reservation-runtime', [{ productId: 'p-runtime', quantity: 1 }], NOW);
    assert.equal(reserved.kind, 'created');
    assert.equal((await store.reserve(ORDER, 'ignored', [{ productId: 'p-runtime', quantity: 1 }], NOW)).kind, 'replay');
    assert.equal(await store.deleteProduct('p-runtime', 'user:runtime-seller'), 'active-reservation');
    assert.equal((await store.actOnReservation('reservation-runtime', ORDER, 'commit', NOW)).kind, 'success');
    assert.equal((await store.get('p-runtime'))?.onHand, 3);
    const second = await store.reserve('55555555-5555-4555-8555-555555555555', 'reservation-runtime-2', [{ productId: 'p-runtime', quantity: 1 }], NOW);
    assert.equal(second.kind, 'created');
    assert.equal((await store.actOnReservation('reservation-runtime-2', '55555555-5555-4555-8555-555555555555', 'release', NOW)).kind, 'success');
    assert.equal(typeof await store.expireReservations(new Date('2026-11-17T00:00:00.000Z')), 'number');
    assert.equal(await store.deleteProduct('p-runtime-2', 'user:runtime-seller'), 'deleted');
    const imageId = '66666666-6666-4666-8666-666666666666';
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await store.saveImage(imageId, 'user:runtime-seller', 'image/png', png);
    const savedImage = await store.getImage(imageId);
    assert.equal(savedImage?.contentType, 'image/png');
    assert.deepEqual(savedImage?.data, png);
  } finally { await pg.close(); }
});

test('NFR-SEC-06: the Catalog runtime role cannot delete rows, edit reservation items or change the schema', async () => {
  const pg = await setUp();
  try {
    for (const sql of [
      'DELETE FROM catalog_products',
      'DELETE FROM catalog_product_images',
      'DELETE FROM catalog_reservation_items',
      'UPDATE catalog_reservation_items SET quantity = 1',
      'TRUNCATE catalog_reservations',
      'CREATE TABLE runtime_probe(id int)',
      'DROP TABLE catalog_partner_keys',
      'ALTER TABLE catalog_products ADD COLUMN probe int',
    ]) {
      await assert.rejects(pg.query(sql), /permission denied|must be owner/i, sql);
    }
  } finally { await pg.close(); }
});
