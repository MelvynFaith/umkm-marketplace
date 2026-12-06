import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { exportJWK, generateKeyPair } from 'jose';
import { issueToken } from '../packages/security/src/index.js';
import { createCatalogApp } from '../services/catalog/src/index.js';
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

test('TC-06-01: Catalog normalizes HTTPS image URLs before writing to Postgres', async () => {
  const pg = new PGlite();
  const database = pgliteDatabase(pg);
  try {
    for (const file of ['001_catalog.sql', '004_stock_reservations.sql', '005_product_soft_delete.sql', '007_product_image_url.sql']) {
      await pg.exec(await readFile(new URL(`../services/catalog/migrations/${file}`, import.meta.url), 'utf8'));
    }
    const store = createPostgresStoreWithDatabase(database);
    const app = createCatalogApp({ store });
    const keys = await generateKeyPair('RS256', { extractable: true });
    const env = {
      APP_ENV: 'test', JWT_ISSUER: 'http://auth.test', JWT_AUDIENCE: 'umkm-api',
      JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(keys.publicKey), kid: 'catalog-products-test' }),
      JWT_PRIVATE_JWK: JSON.stringify({ ...await exportJWK(keys.privateKey), kid: 'catalog-products-test' }),
    };
    const token = await issueToken({ sub: 'demo:seller-d', role: 'seller', scope: 'read:catalog write:catalog' }, env);
    const response = await app.request('/graphql', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'mutation Create($input: CreateProductInput!) { createProduct(input: $input) { id imageUrl } }',
        variables: { input: { shopId: 'shop-d', category: 'FOOD', name: 'Foto QA', price: 10000, onHand: 5,
          expiryDate: '2027-12-31', imageUrl: 'HTTPS://images.example.test/foto.jpg' } },
      }),
    }, env);
    const result = await response.json() as { data?: { createProduct: { id: string; imageUrl: string } }; errors?: unknown[] };
    assert.equal(result.errors, undefined, JSON.stringify(result.errors));
    const product = result.data!.createProduct;
    assert.equal(product.imageUrl, 'https://images.example.test/foto.jpg');
    assert.equal((await store.get(product.id))?.imageUrl, product.imageUrl);
  } finally { await database.close(); }
});

test('TC-06-01: Seller can upload PNG/JPEG/WebP product photo to Postgres and attach it to a product', async () => {
  const pg = new PGlite();
  const database = pgliteDatabase(pg);
  try {
    for (const file of ['001_catalog.sql', '004_stock_reservations.sql', '005_product_soft_delete.sql', '007_product_image_url.sql', '008_product_images.sql', '008_product_images.sql']) {
      await pg.exec(await readFile(new URL(`../services/catalog/migrations/${file}`, import.meta.url), 'utf8'));
    }
    const store = createPostgresStoreWithDatabase(database);
    const app = createCatalogApp({ store });
    const keys = await generateKeyPair('RS256', { extractable: true });
    const env = {
      APP_ENV: 'test', JWT_ISSUER: 'http://auth.test', JWT_AUDIENCE: 'umkm-api',
      JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(keys.publicKey), kid: 'catalog-images-test' }),
      JWT_PRIVATE_JWK: JSON.stringify({ ...await exportJWK(keys.privateKey), kid: 'catalog-images-test' }),
    };
    const sellerToken = await issueToken({ sub: 'demo:seller-d', role: 'seller', scope: 'read:catalog write:catalog' }, env);
    const buyerToken = await issueToken({ sub: 'demo:buyer-d', role: 'buyer', scope: 'read:catalog' }, env);
    const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');

    // Auth & validation guards
    assert.equal((await app.request('/images', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: pngBytes }, env)).status, 401);
    assert.equal((await app.request('/images', { method: 'POST', headers: { Authorization: `Bearer ${buyerToken}`, 'Content-Type': 'image/png' }, body: pngBytes }, env)).status, 403);
    assert.equal((await app.request('/images', { method: 'POST', headers: { Authorization: `Bearer ${sellerToken}`, 'Content-Type': 'image/gif' }, body: pngBytes }, env)).status, 415);
    assert.equal((await app.request('/images', { method: 'POST', headers: { Authorization: `Bearer ${sellerToken}`, 'Content-Type': 'image/png' }, body: new Uint8Array([1, 2, 3, 4]) }, env)).status, 400);

    // Raw PNG upload
    const upload = await app.request('/images', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sellerToken}`, 'Content-Type': 'image/png' },
      body: pngBytes,
    }, env);
    assert.equal(upload.status, 201);
    const uploaded = await upload.json() as { id: string; path: string; contentType: string; size: number };
    assert.equal(uploaded.contentType, 'image/png');
    assert.equal(uploaded.size, pngBytes.byteLength);
    assert.equal(uploaded.path, `/catalog/images/${uploaded.id}`);

    // Serve uploaded image
    const fetched = await app.request(`/images/${uploaded.id}`, {}, env);
    assert.equal(fetched.status, 200);
    assert.equal(fetched.headers.get('content-type'), 'image/png');
    assert.equal(fetched.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.match(fetched.headers.get('content-security-policy') || '', /sandbox/);
    assert.deepEqual(Buffer.from(await fetched.arrayBuffer()), pngBytes);
    assert.equal((await app.request('/images/not-a-uuid', {}, env)).status, 404);
    assert.equal((await app.request('/images/11111111-1111-4111-8111-111111111111', {}, env)).status, 404);

    // Multipart upload (JPEG)
    const form = new FormData();
    form.append('file', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], 'foto.jpg', { type: 'image/jpeg' }));
    const multipartUpload = await app.request('/images', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sellerToken}` },
      body: form,
    }, env);
    assert.equal(multipartUpload.status, 201);

    // Create product referencing uploaded /catalog/images/:id path
    const created = await app.request('/graphql', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sellerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'mutation Create($input: CreateProductInput!) { createProduct(input: $input) { id imageUrl } }',
        variables: { input: { shopId: 'shop-d', category: 'FOOD', name: 'Produk Unggah Foto', price: 15000, onHand: 3,
          expiryDate: '2027-12-31', imageUrl: uploaded.path } },
      }),
    }, env);
    const createdBody = await created.json() as { data?: { createProduct: { id: string; imageUrl: string } }; errors?: unknown[] };
    assert.equal(createdBody.errors, undefined, JSON.stringify(createdBody.errors));
    assert.equal(createdBody.data?.createProduct.imageUrl, uploaded.path);

    // Clear product photo via updateProduct with empty imageUrl
    const cleared = await app.request('/graphql', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sellerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'mutation Update($input: UpdateProductInput!) { updateProduct(input: $input) { id imageUrl } }',
        variables: { input: { id: createdBody.data!.createProduct.id, imageUrl: '' } },
      }),
    }, env);
    const clearedBody = await cleared.json() as { data?: { updateProduct: { id: string; imageUrl: string | null } }; errors?: unknown[] };
    assert.equal(clearedBody.errors, undefined, JSON.stringify(clearedBody.errors));
    assert.equal(clearedBody.data?.updateProduct.imageUrl, null);
    assert.equal((await store.get(createdBody.data!.createProduct.id))?.imageUrl, null);
  } finally { await database.close(); }
});
