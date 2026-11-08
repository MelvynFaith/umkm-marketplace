import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { Hono } from 'hono';
import { registerWebhooksRoute } from '../services/payment/src/routes/webhooks.js';
import {
  computeSignature,
  verifySignature,
} from '../services/payment/src/lib/midtrans-signature.js';
import {
  confirmStatus,
  type ConfirmStatusResult,
  type MidtransStatusSnapshot,
} from '../services/payment/src/lib/midtrans-status.js';
import type { Env } from '../services/payment/src/lib/db.js';

let pglite: PGlite;

const SERVER_KEY = 'SB-Mid-server-TESTKEY';
const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const TRANSACTION_ID = 'midtrans-txn-0001';

// SHA512(order_id + status_code + gross_amount + serverKey) for the fixture below.
const EXPECTED_SIGNATURE =
  'd07fdc82cebac78e9cee40885083d3ab58019de3ebccc8c42e73ce48768cd319' +
  '002d99b14d7c1ff6ec06df6c9d3f88af469966a72e3ad6c5d9d063d207723325';

const testEnv = {
  MIDTRANS_SERVER_KEY: SERVER_KEY,
  APP_ENV: 'test',
  JWT_PUBLIC_JWK: '',
  JWT_ISSUER: '',
  JWT_AUDIENCE: '',
} as Env;

before(async () => {
  pglite = new PGlite();
  const ddl = await readFile(
    new URL('../services/payment/migrations/001_payment_tables.sql', import.meta.url),
    'utf8'
  );
  await pglite.exec(ddl);
});

after(async () => {
  if (pglite) {
    await pglite.close();
  }
});

beforeEach(async () => {
  await pglite.exec(
    'TRUNCATE payment, inbox, outbox, provider_jobs, cancelled_orders, webhook_events CASCADE;'
  );
});

async function seedPayment(status = 'PENDING', orderId = ORDER_ID): Promise<void> {
  await pglite.query(
    `INSERT INTO payment (order_id, buyer_id, shop_id, amount, currency, status, expires_at)
     VALUES ($1, 'buyer-1', 'shop-1', 25000, 'IDR', $2, NOW() + INTERVAL '1 hour')`,
    [orderId, status]
  );
}

async function notification(
  overrides: Record<string, string> = {}
): Promise<Record<string, string>> {
  const fields = {
    order_id: ORDER_ID,
    status_code: '200',
    gross_amount: '25000.00',
    transaction_id: TRANSACTION_ID,
    transaction_status: 'settlement',
    fraud_status: 'accept',
    ...overrides,
  };

  const signature_key =
    overrides.signature_key ??
    (await computeSignature({
      orderId: fields.order_id,
      statusCode: fields.status_code,
      grossAmount: fields.gross_amount,
      serverKey: SERVER_KEY,
    }));

  return { ...fields, signature_key };
}

function snapshot(transactionStatus: string): MidtransStatusSnapshot {
  return {
    orderId: ORDER_ID,
    transactionId: TRANSACTION_ID,
    transactionStatus,
    statusCode: '200',
    grossAmount: '25000.00',
    fraudStatus: 'accept',
  };
}

function confirmerFor(
  transactionStatus: string,
  onCall?: (orderId: string, serverKey: string, isProduction: boolean) => void
): (orderId: string, serverKey: string, isProduction: boolean) => Promise<ConfirmStatusResult> {
  return async (orderId, serverKey, isProduction) => {
    onCall?.(orderId, serverKey, isProduction);
    return { ok: true, snapshot: snapshot(transactionStatus) };
  };
}

function buildApp(
  statusConfirmer: (
    orderId: string,
    serverKey: string,
    isProduction: boolean
  ) => Promise<ConfirmStatusResult> = confirmerFor('settlement')
): Hono<{ Bindings: Env }> {
  const app = new Hono<{ Bindings: Env }>();
  registerWebhooksRoute(app, () => ({ database: pglite }), { statusConfirmer });
  return app;
}

async function post(
  app: Hono<{ Bindings: Env }>,
  body: unknown,
  env: Env = testEnv
): Promise<Response> {
  return app.request(
    '/webhooks/midtrans',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    },
    env
  );
}

async function readPayment(): Promise<{ status: string; requires_reconciliation: boolean }> {
  const result = await pglite.query(
    'SELECT status, requires_reconciliation FROM payment WHERE order_id = $1',
    [ORDER_ID]
  );
  return result.rows[0] as { status: string; requires_reconciliation: boolean };
}

async function readOutbox(): Promise<Array<{ event_type: string; payload: any }>> {
  const result = await pglite.query('SELECT event_type, payload FROM outbox ORDER BY created_at');
  return result.rows as Array<{ event_type: string; payload: any }>;
}

async function countWebhookEvents(): Promise<number> {
  const result = await pglite.query('SELECT count(*) as count FROM webhook_events');
  return Number((result.rows[0] as { count: string | number }).count);
}

test('computeSignature matches Midtrans SHA-512 formula; verifySignature is constant-time safe', async () => {
  const input = {
    orderId: ORDER_ID,
    statusCode: '200',
    grossAmount: '25000.00',
    serverKey: SERVER_KEY,
  };

  assert.equal(await computeSignature(input), EXPECTED_SIGNATURE);
  assert.equal(await verifySignature(input, EXPECTED_SIGNATURE), true);
  assert.equal(await verifySignature(input, EXPECTED_SIGNATURE.toUpperCase()), true);
  assert.equal(await verifySignature({ ...input, grossAmount: '999.00' }, EXPECTED_SIGNATURE), false);
  assert.equal(await verifySignature(input, ''), false);
  assert.equal(await verifySignature(input, EXPECTED_SIGNATURE.slice(0, 64)), false);
});

test('settlement on PENDING payment -> 200, SUCCEEDED, outbox payment.succeeded', async () => {
  await seedPayment('PENDING');
  const app = buildApp(confirmerFor('settlement'));

  const res = await post(app, await notification({ transaction_status: 'settlement' }));

  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  assert.equal(body.status, 'OK');
  assert.equal(body.paymentStatus, 'SUCCEEDED');

  const payment = await readPayment();
  assert.equal(payment.status, 'SUCCEEDED');

  const events = await readOutbox();
  assert.equal(events.length, 1);
  assert.equal(events[0].event_type, 'payment.succeeded');
  assert.equal(events[0].payload.data.orderId, ORDER_ID);
  assert.equal(events[0].payload.data.amount, 25000);

  assert.equal(await countWebhookEvents(), 1);
});

test('invalid signature -> 401 and no side effects', async () => {
  await seedPayment('PENDING');
  const app = buildApp(confirmerFor('settlement'));

  const res = await post(
    app,
    await notification({ signature_key: 'a'.repeat(128), transaction_status: 'settlement' })
  );

  assert.equal(res.status, 401);
  const body = (await res.json()) as any;
  assert.equal(body.error.code, 'INVALID_SIGNATURE');
  assert.equal((await readPayment()).status, 'PENDING');
  assert.equal((await readOutbox()).length, 0);
  assert.equal(await countWebhookEvents(), 0);
});

test('duplicate webhook (same transaction_id + status) is idempotent', async () => {
  await seedPayment('PENDING');
  const app = buildApp(confirmerFor('settlement'));
  const payload = await notification({ transaction_status: 'settlement' });

  const first = await post(app, payload);
  const second = await post(app, payload);

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(((await second.json()) as any).duplicate, true);
  assert.equal(await countWebhookEvents(), 1);
  assert.equal((await readOutbox()).length, 1);
  assert.equal((await readPayment()).status, 'SUCCEEDED');
});

test('deny on PENDING payment -> 200, FAILED, outbox payment.failed reason DENIED', async () => {
  await seedPayment('PENDING');
  const app = buildApp(confirmerFor('deny'));

  const res = await post(app, await notification({ transaction_status: 'deny' }));

  assert.equal(res.status, 200);
  assert.equal(((await res.json()) as any).paymentStatus, 'FAILED');
  assert.equal((await readPayment()).status, 'FAILED');

  const events = await readOutbox();
  assert.equal(events.length, 1);
  assert.equal(events[0].event_type, 'payment.failed');
  assert.equal(events[0].payload.data.reason, 'DENIED');
});

test('cancel on PENDING payment -> 200, FAILED, outbox payment.failed reason CANCELLED', async () => {
  await seedPayment('PENDING');
  const app = buildApp(confirmerFor('cancel'));

  const res = await post(app, await notification({ transaction_status: 'cancel' }));

  assert.equal(res.status, 200);
  assert.equal((await readPayment()).status, 'FAILED');

  const events = await readOutbox();
  assert.equal(events.length, 1);
  assert.equal(events[0].event_type, 'payment.failed');
  assert.equal(events[0].payload.data.reason, 'CANCELLED');
});

test('expire on READY payment -> 200, EXPIRED, outbox payment.expired', async () => {
  await seedPayment('READY');
  const app = buildApp(confirmerFor('expire'));

  const res = await post(app, await notification({ transaction_status: 'expire' }));

  assert.equal(res.status, 200);
  assert.equal((await readPayment()).status, 'EXPIRED');

  const events = await readOutbox();
  assert.equal(events.length, 1);
  assert.equal(events[0].event_type, 'payment.expired');
});

test('settlement after CANCELLED -> requires_reconciliation, status stays CANCELLED, no outbox', async () => {
  await seedPayment('CANCELLED');
  const app = buildApp(confirmerFor('settlement'));

  const res = await post(app, await notification({ transaction_status: 'settlement' }));

  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  assert.equal(body.requiresReconciliation, true);
  assert.equal(body.paymentStatus, 'CANCELLED');

  const payment = await readPayment();
  assert.equal(payment.status, 'CANCELLED');
  assert.equal(payment.requires_reconciliation, true);
  assert.equal((await readOutbox()).length, 0);
});

test('pending notification is a no-op for PENDING payment but records the webhook', async () => {
  await seedPayment('PENDING');
  const app = buildApp(confirmerFor('pending'));

  const res = await post(app, await notification({ transaction_status: 'pending' }));

  assert.equal(res.status, 200);
  assert.equal(((await res.json()) as any).paymentStatus, 'PENDING');
  assert.equal((await readPayment()).status, 'PENDING');
  assert.equal((await readOutbox()).length, 0);
  assert.equal(await countWebhookEvents(), 1);
});

test('payment not found -> 503 and webhook event is rolled back', async () => {
  const app = buildApp(confirmerFor('settlement'));

  const res = await post(app, await notification({ transaction_status: 'settlement' }));

  assert.equal(res.status, 503);
  const body = (await res.json()) as any;
  assert.equal(body.error.code, 'PAYMENT_NOT_FOUND');
  assert.equal(await countWebhookEvents(), 0, 'dedupe row must roll back so retry can succeed');
  assert.equal((await readOutbox()).length, 0);
});

test('notification body status mismatch -> Status API status wins', async () => {
  await seedPayment('PENDING');
  // Body claims "pending"; the Status API says settlement.
  const app = buildApp(confirmerFor('settlement'));

  const res = await post(app, await notification({ transaction_status: 'pending' }));

  assert.equal(res.status, 200);
  assert.equal((await readPayment()).status, 'SUCCEEDED');

  const events = await readOutbox();
  assert.equal(events.length, 1);
  assert.equal(events[0].event_type, 'payment.succeeded');

  const hook = await pglite.query('SELECT event_id, transaction_status FROM webhook_events');
  const row = hook.rows[0] as { event_id: string; transaction_status: string };
  assert.equal(row.transaction_status, 'settlement');
  assert.equal(row.event_id, `${TRANSACTION_ID}:settlement`);
});

test('transient Status API failure -> 503 and no state change', async () => {
  await seedPayment('PENDING');
  const app = buildApp(async () => ({
    ok: false,
    transient: true,
    error: 'MIDTRANS_STATUS_TIMEOUT',
  }));

  const res = await post(app, await notification({ transaction_status: 'settlement' }));

  assert.equal(res.status, 503);
  assert.equal(((await res.json()) as any).error.code, 'STATUS_CHECK_FAILED');
  assert.equal((await readPayment()).status, 'PENDING');
  assert.equal((await readOutbox()).length, 0);
  assert.equal(await countWebhookEvents(), 0);
});

test('missing required field -> 400 INVALID_PAYLOAD', async () => {
  await seedPayment('PENDING');
  const app = buildApp();

  const payload = await notification();
  delete payload.gross_amount;

  const res = await post(app, payload);

  assert.equal(res.status, 400);
  const body = (await res.json()) as any;
  assert.equal(body.error.code, 'INVALID_PAYLOAD');
  assert.match(body.error.message, /gross_amount/);
  assert.equal(body.error.correlationId.length > 0, true);
});

test('malformed JSON body -> 400 INVALID_JSON', async () => {
  const app = buildApp();

  const res = await post(app, '{not-json');

  assert.equal(res.status, 400);
  assert.equal(((await res.json()) as any).error.code, 'INVALID_JSON');
});

test('missing Midtrans server key -> 503 MIDTRANS_NOT_CONFIGURED', async () => {
  await seedPayment('PENDING');
  const app = buildApp();

  const res = await post(app, await notification(), {
    ...testEnv,
    MIDTRANS_SERVER_KEY: undefined,
  } as Env);

  assert.equal(res.status, 503);
  assert.equal(((await res.json()) as any).error.code, 'MIDTRANS_NOT_CONFIGURED');
});

test('status confirmer receives order id, server key and production flag', async () => {
  await seedPayment('PENDING');
  const calls: Array<{ orderId: string; serverKey: string; isProduction: boolean }> = [];
  const app = buildApp(
    confirmerFor('settlement', (orderId, serverKey, isProduction) => {
      calls.push({ orderId, serverKey, isProduction });
    })
  );

  await post(app, await notification(), { ...testEnv, MIDTRANS_IS_PRODUCTION: 'true' } as Env);

  assert.deepEqual(calls, [{ orderId: ORDER_ID, serverKey: SERVER_KEY, isProduction: true }]);
});

test('confirmStatus calls sandbox Status API with Basic auth built from server key', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = (async (input: any, init: any) => {
    calls.push({ url: String(input), init: init as RequestInit });
    return new Response(
      JSON.stringify({
        order_id: ORDER_ID,
        transaction_id: TRANSACTION_ID,
        transaction_status: 'settlement',
        status_code: '200',
        gross_amount: '25000.00',
        fraud_status: 'accept',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as unknown as typeof fetch;

  const result = await confirmStatus(ORDER_ID, SERVER_KEY, { fetchImpl });

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://api.sandbox.midtrans.com/v2/${ORDER_ID}/status`);
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(
    (calls[0].init.headers as Record<string, string>).Authorization,
    'Basic U0ItTWlkLXNlcnZlci1URVNUS0VZOg=='
  );
  if (result.ok) {
    assert.equal(result.snapshot.transactionStatus, 'settlement');
    assert.equal(result.snapshot.transactionId, TRANSACTION_ID);
  }
});

test('confirmStatus marks network errors and 5xx as transient, 4xx as permanent', async () => {
  const networkFailure = (async () => {
    throw new Error('socket hang up');
  }) as unknown as typeof fetch;
  const networkResult = await confirmStatus(ORDER_ID, SERVER_KEY, { fetchImpl: networkFailure });
  assert.equal(networkResult.ok, false);
  if (!networkResult.ok) assert.equal(networkResult.transient, true);

  const serverError = (async () =>
    new Response('upstream down', { status: 502 })) as unknown as typeof fetch;
  const serverResult = await confirmStatus(ORDER_ID, SERVER_KEY, { fetchImpl: serverError });
  assert.equal(serverResult.ok, false);
  if (!serverResult.ok) assert.equal(serverResult.transient, true);

  const clientError = (async () =>
    new Response('{"status_code":"404"}', { status: 404 })) as unknown as typeof fetch;
  const clientResult = await confirmStatus(ORDER_ID, SERVER_KEY, { fetchImpl: clientError });
  assert.equal(clientResult.ok, false);
  if (!clientResult.ok) {
    assert.equal(clientResult.transient, false);
    assert.equal(clientResult.statusCode, 404);
  }
});