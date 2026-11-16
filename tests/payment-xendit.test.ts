import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Hono } from 'hono';
import { PGlite } from '@electric-sql/pglite';
import { handleOrderCreated, handleOrderCancelled } from '../services/payment/src/consumers/order-events.js';
import { MockXenditClient } from '../services/payment/src/lib/xendit-client.js';
import { runProviderWorker } from '../services/payment/src/jobs/provider-worker.js';
import { registerWebhooksRoute } from '../services/payment/src/routes/webhooks.js';
import type { XenditClient } from '../services/payment/src/lib/xendit-client.js';
import type { Env } from '../services/payment/src/lib/db.js';
import { createPaymentApp } from '../services/payment/src/index.js';

let pglite: PGlite;
const ORDER_ID = '33333333-3333-4333-8333-333333333333';
const CALLBACK_TOKEN = 'test-xendit-callback-token';
let confirmedStatus = 'PAID';
let confirmedExternalId = ORDER_ID;
let confirmedAmount = 50000;
let confirmedInvoiceId: string | undefined;
let statusLookups: string[] = [];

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
  const expiryMigration = await readFile(
    new URL('../services/payment/migrations/002_xendit_invoice_expiry.sql', import.meta.url),
    'utf8'
  );
  await pglite.exec(expiryMigration);
});

after(async () => {
  if (pglite) await pglite.close();
});

beforeEach(async () => {
  confirmedStatus = 'PAID';
  confirmedExternalId = ORDER_ID;
  confirmedAmount = 50000;
  confirmedInvoiceId = undefined;
  statusLookups = [];
  await pglite.exec(
    'TRUNCATE payment, inbox, outbox, provider_jobs, cancelled_orders, webhook_events CASCADE;'
  );
});

async function seedPayment(status: string = 'PENDING', providerRef: string | null = null) {
  await pglite.query(
    `INSERT INTO payment (id, order_id, buyer_id, shop_id, amount, currency, status, payment_url, provider_ref, expires_at)
     VALUES ($1, $2, $3, 'shop-1', $4, 'IDR', $5, 'https://checkout.xendit.co/v2/inv-1', $6, NOW() + INTERVAL '1 hour')`,
    ['44444444-4444-4444-8444-444444444444', ORDER_ID, 'buyer-1', 50000, status, providerRef]
  );
}

function buildApp() {
  const app = new Hono<{ Bindings: Env }>();
  const client: XenditClient = {
    createInvoice: async () => ({ ok: false, permanent: true, error: 'NOT_USED' }),
    expireInvoice: async () => ({ ok: true }),
    getInvoiceStatus: async invoiceId => {
      statusLookups.push(invoiceId);
      return {
        ok: true,
        status: confirmedStatus,
        externalId: confirmedExternalId,
        snapshot: {
          id: confirmedInvoiceId ?? invoiceId,
          externalId: confirmedExternalId,
          status: confirmedStatus,
          amount: confirmedAmount,
        },
      };
    },
  };
  registerWebhooksRoute(app, () => ({ database: pglite }), { xenditClient: () => client });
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
  createEvent.data.expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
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

test('runProviderWorker expires the matching Xendit invoice after order cancellation', async () => {
  const createEvent = JSON.parse(
    await readFile(new URL('../packages/events/examples/order.created.json', import.meta.url), 'utf8')
  );
  createEvent.data.expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  await handleOrderCreated(pglite, createEvent);

  const client = new MockXenditClient('success');
  await runProviderWorker(pglite, client);

  const cancelEvent = JSON.parse(
    await readFile(new URL('../packages/events/examples/order.cancelled.json', import.meta.url), 'utf8')
  );
  cancelEvent.eventId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  cancelEvent.aggregateId = createEvent.data.orderId;
  cancelEvent.data.orderId = createEvent.data.orderId;
  await handleOrderCancelled(pglite, cancelEvent);

  const result = await runProviderWorker(pglite, client);
  assert.equal(result.processed, 1);
  assert.deepEqual(client.expireCalls, [`mock-inv-${createEvent.data.orderId}`]);
  assert.equal(
    ((await pglite.query("SELECT status FROM provider_jobs WHERE job_type = 'EXPIRE_INVOICE'")).rows[0] as { status: string }).status,
    'COMPLETED'
  );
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
  confirmedStatus = 'EXPIRED';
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

test('Xendit callback confirms status through API rather than trusting callback status', async () => {
  await seedPayment('PENDING');
  const app = buildApp();
  const response = await postXendit(app, {
    id: 'xendit-confirmed-invoice',
    external_id: ORDER_ID,
    status: 'PENDING',
    amount: 50000,
  });
  assert.equal(response.status, 200);
  assert.deepEqual(statusLookups, ['xendit-confirmed-invoice']);
  assert.equal(((await pglite.query('SELECT status FROM payment WHERE order_id = $1', [ORDER_ID])).rows[0] as { status: string }).status, 'SUCCEEDED');
});

test('Xendit callback amount mismatch is rejected and flagged for manual reconciliation', async () => {
  await seedPayment('READY');
  confirmedAmount = 42000;
  const app = buildApp();
  const response = await postXendit(app, {
    id: 'xendit-amount-mismatch',
    external_id: ORDER_ID,
    status: 'PAID',
    amount: 42000,
  });
  assert.equal(response.status, 409);
  assert.equal(((await response.json()) as any).error.code, 'INVOICE_MISMATCH');
  const row = (await pglite.query('SELECT status, requires_reconciliation FROM payment WHERE order_id = $1', [ORDER_ID])).rows[0] as any;
  assert.equal(row.status, 'READY');
  assert.equal(row.requires_reconciliation, true);
  assert.equal(Number(((await pglite.query('SELECT count(*) AS count FROM outbox')).rows[0] as { count: number | string }).count), 0);
  assert.equal(Number(((await pglite.query('SELECT count(*) AS count FROM webhook_events')).rows[0] as { count: number | string }).count), 0);
});

test('Xendit callback external_id mismatch is rejected before changing payment state', async () => {
  await seedPayment('READY');
  confirmedExternalId = ORDER_ID;
  const app = buildApp();
  const response = await postXendit(app, {
    id: 'xendit-external-id-mismatch',
    external_id: '55555555-5555-4555-8555-555555555555',
    status: 'PAID',
    amount: 50000,
  });
  assert.equal(response.status, 409);
  assert.equal(((await pglite.query('SELECT status FROM payment WHERE order_id = $1', [ORDER_ID])).rows[0] as { status: string }).status, 'READY');
  assert.equal(Number(((await pglite.query('SELECT count(*) AS count FROM outbox')).rows[0] as { count: number | string }).count), 0);
});

test('Xendit callback decision table covers provider status against every payment status', async () => {
  const paymentStatuses = ['PENDING', 'READY', 'SUCCEEDED', 'FAILED', 'EXPIRED', 'CANCELLED'];
  const callbackStatuses = ['PAID', 'SETTLED', 'PENDING', 'EXPIRED', 'FAILED'];
  const activeStatuses = new Set(['PENDING', 'READY']);
  const latePaymentStatuses = new Set(['FAILED', 'EXPIRED', 'CANCELLED']);

  for (const paymentStatus of paymentStatuses) {
    for (const callbackStatus of callbackStatuses) {
      await pglite.exec(
        'TRUNCATE payment, inbox, outbox, provider_jobs, cancelled_orders, webhook_events CASCADE;'
      );
      confirmedStatus = callbackStatus;
      confirmedExternalId = ORDER_ID;
      confirmedAmount = 50000;
      confirmedInvoiceId = undefined;
      await seedPayment(paymentStatus);

      const app = buildApp();
      const invoiceId = `invoice-${paymentStatus}-${callbackStatus}`;
      const response = await postXendit(app, {
        id: invoiceId,
        external_id: ORDER_ID,
        status: callbackStatus,
        amount: 50000,
      });
      assert.equal(response.status, 200, `${paymentStatus} x ${callbackStatus}`);

      let expectedStatus = paymentStatus;
      let expectedEvent: string | null = null;
      let expectedReconciliation = false;
      if (activeStatuses.has(paymentStatus)) {
        if (callbackStatus === 'PAID' || callbackStatus === 'SETTLED') {
          expectedStatus = 'SUCCEEDED';
          expectedEvent = 'payment.succeeded';
        } else if (callbackStatus === 'EXPIRED') {
          expectedStatus = 'EXPIRED';
          expectedEvent = 'payment.expired';
        } else if (callbackStatus === 'FAILED') {
          expectedStatus = 'FAILED';
          expectedEvent = 'payment.failed';
        }
      } else if (latePaymentStatuses.has(paymentStatus) && ['PAID', 'SETTLED'].includes(callbackStatus)) {
        expectedReconciliation = true;
      }

      const state = (await pglite.query(
        'SELECT status, requires_reconciliation FROM payment WHERE order_id = $1',
        [ORDER_ID]
      )).rows[0] as { status: string; requires_reconciliation: boolean };
      assert.equal(state.status, expectedStatus, `${paymentStatus} x ${callbackStatus} status`);
      assert.equal(state.requires_reconciliation, expectedReconciliation, `${paymentStatus} x ${callbackStatus} reconciliation`);
      const outbox = (await pglite.query('SELECT event_type FROM outbox')).rows as Array<{ event_type: string }>;
      assert.deepEqual(outbox.map(row => row.event_type), expectedEvent ? [expectedEvent] : []);
    }
  }
});

test('Payment HTTP access logs carry the response request ID without logging query values', async () => {
  const entries: Array<{ requestId: string; path: string }> = [];
  const app = createPaymentApp({ log: entry => entries.push(entry) });
  const requestId = '77777777-7777-4777-8777-777777777777';
  const response = await app.request(
    '/health?token=must-not-be-logged',
    { headers: { 'X-Correlation-ID': requestId } },
    testEnv
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('X-Correlation-ID'), requestId);
  assert.equal(entries[0].requestId, requestId);
  assert.equal(entries[0].path, '/health');
  assert.equal(JSON.stringify(entries).includes('must-not-be-logged'), false);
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
