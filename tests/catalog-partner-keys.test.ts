import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { exportJWK, generateKeyPair } from 'jose';
import { createCatalogApp } from '../services/catalog/src/index.js';
import { createMemoryStore, createPostgresStoreWithDatabase } from '../services/catalog/src/store.js';
import type { CatalogDatabase, CatalogQuerySession } from '../services/catalog/src/store.js';
import { hashSecret, issueToken, type Identity } from '../packages/security/src/index.js';
import type { CatalogEnv } from '../services/catalog/src/types.js';

const admin: Identity = { sub: 'demo:admin', role: 'admin', scope: 'manage:partners' };
const seller: Identity = { sub: 'demo:seller-d', role: 'seller', scope: 'read:catalog write:catalog' };
const expiresAt = () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
const issue = `mutation Issue($input:IssuePartnerKeyInput!){issuePartnerKey(input:$input){id key shopId scope expiresAt}}`;

async function setup() {
  const keys = await generateKeyPair('RS256', { extractable: true });
  const env: CatalogEnv & { JWT_PRIVATE_JWK: string } = {
    APP_ENV: 'test', CATALOG_STORAGE: 'memory', JWT_ISSUER: 'http://auth.example.test', JWT_AUDIENCE: 'umkm-api',
    JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(keys.publicKey), kid: 'catalog-keys-test' }),
    JWT_PRIVATE_JWK: JSON.stringify(await exportJWK(keys.privateKey)),
    PARTNER_KEYS_JSON: '[]',
  };
  const store = createMemoryStore();
  const app = createCatalogApp({ store });
  return {
    env, store, app,
    async gql(query: string, token?: string, variables?: Record<string, unknown>) {
      const response = await app.request('/graphql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ query, variables }),
      }, env);
      return await response.json() as any;
    },
    patch(id: string, key: string) {
      return app.request(`/partner/products/${id}/stock`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-API-Key': key },
        body: JSON.stringify({ onHand: 8 }),
      }, env);
    },
  };
}

test('FR-PTR-03, NFR-SEC-04: admin keys are single-display, shop-bound, rotatable and revocable immediately', async () => {
  const api = await setup();
  const adminToken = await issueToken(admin, api.env);
  const sellerToken = await issueToken(seller, api.env);
  assert.equal((await api.gql(issue, undefined, { input: { shopId: 'shop-d', scope: 'write:stock', expiresAt: expiresAt() } })).errors[0].extensions.code, 'UNAUTHENTICATED');
  const issued = await api.gql(issue, adminToken, { input: { shopId: 'shop-d', scope: 'write:stock', expiresAt: expiresAt() } });
  assert.equal(issued.errors, undefined);
  const first = issued.data.issuePartnerKey;
  assert.match(first.key, /^umkm_partner_[a-f0-9]{64}$/);
  assert.equal(first.scope, 'write:stock');
  const stored = await api.store.findPartnerKeyByHash(await hashSecret(first.key));
  assert.ok(stored);
  assert.equal(stored.hash, await hashSecret(first.key));
  assert.equal(JSON.stringify(stored).includes(first.key), false);

  assert.equal((await api.gql(issue, sellerToken, { input: { shopId: 'shop-d', scope: 'write:stock', expiresAt: expiresAt() } })).errors[0].extensions.code, 'FORBIDDEN');
  assert.equal((await api.gql(issue, adminToken, { input: { shopId: 'shop-d', scope: 'read:catalog', expiresAt: expiresAt() } })).errors[0].extensions.code, 'BAD_USER_INPUT');
  assert.equal((await api.gql(issue, adminToken, { input: { shopId: 'missing', scope: 'write:stock', expiresAt: expiresAt() } })).errors[0].extensions.code, 'NOT_FOUND');
  assert.equal((await api.gql(issue, adminToken, { input: { shopId: 'shop-d', scope: 'write:stock', expiresAt: new Date(Date.now() - 1000).toISOString() } })).errors[0].extensions.code, 'BAD_USER_INPUT');
  await api.store.issuePartnerKey({
    id: 'expired-key', hash: await hashSecret('expired-admin-key'), shopId: 'shop-d',
    scope: 'write:stock', expiresAt: new Date(Date.now() - 1000).toISOString(), revokedAt: null,
  });
  assert.equal((await api.patch('p-1', 'expired-admin-key')).status, 401);

  assert.equal((await api.patch('p-2', first.key)).status, 403);
  assert.equal((await api.patch('p-1', first.key)).status, 200);
  const rotate = `mutation Rotate($id:ID!,$expiresAt:String!){rotatePartnerKey(id:$id,expiresAt:$expiresAt){id key shopId scope expiresAt}}`;
  const rotated = await api.gql(rotate, adminToken, { id: first.id, expiresAt: expiresAt() });
  assert.equal(rotated.errors, undefined);
  const second = rotated.data.rotatePartnerKey;
  assert.notEqual(second.key, first.key);
  assert.equal((await api.patch('p-1', first.key)).status, 401);
  assert.equal((await api.patch('p-1', second.key)).status, 200);

  const revoke = `mutation Revoke($id:ID!){revokePartnerKey(id:$id)}`;
  assert.equal((await api.gql(revoke, adminToken, { id: second.id })).data.revokePartnerKey, true);
  assert.equal((await api.patch('p-1', second.key)).status, 401);
  assert.equal((await api.gql(revoke, adminToken, { id: second.id })).data.revokePartnerKey, true);
  assert.equal((await api.gql(revoke, sellerToken, { id: second.id })).errors[0].extensions.code, 'FORBIDDEN');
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

test('FR-PTR-03, NFR-SEC-04: PostgreSQL stores only key hashes and rotation rollback preserves the old key', async () => {
  const pg = new PGlite();
  const database = pgliteDatabase(pg);
  try {
    for (const migration of ['001_catalog.sql', '004_stock_reservations.sql', '005_product_soft_delete.sql', '006_partner_key_registry.sql', '007_product_image_url.sql']) {
      await pg.exec(await readFile(`services/catalog/migrations/${migration}`, 'utf8'));
    }
    const store = createPostgresStoreWithDatabase(database);
    const keyHash = await hashSecret('initial-admin-key');
    const metadata = await store.issuePartnerKey({
      id: 'key-1', hash: keyHash, shopId: 'shop-d', scope: 'write:stock',
      expiresAt: expiresAt(), revokedAt: null,
    });
    assert.equal(metadata?.id, 'key-1');
    assert.equal(await store.issuePartnerKey({
      id: 'missing-shop-key', hash: await hashSecret('missing-shop-key'),
      shopId: 'missing', scope: 'write:stock', expiresAt: expiresAt(), revokedAt: null,
    }), null);
    assert.equal((await store.findPartnerKeyByHash(keyHash))?.hash, keyHash);
    const raw = await pg.query<{ key_hash: string; scope: string }>('SELECT key_hash, scope FROM catalog_partner_keys WHERE id=$1', ['key-1']);
    assert.equal(raw.rows[0].key_hash, keyHash);
    assert.equal(JSON.stringify(raw.rows).includes('initial-admin-key'), false);

    await store.issuePartnerKey({
      id: 'key-2', hash: await hashSecret('existing-hash-key'), shopId: 'shop-d',
      scope: 'write:stock', expiresAt: expiresAt(), revokedAt: null,
    });
    const duplicateHash = await hashSecret('existing-hash-key');
    await assert.rejects(() => store.rotatePartnerKey('key-1', 'key-3', duplicateHash, expiresAt()));
    assert.equal((await store.findPartnerKeyByHash(keyHash))?.revokedAt, null);
    const rotated = await store.rotatePartnerKey('key-1', 'key-3', await hashSecret('rotated-admin-key'), expiresAt());
    assert.equal(rotated?.id, 'key-3');
    assert.ok((await store.findPartnerKeyByHash(keyHash))?.revokedAt);
    assert.equal(await store.revokePartnerKey('key-3'), true);
    assert.equal(await store.revokePartnerKey('key-3'), true);
    assert.equal((await store.findPartnerKeyByHash(await hashSecret('rotated-admin-key')))?.revokedAt === null, false);
  } finally { await database.close(); }
});
