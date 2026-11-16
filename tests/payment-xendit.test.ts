import { createPaymentApp } from '../services/payment/src/index.js';

import { parsePaymentEvent } from '../services/order/src/events.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Hono } from 'hono';
import { PGlite } from '@electric-sql/pglite';
import { handleOrderCreated, handleOrderCancelled } from '../services/payment/src/consumers/order-events.js';
import { MockXenditClient } from '../services/payment/src/lib/xendit-client.js';
import { runProviderWorker } from '../services/payment/src/jobs/provider-worker.js';
import { registerWebhooksRoute } from '../services/payment/src/routes/webhooks.js';
import type { Env } from '../services/payment/src/lib/db.js';

let pglite: PGlite;
const ORDER_ID = '33333333-3333-4333-8333-333333333333';
let providerStatus = 'PAID';
let providerAmount = 50000;
let providerPaidAmount = 50000;
let providerFailure = false;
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
  await pglite.exec(await readFile(new URL('../services/payment/migrations/002_xendit_invoice_expiry.sql', import.meta.url), 'utf8'));
});

after(async () => {
  if (pglite) await pglite.close();
});

beforeEach(async () => {
  providerStatus = 'PAID'; providerAmount = 50000; providerPaidAmount = 50000; providerFailure = false;
  await pglite.exec(
    'TRUNCATE payment, inbox, outbox, provider_jobs, cancelled_orders, webhook_events CASCADE;'
  );
});

async function seedPayment(status: string = 'PENDING') {
  await pglite.query<any>(
    `INSERT INTO payment (id, order_id, buyer_id, shop_id, amount, currency, status, payment_url, provider_ref, expires_at)
     VALUES ($1, $2, $3, 'shop-1', $4, 'IDR', $5, 'https://checkout.xendit.co/v2/inv-1', 'inv-1', NOW() + INTERVAL '1 hour')`,
    ['44444444-4444-4444-8444-444444444444', ORDER_ID, 'buyer-1', 50000, status]
  );
}

function buildApp() {
  const app = new Hono<{ Bindings: Env }>();
  registerWebhooksRoute(app, () => ({ database: pglite }), {
    xenditClient: {
      createInvoice: async () => { throw new Error('unexpected create'); },
      expireInvoice: async () => ({ ok: true }),
      getInvoiceStatus: async id => providerFailure ? { ok: false, permanent: false, error: 'TEST_UNAVAILABLE' } : ({
        ok: true, status: providerStatus, externalId: ORDER_ID,
        snapshot: { id, externalId: ORDER_ID, status: providerStatus, amount: providerAmount, currency: 'IDR', paidAmount: providerPaidAmount },
      }),
    },
  });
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
  createEvent.data.expiresAt = new Date(Date.now() + 3600000).toISOString();
  await handleOrderCreated(pglite, createEvent);

  const mock = new MockXenditClient('success');
  const stats = await runProviderWorker(pglite, mock);

  assert.equal(stats.processed, 1);
  assert.equal(stats.succeeded, 1);
  assert.equal(mock.calls.length, 1);

  const paymentRes = await pglite.query<any>(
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
    id: 'inv-1',
    external_id: ORDER_ID,
    status: 'PAID',
    amount: 50000,
  });

  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  assert.equal(body.status, 'OK');
  assert.equal(body.paymentStatus, 'SUCCEEDED');

  const paymentRes = await pglite.query<any>('SELECT status FROM payment WHERE order_id = $1', [ORDER_ID]);
  assert.equal((paymentRes.rows[0] as any).status, 'SUCCEEDED');

  const outboxRes = await pglite.query<any>('SELECT event_type, payload FROM outbox');
  assert.equal(outboxRes.rows.length, 1);
  assert.equal((outboxRes.rows[0] as any).event_type, 'payment.succeeded');

  const hookRes = await pglite.query<any>('SELECT count(*) as c FROM webhook_events');
  assert.equal(Number((hookRes.rows[0] as any).c), 1);
});

test('Xendit webhook: invalid callback token returns 401', async () => {
  await seedPayment('PENDING');
  const app = buildApp();

  const res = await postXendit(
    app,
    { id: 'inv-1', external_id: ORDER_ID, status: 'PAID', amount: 50000 },
    'wrong-token'
  );

  assert.equal(res.status, 401);
  const body = (await res.json()) as any;
  assert.equal(body.error.code, 'INVALID_CALLBACK_TOKEN');

  const outboxRes = await pglite.query<any>('SELECT count(*) as c FROM outbox');
  assert.equal(Number((outboxRes.rows[0] as any).c), 0);
});

test('Xendit webhook: duplicate callback is idempotent', async () => {
  await seedPayment('PENDING');
  const app = buildApp();

  const payload = {
    id: 'inv-1',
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

  const outboxRes = await pglite.query<any>('SELECT count(*) as c FROM outbox');
  assert.equal(Number((outboxRes.rows[0] as any).c), 1);
});

test('Xendit webhook: EXPIRED status marks payment EXPIRED and writes outbox', async () => {
  providerStatus = 'EXPIRED';
  await seedPayment('READY');
  const app = buildApp();

  const res = await postXendit(app, {
    id: 'inv-1',
    external_id: ORDER_ID,
    status: 'EXPIRED',
    amount: 50000,
  });

  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  assert.equal(body.paymentStatus, 'EXPIRED');

  const paymentRes = await pglite.query<any>('SELECT status FROM payment WHERE order_id = $1', [ORDER_ID]);
  assert.equal((paymentRes.rows[0] as any).status, 'EXPIRED');

  const outboxRes = await pglite.query<any>('SELECT event_type FROM outbox');
  assert.equal(outboxRes.rows.length, 1);
  assert.equal((outboxRes.rows[0] as any).event_type, 'payment.expired');
});

test('Xendit webhook: PAID after CANCELLED flags requires_reconciliation (ADR-0006)', async () => {
  await seedPayment('CANCELLED');
  const app = buildApp();

  const res = await postXendit(app, {
    id: 'inv-1',
    external_id: ORDER_ID,
    status: 'PAID',
    amount: 50000,
  });

  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  assert.equal(body.requiresReconciliation, true);
  assert.equal(body.paymentStatus, 'CANCELLED');

  const paymentRes = await pglite.query<any>(
    'SELECT status, requires_reconciliation FROM payment WHERE order_id = $1',
    [ORDER_ID]
  );
  assert.equal((paymentRes.rows[0] as any).status, 'CANCELLED');
  assert.equal((paymentRes.rows[0] as any).requires_reconciliation, true);
  const outboxRes = await pglite.query<any>('SELECT count(*) as c FROM outbox');
  assert.equal(Number((outboxRes.rows[0] as any).c), 0);
});

const callback = () => ({ id: 'inv-1', external_id: ORDER_ID, status: 'PAID', amount: 50000 });

test('Xendit confirms API state instead of trusting PAID in the callback body', async () => {
  await seedPayment('READY'); providerStatus = 'PENDING';
  assert.equal((await postXendit(buildApp(), callback())).status, 200);
  assert.equal((await pglite.query<any>('SELECT status FROM payment')).rows[0].status, 'READY');
  assert.equal((await pglite.query<any>('SELECT * FROM outbox')).rows.length, 0);
});

test('Xendit status outage returns 503 without recording dedupe or changing state', async () => {
  await seedPayment('READY'); providerFailure = true;
  assert.equal((await postXendit(buildApp(), callback())).status, 503);
  assert.equal((await pglite.query<any>('SELECT * FROM webhook_events')).rows.length, 0);
  assert.equal((await pglite.query<any>('SELECT status FROM payment')).rows[0].status, 'READY');
});

test('Xendit underpayment requires reconciliation and emits no success', async () => {
  await seedPayment('READY'); providerPaidAmount = 49000;
  const response = await postXendit(buildApp(), callback());
  assert.equal(response.status, 200);
  assert.equal((await response.json() as any).requiresReconciliation, true);
  assert.equal((await pglite.query<any>('SELECT * FROM outbox')).rows.length, 0);
  assert.equal((await pglite.query<any>('SELECT status FROM payment')).rows[0].status, 'READY');
});

test('Xendit rejects an invoice different from the stored provider reference', async () => {
  await seedPayment('READY');
  await pglite.query<any>("UPDATE payment SET provider_ref = 'other-invoice'");
  assert.equal((await postXendit(buildApp(), callback())).status, 400);
  assert.equal((await pglite.query<any>('SELECT * FROM webhook_events')).rows.length, 0);
});

test('Xendit late success after local expiry flags reconciliation, never emits success', async () => {
  await seedPayment('EXPIRED');
  const response = await postXendit(buildApp(), callback());
  assert.equal((await response.json() as any).requiresReconciliation, true);
  assert.equal((await pglite.query<any>('SELECT * FROM outbox')).rows.length, 0);
});

test('Xendit success event conforms to the actual Order consumer contract', async () => {
  await seedPayment('READY');
  await postXendit(buildApp(), callback());
  const event = (await pglite.query<any>('SELECT payload FROM outbox')).rows[0].payload;
  const parsed = parsePaymentEvent(event);
  assert.equal(parsed.ok, true);
  assert.equal(event.data.amount, 50000);
});

test('Xendit backlog expiry never creates an invoice and publishes one expiration', async () => {
  const event = JSON.parse(await readFile(new URL('../packages/events/examples/order.created.json', import.meta.url), 'utf8'));
  event.data.expiresAt = new Date(Date.now() - 3600000).toISOString();
  await handleOrderCreated(pglite, event);
  const client = new MockXenditClient();
  await runProviderWorker(pglite, client); await runProviderWorker(pglite, client);
  assert.equal(client.calls.length, 0);
  assert.equal((await pglite.query<any>('SELECT status FROM payment')).rows[0].status, 'EXPIRED');
  const events = (await pglite.query<any>('SELECT payload FROM outbox')).rows;
  assert.equal(events.length, 1); assert.equal(parsePaymentEvent(events[0].payload).ok, true);
});

test('Xendit cancellation closes invoice and retries failure from durable payment state', async () => {
  await seedPayment('CANCELLED');
  await pglite.query("INSERT INTO provider_jobs (payment_id,job_type,payload) SELECT id,'EXPIRE_INVOICE','{}'::jsonb FROM payment");
  const client = new MockXenditClient('transient-error');
  client.getInvoiceStatus = async id => ({ ok: true, status: 'PENDING', externalId: ORDER_ID,
    snapshot: { id, externalId: ORDER_ID, status: 'PENDING', amount: 50000, currency: 'IDR' } });
  await runProviderWorker(pglite, client);
  assert.ok((await pglite.query<any>('SELECT payment_url FROM payment')).rows[0].payment_url);
  client.behavior = 'success'; await pglite.query('UPDATE provider_jobs SET next_retry_at = NOW()'); await runProviderWorker(pglite, client);
  assert.equal((await pglite.query<any>('SELECT payment_url FROM payment')).rows[0].payment_url, null);
  assert.equal(client.expiredInvoices.length, 2);
});

test('Xendit invoice created during cancellation is retained and closed, never made READY', async () => {
  const event = JSON.parse(await readFile(new URL('../packages/events/examples/order.created.json', import.meta.url), 'utf8'));
  event.data.expiresAt = new Date(Date.now() + 3600000).toISOString();
  await handleOrderCreated(pglite, event);
  const cancel = JSON.parse(await readFile(new URL('../packages/events/examples/order.cancelled.json', import.meta.url), 'utf8'));
  cancel.data.orderId = event.data.orderId; cancel.aggregateId = event.data.orderId;
  const client = new MockXenditClient();
  const create = client.createInvoice.bind(client);
  client.createInvoice = async params => { await handleOrderCancelled(pglite, cancel); return create(params); };
  client.getInvoiceStatus = async id => ({ ok: true, status: 'PENDING', externalId: event.data.orderId,
    snapshot: { id, externalId: event.data.orderId, status: 'PENDING', amount: event.data.totalAmount, currency: 'IDR' } });
  await runProviderWorker(pglite, client);
  await runProviderWorker(pglite, client);
  const payment = (await pglite.query<any>('SELECT * FROM payment')).rows[0];
  assert.equal(payment.status, 'CANCELLED'); assert.ok(payment.provider_ref);
  assert.equal(payment.payment_url, null); assert.equal(client.expiredInvoices.length, 1);
});


test('Payment health logs correlation metadata without recording callback credentials', async () => {
  const logs: unknown[] = [];
  const app = createPaymentApp({ log: entry => logs.push(entry) });
  const requestId = crypto.randomUUID();
  const response = await app.request('/health', { headers: { 'X-Correlation-ID': requestId, 'x-callback-token': 'private-test-token' } }, testEnv);
  assert.equal(response.status, 200); assert.equal(response.headers.get('X-Correlation-ID'), requestId);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(logs.length, 1); assert.ok(!JSON.stringify(logs).includes('private-test-token'));
});

for (const initial of ['PENDING','READY','SUCCEEDED','FAILED','EXPIRED','CANCELLED']) {
  for (const confirmed of ['PENDING','PAID','SETTLED','EXPIRED']) {
    test('Xendit state contract: ' + initial + ' with confirmed ' + confirmed, async () => {
      await seedPayment(initial); providerStatus = confirmed;
      const response = await postXendit(buildApp(), callback());
      assert.equal(response.status, 200);
      const paid = ['PAID','SETTLED'].includes(confirmed);
      const active = ['PENDING','READY'].includes(initial);
      const expected = active && paid ? 'SUCCEEDED' : active && confirmed === 'EXPIRED' ? 'EXPIRED' : initial;
      const row = (await pglite.query<any>('SELECT * FROM payment')).rows[0];
      assert.equal(row.status, expected);
      assert.equal(row.requires_reconciliation, paid && !active && initial !== 'SUCCEEDED');
      assert.equal((await pglite.query('SELECT * FROM outbox')).rows.length, active && (paid || confirmed === 'EXPIRED') ? 1 : 0);
    });
  }
}
