import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Hono } from 'hono';
import { PGlite } from '@electric-sql/pglite';
import { handleOrderCreated } from '../services/payment/src/consumers/order-events.js';
import { MockXenditClient } from '../services/payment/src/lib/xendit-client.js';
import { runProviderWorker } from '../services/payment/src/jobs/provider-worker.js';
import { registerWebhooksRoute } from '../services/payment/src/routes/webhooks.js';
import type { Env } from '../services/payment/src/lib/db.js';

let pglite: PGlite;
const ORDER_ID = '33333333-3333-4333-8333-333333333333';
const CALLBACK_TOKEN = 'test-xendit-callback-token';

const testEnv: Env = {
  APP_ENV: 'test',
  JWT_PUBLIC_JWK: '{}',
  JWT_ISSUER: 'https://auth.example.com',
  JWT_AUDIENCE: 'https://api.example.com',
  XENDIT_SECRET_KEY: 'xnd_development_test',
  XENDIT_CALLBACK_TOKEN: CALLBACK_TOKEN,
};

before(async () => {
  pglite = new PGlite();
  const ddl = await readFile(
    new URL('../services/payment/migrations/001_payment_tables.sql', import.meta.url),
    'utf8'
  );
  await pglite.exec(ddl);
});

after(async () => {
  if (pglite) await pglite.close();
});

beforeEach(async () => {
  await pglite.exec(
    'TRUNCATE payment, inbox, outbox, provider_jobs, cancelled_orders, webhook_events CASCADE;'
  );
});

async function seedPayment(status: string = 'PENDING') {
  await pglite.query(
    `INSERT INTO payment (id, order_id, buyer_id, shop_id, amount, currency, status, payment_url, provider_ref, expires_at)
     VALUES ($1, $2, $3, 'shop-1', $4, 'IDR', $5, 'https://checkout.xendit.co/v2/inv-1', 'inv-1', NOW() + INTERVAL '1 hour')`,
    ['44444444-4444-4444-8444-444444444444', ORDER_ID, 'buyer-1', 50000, status]
  );
}

function buildApp() {
  const app = new Hono<{ Bindings: Env }>();
  registerWebhooksRoute(app, () => ({ database: pglite }));
  return app;
}

async function postXendit(
  app: Hono<{ Bindings: Env }>,
  body: unknown,
  token: string | undefined = CALLBACK_TOKEN,
  env: Env = testEnv
): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token !== undefined) {
    headers['x-callback-token'] = token;
  }
  return app.request(
    '/webhooks/xendit',
    {
      method: 'POST',
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    },
    env
  );
}

test('runProviderWorker with XenditClient marks payment READY', async () => {
  const createEvent = JSON.parse(
    await readFile(new URL('../packages/events/examples/order.created.json', import.meta.url), 'utf8')
  );
  await handleOrderCreated(pglite, createEvent);

  const mock = new MockXenditClient('success');
  const stats = await runProviderWorker(pglite, mock);

  assert.equal(stats.processed, 1);
  assert.equal(stats.succeeded, 1);
  assert.equal(mock.calls.length, 1);

  const paymentRes = await pglite.query(
    'SELECT status, payment_url, provider_ref FROM payment WHERE order_id = $1',
    [createEvent.data.orderId]
  );
  const payment = paymentRes.rows[0] as any;
  assert.equal(payment.status, 'READY');
  assert.match(payment.payment_url, /^https:\/\/mock\.xendit\.co\/v2\/inv\//);
  assert.match(payment.provider_ref, /^mock-inv-/);
});

test('Xendit webhook: valid PAID callback marks payment SUCCEEDED and writes outbox', async () => {
  await seedPayment('PENDING');
  const app = buildApp();

  const res = await postXendit(app, {
    id: 'xendit_inv_001',
    external_id: ORDER_ID,
    status: 'PAID',
    amount: 50000,
  });

  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  assert.equal(body.status, 'OK');
  assert.equal(body.paymentStatus, 'SUCCEEDED');

  const paymentRes = await pglite.query('SELECT status FROM payment WHERE order_id = $1', [ORDER_ID]);
  assert.equal((paymentRes.rows[0] as any).status, 'SUCCEEDED');

  const outboxRes = await pglite.query('SELECT event_type, payload FROM outbox');
  assert.equal(outboxRes.rows.length, 1);
  assert.equal((outboxRes.rows[0] as any).event_type, 'payment.succeeded');

  const hookRes = await pglite.query('SELECT count(*) as c FROM webhook_events');
  assert.equal(Number((hookRes.rows[0] as any).c), 1);
});

test('Xendit webhook: invalid callback token returns 401', async () => {
  await seedPayment('PENDING');
  const app = buildApp();

  const res = await postXendit(
    app,
    { id: 'xendit_inv_002', external_id: ORDER_ID, status: 'PAID', amount: 50000 },
    'wrong-token'
  );

  assert.equal(res.status, 401);
  const body = (await res.json()) as any;
  assert.equal(body.error.code, 'INVALID_CALLBACK_TOKEN');

  const outboxRes = await pglite.query('SELECT count(*) as c FROM outbox');
  assert.equal(Number((outboxRes.rows[0] as any).c), 0);
});

test('Xendit webhook: duplicate callback is idempotent', async () => {
  await seedPayment('PENDING');
  const app = buildApp();

  const payload = {
    id: 'xendit_inv_003',
    external_id: ORDER_ID,
    status: 'PAID',
    amount: 50000,
  };

  const res1 = await postXendit(app, payload);
  const res2 = await postXendit(app, payload);

  assert.equal(res1.status, 200);
  assert.equal(res2.status, 200);
  const body2 = (await res2.json()) as any;
  assert.equal(body2.duplicate, true);

  const outboxRes = await pglite.query('SELECT count(*) as c FROM outbox');
  assert.equal(Number((outboxRes.rows[0] as any).c), 1);
});

test('Xendit webhook: EXPIRED status marks payment EXPIRED and writes outbox', async () => {
  await seedPayment('READY');
  const app = buildApp();

  const res = await postXendit(app, {
    id: 'xendit_inv_004',
    external_id: ORDER_ID,
    status: 'EXPIRED',
    amount: 50000,
  });

  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  assert.equal(body.paymentStatus, 'EXPIRED');

  const paymentRes = await pglite.query('SELECT status FROM payment WHERE order_id = $1', [ORDER_ID]);
  assert.equal((paymentRes.rows[0] as any).status, 'EXPIRED');

  const outboxRes = await pglite.query('SELECT event_type FROM outbox');
  assert.equal(outboxRes.rows.length, 1);
  assert.equal((outboxRes.rows[0] as any).event_type, 'payment.expired');
});

test('Xendit webhook: PAID after CANCELLED flags requires_reconciliation (ADR-0006)', async () => {
  await seedPayment('CANCELLED');
  const app = buildApp();

  const res = await postXendit(app, {
    id: 'xendit_inv_005',
    external_id: ORDER_ID,
    status: 'PAID',
    amount: 50000,
  });

  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  assert.equal(body.requiresReconciliation, true);
  assert.equal(body.paymentStatus, 'CANCELLED');

  const paymentRes = await pglite.query(
    'SELECT status, requires_reconciliation FROM payment WHERE order_id = $1',
    [ORDER_ID]
  );
  assert.equal((paymentRes.rows[0] as any).status, 'CANCELLED');
  assert.equal((paymentRes.rows[0] as any).requires_reconciliation, true);
  const outboxRes = await pglite.query('SELECT count(*) as c FROM outbox');
  assert.equal(Number((outboxRes.rows[0] as any).c), 0);
});
