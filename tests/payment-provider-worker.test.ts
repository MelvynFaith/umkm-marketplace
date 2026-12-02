import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { Ajv2020 } from 'ajv/dist/2020.js';
import ajvFormats from 'ajv-formats';
import { handleOrderCreated, handleOrderCancelled } from '../services/payment/src/consumers/order-events.js';
import { MockXenditClient } from '../services/payment/src/lib/xendit-client.js';
import { runProviderWorker } from '../services/payment/src/jobs/provider-worker.js';
import { buildPaymentEvent } from '../services/payment/src/lib/outbox.js';

const addFormats = (ajvFormats as any).default ?? ajvFormats;

let pglite: PGlite;
let validatePaymentFailed: (data: unknown) => boolean;

const readFixture = async (file: string) => {
  const content = await readFile(
    new URL(`../packages/events/examples/${file}`, import.meta.url),
    'utf8'
  );
  const event = JSON.parse(content);
  if (file === 'order.created.json') {
    event.data.expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  }
  return event;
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

  // Setup Ajv schema validator
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  addFormats(ajv);

  const schemasRoot = new URL('../packages/events/schemas/', import.meta.url);
  const defsSchema = JSON.parse(await readFile(new URL('definitions.schema.json', schemasRoot), 'utf8'));
  const envSchema = JSON.parse(await readFile(new URL('envelope.schema.json', schemasRoot), 'utf8'));
  const failedSchema = JSON.parse(await readFile(new URL('payment.failed.schema.json', schemasRoot), 'utf8'));

  ajv.addSchema(defsSchema, 'definitions.schema.json');
  ajv.addSchema(envSchema, 'envelope.schema.json');
  ajv.addSchema(failedSchema, 'payment.failed.schema.json');

  const compiled = ajv.getSchema('payment.failed.schema.json');
  if (!compiled) throw new Error('Failed to compile payment.failed.schema.json');
  validatePaymentFailed = (data: unknown) => Boolean(compiled(data));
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

test('runProviderWorker marks payment READY on Xendit success', async () => {
  const createEvent = await readFixture('order.created.json');
  await handleOrderCreated(pglite, createEvent);

  const mock = new MockXenditClient('success');
  const stats = await runProviderWorker(pglite, mock);

  assert.equal(stats.processed, 1);
  assert.equal(stats.succeeded, 1);
  assert.equal(stats.failedPermanently, 0);
  assert.equal(stats.retried, 0);

  const paymentRes = await pglite.query('SELECT status, payment_url, provider_ref FROM payment WHERE order_id = $1', [createEvent.data.orderId]);
  const payment = paymentRes.rows[0] as any;
  assert.equal(payment.status, 'READY');
  assert.match(payment.payment_url, /^https:\/\/mock\.xendit\.co/);
  assert.match(payment.provider_ref, /^mock-inv-/);

  const jobsRes = await pglite.query('SELECT status FROM provider_jobs');
  assert.equal((jobsRes.rows[0] as any).status, 'COMPLETED');
});

test('runProviderWorker schedules retry on transient error', async () => {
  const createEvent = await readFixture('order.created.json');
  await handleOrderCreated(pglite, createEvent);

  const mock = new MockXenditClient('transient-error');
  const stats = await runProviderWorker(pglite, mock);

  assert.equal(stats.processed, 1);
  assert.equal(stats.retried, 1);
  assert.equal(stats.succeeded, 0);

  const paymentRes = await pglite.query('SELECT status FROM payment WHERE order_id = $1', [createEvent.data.orderId]);
  assert.equal((paymentRes.rows[0] as any).status, 'PENDING');

  const jobsRes = await pglite.query('SELECT status, attempts, next_retry_at FROM provider_jobs');
  const job = jobsRes.rows[0] as any;
  assert.equal(job.status, 'PENDING');
  assert.equal(Number(job.attempts), 1);
  assert.ok(new Date(job.next_retry_at).getTime() > Date.now() - 1000);
});

test('runProviderWorker expires a stale payment without calling the provider', async () => {
  const event = await readFixture('order.created.json');
  await handleOrderCreated(pglite, event);
  await pglite.query(
    "UPDATE payment SET expires_at = NOW() - INTERVAL '1 second' WHERE order_id = $1",
    [event.data.orderId]
  );

  const mock = new MockXenditClient('success');
  const stats = await runProviderWorker(pglite, mock);
  assert.equal(mock.calls.length, 0);
  assert.equal(stats.expired, 1);
  assert.equal(((await pglite.query('SELECT status FROM payment WHERE order_id = $1', [event.data.orderId])).rows[0] as { status: string }).status, 'EXPIRED');
  assert.equal(((await pglite.query('SELECT event_type FROM outbox')).rows[0] as { event_type: string }).event_type, 'payment.expired');
});

test('TC-14-01: runProviderWorker sweeps overdue READY payment when Xendit confirms EXPIRED', async () => {
  const event = await readFixture('order.created.json');
  await handleOrderCreated(pglite, event);
  const mock = new MockXenditClient('success', 'EXPIRED');
  await runProviderWorker(pglite, mock);
  await pglite.query(
    "UPDATE payment SET expires_at = NOW() - INTERVAL '1 minute' WHERE order_id = $1",
    [event.data.orderId]
  );

  const stats = await runProviderWorker(pglite, mock);
  assert.equal(stats.expired, 1);
  assert.equal(mock.statusCalls.length, 1);
  const row = (await pglite.query('SELECT status, payment_url FROM payment WHERE order_id = $1', [event.data.orderId])).rows[0] as { status: string; payment_url: string | null };
  assert.equal(row.status, 'EXPIRED');
  assert.equal(row.payment_url, null);
  const outboxRows = (await pglite.query("SELECT event_type FROM outbox WHERE event_type = 'payment.expired'")).rows;
  assert.equal(outboxRows.length, 1);
});

test('runProviderWorker marks payment FAILED + writes payment.failed outbox on permanent error', async () => {
  const createEvent = await readFixture('order.created.json');
  await handleOrderCreated(pglite, createEvent);

  const mock = new MockXenditClient('permanent-error');
  const stats = await runProviderWorker(pglite, mock);

  assert.equal(stats.processed, 1);
  assert.equal(stats.failedPermanently, 1);

  const paymentRes = await pglite.query('SELECT status FROM payment WHERE order_id = $1', [createEvent.data.orderId]);
  assert.equal((paymentRes.rows[0] as any).status, 'FAILED');

  const jobsRes = await pglite.query('SELECT status FROM provider_jobs');
  assert.equal((jobsRes.rows[0] as any).status, 'FAILED');

  const outboxRes = await pglite.query('SELECT event_type, payload FROM outbox');
  assert.equal(outboxRes.rows.length, 1);
  const outboxRow = outboxRes.rows[0] as any;
  assert.equal(outboxRow.event_type, 'payment.failed');

  const payload = typeof outboxRow.payload === 'string' ? JSON.parse(outboxRow.payload) : outboxRow.payload;
  assert.ok(validatePaymentFailed(payload), 'Outbox payload must match payment.failed schema');
  assert.equal(payload.data.reason, 'FAILED');
  assert.equal(payload.data.orderId, createEvent.data.orderId);
});

test('runProviderWorker skips job when payment already CANCELLED', async () => {
  const createEvent = await readFixture('order.created.json');
  await handleOrderCreated(pglite, createEvent);

  const cancelEvent = await readFixture('order.cancelled.json');
  cancelEvent.eventId = '99999999-9999-4999-8999-999999999999';
  cancelEvent.aggregateId = createEvent.data.orderId;
  cancelEvent.data.orderId = createEvent.data.orderId;
  await handleOrderCancelled(pglite, cancelEvent);

  // Simulate race condition where job is manually reset to PENDING
  await pglite.query("UPDATE provider_jobs SET status = 'PENDING', next_retry_at = NOW()");

  const mock = new MockXenditClient('success');
  const stats = await runProviderWorker(pglite, mock);

  // MockXenditClient must NOT be called because payment is CANCELLED
  assert.equal(mock.calls.length, 0, 'XenditClient must not be called for non-PENDING payment');
  assert.equal(stats.failedPermanently, 1);

  const jobsRes = await pglite.query('SELECT status, last_error FROM provider_jobs');
  const job = jobsRes.rows[0] as any;
  assert.equal(job.status, 'FAILED');
  assert.equal(job.last_error, 'PAYMENT_NOT_PENDING');
});

test('runProviderWorker is idempotent — second run skips COMPLETED jobs', async () => {
  const createEvent = await readFixture('order.created.json');
  await handleOrderCreated(pglite, createEvent);

  const mock = new MockXenditClient('success');
  const stats1 = await runProviderWorker(pglite, mock);
  assert.equal(stats1.processed, 1);
  assert.equal(stats1.succeeded, 1);
  assert.equal(mock.calls.length, 1);

  // Second run: COMPLETED jobs must be ignored
  const stats2 = await runProviderWorker(pglite, mock);
  assert.equal(stats2.processed, 0);
  assert.equal(mock.calls.length, 1);
});

test('runProviderWorker retries until attempts >= 5 then FAILED', async () => {
  const createEvent = await readFixture('order.created.json');
  await handleOrderCreated(pglite, createEvent);

  const mock = new MockXenditClient('transient-error');

  // Loop 5x with transient errors, resetting next_retry_at to NOW() on each cycle
  for (let i = 0; i < 5; i++) {
    await pglite.query("UPDATE provider_jobs SET next_retry_at = NOW()");
    await runProviderWorker(pglite, mock);
  }

  const jobsRes = await pglite.query('SELECT status, attempts FROM provider_jobs');
  const job = jobsRes.rows[0] as any;
  assert.equal(job.status, 'FAILED');
  assert.equal(Number(job.attempts), 5);

  const paymentRes = await pglite.query('SELECT status FROM payment WHERE order_id = $1', [createEvent.data.orderId]);
  assert.equal((paymentRes.rows[0] as any).status, 'FAILED');

  const outboxRes = await pglite.query("SELECT count(*) as count FROM outbox WHERE event_type = 'payment.failed'");
  assert.equal(Number((outboxRes.rows[0] as any).count), 1);
});

test('buildPaymentEvent produces envelope matching schema', () => {
  const mockPayment = {
    id: '11111111-1111-4111-8111-111111111111',
    order_id: '22222222-2222-4222-8222-222222222222',
    amount: 50000,
    currency: 'IDR',
  };

  const event = buildPaymentEvent(mockPayment, 'payment.failed', 'FAILED');

  assert.equal(event.type, 'payment.failed');
  assert.equal(event.aggregateId, mockPayment.id);
  assert.equal(event.payload.producer, 'payment-service');
  assert.equal(event.payload.version, 1);

  assert.ok(
    validatePaymentFailed(event.payload),
    'Event generated by buildPaymentEvent must match payment.failed schema'
  );
});
