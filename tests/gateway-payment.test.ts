import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Hono } from 'hono';
import { PGlite } from '@electric-sql/pglite';
import { generateKeyPair, exportJWK } from 'jose';
import { createGatewayApp, type GatewayEnv } from '../gateway/src/index.js';
import { createAuthApp } from '../services/auth/src/index.js';
import type { AuthEnv } from '../services/auth/src/types.js';
import { issueToken } from '../packages/security/src/index.js';
import { registerPaymentsRoute } from '../services/payment/src/routes/payments.js';
import { registerWebhooksRoute } from '../services/payment/src/routes/webhooks.js';
import { computeSignature } from '../services/payment/src/lib/midtrans-signature.js';
import type { Env } from '../services/payment/src/lib/db.js';

const pg = new PGlite();
const orderId = '11111111-1111-4111-8111-111111111111';
let authEnv: AuthEnv;
let paymentEnv: Env;
before(async () => {
  await pg.exec(await readFile(new URL('../services/payment/migrations/001_payment_tables.sql', import.meta.url), 'utf8'));
  const pair = await generateKeyPair('RS256', { extractable: true });
  authEnv = { APP_ENV: 'test', JWT_ISSUER: 'https://auth.example.test', JWT_AUDIENCE: 'umkm-api',
    JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(pair.publicKey), kid: 'payment-gateway-test' }),
    JWT_PRIVATE_JWK: JSON.stringify({ ...await exportJWK(pair.privateKey), kid: 'payment-gateway-test' }),
    OAUTH_CALLBACK_URL: 'https://auth.example.test/auth/callback', SESSION_SECRET: 'isolated-payment-gateway-test-secret-32-characters' };
  paymentEnv = { ...authEnv, MIDTRANS_SERVER_KEY: 'isolated-dummy-key', MIDTRANS_IS_PRODUCTION: 'false' };
});
after(() => pg.close());

test('Gateway and actual Payment handlers preserve buyer ownership, webhook signature and outbox deduplication', async () => {
  await pg.query(`INSERT INTO payment(order_id,buyer_id,shop_id,amount,currency,status,expires_at)
    VALUES($1,'buyer-a','shop-test',25000,'IDR','READY',now()+interval '1 hour')`, [orderId]);
  const payment = new Hono<{ Bindings: Env }>();
  const factory = () => ({ database: pg });
  registerPaymentsRoute(payment, factory);
  let confirmations = 0;
  registerWebhooksRoute(payment, factory, { statusConfirmer: async () => {
    confirmations++;
    return { ok: true, snapshot: { orderId, statusCode: '200', grossAmount: '25000.00',
      transactionId: 'gateway-test-transaction', transactionStatus: 'settlement', fraudStatus: 'accept' } };
  } });
  const auth = createAuthApp();
  let paymentCalls = 0;
  const env: GatewayEnv = { APP_ENV: 'test', JWT_ISSUER: authEnv.JWT_ISSUER, JWT_AUDIENCE: authEnv.JWT_AUDIENCE,
    AUTH: { fetch: async r => auth.fetch(r, authEnv) }, CATALOG: { fetch: async () => new Response(null, { status: 404 }) },
    PAYMENT: { fetch: async r => { paymentCalls++; return payment.fetch(r, paymentEnv); } },
    RATE_LIMITER: {} as DurableObjectNamespace };
  const gateway = createGatewayApp({ consume: async () => ({ allowed: true, retryAfter: 10 }), log: () => {} });
  const call = (path: string, init?: RequestInit) => gateway.request(`https://gateway.test${path}`, init, env);
  const jwt = (sub: string, role: 'buyer' | 'seller' = 'buyer') => issueToken({ sub, role, scope: 'read:catalog' }, authEnv);
  const lookup = async (sub: string) => call(`/payments?orderId=${orderId}`, { headers: { Authorization: `Bearer ${await jwt(sub)}` } });
  assert.equal((await call(`/payments?orderId=${orderId}`)).status, 401);
  assert.equal((await call('/payments', { headers: { Authorization: `Bearer ${await jwt('seller', 'seller')}` } })).status, 403);
  assert.equal(paymentCalls, 0, 'Gateway must reject unauthorized callers before Payment');
  const own = await lookup('buyer-a');
  assert.equal(own.status, 200);
  assert.equal((await own.json() as any).orderId, orderId);
  assert.equal((await lookup('buyer-b')).status, 404);
  assert.equal((await call('/payments', { headers: { Authorization: `Bearer ${await jwt('buyer-a')}` } })).status, 400);
  const signature = await computeSignature({ orderId, statusCode: '200', grossAmount: '25000.00', serverKey: paymentEnv.MIDTRANS_SERVER_KEY! });
  const body = { order_id: orderId, status_code: '200', gross_amount: '25000.00', signature_key: signature,
    transaction_id: 'gateway-test-transaction', transaction_status: 'settlement' };
  const notify = (payload: object) => call('/webhooks/midtrans', { method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ignored-on-webhook' }, body: JSON.stringify(payload) });
  const invalid = await notify({ ...body, signature_key: '0'.repeat(128) });
  assert.equal(invalid.status, 401);
  assert.equal((await invalid.json() as any).error.code, 'INVALID_SIGNATURE');
  assert.equal(confirmations, 0);
  const valid = await notify(body);
  assert.equal(valid.status, 200);
  assert.equal(confirmations, 1);
  assert.equal(valid.headers.get('x-correlation-id') !== null, true);
  assert.equal((await pg.query<{ status: string }>('SELECT status FROM payment WHERE order_id=$1', [orderId])).rows[0].status, 'SUCCEEDED');
  assert.equal((await notify(body)).status, 200);
  assert.equal(Number((await pg.query<{ n: number }>('SELECT count(*) AS n FROM outbox')).rows[0].n), 1);
  assert.equal(Number((await pg.query<{ n: number }>('SELECT count(*) AS n FROM webhook_events')).rows[0].n), 1);
  assert.equal((await call('/dev/run-provider-worker', { method: 'POST' })).status, 404);
});

test('NFR-OBS-01/03: /payments/health reaches Payment /health anonymously and reports a missing binding', async () => {
  const paths: string[] = [];
  const env: GatewayEnv = { APP_ENV: 'test', JWT_ISSUER: authEnv.JWT_ISSUER, JWT_AUDIENCE: authEnv.JWT_AUDIENCE,
    AUTH: { fetch: async () => new Response(null, { status: 404 }) }, CATALOG: { fetch: async () => new Response(null, { status: 404 }) },
    PAYMENT: { fetch: async r => { paths.push(new URL(r.url).pathname); return Response.json({ service: 'payment', status: 'ok' }); } },
    RATE_LIMITER: {} as DurableObjectNamespace };
  const gateway = createGatewayApp({ consume: async () => ({ allowed: true, retryAfter: 10 }), log: () => {} });
  const health = await gateway.request('https://gateway.test/payments/health', undefined, env);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { service: 'payment', status: 'ok' });
  assert.deepEqual(paths, ['/health']);
  assert.equal((await gateway.request('https://gateway.test/payments/health', { method: 'POST' }, env)).status, 405);
  const unbound = await gateway.request('https://gateway.test/payments/health', undefined, { ...env, PAYMENT: undefined });
  assert.equal(unbound.status, 503);
  assert.equal((await unbound.json() as any).error.code, 'SERVICE_NOT_CONFIGURED');
});
