import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { getIntrospectionQuery } from 'graphql';
import { issueToken } from '../packages/security/src/index.js';

const local = JSON.parse(await readFile('.local/development.json', 'utf8'));
const catalogVars = parseEnv(await readFile('services/catalog/.dev.vars', 'utf8'));
if (local.environment !== 'development' || catalogVars.APP_ENV !== 'development' || catalogVars.CATALOG_STORAGE !== 'memory') {
  throw new Error('Demo mutasi otomatis ini khusus data memory development; tidak dijalankan pada Neon/produksi');
}
const catalog = 'http://127.0.0.1:3002';
const auth = 'http://127.0.0.1:3001';
const env = { JWT_ISSUER: auth, JWT_AUDIENCE: 'umkm-api', JWT_PUBLIC_JWK: JSON.stringify(local.publicJwk), JWT_PRIVATE_JWK: JSON.stringify(local.privateJwk) };
const seller = await issueToken({ sub: 'demo:seller-d', role: 'seller', scope: 'read:catalog write:catalog' }, env);
const buyer = await issueToken({ sub: 'demo:buyer', role: 'buyer', scope: 'read:catalog' }, env);
async function gql(query: string, token?: string, variables?: Record<string, unknown>) {
  const response = await fetch(`${catalog}/graphql`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ query, variables }) });
  return { status: response.status, body: await response.json() as any };
}
const health = await Promise.all([fetch(`${auth}/health`), fetch(`${catalog}/health`)]);
health.forEach(response => assert.equal(response.status, 200));
console.log('PASS Auth dan Catalog berjalan sebagai dua service');
const publicCatalog = await gql('{ products(first: 2) { nodes { id name currency ... on FoodProduct { expiryDate } ... on ClothingProduct { size } } } }');
assert.equal(publicCatalog.body.data.products.nodes.length, 2);
console.log('PASS katalog publik dengan dua kategori dan field berbeda');
assert.ok((await gql(getIntrospectionQuery())).body.data.__schema);
console.log('PASS introspection GraphQL aktif');
assert.equal((await gql('{ product(id:"p-1") { id } }', 'token-palsu')).status, 401);
console.log('PASS token yang disertakan tetapi invalid ditolak');
const mutation = 'mutation Update($input: UpdateProductInput!) { updateProduct(input: $input) { id name price onHand } }';
const original = (await gql('{ product(id:"p-1") { id name price onHand } }')).body.data.product;
const input = { id: 'p-1', name: 'Kopi Rumpun Arabika 200 g Demo', price: original.price, onHand: original.onHand };
assert.ok((await gql(mutation, undefined, { input })).body.errors?.length);
assert.ok((await gql(mutation, buyer, { input })).body.errors?.length);
console.log('PASS mutation anonim dan buyer ditolak');
try {
  assert.equal((await gql(mutation, seller, { input })).body.data.updateProduct.name, input.name);
  assert.ok((await gql(mutation, seller, { input: { ...input, id: 'p-2' } })).body.errors?.length);
  console.log('PASS seller hanya mengubah produk tokonya');
  const tokenResponse = await fetch(`${auth}/auth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: 'order-service', client_secret: local.orderClientSecret, scope: 'read:catalog' }) });
  assert.equal(tokenResponse.status, 200);
  assert.equal((await tokenResponse.json() as any).scope, 'read:catalog');
  console.log('PASS Client Credentials memberikan scope yang terdaftar');
  const partner = await fetch(`${catalog}/partner/products/p-1/stock`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-API-Key': local.partnerKey }, body: JSON.stringify({ onHand: original.onHand }) });
  assert.equal(partner.status, 200);
  console.log('PASS API key partner valid untuk toko terkait');
} finally {
  await gql(mutation, seller, { input: { id: original.id, name: original.name, price: original.price, onHand: original.onHand } });
}
console.log('Demo sesi 08 selesai. Login Google asli dan Neon belum diuji tanpa credential layanan tersebut.');
