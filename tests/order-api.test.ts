import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { exportJWK, generateKeyPair } from 'jose';
import { parse } from 'yaml';
import { Ajv2020 } from 'ajv/dist/2020.js';
import ajvFormats from 'ajv-formats';
import { issueToken, type Identity, type SecurityEnv } from '../packages/security/src/index.js';
import { createOrderApp, type OrderEnv } from '../services/order/src/index.js';
import { bindingCatalog, CatalogUnavailable, type Catalog, type OrderItemInput, type Reservation } from '../services/order/src/catalog.js';
import type { Database } from '../services/order/src/database.js';
import { createGatewayApp, type GatewayEnv } from '../gateway/src/index.js';
import { consumeWindow, type Counter } from '../gateway/src/rate-limit.js';
import { createAuthApp } from '../services/auth/src/index.js';
import type { AuthEnv } from '../services/auth/src/types.js';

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
    JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(keys.publicKey), kid: 'order-test' }),
    JWT_PRIVATE_JWK: JSON.stringify({ ...await exportJWK(keys.privateKey), kid: 'order-test' }),
  };
});
beforeEach(() => pg.exec('TRUNCATE order_inbox, order_outbox, order_items, order_idempotency_keys, order_orders'));
after(() => pg.close());

// Follows services/catalog/internal-openapi.yaml: reserve is keyed by orderId, prices come from Catalog.
function fakeCatalog(stock: Record<string, number> = { 'p-1': 3, 'p-2': 10, 'p-9': 5 }) {
  const products: Record<string, { shopId: string; owner: string; name: string; price: number }> = {
    'p-1': { shopId: 'shop-d', owner: 'demo:seller-d', name: 'Kopi UMKM', price: 35000 },
    'p-2': { shopId: 'shop-d', owner: 'demo:seller-d', name: 'Teh Melati', price: 10000 },
    'p-9': { shopId: 'shop-e', owner: 'demo:seller-e', name: 'Kaos Batik', price: 90000 },
  };
  const reservations = new Map<string, Reservation>();
  const calls = { reserve: [] as string[], release: [] as string[] };
  const state = { down: false, timeoutAfterReserve: false, gate: undefined as Promise<void> | undefined };
  const catalog: Catalog = {
    async reserve(orderId, items) {
      calls.reserve.push(orderId);
      await state.gate;
      if (state.down) throw new CatalogUnavailable();
      const existing = reservations.get(orderId);
      if (existing) return { ok: true, reservation: existing };
      if (items.some(item => !products[item.productId])) return { ok: false, status: 400, code: 'PRODUCT_NOT_FOUND' };
      if (new Set(items.map(item => products[item.productId].shopId)).size > 1) return { ok: false, status: 400, code: 'MULTIPLE_SHOPS' };
      if (items.some(item => stock[item.productId] < item.quantity)) return { ok: false, status: 409, code: 'STOCK_CONFLICT' };
      for (const item of items) stock[item.productId] -= item.quantity;
      const createdAt = new Date();
      const product = products[items[0].productId];
      const lines = [...items].sort((a, b) => a.productId < b.productId ? -1 : 1).map(({ productId, quantity }) => ({
        productId, name: products[productId].name, unitPrice: products[productId].price, quantity, subtotal: products[productId].price * quantity,
      }));
      const reservation: Reservation = {
        reservationId: crypto.randomUUID(), orderId, shopId: product.shopId, shopOwnerId: product.owner, status: 'ACTIVE', items: lines,
        totalAmount: lines.reduce((sum, line) => sum + line.subtotal, 0), currency: 'IDR', createdAt: createdAt.toISOString(),
        expiresAt: new Date(createdAt.getTime() + 15 * 60000).toISOString(), commitDeadline: new Date(createdAt.getTime() + 25 * 60000).toISOString(),
      };
      reservations.set(orderId, reservation);
      if (state.timeoutAfterReserve) { state.timeoutAfterReserve = false; throw new CatalogUnavailable(); }
      return { ok: true, reservation };
    },
    async release(reservationId) {
      calls.release.push(reservationId);
      const reservation = [...reservations.values()].find(row => row.reservationId === reservationId)!;
      if (reservation.status === 'ACTIVE') for (const item of reservation.items) stock[item.productId] += item.quantity;
      reservation.status = 'RELEASED';
    },
  };
  return { catalog, calls, state, stock };
}

const buyer: Identity = { sub: 'test:buyer', role: 'buyer', scope: 'read:catalog' };
const otherBuyer: Identity = { sub: 'test:other-buyer', role: 'buyer', scope: 'read:catalog' };
const seller: Identity = { sub: 'demo:seller-d', role: 'seller', scope: 'read:catalog write:catalog' };
const otherSeller: Identity = { sub: 'demo:seller-e', role: 'seller', scope: 'read:catalog write:catalog' };
const admin: Identity = { sub: 'test:admin', role: 'admin', scope: 'read:catalog write:catalog manage:accounts' };
const items = (...lines: [string, number][]): { items: OrderItemInput[] } => ({ items: lines.map(([productId, quantity]) => ({ productId, quantity })) });

function client(catalog: Catalog, db: Database = database, bindings: OrderEnv = env) {
  const app = createOrderApp({ database: db, catalog });
  return {
    async create(body: unknown, identity: Identity = buyer, key: string | null = crypto.randomUUID(), headers: Record<string, string> = {}) {
      return app.request('/orders', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: {
        Authorization: `Bearer ${await issueToken(identity, env)}`, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}), ...headers,
      } }, bindings);
    },
    async get(path: string, identity: Identity = buyer) {
      return app.request(path, { headers: { Authorization: `Bearer ${await issueToken(identity, env)}` } }, bindings);
    },
    app,
  };
}
const json = async (response: Response) => await response.json() as any;
const count = async (table: string) => (await pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;

test('FR-AUTH, NFR-SEC: checkout needs a buyer token, a UUID Idempotency-Key and a JSON body', async () => {
  const { catalog, calls } = fakeCatalog();
  const orders = client(catalog);
  assert.equal((await orders.app.request('/orders', { method: 'POST' }, env)).status, 401);
  const forged = await orders.app.request('/orders', { method: 'POST', headers: { Authorization: 'Bearer not-a-jwt' } }, env);
  assert.equal((await json(forged)).error.code, 'UNAUTHENTICATED');
  for (const identity of [seller, admin]) assert.equal((await orders.create(items(['p-1', 1]), identity)).status, 403);
  const missingKey = await orders.create(items(['p-1', 1]), buyer, null);
  assert.equal((await json(missingKey)).error.code, 'IDEMPOTENCY_KEY_REQUIRED');
  assert.equal((await json(await orders.create(items(['p-1', 1]), buyer, 'not-a-uuid'))).error.code, 'IDEMPOTENCY_KEY_REQUIRED');
  assert.equal((await orders.create(items(['p-1', 1]), buyer, crypto.randomUUID(), { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await orders.create('x'.repeat(65 * 1024))).status, 413);
  assert.deepEqual(calls.reserve, []);
});

test('FR-ORD-02: the client cannot send prices, unknown fields, duplicates or bad quantities', async () => {
  const { catalog, calls } = fakeCatalog();
  const orders = client(catalog);
  for (const body of [
    '{', [], {}, { items: [] }, { items: [{ productId: 'p-1', quantity: 1, unitPrice: 1 }] }, { items: [{ productId: 'p-1', quantity: 1 }], total: 1 },
    items(['p-1', 0]), items(['p-1', 101]), items(['p-1', 1.5]), items(['p-1', 1], ['p-1', 2]), items(['', 1]),
    { items: Array.from({ length: 21 }, (_, i) => ({ productId: `p-${i}`, quantity: 1 })) },
  ]) {
    const response = await orders.create(body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal((await json(response)).error.code, 'BAD_REQUEST');
  }
  assert.deepEqual(calls.reserve, []);
});

test('FR-ORD-02/03, NFR-REL-05: an order stores the Catalog price snapshot and its order.created event in one step', async () => {
  const { catalog, stock } = fakeCatalog();
  const correlationId = crypto.randomUUID();
  const response = await client(catalog).create(items(['p-2', 3], ['p-1', 2]), buyer, crypto.randomUUID(), { 'X-Correlation-ID': correlationId });
  assert.equal(response.status, 201);
  const order = await json(response);
  assert.equal(response.headers.get('Location'), `/orders/${order.id}`);
  assert.equal(response.headers.get('Idempotent-Replayed'), null);
  for (const field of spec.components.schemas.Order.required) assert.ok(field in order, `missing ${field}`);
  assert.equal(order.sellerId, undefined);
  assert.equal(order.status, 'PENDING_PAYMENT');
  assert.equal(order.buyerId, buyer.sub);
  assert.deepEqual(order.items.map((item: any) => [item.productId, item.unitPrice, item.subtotal]), [['p-1', 35000, 70000], ['p-2', 10000, 30000]]);
  assert.equal(order.totalAmount, 100000);
  assert.deepEqual(Object.keys(order._links).sort(), ['cancel', 'pay', 'self']);
  assert.deepEqual([stock['p-1'], stock['p-2']], [1, 7]);
  const outbox = (await pg.query<any>('SELECT event_type, aggregate_id, payload, sent_at FROM order_outbox')).rows;
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].sent_at, null);
  const event = outbox[0].payload;
  const validate = ajv.getSchema('order.created.schema.json')!;
  assert.ok(validate(event), ajv.errorsText(validate.errors));
  assert.equal(event.correlationId, correlationId);
  assert.equal(event.data.orderId, order.id);
  assert.equal(event.data.expiresAt, order.expiresAt);
});

test('NFR-REL-03: a replay with the same key and body returns the same order without a second reservation or event', async () => {
  const { catalog, calls } = fakeCatalog();
  const orders = client(catalog);
  const key = crypto.randomUUID();
  const first = await json(await orders.create(items(['p-1', 1], ['p-2', 1]), buyer, key));
  const replay = await orders.create(items(['p-2', 1], ['p-1', 1]), buyer, key);
  assert.equal(replay.status, 201);
  assert.equal(replay.headers.get('Idempotent-Replayed'), 'true');
  assert.deepEqual(await json(replay), first);
  assert.equal(calls.reserve.length, 1);
  assert.equal(await count('order_outbox'), 1);
  const conflict = await orders.create(items(['p-1', 2]), buyer, key);
  assert.equal(conflict.status, 409);
  assert.equal((await json(conflict)).error.code, 'IDEMPOTENCY_CONFLICT');
  // Keys are per buyer: another buyer reusing the value gets their own order.
  const other = await orders.create(items(['p-1', 1], ['p-2', 1]), otherBuyer, key);
  assert.equal(other.status, 201);
  assert.notEqual((await json(other)).id, first.id);
});

test('NFR-REL-03: a second request while the first is still running gets REQUEST_IN_PROGRESS', async () => {
  const { catalog, state, calls } = fakeCatalog();
  const orders = client(catalog);
  let open!: () => void;
  state.gate = new Promise(resolve => { open = resolve; });
  const key = crypto.randomUUID();
  const first = orders.create(items(['p-1', 1]), buyer, key);
  while (!calls.reserve.length) await new Promise(resolve => setTimeout(resolve, 5));
  const second = await orders.create(items(['p-1', 1]), buyer, key);
  assert.equal(second.status, 409);
  assert.equal((await json(second)).error.code, 'REQUEST_IN_PROGRESS');
  open();
  assert.equal((await first).status, 201);
  assert.equal((await orders.create(items(['p-1', 1]), buyer, key)).headers.get('Idempotent-Replayed'), 'true');
});

test('NFR-REL-04: two buyers racing for the last unit get one order and one STOCK_CONFLICT', async () => {
  const { catalog, stock } = fakeCatalog({ 'p-1': 1, 'p-2': 0, 'p-9': 0 });
  const orders = client(catalog);
  const results = await Promise.all([orders.create(items(['p-1', 1]), buyer), orders.create(items(['p-1', 1]), otherBuyer)]);
  assert.deepEqual(results.map(response => response.status).sort(), [201, 409]);
  const loser = results.find(response => response.status === 409)!;
  assert.equal((await json(loser)).error.code, 'STOCK_CONFLICT');
  assert.equal(stock['p-1'], 0);
  assert.equal(await count('order_orders'), 1);
});

test('FR-ORD-03/08: Catalog rejections pass through and free the key for a later retry', async () => {
  const { catalog, stock, calls } = fakeCatalog({ 'p-1': 0, 'p-2': 1, 'p-9': 1 });
  const orders = client(catalog);
  assert.equal((await json(await orders.create(items(['p-x', 1])))).error.code, 'PRODUCT_NOT_FOUND');
  assert.equal((await json(await orders.create(items(['p-1', 1], ['p-9', 1])))).error.code, 'MULTIPLE_SHOPS');
  const key = crypto.randomUUID();
  assert.equal((await json(await orders.create(items(['p-1', 1]), buyer, key))).error.code, 'STOCK_CONFLICT');
  stock['p-1'] = 1;
  const retry = await orders.create(items(['p-1', 1]), buyer, key);
  assert.equal(retry.status, 201);
  assert.notEqual(calls.reserve[2], calls.reserve[3]);
  assert.equal(await count('order_idempotency_keys'), 1);
});

test('NFR-REL-01/03: Catalog down gives 503 without an order, and the retry reuses the same orderId', async () => {
  const { catalog, state, stock, calls } = fakeCatalog();
  const orders = client(catalog);
  const key = crypto.randomUUID();
  state.down = true;
  const down = await orders.create(items(['p-1', 1]), buyer, key);
  assert.equal(down.status, 503);
  assert.equal((await json(down)).error.code, 'CATALOG_UNAVAILABLE');
  assert.equal(await count('order_orders'), 0);
  // The next attempt reserves but times out before the answer arrives.
  state.down = false;
  state.timeoutAfterReserve = true;
  assert.equal((await orders.create(items(['p-1', 1]), buyer, key)).status, 503);
  const recovered = await orders.create(items(['p-1', 1]), buyer, key);
  assert.equal(recovered.status, 201);
  assert.equal(new Set(calls.reserve).size, 1, 'every attempt must use the same orderId');
  assert.equal(stock['p-1'], 2, 'stock is reserved once');
  assert.equal((await json(recovered)).id, calls.reserve[0]);
});

test('ADR-0006: if the order cannot be stored, Order releases the reservation', async () => {
  const { catalog, stock, calls } = fakeCatalog();
  const failing: Database = { ...database, transaction: async () => { throw new Error('disk full'); } };
  const response = await client(catalog, failing).create(items(['p-1', 2]));
  assert.equal(response.status, 500);
  assert.equal((await json(response)).error.code, 'INTERNAL_SERVER_ERROR');
  assert.equal(calls.release.length, 1);
  assert.equal(stock['p-1'], 3);
  assert.equal(await count('order_idempotency_keys'), 0);
});

test('FR-ORD-05/07: only the buyer and the shop owner see an order, each with their own links', async () => {
  const { catalog } = fakeCatalog();
  const orders = client(catalog);
  const order = await json(await orders.create(items(['p-1', 1])));
  const mine = await orders.get(`/orders/${order.id}`, buyer);
  assert.equal(mine.status, 200);
  assert.deepEqual(await json(mine), order);
  const shop = await json(await orders.get(`/orders/${order.id}`, seller));
  assert.deepEqual(Object.keys(shop._links), ['self']);
  assert.equal(shop.sellerId, undefined);
  for (const identity of [otherBuyer, otherSeller, admin]) {
    const hidden = await orders.get(`/orders/${order.id}`, identity);
    assert.equal(hidden.status, 404);
    assert.equal((await json(hidden)).error.code, 'NOT_FOUND');
  }
  assert.equal((await orders.get(`/orders/${crypto.randomUUID()}`)).status, 404);
  assert.equal((await orders.get('/orders/not-a-uuid')).status, 404);
  assert.equal((await orders.app.request(`/orders/${order.id}`, {}, env)).status, 401);
});

test('FR-ORD-05: lists filter by owner and status before paging, newest first, without gaps', async () => {
  const { catalog } = fakeCatalog({ 'p-1': 10, 'p-2': 10, 'p-9': 10 });
  const orders = client(catalog);
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) ids.push((await json(await orders.create(items(['p-1', 1])))).id);
  await orders.create(items(['p-1', 1]), otherBuyer);
  await orders.create(items(['p-9', 1]), otherBuyer);
  await pg.query(`UPDATE order_orders SET status = 'CANCELLED', cancelled_at = now(), cancellation_reason = 'BUYER_CANCELLED' WHERE id = $1`, [ids[0]]);
  const seen: string[] = [];
  let cursor: string | null = null;
  do {
    const page = await json(await orders.get(`/orders?limit=1${cursor ? `&cursor=${cursor}` : ''}`));
    assert.equal(page.nodes.length, 1);
    seen.push(page.nodes[0].id);
    cursor = page.pageInfo.nextCursor;
    assert.equal(page.pageInfo.hasNextPage, cursor !== null);
  } while (cursor);
  assert.deepEqual(seen, [...ids].reverse());
  assert.deepEqual((await json(await orders.get('/orders?status=CANCELLED'))).nodes.map((o: any) => o.id), [ids[0]]);
  assert.equal((await json(await orders.get('/orders', seller))).nodes.length, 4);
  assert.equal((await json(await orders.get('/orders', otherSeller))).nodes.length, 1);
  for (const query of ['limit=0', 'limit=51', 'limit=abc', 'status=REFUNDED', 'cursor=bm90LWpzb24']) {
    assert.equal((await orders.get(`/orders?${query}`)).status, 400, query);
  }
  assert.equal((await orders.get('/orders', admin)).status, 403);
});

test('missing JWT or database settings answer 503 instead of failing open', async () => {
  const { catalog } = fakeCatalog();
  const noKeys = await client(catalog, database, { APP_ENV: 'test' }).get('/orders');
  assert.equal(noKeys.status, 503);
  const noDatabase = createOrderApp({ catalog });
  const response = await noDatabase.request('/orders', { headers: { Authorization: `Bearer ${await issueToken(buyer, env)}` } }, env);
  assert.equal(response.status, 503);
  assert.equal((await json(response)).error.code, 'SERVICE_UNAVAILABLE');
});

test('FR-CAT-06: the binding client gets one scoped service token and maps Catalog answers', async () => {
  const tokenRequests: URLSearchParams[] = [];
  const catalogRequests: Request[] = [];
  let reply: (request: Request, body: any) => Response = () => new Response(null, { status: 500 });
  const bindings = {
    ORDER_CLIENT_ID: 'order-service', ORDER_CLIENT_SECRET: 'test-only-secret',
    AUTH: { fetch: async (request: Request) => {
      tokenRequests.push(new URLSearchParams(await request.text()));
      return Response.json({ access_token: 'service-token', token_type: 'Bearer', expires_in: 900 });
    } },
    CATALOG: { fetch: async (request: Request) => { catalogRequests.push(request.clone() as Request); return reply(request, await request.json()); } },
  };
  const remote = bindingCatalog(bindings);
  const orderId = crypto.randomUUID();
  const correlationId = crypto.randomUUID();
  reply = (_request, body) => Response.json({
    reservationId: crypto.randomUUID(), orderId: body.orderId, shopId: 'shop-d', shopOwnerId: 'demo:seller-d', status: 'ACTIVE',
    items: [{ productId: 'p-1', name: 'Kopi UMKM', unitPrice: 35000, quantity: 2, subtotal: 70000 }], totalAmount: 70000, currency: 'IDR',
    createdAt: '2026-10-30T10:00:00Z', expiresAt: '2026-10-30T10:15:00Z', commitDeadline: '2026-10-30T10:25:00Z',
  }, { status: 201 });
  const reserved = await remote.reserve(orderId, [{ productId: 'p-1', quantity: 2 }], correlationId);
  assert.equal(reserved.ok, true);
  assert.equal(new URL(catalogRequests[0].url).pathname, '/internal/reservations');
  assert.equal(catalogRequests[0].headers.get('Authorization'), 'Bearer service-token');
  assert.equal(catalogRequests[0].headers.get('X-Correlation-ID'), correlationId);
  assert.equal(tokenRequests[0].get('grant_type'), 'client_credentials');
  assert.equal(tokenRequests[0].get('scope'), 'reserve:stock release:stock');
  reply = () => Response.json({ error: { code: 'STOCK_CONFLICT', message: 'x', correlationId } }, { status: 409 });
  assert.deepEqual(await remote.reserve(orderId, [{ productId: 'p-1', quantity: 2 }], correlationId), { ok: false, status: 409, code: 'STOCK_CONFLICT' });
  assert.equal(tokenRequests.length, 1, 'the token is cached between calls');
  reply = () => Response.json({ orderId: crypto.randomUUID() }, { status: 201 });
  await assert.rejects(remote.reserve(orderId, [{ productId: 'p-1', quantity: 2 }], correlationId), CatalogUnavailable);
  for (const status of [401, 500, 503]) {
    reply = () => new Response(null, { status });
    await assert.rejects(remote.reserve(orderId, [{ productId: 'p-1', quantity: 2 }], correlationId), CatalogUnavailable);
  }
  assert.equal(tokenRequests.length, 2, 'a rejected token is fetched again');
  await assert.rejects(bindingCatalog({}).reserve(orderId, [{ productId: 'p-1', quantity: 1 }], correlationId), CatalogUnavailable);
});

test('session 10 flow: buyer checkout and reads go through the gateway; oversell and other owners are rejected', async () => {
  const { catalog } = fakeCatalog({ 'p-1': 1, 'p-2': 1, 'p-9': 1 });
  const authEnv: AuthEnv = { APP_ENV: 'test', JWT_ISSUER: env.JWT_ISSUER, JWT_AUDIENCE: env.JWT_AUDIENCE, JWT_PUBLIC_JWK: env.JWT_PUBLIC_JWK,
    JWT_PRIVATE_JWK: env.JWT_PRIVATE_JWK, SESSION_SECRET: 'order-tests-only-session-secret-32-characters', OAUTH_CALLBACK_URL: 'http://127.0.0.1:3000/auth/callback' };
  const auth = createAuthApp(), order = createOrderApp({ database, catalog });
  const counters = new Map<string, Counter>();
  const gatewayEnv: GatewayEnv = {
    APP_ENV: 'test', JWT_ISSUER: authEnv.JWT_ISSUER, JWT_AUDIENCE: authEnv.JWT_AUDIENCE, RATE_LIMIT: '1000', RATE_LIMITER: {} as DurableObjectNamespace,
    AUTH: { fetch: async request => auth.fetch(request, authEnv as never) }, CATALOG: { fetch: async () => new Response(null, { status: 503 }) },
    ORDER: { fetch: async request => order.fetch(request, env) },
  };
  const gateway = createGatewayApp({ consume: async key => {
    const result = consumeWindow(counters.get(key), Date.now(), 1000, 10000);
    counters.set(key, result.counter);
    return result.decision;
  } });
  const call = async (path: string, identity: Identity, init: RequestInit = {}) => gateway.request(`http://gateway.test${path}`, {
    ...init, headers: { Authorization: `Bearer ${await issueToken(identity, env)}`, ...init.headers },
  }, gatewayEnv);
  const checkout = (identity: Identity) => call('/orders', identity, {
    method: 'POST', body: JSON.stringify(items(['p-1', 1])), headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
  });
  const created = await checkout(buyer);
  assert.equal(created.status, 201);
  const { id } = await json(created);
  assert.equal((await json(await checkout(otherBuyer))).error.code, 'STOCK_CONFLICT');
  assert.equal((await checkout(seller)).status, 403);
  assert.equal((await call(`/orders/${id}`, buyer)).status, 200);
  assert.equal((await call(`/orders/${id}`, otherBuyer)).status, 404);
  assert.equal((await call(`/orders/${id}`, seller)).status, 200);
  assert.deepEqual((await json(await call('/orders', otherBuyer))).nodes, []);
});
