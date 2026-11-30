import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Hono } from 'hono';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { PGlite } from '@electric-sql/pglite';
import { registerPaymentsRoute } from '../services/payment/src/routes/payments.js';
import type { Env } from '../services/payment/src/lib/db.js';

const buyerId = 'buyer-payment-test';
const orderId = '11111111-1111-4111-8111-111111111111';
const paymentId = '22222222-2222-4222-8222-222222222222';
const app = new Hono<{ Bindings: Env }>();

let pglite: PGlite;
let env: Env;
let privateKey: CryptoKey;
let wrongPrivateKey: CryptoKey;
let keyId: string;

async function signTestToken(
  identity: { sub: string; role: string; scope: string },
  signingKey: CryptoKey,
  kid = keyId,
  expired = false
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const token = new SignJWT({ role: identity.role, scope: identity.scope })
    .setProtectedHeader({ alg: 'RS256', kid, typ: 'JWT' })
    .setSubject(identity.sub)
    .setIssuer(env.JWT_ISSUER)
    .setAudience(env.JWT_AUDIENCE)
    .setIssuedAt(expired ? now - 3600 : now)
    .setExpirationTime(expired ? now - 1800 : now + 900);
  return token.sign(signingKey);
}

async function insertPayment(
  status: 'PENDING' | 'READY' | 'SUCCEEDED' | 'FAILED' | 'EXPIRED' | 'CANCELLED',
  options: { buyer?: string; reconciliation?: boolean } = {}
): Promise<void> {
  await pglite.query(
    `INSERT INTO payment (
      id, order_id, buyer_id, shop_id, amount, currency, status, payment_url,
      expires_at, requires_reconciliation
    ) VALUES ($1, $2, $3, 'shop-payment-test', 25000, 'IDR', $4, $5, $6, $7)`,
    [
      paymentId,
      orderId,
      options.buyer ?? buyerId,
      status,
      status === 'READY' ? 'https://mock.xendit.test/redirect' : null,
      new Date(Date.now() + 15 * 60_000).toISOString(),
      options.reconciliation ?? false,
    ]
  );
}

async function requestPayments(options: {
  token?: string;
  orderId?: string;
  correlationId?: string;
} = {}): Promise<Response> {
  const query = options.orderId === undefined
    ? ''
    : `?orderId=${encodeURIComponent(options.orderId)}`;
  const headers = new Headers();
  if (options.token !== undefined) headers.set('Authorization', `Bearer ${options.token}`);
  if (options.correlationId !== undefined) {
    headers.set('X-Correlation-ID', options.correlationId);
  }
  return app.fetch(
    new Request(`https://payment.test/payments${query}`, { headers }),
    env
  );
}

before(async () => {
  pglite = new PGlite();
  const ddl = await readFile(
    new URL('../services/payment/migrations/001_payment_tables.sql', import.meta.url),
    'utf8'
  );
  await pglite.exec(ddl);

  const keys = await generateKeyPair('RS256', { extractable: true });
  const wrongKeys = await generateKeyPair('RS256', { extractable: true });
  privateKey = keys.privateKey;
  wrongPrivateKey = wrongKeys.privateKey;
  keyId = 'payment-endpoint-test';
  env = {
    APP_ENV: 'test',
    JWT_ISSUER: 'https://auth.example.test',
    JWT_AUDIENCE: 'umkm-api',
    JWT_PUBLIC_JWK: JSON.stringify({
      ...await exportJWK(keys.publicKey),
      kid: keyId,
    }),
  };

  registerPaymentsRoute(app, () => ({ database: pglite }));
});

after(async () => {
  if (pglite) await pglite.close();
});

beforeEach(async () => {
  await pglite.exec(
    'TRUNCATE payment, inbox, outbox, provider_jobs, cancelled_orders, webhook_events CASCADE;'
  );
});

test('returns 401 when no Authorization header', async () => {
  const response = await requestPayments({ orderId });
  const body = await response.json() as any;

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('content-type')?.split(';')[0], 'application/json');
  assert.equal(body.error.code, 'UNAUTHENTICATED');
  assert.ok(body.error.correlationId);
});

test('returns 401 when JWT is invalid, expired, or signed by another key', async () => {
  const invalid = await requestPayments({ token: 'not-a-jwt', orderId });
  const expiredToken = await signTestToken(
    { sub: buyerId, role: 'buyer', scope: 'read:catalog' },
    privateKey,
    keyId,
    true
  );
  const expired = await requestPayments({ token: expiredToken, orderId });
  const wrongSignatureToken = await signTestToken(
    { sub: buyerId, role: 'buyer', scope: 'read:catalog' },
    wrongPrivateKey
  );
  const wrongSignature = await requestPayments({ token: wrongSignatureToken, orderId });

  for (const response of [invalid, expired, wrongSignature]) {
    const body = await response.json() as any;
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('content-type')?.split(';')[0], 'application/json');
    assert.equal(body.error.code, 'INVALID_TOKEN');
    assert.ok(body.error.correlationId);
  }
});

test('returns 400 when orderId is missing', async () => {
  const token = await signTestToken(
    { sub: buyerId, role: 'buyer', scope: 'read:catalog' },
    privateKey
  );
  const response = await requestPayments({ token });
  const body = await response.json() as any;

  assert.equal(response.status, 400);
  assert.equal(body.error.code, 'MISSING_ORDER_ID');
  assert.ok(body.error.correlationId);
});

test('returns 400 when orderId is not a UUID', async () => {
  const token = await signTestToken(
    { sub: buyerId, role: 'buyer', scope: 'read:catalog' },
    privateKey
  );
  const response = await requestPayments({ token, orderId: 'not-a-uuid' });
  const body = await response.json() as any;

  assert.equal(response.status, 400);
  assert.equal(body.error.code, 'INVALID_ORDER_ID');
  assert.ok(body.error.correlationId);
});

test('returns 404 when payment does not exist', async () => {
  const token = await signTestToken(
    { sub: buyerId, role: 'buyer', scope: 'read:catalog' },
    privateKey
  );
  const response = await requestPayments({ token, orderId });
  const body = await response.json() as any;

  assert.equal(response.status, 404);
  assert.equal(body.error.code, 'NOT_FOUND');
  assert.ok(body.error.correlationId);
});

test('returns 404 when payment belongs to a different buyer', async () => {
  await insertPayment('READY', { buyer: 'another-buyer' });
  const token = await signTestToken(
    { sub: buyerId, role: 'buyer', scope: 'read:catalog' },
    privateKey
  );
  const response = await requestPayments({ token, orderId });
  const body = await response.json() as any;

  assert.equal(response.status, 404);
  assert.notEqual(response.status, 403);
  assert.equal(body.error.code, 'NOT_FOUND');
});

test('returns PENDING without paymentUrl before provider transaction is ready', async () => {
  await insertPayment('PENDING');
  const token = await signTestToken(
    { sub: buyerId, role: 'buyer', scope: 'read:catalog' },
    privateKey
  );
  const response = await requestPayments({ token, orderId });
  const body = await response.json() as any;

  assert.equal(response.status, 200);
  assert.equal(body.status, 'PENDING');
  assert.equal(body.orderId, orderId);
  assert.equal(body.paymentId, paymentId);
  assert.equal(body.amount, 25000);
  assert.equal(body.currency, 'IDR');
  assert.ok(body.expiresAt);
  assert.equal(Object.hasOwn(body, 'paymentUrl'), false);
  assert.ok(body.correlationId);
});

test('returns READY with paymentUrl after provider transaction is ready', async () => {
  await insertPayment('READY');
  const token = await signTestToken(
    { sub: buyerId, role: 'buyer', scope: 'read:catalog' },
    privateKey
  );
  const response = await requestPayments({ token, orderId });
  const body = await response.json() as any;

  assert.equal(response.status, 200);
  assert.equal(body.status, 'READY');
  assert.ok(body.expiresAt);
  assert.equal(body.paymentUrl, 'https://mock.xendit.test/redirect');
  assert.ok(body.correlationId);
});

test('returns SUCCEEDED payment status without paymentUrl', async () => {
  await insertPayment('SUCCEEDED');
  const token = await signTestToken(
    { sub: buyerId, role: 'buyer', scope: 'read:catalog' },
    privateKey
  );
  const response = await requestPayments({ token, orderId });
  const body = await response.json() as any;

  assert.equal(response.status, 200);
  assert.equal(body.status, 'SUCCEEDED');
  assert.equal(body.amount, 25000);
  assert.equal(body.currency, 'IDR');
  assert.equal(Object.hasOwn(body, 'paymentUrl'), false);
  assert.equal(Object.hasOwn(body, 'expiresAt'), false);
});

test('TC-14-01: an overdue READY payment no longer exposes its checkout URL', async () => {
  await insertPayment('READY');
  await pglite.query("UPDATE payment SET expires_at = now() - interval '1 second'");
  const token = await signTestToken({ sub: buyerId, role: 'buyer', scope: 'read:catalog' }, privateKey);
  const response = await requestPayments({ token, orderId });
  const body = await response.json() as { status: string; paymentUrl?: string };
  assert.equal(response.status, 200);
  assert.equal(body.status, 'READY');
  assert.equal(Object.hasOwn(body, 'paymentUrl'), false);
});

test('includes correlationId in response when X-Correlation-ID is provided', async () => {
  await insertPayment('PENDING');
  const correlationId = '33333333-3333-4333-8333-333333333333';
  const token = await signTestToken(
    { sub: buyerId, role: 'buyer', scope: 'read:catalog' },
    privateKey
  );
  const response = await requestPayments({ token, orderId, correlationId });
  const body = await response.json() as any;

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('X-Correlation-ID'), correlationId);
  assert.equal(body.correlationId, correlationId);
});

test('includes requiresReconciliation when payment requires reconciliation', async () => {
  await insertPayment('SUCCEEDED', { reconciliation: true });
  const token = await signTestToken(
    { sub: buyerId, role: 'buyer', scope: 'read:catalog' },
    privateKey
  );
  const response = await requestPayments({ token, orderId });
  const body = await response.json() as any;

  assert.equal(response.status, 200);
  assert.equal(body.status, 'SUCCEEDED');
  assert.equal(body.requiresReconciliation, true);
});
