import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { hashSecret } from '../packages/security/src/index.js';
import { orderClientScopes } from '../services/auth/src/service-scopes.js';
import { orderSecrets, orderWorkerConfig } from '../scripts/order-deployment-config.js';

const template = JSON.parse(await readFile('services/order/wrangler.production.jsonc', 'utf8'));
const local = JSON.parse((await readFile('services/order/wrangler.jsonc', 'utf8')).replace(/^\s*\/\/.*$/gm, ''));
const state = { accountId: 'account', issuer: 'https://issuer.example', gatewayUrl: 'https://gateway.example' };
const pooled = 'postgresql://order_user:pw@ep-x-pooler.example.invalid/umkm_order?sslmode=verify-full';
const secret = 'order-client-secret';
const auth = async (scopes: readonly string[] = orderClientScopes) => ({ JWT_PUBLIC_JWK: '{"kty":"RSA","n":"x","e":"AQAB"}',
  SERVICE_CLIENTS_JSON: JSON.stringify([{ clientId: 'order-service', secretHash: await hashSecret(secret), scopes }]) });

test('Production Order config keeps the local queues and crons and targets the production Auth/Catalog Workers', () => {
  const config = orderWorkerConfig(template, state, '/abs/src/index.ts');
  assert.equal(config.name, 'umkm-order');
  assert.equal(config.account_id, 'account');
  assert.equal(config.vars.JWT_ISSUER, 'https://issuer.example');
  assert.equal(config.vars.APP_ENV, 'production');
  assert.equal(config.workers_dev, false);
  assert.deepEqual(config.queues, local.queues);
  assert.deepEqual(config.triggers, local.triggers);
  assert.deepEqual(config.services.map((s: { service: string }) => s.service), ['umkm-d-auth-sesi08', 'umkm-d-catalog-sesi08']);
  assert.throws(() => orderWorkerConfig(template, { accountId: 'account' }, 'x'), /GATEWAY_PRODUCTION_STATE_REQUIRED/);
  assert.throws(() => orderWorkerConfig({ ...template, vars: { APP_ENV: 'development' } }, state, 'x'), /ORDER_TEMPLATE_INVALID/);
});

test('Order secrets need its own pooled TLS database and the registered client secret', async () => {
  const source = { ORDER_DATABASE_URL: pooled, ORDER_DATABASE_NAME: 'umkm_order', ORDER_DIRECT_DATABASE_URL: 'postgresql://owner:pw@ep-x.example.invalid/umkm_order?sslmode=verify-full' };
  const result = await orderSecrets(source, await auth(), secret, []);
  assert.deepEqual(Object.keys(result).sort(), ['JWT_PUBLIC_JWK', 'ORDER_CLIENT_ID', 'ORDER_CLIENT_SECRET', 'ORDER_DATABASE_URL']);
  assert.equal(result.ORDER_DATABASE_URL, pooled);
  for (const url of [pooled.replace('-pooler', ''), pooled.replace('verify-full', 'require'), pooled.replace('/umkm_order', '/neondb')])
    await assert.rejects(orderSecrets({ ...source, ORDER_DATABASE_URL: url }, await auth(), secret, []), /ORDER_RUNTIME_TARGET_OR_TLS_INVALID/);
  await assert.rejects(orderSecrets(source, await auth(), secret, ['postgresql://catalog:pw@ep-x.example.invalid/umkm_order?sslmode=verify-full']), /SHARED_WITH_OTHER_SERVICE/);
  await assert.rejects(orderSecrets(source, await auth(), 'wrong', []), /ORDER_CLIENT_SECRET_MISMATCH/);
  await assert.rejects(orderSecrets(source, await auth(['read:catalog']), secret, []), /ORDER_CLIENT_SCOPES_REQUIRED/);
});
