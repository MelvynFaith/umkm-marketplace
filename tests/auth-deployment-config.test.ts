import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareAuthSecrets, AuthDeploymentError } from '../scripts/auth-deployment-config.js';
import { orderClientScopes } from '../services/auth/src/service-scopes.js';

const fixture = () => ({
  previous: { JWT_PRIVATE_JWK: 'existing-production-key', JWT_PUBLIC_JWK: 'existing-public-key', SESSION_SECRET: 'existing-session-secret',
    GOOGLE_CLIENT_ID: 'existing-client', GOOGLE_CLIENT_SECRET: 'existing-google-secret',
    ACCOUNTS_JSON: '{}', GOOGLE_SELLERS_JSON: '{"fixture@example.test":"legacy-seller"}',
    SERVICE_CLIENTS_JSON: JSON.stringify([{ clientId: 'order-service', secretHash: 'a'.repeat(64), scopes: ['read:catalog'] },
      { clientId: 'other-service', secretHash: 'b'.repeat(64), scopes: ['read:catalog'] }]),
  } as Record<string, string>,
  source: { AUTH_STORAGE: 'postgres', AUTH_DATABASE_NAME: 'umkm_auth',
    AUTH_DATABASE_URL: 'postgresql://auth_runtime:fixture-password@fixture.invalid/umkm_auth?sslmode=verify-full',
    AUTH_DIRECT_DATABASE_URL: 'postgresql://migration:never-copy@fixture.invalid/umkm_auth?sslmode=verify-full',
    JWT_PRIVATE_JWK: 'development-key-must-not-be-copied', GOOGLE_CLIENT_SECRET: 'development-provider-secret-must-not-be-copied' } as Record<string, string>,
});

test('Auth deployment prep preserves existing production credentials and unrelated client grants without mutating inputs', () => {
  const { previous, source } = fixture(); const original = structuredClone(previous);
  const prepared = prepareAuthSecrets(previous, source);
  for (const key of ['JWT_PRIVATE_JWK', 'JWT_PUBLIC_JWK', 'SESSION_SECRET', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'ACCOUNTS_JSON', 'GOOGLE_SELLERS_JSON'])
    assert.equal(prepared[key as keyof typeof prepared], original[key]);
  const clients = JSON.parse(prepared.SERVICE_CLIENTS_JSON), old = JSON.parse(original.SERVICE_CLIENTS_JSON);
  assert.equal(clients[0].secretHash, old[0].secretHash); assert.deepEqual(clients[0].scopes, orderClientScopes);
  assert.deepEqual(clients[1], old[1]); assert.equal(prepared.AUTH_DATABASE_URL, source.AUTH_DATABASE_URL);
  assert.equal(prepared.AUTH_STORAGE, 'postgres'); assert.ok(!Object.hasOwn(prepared, 'AUTH_DIRECT_DATABASE_URL'));
  assert.deepEqual(previous, original);
});

test('Auth deployment prep is repeatable, avoids duplicate grants and retains configured admin subjects', () => {
  const { previous, source } = fixture(); previous.ADMIN_GOOGLE_SUBJECTS = '["fixture-admin-subject"]';
  const once = prepareAuthSecrets(previous, source), twice = prepareAuthSecrets(once, source);
  assert.deepEqual(twice, once); assert.equal(twice.ADMIN_GOOGLE_SUBJECTS, previous.ADMIN_GOOGLE_SUBJECTS);
});

test('Auth deployment prep rejects registry mode, a wrong database, missing credentials and weakened TLS', () => {
  const { previous, source } = fixture();
  for (const change of [{ AUTH_STORAGE: 'registry' }, { AUTH_DATABASE_NAME: 'catalog' },
    { AUTH_DATABASE_URL: source.AUTH_DATABASE_URL.replace('verify-full', 'require') },
    { AUTH_DATABASE_URL: 'https://fixture.invalid/umkm_auth?sslmode=verify-full' }, { AUTH_DATABASE_URL: '' }])
    assert.throws(() => prepareAuthSecrets(previous, { ...source, ...change }), AuthDeploymentError);
  const missing = { ...previous }; delete missing.JWT_PRIVATE_JWK;
  assert.throws(() => prepareAuthSecrets(missing, source), AuthDeploymentError);
});

test('Auth deployment prep refuses absent or ambiguous Order credentials instead of minting replacement secrets', () => {
  const { previous, source } = fixture(); const client = JSON.parse(previous.SERVICE_CLIENTS_JSON)[0];
  for (const records of [[], [client, client], [{ ...client, secretHash: 'not-a-digest' }], [{ ...client, scopes: 'read:catalog' }]])
    assert.throws(() => prepareAuthSecrets({ ...previous, SERVICE_CLIENTS_JSON: JSON.stringify(records) }, source), AuthDeploymentError);
});

test('Auth deployment prep rejects privileged migration credentials in runtime config and invalid bootstrap subjects', () => {
  const { previous, source } = fixture();
  assert.throws(() => prepareAuthSecrets({ ...previous, AUTH_DIRECT_DATABASE_URL: source.AUTH_DIRECT_DATABASE_URL }, source), AuthDeploymentError);
  for (const admins of ['[', '"admin"', '[1]', '[""]'])
    assert.throws(() => prepareAuthSecrets(previous, { ...source, ADMIN_GOOGLE_SUBJECTS: admins }), AuthDeploymentError);
});
