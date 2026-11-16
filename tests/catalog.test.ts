import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { exportJWK, generateKeyPair } from 'jose';
import { getIntrospectionQuery } from 'graphql';
import { createCatalogApp } from '../services/catalog/src/index.js';
import { createMemoryStore, createStore } from '../services/catalog/src/store.js';
import { typeDefs } from '../services/catalog/src/schema.js';
import { hashSecret, issueToken, type Identity } from '../packages/security/src/index.js';
import type { CatalogEnv } from '../services/catalog/src/types.js';

let env: CatalogEnv & { JWT_PRIVATE_JWK: string };
before(async () => {
  const keys = await generateKeyPair('RS256', { extractable: true });
  env = {
    APP_ENV: 'test', CATALOG_STORAGE: 'memory', JWT_ISSUER: 'http://auth.example.test', JWT_AUDIENCE: 'umkm-api',
    JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(keys.publicKey), kid: 'catalog-test' }),
    JWT_PRIVATE_JWK: JSON.stringify(await exportJWK(keys.privateKey)),
    PARTNER_KEYS_JSON: JSON.stringify([{ hash: await hashSecret('partner-test-key'), shopId: 'shop-d', scope: 'write:stock', expiresAt: new Date(Date.now() + 86400000).toISOString() }]),
  };
});
const seller: Identity = { sub: 'demo:seller-d', role: 'seller', scope: 'read:catalog write:catalog' };
const buyer: Identity = { sub: 'demo:buyer', role: 'buyer', scope: 'read:catalog' };
const other: Identity = { sub: 'demo:seller-other', role: 'seller', scope: 'read:catalog write:catalog' };
const mutation = 'mutation { updateProduct(input:{id:"p-1",price:40000,onHand:12}) { id price onHand available } }';
function client(bindings = env, app = createCatalogApp({ store: createMemoryStore() })) {
  return {
    app,
    async gql(query: string, token?: string, variables?: Record<string, unknown>, headers: Record<string, string> = {}) {
      const response = await app.request('/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: JSON.stringify({ query, variables }) }, bindings);
      return { response, body: await response.json() as any };
    },
    patch(id: string, body: unknown, key = 'partner-test-key') {
      return app.request(`/partner/products/${id}/stock`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-API-Key': key }, body: JSON.stringify(body) }, bindings);
    },
  };
}

test('NFR-DOC-03/05: Catalog browser guides coexist with POST GraphQL and reject unsafe documentation origins', async () => {
  const app = createCatalogApp({ store: createMemoryStore() });
  for (const path of ['/', '/graphql']) {
    const response = await app.request(path, {}, { ...env, ALLOWED_ORIGINS: 'https://market.example.test' });
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.ok(body.includes('POST /graphql'));
    assert.ok(body.includes('https://market.example.test/api-docs/apollo/'));
    assert.ok(!body.includes(env.PARTNER_KEYS_JSON!));
  }
  const unsafe = await app.request('/', {}, { ...env, ALLOWED_ORIGINS: 'javascript:alert(1)' });
  assert.ok(!(await unsafe.text()).includes('javascript:'));
  const query = await client(env, app).gql('{ product(id:"p-1"){id} }');
  assert.equal(query.body.data.product.id, 'p-1');
});

test('NFR-DOC-02: Catalog contract SDL equals the schema used at runtime', async () => {
  assert.equal(typeDefs, await readFile(new URL('../services/catalog/schema.graphql', import.meta.url), 'utf8'));
});

test('NFR-OBS-02: each request emits one structured log without query strings', async () => {
  const app = createCatalogApp({ store: createMemoryStore() });
  const entries: string[] = [];
  const originalLog = console.log;
  console.log = (...args) => { entries.push(String(args[0])); };
  try {
    const correlationId = '123e4567-e89b-12d3-a456-426614174000';
    const ok = await app.request('/health?token=must-not-be-logged', {
      headers: { 'X-Correlation-ID': correlationId },
    }, env);
    assert.equal(ok.status, 200);
    const missing = await app.request('/not-found', {}, env);
    assert.equal(missing.status, 404);
  } finally {
    console.log = originalLog;
  }

  assert.equal(entries.length, 2);
  const { durationMs, ...success } = JSON.parse(entries[0]) as Record<string, unknown>;
  assert.deepEqual(success, {
    event: 'http.request',
    service: 'catalog',
    correlationId: '123e4567-e89b-12d3-a456-426614174000',
    method: 'GET',
    path: '/health',
    status: 200,
  });
  assert.equal(typeof durationMs, 'number');
  assert.ok(Number(durationMs) >= 0);
  const notFound = JSON.parse(entries[1]) as Record<string, unknown>;
  assert.equal(notFound.path, '/not-found');
  assert.equal(notFound.status, 404);
  assert.ok(entries.every(line => !line.includes('must-not-be-logged')));
});

test('FR-CAT-01: createShop requires seller scope, trims names and enforces one shop per seller', async () => {
  const api = client();
  const create = 'mutation CreateShop($input:CreateShopInput!){createShop(input:$input){id name}}';
  assert.equal((await api.gql(create, undefined, { input: { name: 'Kedai Baru' } })).body.errors[0].extensions.code, 'UNAUTHENTICATED');
  for (const identity of [buyer, { ...seller, scope: 'read:catalog' }, { ...seller, role: 'admin' as const }]) {
    const result = await api.gql(create, await issueToken(identity, env), { input: { name: 'Kedai Baru' } });
    assert.equal(result.body.errors[0].extensions.code, 'FORBIDDEN');
  }
  const token = await issueToken({ ...seller, sub: 'demo:new-seller' }, env);
  const created = await api.gql(create, token, { input: { name: '  Kedai Baru  ' } });
  assert.equal(created.body.errors, undefined);
  assert.equal(created.body.data.createShop.name, 'Kedai Baru');
  assert.match(created.body.data.createShop.id, /^[0-9a-f-]{36}$/i);
  assert.equal((await api.gql(create, token, { input: { name: 'Toko Kedua' } })).body.errors[0].extensions.code, 'CONFLICT');
  for (const name of ['', '   ', 'x'.repeat(121)]) {
    assert.equal((await api.gql(create, token, { input: { name } })).body.errors[0].extensions.code, 'BAD_USER_INPUT');
  }
});

test('FR-CAT-01, NFR-SEC-03: seller can rename only their own shop and invalid or missing shops are rejected', async () => {
  const api = client();
  const update = 'mutation UpdateMyShop($input:UpdateMyShopInput!){updateMyShop(input:$input){id name}}';
  assert.equal((await api.gql(update, undefined, { input: { name: 'Nama Baru' } })).body.errors[0].extensions.code, 'UNAUTHENTICATED');
  for (const identity of [buyer, { ...seller, scope: 'read:catalog' }, { ...seller, role: 'admin' as const }]) {
    const result = await api.gql(update, await issueToken(identity, env), { input: { name: 'Nama Baru' } });
    assert.equal(result.body.errors[0].extensions.code, 'FORBIDDEN');
  }
  const owner = await issueToken(seller, env);
  for (const name of ['', '   ', 'x'.repeat(121)]) {
    assert.equal((await api.gql(update, owner, { input: { name } })).body.errors[0].extensions.code, 'BAD_USER_INPUT');
  }
  const renamed = await api.gql(update, owner, { input: { name: '  Kedai Rumpun Baru  ' } });
  assert.equal(renamed.body.data.updateMyShop.name, 'Kedai Rumpun Baru');
  assert.deepEqual((await api.gql('{ myShop { id name } }', owner)).body.data.myShop, {
    id: 'shop-d',
    name: 'Kedai Rumpun Baru',
  });
  const sellerWithoutShop = await issueToken({ ...seller, sub: 'seller:without-shop' }, env);
  assert.equal((await api.gql(update, sellerWithoutShop, { input: { name: 'Tidak Ada' } })).body.errors[0].extensions.code, 'NOT_FOUND');
});

test('FR-CAT-01, NFR-SEC-03: myShop recovers an empty owned shop and rejects non-sellers', async () => {
  const store = createMemoryStore();
  const api = client(env, createCatalogApp({ store }));
  const query = '{ myShop { id name } }';
  assert.equal((await api.gql(query)).body.errors[0].extensions.code, 'UNAUTHENTICATED');
  for (const identity of [buyer, { ...seller, scope: 'read:catalog' }, { ...seller, role: 'admin' as const }]) {
    assert.equal((await api.gql(query, await issueToken(identity, env))).body.errors[0].extensions.code, 'FORBIDDEN');
  }
  const owner = await issueToken({ ...seller, sub: 'seller:empty-shop' }, env);
  assert.equal((await api.gql(query, owner)).body.data.myShop, null);
  assert.equal(await store.createShop('shop-empty', 'Toko Kosong', 'seller:empty-shop') !== null, true);
  assert.deepEqual((await api.gql(query, owner)).body.data.myShop, { id: 'shop-empty', name: 'Toko Kosong' });
  assert.deepEqual((await store.list({}, 10, '', 'seller:empty-shop')), []);
});

test('FR-CAT-02: createProduct requires seller ownership and validates category-specific attributes', async () => {
  const store = createMemoryStore();
  const api = client(env, createCatalogApp({ store }));
  const create = `mutation CreateProduct($input:CreateProductInput!){createProduct(input:$input){
    id name category price onHand reserved available
    ... on FoodProduct { expiryDate }
    ... on ClothingProduct { size }
  }}`;
  const food = {
    shopId: 'shop-d', category: 'FOOD', name: '  Roti Baru  ', price: 25000, onHand: 4, expiryDate: '2027-01-01',
  };
  assert.equal((await api.gql(create, undefined, { input: food })).body.errors[0].extensions.code, 'UNAUTHENTICATED');
  for (const identity of [buyer, other, { ...seller, scope: 'read:catalog' }, { ...seller, role: 'admin' as const }]) {
    assert.equal((await api.gql(create, await issueToken(identity, env), { input: food })).body.errors[0].extensions.code, 'FORBIDDEN');
  }
  assert.equal((await api.gql(create, await issueToken(seller, env), {
    input: { ...food, shopId: 'shop-other' },
  })).body.errors[0].extensions.code, 'FORBIDDEN');
  const createdFood = await api.gql(create, await issueToken(seller, env), { input: food });
  assert.equal(createdFood.body.errors, undefined);
  assert.equal(createdFood.body.data.createProduct.name, 'Roti Baru');
  assert.equal(createdFood.body.data.createProduct.expiryDate, '2027-01-01');

  const createdClothing = await api.gql(create, await issueToken(other, env), {
    input: { shopId: 'shop-other', category: 'CLOTHING', name: 'Kaos Baru', price: 0, onHand: 0, size: ' M ' },
  });
  assert.equal(createdClothing.body.errors, undefined);
  assert.equal(createdClothing.body.data.createProduct.size, 'M');
  for (const input of [
    { ...food, expiryDate: undefined },
    { ...food, expiryDate: '2026-02-30' },
    { ...food, size: 'M' },
    { ...food, name: '   ' },
    { ...food, name: 'x'.repeat(121) },
    { ...food, price: -1 },
    { ...food, onHand: -1 },
    { shopId: 'shop-other', category: 'CLOTHING', name: 'Kaos', price: 1, onHand: 1 },
    { shopId: 'shop-other', category: 'CLOTHING', name: 'Kaos', price: 1, onHand: 1, size: ' ' },
    { shopId: 'shop-other', category: 'CLOTHING', name: 'Kaos', price: 1, onHand: 1, size: 'x'.repeat(21) },
    { shopId: 'shop-other', category: 'CLOTHING', name: 'Kaos', price: 1, onHand: 1, size: 'M', expiryDate: '2027-01-01' },
  ]) {
    assert.equal((await api.gql(create, await issueToken(seller, env), { input })).body.errors[0].extensions.code, 'BAD_USER_INPUT');
  }
});

test('FR-CAT-02, NFR-REL-04: deleteProduct preserves active reservation history and hides soft-deleted products', async () => {
  const store = createMemoryStore();
  const api = client(env, createCatalogApp({ store }));
  const deleteMutation = 'mutation DeleteProduct($id:ID!){deleteProduct(id:$id)}';
  const token = await issueToken(seller, env);
  assert.equal((await api.gql(deleteMutation, undefined, { id: 'p-1' })).body.errors[0].extensions.code, 'UNAUTHENTICATED');
  assert.equal((await api.gql(deleteMutation, await issueToken(buyer, env), { id: 'p-1' })).body.errors[0].extensions.code, 'FORBIDDEN');
  assert.equal((await api.gql(deleteMutation, await issueToken(other, env), { id: 'p-1' })).body.errors[0].extensions.code, 'FORBIDDEN');

  const active = await store.reserve('66666666-6666-4666-8666-666666666666', 'reservation-delete', [
    { productId: 'p-1', quantity: 1 },
  ], new Date());
  assert.equal(active.kind, 'created');
  const blocked = await api.gql(deleteMutation, token, { id: 'p-1' });
  assert.equal(blocked.body.errors[0].extensions.code, 'RESERVATION_CONFLICT');
  if (active.kind !== 'created') return;
  assert.equal((await store.actOnReservation(active.reservation.reservationId, active.reservation.orderId, 'release', new Date())).kind, 'success');

  assert.equal((await api.gql(deleteMutation, token, { id: 'p-1' })).body.data.deleteProduct, true);
  assert.equal((await api.gql('{product(id:"p-1"){id}}')).body.data.product, null);
  const publicProducts = await api.gql('{products(first:50){nodes{id}}}');
  assert.ok(publicProducts.body.data.products.nodes.every((product: { id: string }) => product.id !== 'p-1'));
  assert.equal((await api.gql('mutation {updateProduct(input:{id:"p-1",price:10}){id}}', token)).body.errors[0].extensions.code, 'FORBIDDEN');
  assert.equal((await store.reserve('77777777-7777-4777-8777-777777777777', 'reservation-deleted', [
    { productId: 'p-1', quantity: 1 },
  ], new Date())).kind, 'product-not-found');
});

test('FR-CAT-02, NFR-SEC-03: myProducts requires seller scope and applies persisted ownership before pagination', async () => {
  const api = client();
  const query = '{ myProducts(first:1) { nodes { id shop { id } } pageInfo { hasNextPage endCursor } } }';
  assert.equal((await api.gql(query)).body.errors[0].extensions.code, 'UNAUTHENTICATED');
  assert.equal((await api.gql(query, await issueToken(buyer, env))).body.errors[0].extensions.code, 'FORBIDDEN');
  assert.equal((await api.gql(query, await issueToken({ ...seller, scope: 'read:catalog' }, env))).body.errors[0].extensions.code, 'FORBIDDEN');
  const own = (await api.gql(query, await issueToken(seller, env))).body.data.myProducts;
  assert.deepEqual(own.nodes.map((p: any) => p.id), ['p-1']);
  assert.equal(own.pageInfo.hasNextPage, false);
  const theirs = (await api.gql(query, await issueToken(other, env))).body.data.myProducts;
  assert.deepEqual(theirs.nodes.map((p: any) => p.id), ['p-2']);
  const stranger = await issueToken({ ...seller, sub: 'unknown-seller' }, env);
  assert.deepEqual((await api.gql(query, stranger)).body.data.myProducts.nodes, []);
  assert.equal((await api.gql('{myProducts(first:51){nodes{id}}}', await issueToken(seller, env))).body.errors[0].extensions.code, 'BAD_USER_INPUT');
});

test('FR-CAT-03/05: public Catalog exposes Product interface, category attributes, shop and stock', async () => {
  const { response, body } = await client().gql(`{ products {
    nodes { id name category price currency available shop { id name } ... on FoodProduct { expiryDate } ... on ClothingProduct { size } }
    pageInfo { hasNextPage endCursor }
  } }`);
  assert.equal(response.status, 200); assert.equal(body.errors, undefined);
  assert.equal(body.data.products.nodes.length, 2);
  assert.equal(body.data.products.nodes[0].expiryDate, '2027-12-31');
  assert.equal(body.data.products.nodes[1].size, 'M');
  assert.equal(body.data.products.nodes[0].currency, 'IDR');
  assert.equal(body.data.products.nodes[0].shop.id, 'shop-d');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.ok(response.headers.get('x-correlation-id'));
});

test('NFR-SEC-07, NFR-DOC-05: standard introspection remains available anonymously for Apollo Sandbox', async () => {
  const { response, body } = await client().gql(getIntrospectionQuery());
  assert.equal(response.status, 200); assert.equal(body.errors, undefined);
  assert.ok(body.data.__schema.types.some((type: any) => type.name === 'Product' && type.kind === 'INTERFACE'));
});

test('FR-CAT-04: filters and cursor pagination enforce the requested slice', async () => {
  const api = client();
  const first = (await api.gql('{ products(first:1) { nodes { id } pageInfo { hasNextPage endCursor } } }')).body.data.products;
  assert.equal(first.nodes[0].id, 'p-1'); assert.equal(first.pageInfo.hasNextPage, true);
  const next = (await api.gql('query($after:String) { products(first:1,after:$after) { nodes { id } pageInfo { hasNextPage } } }', undefined, { after: first.pageInfo.endCursor })).body.data.products;
  assert.equal(next.nodes[0].id, 'p-2'); assert.equal(next.pageInfo.hasNextPage, false);
  const filtered = (await api.gql('{ products(filter:{category:CLOTHING,minPrice:70000,maxPrice:80000,shopId:"shop-other"}) { nodes { id } } }')).body.data.products.nodes;
  assert.deepEqual(filtered.map((p: any) => p.id), ['p-2']);
  for (const query of ['{products(first:51){nodes{id}}}', '{products(first:0){nodes{id}}}', '{products(filter:{minPrice:2,maxPrice:1}){nodes{id}}}', '{products(after:"bad!cursor"){nodes{id}}}']) {
    assert.equal((await api.gql(query)).body.errors[0].extensions.code, 'BAD_USER_INPUT');
  }
});

test('NFR-SEC-02: a supplied invalid, expired or wrong-audience token is rejected even on public reads', async () => {
  const api = client();
  for (const token of ['not-a-jwt', await issueToken(seller, env, { expiresIn: '-1s' }), await issueToken(seller, env, { audience: 'wrong-api' })]) {
    assert.equal((await api.gql('{ product(id:"p-1") { id } }', token)).response.status, 401);
  }
});

test('FR-CAT-02, NFR-SEC-03: only a seller with scope and persisted shop ownership may update the product', async () => {
  const api = client();
  const anonymous = await api.gql(mutation);
  assert.equal(anonymous.body.errors[0].extensions.code, 'UNAUTHENTICATED');
  assert.equal(anonymous.body.errors[0].extensions.correlationId, anonymous.response.headers.get('x-correlation-id'));
  for (const identity of [buyer, other, { ...seller, scope: 'read:catalog' }, { ...seller, role: 'admin' as const }]) {
    const denied = await api.gql(mutation, await issueToken(identity, env), undefined, { 'X-User-Id': seller.sub, 'X-Shop-Id': 'shop-d', 'X-Role': 'seller' });
    assert.equal(denied.body.errors[0].extensions.code, 'FORBIDDEN');
  }
  assert.equal((await api.gql('{product(id:"p-1"){onHand}}')).body.data.product.onHand, 10);
  const updated = await api.gql(mutation, await issueToken(seller, env));
  assert.equal(updated.body.data.updateProduct.onHand, 12);
  assert.equal(updated.body.data.updateProduct.price, 40000);
});

test('FR-CAT-02/03: product category, date, name and numeric constraints reject invalid mutation values', async () => {
  const api = client(), token = await issueToken(seller, env);
  for (const value of ['price:-1', 'onHand:-1', 'name:"   "', 'size:"L"', 'expiryDate:"2026-02-30"', 'name:null']) {
    const result = await api.gql(`mutation { updateProduct(input:{id:"p-1",${value}}) { id } }`, token);
    assert.equal(result.body.errors[0].extensions.code, 'BAD_USER_INPUT');
  }
  assert.equal((await api.gql('mutation { updateProduct(input:{id:"p-1",expiryDate:"2028-01-01"}) { ... on FoodProduct { expiryDate } } }', token)).body.data.updateProduct.expiryDate, '2028-01-01');
});

test('FR-CAT-02/03: updating a clothing size trims its value before persistence', async () => {
  const store = createMemoryStore();
  const api = client(env, createCatalogApp({ store }));
  const token = await issueToken(other, env);
  const query = 'mutation Update($input:UpdateProductInput!){updateProduct(input:$input){... on ClothingProduct{size}}}';
  const result = await api.gql(query, token, { input: { id: 'p-2', size: ' M ' } });
  assert.equal(result.body.errors, undefined);
  assert.equal(result.body.data.updateProduct.size, 'M');
  assert.equal((await store.get('p-2'))?.size, 'M');
});

test('FR-CAT-03: year-zero dates are rejected before persistence while supported boundary dates remain valid', async () => {
  const store = createMemoryStore();
  const originalUpdate = store.update;
  let writes = 0;
  store.update = async (...args) => { writes++; return originalUpdate(...args); };
  const api = client(env, createCatalogApp({ store }));
  const token = await issueToken(seller, env);
  const query = 'mutation Update($input:UpdateProductInput!){updateProduct(input:$input){... on FoodProduct{expiryDate}}}';
  for (const expiryDate of ['0000-01-01', '0000-02-29', '0000-12-31']) {
    const result = await api.gql(query, token, { input: { id: 'p-1', expiryDate } });
    assert.equal(result.body.errors[0].extensions.code, 'BAD_USER_INPUT');
  }
  assert.equal(writes, 0);
  assert.equal((await store.get('p-1'))?.expiryDate, '2027-12-31');
  for (const expiryDate of ['0001-01-01', '2000-02-29', '9999-12-31']) {
    const result = await api.gql(query, token, { input: { id: 'p-1', expiryDate } });
    assert.equal(result.body.errors, undefined);
    assert.equal(result.body.data.updateProduct.expiryDate, expiryDate);
  }
  assert.equal(writes, 3);
});

test('NFR-SEC-07: query budget counts aliases and list sizes, and cyclic fragments are rejected', async () => {
  const api = client();
  const expensive = `{ ${Array.from({ length: 15 }, (_, i) => `p${i}:products(first:50){nodes{id name price shop{id name}}}`).join(' ')} }`;
  const result = await api.gql(expensive);
  assert.equal(result.response.status, 400); assert.equal(result.body.error.code, 'QUERY_TOO_COMPLEX');
  const fragments = '{ product(id:"p-1") { ...Cycle } } fragment Cycle on Product { ...Cycle }';
  assert.equal((await api.gql(fragments)).response.status, 400);
});

test('FR-PTR-01/02, NFR-SEC-04: partner key is bound to a shop and can only set physical stock', async () => {
  const api = client();
  assert.equal((await api.patch('p-1', { onHand: 1 }, 'wrong-key')).status, 401);
  assert.equal((await api.patch('p-2', { onHand: 1 })).status, 403);
  assert.equal((await api.patch('p-1', { onHand: 1, price: 0 })).status, 400);
  assert.equal((await api.patch('p-1', { onHand: -1 })).status, 400);
  const success = await api.patch('p-1', { onHand: 7 });
  assert.equal(success.status, 200); assert.deepEqual(await success.json(), { id: 'p-1', onHand: 7, reserved: 0, available: 7 });
  assert.equal((await api.gql('{product(id:"p-1"){price}}')).body.data.product.price, 35000);
});

test('FR-PTR-01/02, NFR-SEC-04, NFR-REL-04: expired/revoked partner keys fail; stock cannot be written below a reservation', async () => {
  const key = { hash: await hashSecret('partner-test-key'), shopId: 'shop-d', scope: 'write:stock', expiresAt: '2020-01-01T00:00:00Z' };
  for (const value of [key, { ...key, expiresAt: '2099-01-01T00:00:00Z', revoked: true }]) {
    assert.equal((await client({ ...env, PARTNER_KEYS_JSON: JSON.stringify([value]) }).patch('p-1', { onHand: 1 })).status, 401);
  }
  const store = createMemoryStore(), originalGet = store.get;
  store.get = async id => { const product = await originalGet(id); return product ? { ...product, reserved: 2 } : null; };
  const api = client(env, createCatalogApp({ store }));
  assert.equal((await api.patch('p-1', { onHand: 1 })).status, 409);
  assert.equal((await api.gql('mutation {updateProduct(input:{id:"p-1",onHand:1}){id}}', await issueToken(seller, env))).body.errors[0].extensions.code, 'STOCK_CONFLICT');
});

test('NFR-API-02: malformed/oversized bodies are rejected; CORS is limited to declared origins', async () => {
  const api = client();
  const malformed = await api.app.request('/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' }, env);
  assert.equal(malformed.status, 400);
  assert.equal((await api.gql(' '.repeat(66000))).response.status, 413);
  const allowed = await api.gql('{__typename}', undefined, undefined, { Origin: 'https://studio.apollographql.com' });
  assert.equal(allowed.response.headers.get('access-control-allow-origin'), 'https://studio.apollographql.com');
  const denied = await api.gql('{__typename}', undefined, undefined, { Origin: 'https://untrusted.example' });
  assert.equal(denied.response.headers.get('access-control-allow-origin'), null);
});

test('NFR-API-02, NFR-SEC-08: unknown database errors are masked and memory is forbidden in production', async () => {
  const store = createMemoryStore();
  store.list = async () => { throw new Error('postgres password SECRET and internal SQL'); };
  const result = await client(env, createCatalogApp({ store })).gql('{ products { nodes { id } } }');
  assert.ok(result.body.errors);
  assert.doesNotMatch(JSON.stringify(result.body), /SECRET|internal SQL/);
  assert.throws(() => createStore({ ...env, APP_ENV: 'production' }), /memory/);
});
