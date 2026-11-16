import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { exportJWK, generateKeyPair } from 'jose';
import { parse } from 'yaml';
import { Ajv2020 } from 'ajv/dist/2020.js';
import ajvFormats from 'ajv-formats';
import { hashSecret, issueToken, type Identity, type SecurityEnv } from '../packages/security/src/index.js';
import { createOrderApp, type OrderEnv } from '../services/order/src/index.js';
import type { Catalog } from '../services/order/src/catalog.js';
import type { Database } from '../services/order/src/database.js';
import { createAuthApp } from '../services/auth/src/index.js';
import type { AuthEnv } from '../services/auth/src/types.js';
import { orderClientScopes } from '../services/auth/src/service-scopes.js';
import { createCatalogApp } from '../services/catalog/src/index.js';
import { createMemoryStore } from '../services/catalog/src/store.js';
import type { CatalogEnv } from '../services/catalog/src/types.js';
import { fakeCatalog } from './helpers/fake-catalog.js';

const pg = new PGlite();
const database: Database = {
  query: async (sql, values) => pg.query<any>(sql, values), close: async () => {},
  transaction: work => pg.transaction(tx => work({ query: (sql, values) => tx.query<any>(sql, values) })),
};
const spec = parse(await readFile(new URL('../services/order/openapi.yaml', import.meta.url), 'utf8'));
const ajv = new Ajv2020({ strict: true });
ajvFormats.default(ajv);
const events = new URL('../packages/events/schemas/', import.meta.url);
for (const file of (await readdir(events)).filter(name => name.endsWith('.schema.json'))) ajv.addSchema(JSON.parse(await readFile(new URL(file, events), 'utf8')), file);

let env: OrderEnv & SecurityEnv & { JWT_PRIVATE_JWK: string };
before(async () => {
  await pg.exec(await readFile(new URL('../services/order/migrations/001_orders.sql', import.meta.url), 'utf8'));
  const keys = await generateKeyPair('RS256', { extractable: true });
  env = {
    APP_ENV: 'test', JWT_ISSUER: 'http://127.0.0.1:3001', JWT_AUDIENCE: 'umkm-api',
    JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(keys.publicKey), kid: 'order-lifecycle-test' }),
    JWT_PRIVATE_JWK: JSON.stringify({ ...await exportJWK(keys.privateKey), kid: 'order-lifecycle-test' }),
  };
});
beforeEach(() => pg.exec('TRUNCATE order_inbox, order_outbox, order_items, order_idempotency_keys, order_orders'));
after(() => pg.close());

const buyer: Identity = { sub: 'test:buyer', role: 'buyer', scope: 'read:catalog' };
const otherBuyer: Identity = { sub: 'test:other-buyer', role: 'buyer', scope: 'read:catalog' };
const seller: Identity = { sub: 'demo:seller-d', role: 'seller', scope: 'read:catalog write:catalog' };
const otherSeller: Identity = { sub: 'demo:seller-e', role: 'seller', scope: 'read:catalog write:catalog' };
const json = async (response: Response) => await response.json() as any;

function client(catalog: Catalog, bindings: OrderEnv = env) {
  const app = createOrderApp({ database, catalog });
  const request = async (path: string, identity: Identity, init: RequestInit = {}) => app.request(path, {
    ...init, headers: { Authorization: `Bearer ${await issueToken(identity, env)}`, ...init.headers },
  }, bindings);
  return {
    request,
    checkout: async (productId = 'p-1', quantity = 1, identity = buyer) => json(await request('/orders', identity, {
      method: 'POST', body: JSON.stringify({ items: [{ productId, quantity }] }),
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    })),
    act: (id: string, action: 'cancel' | 'ship' | 'complete', identity: Identity) => request(`/orders/${id}/${action}`, identity, { method: 'POST' }),
  };
}
const setStatus = (id: string, status: 'PAID' | 'SHIPPED') => pg.query(
  `UPDATE order_orders SET status = $2, paid_at = now(), shipped_at = CASE WHEN $2 = 'SHIPPED' THEN now() END WHERE id = $1`, [id, status]);
const outboxTypes = async () => (await pg.query<{ event_type: string }>('SELECT event_type FROM order_outbox ORDER BY created_at')).rows.map(row => row.event_type);

test('FR-ORD-06, ADR-0006: a buyer cancel releases the stock first, then cancels and records order.cancelled', async () => {
  const { catalog, stock, calls } = fakeCatalog();
  const orders = client(catalog);
  const order = await orders.checkout('p-1', 2);
  assert.equal(stock['p-1'], 1);
  const correlationId = crypto.randomUUID();
  const response = await orders.request(`/orders/${order.id}/cancel`, buyer, { method: 'POST', headers: { 'X-Correlation-ID': correlationId } });
  assert.equal(response.status, 200);
  const cancelled = await json(response);
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal(cancelled.cancellationReason, 'BUYER_CANCELLED');
  assert.ok(cancelled.cancelledAt);
  assert.deepEqual(Object.keys(cancelled._links), ['self']);
  assert.equal(cancelled.reservationId, undefined);
  assert.equal(stock['p-1'], 3);
  assert.equal(calls.release.length, 1);
  assert.deepEqual(await outboxTypes(), ['order.created', 'order.cancelled']);
  const event = (await pg.query<any>(`SELECT payload FROM order_outbox WHERE event_type = 'order.cancelled'`)).rows[0].payload;
  const validate = ajv.getSchema('order.cancelled.schema.json')!;
  assert.ok(validate(event), ajv.errorsText(validate.errors));
  assert.deepEqual([event.aggregateVersion, event.data.reason, event.correlationId], [2, 'BUYER_CANCELLED', correlationId]);
  // Repeating the cancel answers 200 without a second release or event.
  assert.equal((await orders.act(order.id, 'cancel', buyer)).status, 200);
  assert.equal(calls.release.length, 1);
  assert.equal((await outboxTypes()).length, 2);
});

test('ADR-0006: cancel is refused when payment already committed the stock, and Catalog outages change nothing', async () => {
  const { catalog, state, reservations } = fakeCatalog();
  const orders = client(catalog);
  const order = await orders.checkout();
  reservations.get(order.id)!.status = 'COMMITTED';
  const committed = await orders.act(order.id, 'cancel', buyer);
  assert.equal(committed.status, 409);
  assert.equal((await json(committed)).error.code, 'INVALID_TRANSITION');
  reservations.get(order.id)!.status = 'ACTIVE';
  state.down = true;
  const down = await orders.act(order.id, 'cancel', buyer);
  assert.equal(down.status, 503);
  assert.equal((await json(down)).error.code, 'CATALOG_UNAVAILABLE');
  const current = await json(await orders.request(`/orders/${order.id}`, buyer));
  assert.equal(current.status, 'PENDING_PAYMENT');
  assert.deepEqual(await outboxTypes(), ['order.created']);
});

test('FR-ORD-06/09/10: only the owner with the right role may act; other users see 404', async () => {
  const { catalog } = fakeCatalog();
  const orders = client(catalog);
  const order = await orders.checkout();
  for (const identity of [otherBuyer, otherSeller]) assert.equal((await orders.act(order.id, 'cancel', identity)).status, 404);
  assert.equal((await orders.act(order.id, 'cancel', seller)).status, 403);
  assert.equal((await orders.act(order.id, 'ship', buyer)).status, 403);
  assert.equal((await orders.act(crypto.randomUUID(), 'cancel', buyer)).status, 404);
  assert.equal((await orders.act('not-a-uuid', 'ship', seller)).status, 404);
  assert.equal((await orders.request(`/orders/${order.id}/cancel`, buyer, { method: 'POST', headers: { Authorization: '' } })).status, 401);
});

test('FR-ORD-09/10, ADR-0009: the seller ships a paid order and the buyer completes it; repeats return 200', async () => {
  const { catalog } = fakeCatalog();
  const orders = client(catalog);
  const order = await orders.checkout();
  const early = await orders.act(order.id, 'ship', seller);
  assert.equal(early.status, 409);
  assert.equal((await json(early)).error.code, 'INVALID_TRANSITION');
  await setStatus(order.id, 'PAID');
  assert.deepEqual(Object.keys((await json(await orders.request(`/orders/${order.id}`, seller)))._links).sort(), ['self', 'ship']);
  assert.equal((await orders.act(order.id, 'cancel', buyer)).status, 409);
  const shipped = await json(await orders.act(order.id, 'ship', seller));
  assert.equal(shipped.status, 'SHIPPED');
  assert.ok(shipped.shippedAt);
  assert.equal((await orders.act(order.id, 'ship', seller)).status, 200);
  assert.deepEqual(Object.keys((await json(await orders.request(`/orders/${order.id}`, buyer)))._links).sort(), ['complete', 'self']);
  const completed = await json(await orders.act(order.id, 'complete', buyer));
  assert.equal(completed.status, 'COMPLETED');
  assert.ok(completed.completedAt);
  assert.equal((await orders.act(order.id, 'complete', buyer)).status, 200);
  assert.equal((await orders.act(order.id, 'ship', seller)).status, 409);
  const version = (await pg.query<{ version: number }>('SELECT version FROM order_orders WHERE id = $1', [order.id])).rows[0].version;
  assert.equal(version, 3, 'ship and complete each add one version; the PAID fixture writes directly');
});

test('the action routes document 403 for the wrong role, as the gateway answers', () => {
  for (const action of ['cancel', 'ship', 'complete']) assert.ok(spec.paths[`/orders/{orderId}/${action}`].post.responses['403'], action);
});

test('FR-CAT-06, FR-ORD-02/06: checkout and cancel work against the real Auth token endpoint and Catalog reservations', async () => {
  const clientSecret = 'order-lifecycle-test-secret';
  const authEnv: AuthEnv = {
    APP_ENV: 'test', JWT_ISSUER: env.JWT_ISSUER, JWT_AUDIENCE: env.JWT_AUDIENCE, JWT_PUBLIC_JWK: env.JWT_PUBLIC_JWK, JWT_PRIVATE_JWK: env.JWT_PRIVATE_JWK,
    SESSION_SECRET: 'order-lifecycle-tests-only-session-secret-32', OAUTH_CALLBACK_URL: 'http://127.0.0.1:3000/auth/callback',
    SERVICE_CLIENTS_JSON: JSON.stringify([{ clientId: 'order-service', secretHash: await hashSecret(clientSecret), scopes: orderClientScopes }]),
  };
  const catalogEnv: CatalogEnv = { APP_ENV: 'test', CATALOG_STORAGE: 'memory', JWT_ISSUER: env.JWT_ISSUER, JWT_AUDIENCE: env.JWT_AUDIENCE, JWT_PUBLIC_JWK: env.JWT_PUBLIC_JWK };
  const store = createMemoryStore();
  const auth = createAuthApp(), catalogApp = createCatalogApp({ store });
  const app = createOrderApp({ database });
  const bindings: OrderEnv = {
    ...env, ORDER_CLIENT_ID: 'order-service', ORDER_CLIENT_SECRET: clientSecret,
    AUTH: { fetch: async request => auth.fetch(request, authEnv as never) },
    CATALOG: { fetch: async request => catalogApp.fetch(request, catalogEnv as never) },
  };
  const as = async (identity: Identity) => ({ Authorization: `Bearer ${await issueToken(identity, env)}` });
  const created = await app.request('/orders', {
    method: 'POST', body: JSON.stringify({ items: [{ productId: 'p-1', quantity: 2 }] }),
    headers: { ...await as(buyer), 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
  }, bindings);
  assert.equal(created.status, 201);
  const order = await json(created);
  assert.deepEqual([order.shopId, order.totalAmount, order.items[0].name], ['shop-d', 70000, 'Kopi Rumpun Arabika 200 g']);
  assert.equal((await store.get('p-1'))!.reserved, 2);
  assert.equal((await json(await app.request(`/orders/${order.id}`, { headers: await as(seller) }, bindings))).id, order.id,
    'shopOwnerId from Catalog lets the shop owner read the order');
  const cancelled = await app.request(`/orders/${order.id}/cancel`, { method: 'POST', headers: await as(buyer) }, bindings);
  assert.equal(cancelled.status, 200);
  assert.equal((await json(cancelled)).status, 'CANCELLED');
  assert.equal((await store.get('p-1'))!.reserved, 0);
});
