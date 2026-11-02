import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { exportJWK, generateKeyPair } from 'jose';
import { PGlite } from '@electric-sql/pglite';
import { createCatalogApp } from '../services/catalog/src/index.js';
import { createMemoryStore, createPostgresStoreWithDatabase } from '../services/catalog/src/store.js';
import type { CatalogDatabase, CatalogQuerySession } from '../services/catalog/src/store.js';
import { issueToken, type Identity } from '../packages/security/src/index.js';
import type { CatalogEnv } from '../services/catalog/src/types.js';

const ORDER_1 = '11111111-1111-4111-8111-111111111111';
const ORDER_2 = '22222222-2222-4222-8222-222222222222';
const ORDER_3 = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-11-02T10:00:00.000Z');
let env: CatalogEnv & { JWT_PRIVATE_JWK: string };
before(async () => {
  const keys = await generateKeyPair('RS256', { extractable: true });
  env = {
    APP_ENV: 'test',
    CATALOG_STORAGE: 'memory',
    JWT_ISSUER: 'http://auth.example.test',
    JWT_AUDIENCE: 'umkm-api',
    JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(keys.publicKey), kid: 'catalog-reservation-test' }),
    JWT_PRIVATE_JWK: JSON.stringify(await exportJWK(keys.privateKey)),
  };
});

const orderService: Identity = { sub: 'order-service', role: 'service', scope: 'reserve:stock commit:stock release:stock' };
async function token(scope = orderService.scope, identity: Identity = orderService) {
  return issueToken({ ...identity, scope }, env);
}
function appFor(store = createMemoryStore()) {
  return { app: createCatalogApp({ store }), store };
}
async function post(app: ReturnType<typeof createCatalogApp>, path: string, body: unknown, bearer?: string) {
  return app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: JSON.stringify(body),
  }, env);
}
async function responseJson(response: Response) {
  return response.json() as Promise<Record<string, unknown> & { error?: { code: string } }>;
}

test('FR-CAT-06: internal reservation routes require service credentials and the operation scope', async () => {
  const { app } = appFor();
  const reservePath = '/internal/reservations';
  const body = { orderId: ORDER_1, items: [{ productId: 'p-1', quantity: 1 }] };
  assert.equal((await post(app, reservePath, body)).status, 401);
  assert.equal((await post(app, reservePath, body, await token('reserve:stock', { ...orderService, role: 'buyer' }))).status, 403);
  assert.equal((await post(app, reservePath, body, await token('commit:stock'))).status, 403);
  assert.equal((await post(app, reservePath, body, await issueToken(orderService, env, { audience: 'another-api' }))).status, 401);
  assert.equal((await post(app, reservePath, body, 'invalid')).status, 401);
  assert.equal((await post(app, reservePath, { ...body, ignored: true }, await token())).status, 400);
});

test('FR-CAT-06, NFR-REL-04: reserve canonicalizes duplicates, snapshots price and replays without another stock change', async () => {
  const { app, store } = appFor();
  const bearer = await token();
  const body = { orderId: ORDER_1, items: [{ productId: 'p-1', quantity: 1 }, { productId: 'p-1', quantity: 1 }] };
  const created = await post(app, '/internal/reservations', body, bearer);
  assert.equal(created.status, 201);
  const first = await responseJson(created);
  assert.equal(first.status, 'ACTIVE');
  assert.equal(first.totalAmount, 70000);
  assert.equal(Date.parse(String(first.expiresAt)) - Date.parse(String(first.createdAt)), 15 * 60 * 1000);
  assert.equal(Date.parse(String(first.commitDeadline)) - Date.parse(String(first.expiresAt)), 10 * 60 * 1000);
  assert.deepEqual(first.items, [{ productId: 'p-1', name: 'Kopi Rumpun Arabika 200 g', unitPrice: 35000, quantity: 2, subtotal: 70000 }]);

  const replay = await post(app, '/internal/reservations', {
    orderId: ORDER_1, items: [{ productId: 'p-1', quantity: 2 }],
  }, bearer);
  assert.equal(replay.status, 200);
  assert.equal((await responseJson(replay)).reservationId, first.reservationId);
  assert.equal((await store.get('p-1'))?.reserved, 2);

  const conflict = await post(app, '/internal/reservations', {
    orderId: ORDER_1, items: [{ productId: 'p-1', quantity: 3 }],
  }, bearer);
  assert.equal(conflict.status, 409);
  assert.equal((await responseJson(conflict)).error?.code, 'RESERVATION_CONFLICT');
});

test('FR-CAT-06: reserve rejects invalid items, unknown products, mixed shops and oversized bodies', async () => {
  const { app } = appFor();
  const bearer = await token();
  const invalidBodies = [
    { orderId: ORDER_1, items: [] },
    { orderId: ORDER_1, items: [{ productId: 'p-1', quantity: 0 }] },
    { orderId: ORDER_1, items: [{ productId: 'p-1', quantity: 101 }] },
    { orderId: ORDER_1, items: [{ productId: 'p-1', quantity: 60 }, { productId: 'p-1', quantity: 41 }] },
  ];
  for (const body of invalidBodies) assert.equal((await post(app, '/internal/reservations', body, bearer)).status, 400);
  const missing = await post(app, '/internal/reservations', {
    orderId: ORDER_1, items: [{ productId: 'missing-product', quantity: 1 }],
  }, bearer);
  assert.equal(missing.status, 400);
  assert.equal((await responseJson(missing)).error?.code, 'PRODUCT_NOT_FOUND');
  const mixed = await post(app, '/internal/reservations', {
    orderId: ORDER_1, items: [{ productId: 'p-1', quantity: 1 }, { productId: 'p-2', quantity: 1 }],
  }, bearer);
  assert.equal(mixed.status, 400);
  assert.equal((await responseJson(mixed)).error?.code, 'MULTIPLE_SHOPS');
  const oversized = await app.request('/internal/reservations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearer}` },
    body: JSON.stringify({ orderId: ORDER_1, items: [{ productId: 'x'.repeat(66000), quantity: 1 }] }),
  }, env);
  assert.equal(oversized.status, 413);
  assert.equal((await responseJson(oversized)).error?.code, 'BODY_TOO_LARGE');
});

test('FR-CAT-06, NFR-REL-04: insufficient later items roll back earlier stock updates', async () => {
  const extraProduct = {
    id: 'p-3', shopId: 'shop-d', category: 'FOOD' as const, name: 'Stok Terbatas',
    price: 1000, onHand: 1, reserved: 0, expiryDate: '2027-12-31', size: null,
  };
  const { app, store } = appFor(createMemoryStore({ extraProducts: [extraProduct] }));
  const result = await post(app, '/internal/reservations', {
    orderId: ORDER_1,
    items: [{ productId: 'p-1', quantity: 1 }, { productId: 'p-3', quantity: 2 }],
  }, await token());
  assert.equal(result.status, 409);
  assert.equal((await store.get('p-1'))?.reserved, 0);
  assert.equal((await store.get('p-3'))?.reserved, 0);
});

test('FR-CAT-06, NFR-REL-04: one concurrent request wins the last stock and stock never becomes negative', async () => {
  const { app, store } = appFor();
  const bearer = await token();
  const reserve = (orderId: string) => post(app, '/internal/reservations', {
    orderId, items: [{ productId: 'p-1', quantity: 10 }],
  }, bearer);
  const responses = await Promise.all([reserve(ORDER_1), reserve(ORDER_2)]);
  assert.deepEqual(responses.map(response => response.status).sort(), [201, 409]);
  const product = await store.get('p-1');
  assert.equal(product?.onHand, 10);
  assert.equal(product?.reserved, 10);
  assert.ok(product!.reserved <= product!.onHand);
});

test('FR-CAT-06, ADR-0006: commit and release are idempotent, mutually exclusive, and bound to orderId', async () => {
  const { app, store } = appFor();
  const bearer = await token();
  const created = await post(app, '/internal/reservations', {
    orderId: ORDER_1, items: [{ productId: 'p-1', quantity: 2 }],
  }, bearer);
  const reservation = await responseJson(created);
  const id = String(reservation.reservationId);
  const commitPath = `/internal/reservations/${id}/commit`;
  const releasePath = `/internal/reservations/${id}/release`;
  const action = { orderId: ORDER_1 };
  assert.equal((await post(app, commitPath, action, await token('reserve:stock'))).status, 403);
  assert.equal((await post(app, releasePath, action, await token('commit:stock'))).status, 403);
  assert.equal((await post(app, commitPath, { orderId: ORDER_2 }, bearer)).status, 404);
  assert.equal((await post(app, commitPath, action, bearer)).status, 200);
  assert.equal((await responseJson(await post(app, commitPath, action, bearer))).status, 'COMMITTED');
  assert.equal((await post(app, commitPath, action, bearer)).status, 200);
  const release = await post(app, releasePath, action, bearer);
  assert.equal(release.status, 409);
  assert.equal((await responseJson(release)).error?.code, 'RESERVATION_COMMITTED');
  assert.deepEqual(await store.get('p-1').then(product => ({ onHand: product?.onHand, reserved: product?.reserved })), { onHand: 8, reserved: 0 });

  const released = await post(app, '/internal/reservations', {
    orderId: ORDER_2, items: [{ productId: 'p-1', quantity: 3 }],
  }, bearer);
  const releasedReservation = await responseJson(released);
  const releaseUrl = `/internal/reservations/${releasedReservation.reservationId}/release`;
  assert.equal((await post(app, releaseUrl, { orderId: ORDER_2 }, bearer)).status, 200);
  assert.equal((await post(app, releaseUrl, { orderId: ORDER_2 }, bearer)).status, 200);
  const commitUrl = `/internal/reservations/${releasedReservation.reservationId}/commit`;
  const lateCommit = await post(app, commitUrl, { orderId: ORDER_2 }, bearer);
  assert.equal(lateCommit.status, 409);
  assert.equal((await responseJson(lateCommit)).error?.code, 'RESERVATION_RELEASED');

  const racing = await post(app, '/internal/reservations', {
    orderId: ORDER_3, items: [{ productId: 'p-1', quantity: 1 }],
  }, bearer);
  const racingReservation = await responseJson(racing);
  const racingId = String(racingReservation.reservationId);
  const raceResults = await Promise.all([
    post(app, `/internal/reservations/${racingId}/commit`, { orderId: ORDER_3 }, bearer),
    post(app, `/internal/reservations/${racingId}/release`, { orderId: ORDER_3 }, bearer),
  ]);
  assert.deepEqual(raceResults.map(response => response.status).sort(), [200, 409]);
  const finalProduct = await store.get('p-1');
  assert.equal(finalProduct?.reserved, 0);
  assert.ok(finalProduct?.onHand === 7 || finalProduct?.onHand === 8);
});

test('FR-CAT-06, NFR-REL-04: expiry runs only after commitDeadline and frees reserved stock', async () => {
  const store = createMemoryStore();
  const created = await store.reserve(ORDER_1, 'reservation-expiry', [{ productId: 'p-1', quantity: 2 }], NOW);
  assert.equal(created.kind, 'created');
  if (created.kind !== 'created') return;
  assert.equal(await store.expireReservations(new Date('2026-11-02T10:25:00.000Z')), 0);
  assert.equal(await store.expireReservations(new Date('2026-11-02T10:25:00.001Z')), 1);
  assert.equal((await store.get('p-1'))?.reserved, 0);
  const lateCommit = await store.actOnReservation(created.reservation.reservationId, ORDER_1, 'commit', new Date('2026-11-02T10:25:00.001Z'));
  assert.deepEqual(lateCommit, { kind: 'expired' });
});

test('NFR-REL-04: Catalog production keeps preview/public workers disabled and schedules expiry every minute', async () => {
  const config = JSON.parse(await readFile('services/catalog/wrangler.production.jsonc', 'utf8')) as {
    workers_dev: boolean; preview_urls: boolean; triggers: { crons: string[] };
  };
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.deepEqual(config.triggers.crons, ['* * * * *']);
});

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

test('FR-CAT-06, NFR-REL-04: Postgres transactions preserve replay, rollback, commit and expiry invariants', async () => {
  const pg = new PGlite();
  const database = pgliteDatabase(pg);
  try {
    for (const migration of ['001_catalog.sql', '004_stock_reservations.sql', '005_product_soft_delete.sql', '005_product_soft_delete.sql']) {
      await pg.exec(await readFile(`services/catalog/migrations/${migration}`, 'utf8'));
    }
    await pg.exec(`INSERT INTO catalog_products(id,shop_id,category,name,price,on_hand,expiry_date,size)
      VALUES ('p-3','shop-d','FOOD','Stok Terbatas',1000,1,'2027-12-31',NULL)`);
    const store = createPostgresStoreWithDatabase(database);
    const rolledBack = await store.reserve(ORDER_1, 'reservation-rollback', [
      { productId: 'p-1', quantity: 1 }, { productId: 'p-3', quantity: 2 },
    ], NOW);
    assert.deepEqual(rolledBack, { kind: 'stock-conflict' });
    assert.equal((await store.get('p-1'))?.reserved, 0);

    const created = await store.reserve(ORDER_1, 'reservation-pg-1', [{ productId: 'p-1', quantity: 2 }], NOW);
    assert.equal(created.kind, 'created');
    const replay = await store.reserve(ORDER_1, 'reservation-unused-id', [{ productId: 'p-1', quantity: 2 }], NOW);
    assert.equal(replay.kind, 'replay');
    if (created.kind !== 'created' || replay.kind !== 'replay') return;
    assert.equal(replay.reservation.reservationId, created.reservation.reservationId);
    const committed = await store.actOnReservation(created.reservation.reservationId, ORDER_1, 'commit', NOW);
    assert.equal(committed.kind, 'success');
    assert.equal((await store.get('p-1'))?.onHand, 8);
    assert.equal((await store.get('p-1'))?.reserved, 0);
    assert.deepEqual(await store.actOnReservation(created.reservation.reservationId, ORDER_1, 'release', NOW), { kind: 'committed' });

    const expiring = await store.reserve(ORDER_3, 'reservation-pg-expiry', [{ productId: 'p-2', quantity: 1 }], NOW);
    assert.equal(expiring.kind, 'created');
    assert.equal(await store.expireReservations(new Date('2026-11-02T10:25:00.001Z')), 1);
    assert.equal((await store.get('p-2'))?.reserved, 0);
    assert.equal((await store.reserve(ORDER_3, 'ignored', [{ productId: 'p-2', quantity: 1 }], NOW)).kind, 'replay');
  } finally { await database.close(); }
});
