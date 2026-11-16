import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import {
  handleOrderCreated,
  handleOrderCancelled,
} from '../services/payment/src/consumers/order-events.js';
import { validateEnvelope } from '../services/payment/src/lib/event-validator.js';

let pglite: PGlite;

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

test('handleOrderCreated: inserts payment row + provider job + inbox entry', async () => {
  const event = await readFixture('order.created.json');
  await handleOrderCreated(pglite, event);

  const paymentRes = await pglite.query('SELECT count(*) as count FROM payment');
  assert.equal(Number((paymentRes.rows[0] as any).count), 1);

  const jobsRes = await pglite.query(
    "SELECT count(*) as count FROM provider_jobs WHERE job_type = 'CREATE_SNAP'"
  );
  assert.equal(Number((jobsRes.rows[0] as any).count), 1);

  const inboxRes = await pglite.query('SELECT count(*) as count FROM inbox');
  assert.equal(Number((inboxRes.rows[0] as any).count), 1);
});

test('handleOrderCreated marks stale queued orders EXPIRED without scheduling an invoice', async () => {
  const event = await readFixture('order.created.json');
  event.data.expiresAt = new Date(Date.now() - 60 * 1000).toISOString();
  await handleOrderCreated(pglite, event);

  const payment = (await pglite.query(
    'SELECT status FROM payment WHERE order_id = $1',
    [event.data.orderId]
  )).rows[0] as { status: string };
  assert.equal(payment.status, 'EXPIRED');
  assert.equal(Number(((await pglite.query('SELECT count(*) AS count FROM provider_jobs')).rows[0] as { count: number | string }).count), 0);
  assert.equal(((await pglite.query('SELECT event_type FROM outbox')).rows[0] as { event_type: string }).event_type, 'payment.expired');
});

test('handleOrderCreated is idempotent on redelivery (NFR-REL-03)', async () => {
  const event = await readFixture('order.created.json');
  await handleOrderCreated(pglite, event);
  await handleOrderCreated(pglite, event); // Redelivery call with identical eventId

  const paymentRes = await pglite.query('SELECT count(*) as count FROM payment');
  assert.equal(Number((paymentRes.rows[0] as any).count), 1);

  const jobsRes = await pglite.query('SELECT count(*) as count FROM provider_jobs');
  assert.equal(Number((jobsRes.rows[0] as any).count), 1);

  const inboxRes = await pglite.query('SELECT count(*) as count FROM inbox');
  assert.equal(Number((inboxRes.rows[0] as any).count), 1);
});

test('handleOrderCancelled creates tombstone when payment not yet exists', async () => {
  const event = await readFixture('order.cancelled.json');
  await handleOrderCancelled(pglite, event);

  const paymentRes = await pglite.query('SELECT count(*) as count FROM payment');
  assert.equal(Number((paymentRes.rows[0] as any).count), 0);

  const tombstoneRes = await pglite.query('SELECT count(*) as count FROM cancelled_orders');
  assert.equal(Number((tombstoneRes.rows[0] as any).count), 1);

  const inboxRes = await pglite.query('SELECT count(*) as count FROM inbox');
  assert.equal(Number((inboxRes.rows[0] as any).count), 1);
});

test('handleOrderCreated skips when tombstone exists (ADR-0006)', async () => {
  const orderId = '11111111-1111-4111-8111-111111111111';
  // Insert tombstone first
  await pglite.query(
    'INSERT INTO cancelled_orders (order_id, reason) VALUES ($1, $2)',
    [orderId, 'BUYER_CANCELLED']
  );

  const event = await readFixture('order.created.json');
  event.eventId = '22222222-2222-4222-8222-222222222222';
  event.aggregateId = orderId;
  event.data.orderId = orderId;

  await handleOrderCreated(pglite, event);

  const paymentRes = await pglite.query('SELECT count(*) as count FROM payment');
  assert.equal(
    Number((paymentRes.rows[0] as any).count),
    0,
    'payment must not be created when tombstone exists'
  );

  const inboxRes = await pglite.query('SELECT count(*) as count FROM inbox');
  assert.equal(Number((inboxRes.rows[0] as any).count), 1, 'inbox must mark event processed');
});

test('handleOrderCancelled updates PENDING payment to CANCELLED', async () => {
  const createEvent = await readFixture('order.created.json');
  await handleOrderCreated(pglite, createEvent);

  const cancelEvent = await readFixture('order.cancelled.json');
  cancelEvent.eventId = '33333333-3333-4333-8333-333333333333';
  cancelEvent.aggregateId = createEvent.data.orderId;
  cancelEvent.data.orderId = createEvent.data.orderId;

  await handleOrderCancelled(pglite, cancelEvent);

  const paymentRes = await pglite.query(
    'SELECT status FROM payment WHERE order_id = $1',
    [createEvent.data.orderId]
  );
  assert.equal((paymentRes.rows[0] as any).status, 'CANCELLED');
});

test('handleOrderCancelled expires a READY Xendit invoice through a durable provider job', async () => {
  const createEvent = await readFixture('order.created.json');
  await handleOrderCreated(pglite, createEvent);
  await pglite.query(
    "UPDATE payment SET status = 'READY', provider_ref = 'invoice-to-expire' WHERE order_id = $1",
    [createEvent.data.orderId]
  );

  const cancelEvent = await readFixture('order.cancelled.json');
  cancelEvent.eventId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  cancelEvent.aggregateId = createEvent.data.orderId;
  cancelEvent.data.orderId = createEvent.data.orderId;
  await handleOrderCancelled(pglite, cancelEvent);

  const job = (await pglite.query(
    "SELECT job_type, payload, status FROM provider_jobs WHERE job_type = 'EXPIRE_INVOICE'"
  )).rows[0] as { job_type: string; payload: { invoiceId: string }; status: string };
  assert.equal(job.job_type, 'EXPIRE_INVOICE');
  assert.equal(job.payload.invoiceId, 'invoice-to-expire');
  assert.equal(job.status, 'PENDING');
});

test('handleOrderCancelled flags requires_reconciliation on SUCCEEDED payment', async () => {
  const createEvent = await readFixture('order.created.json');
  await handleOrderCreated(pglite, createEvent);

  // Mark payment as SUCCEEDED
  await pglite.query(
    "UPDATE payment SET status = 'SUCCEEDED' WHERE order_id = $1",
    [createEvent.data.orderId]
  );

  const cancelEvent = await readFixture('order.cancelled.json');
  cancelEvent.eventId = '44444444-4444-4444-8444-444444444444';
  cancelEvent.aggregateId = createEvent.data.orderId;
  cancelEvent.data.orderId = createEvent.data.orderId;

  await handleOrderCancelled(pglite, cancelEvent);

  const paymentRes = await pglite.query(
    'SELECT status, requires_reconciliation FROM payment WHERE order_id = $1',
    [createEvent.data.orderId]
  );
  assert.equal((paymentRes.rows[0] as any).status, 'SUCCEEDED');
  assert.equal((paymentRes.rows[0] as any).requires_reconciliation, true);
});

test('handleOrderCancelled is idempotent', async () => {
  const cancelEvent = await readFixture('order.cancelled.json');
  await handleOrderCancelled(pglite, cancelEvent);
  await handleOrderCancelled(pglite, cancelEvent); // Second call with same eventId

  const tombstoneRes = await pglite.query('SELECT count(*) as count FROM cancelled_orders');
  assert.equal(Number((tombstoneRes.rows[0] as any).count), 1);

  const inboxRes = await pglite.query('SELECT count(*) as count FROM inbox');
  assert.equal(Number((inboxRes.rows[0] as any).count), 1);
});

test('validateEnvelope rejects missing eventId, invalid uuid, wrong producer', () => {
  // 1. Missing eventId
  const missingEventId = {
    type: 'order.created',
    version: 1,
    occurredAt: '2026-10-30T10:00:00Z',
    correlationId: '11111111-1111-4111-8111-111111111111',
    producer: 'order-service',
    aggregateId: '22222222-2222-4222-8222-222222222222',
    aggregateVersion: 1,
    data: {},
  };
  const res1 = validateEnvelope(missingEventId);
  assert.equal(res1.ok, false);
  assert.match(res1.error, /eventId/i);

  // 2. Invalid UUID in correlationId
  const invalidUuid = {
    ...missingEventId,
    eventId: '33333333-3333-4333-8333-333333333333',
    correlationId: 'not-a-uuid',
  };
  const res2 = validateEnvelope(invalidUuid);
  assert.equal(res2.ok, false);
  assert.match(res2.error, /correlationId/i);

  // 3. Wrong producer
  const wrongProducer = {
    ...missingEventId,
    eventId: '33333333-3333-4333-8333-333333333333',
    producer: 'unknown-service',
  };
  const res3 = validateEnvelope(wrongProducer);
  assert.equal(res3.ok, false);
  assert.match(res3.error, /producer/i);
});

test('handleOrderCreated skips provider_job insert when payment already exists', async () => {
  const event1 = await readFixture('order.created.json');
  await handleOrderCreated(pglite, event1);

  // Event 2: same orderId, but different eventId
  const event2 = structuredClone(event1);
  event2.eventId = '99999999-9999-4999-8999-999999999999';

  await handleOrderCreated(pglite, event2);

  const paymentRes = await pglite.query('SELECT count(*) as count FROM payment');
  assert.equal(Number((paymentRes.rows[0] as any).count), 1);

  const jobsRes = await pglite.query(
    'SELECT count(*) as count FROM provider_jobs WHERE payment_id = (SELECT id FROM payment WHERE order_id = $1)',
    [event1.data.orderId]
  );
  assert.equal(Number((jobsRes.rows[0] as any).count), 1);

  const inboxRes = await pglite.query('SELECT count(*) as count FROM inbox');
  assert.equal(Number((inboxRes.rows[0] as any).count), 2);
});

test('handleOrderCancelled marks pending provider_jobs as FAILED', async () => {
  const createEvent = await readFixture('order.created.json');
  await handleOrderCreated(pglite, createEvent);

  const cancelEvent = await readFixture('order.cancelled.json');
  cancelEvent.eventId = '88888888-8888-4888-8888-888888888888';
  cancelEvent.aggregateId = createEvent.data.orderId;
  cancelEvent.data.orderId = createEvent.data.orderId;

  await handleOrderCancelled(pglite, cancelEvent);

  const paymentRes = await pglite.query(
    'SELECT status FROM payment WHERE order_id = $1',
    [createEvent.data.orderId]
  );
  assert.equal((paymentRes.rows[0] as any).status, 'CANCELLED');

  const jobsRes = await pglite.query(
    'SELECT status, last_error FROM provider_jobs WHERE payment_id = (SELECT id FROM payment WHERE order_id = $1)',
    [createEvent.data.orderId]
  );
  assert.equal((jobsRes.rows[0] as any).status, 'FAILED');
  assert.equal((jobsRes.rows[0] as any).last_error, 'CANCELLED_BY_ORDER');

  const pendingJobsRes = await pglite.query(
    "SELECT count(*) as count FROM provider_jobs WHERE status IN ('PENDING', 'RUNNING')"
  );
  assert.equal(Number((pendingJobsRes.rows[0] as any).count), 0);
});

test('handleOrderCreated rejects aggregateId mismatch', async () => {
  const event = await readFixture('order.created.json');
  event.aggregateId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  await assert.rejects(
    async () => {
      await handleOrderCreated(pglite, event);
    },
    {
      message: /aggregateId mismatch/i,
    }
  );

  const paymentRes = await pglite.query('SELECT count(*) as count FROM payment');
  assert.equal(Number((paymentRes.rows[0] as any).count), 0);

  const inboxRes = await pglite.query('SELECT count(*) as count FROM inbox');
  assert.equal(Number((inboxRes.rows[0] as any).count), 0);
});

test('handleOrderCancelled rejects aggregateId mismatch', async () => {
  const event = await readFixture('order.cancelled.json');
  event.aggregateId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  await assert.rejects(
    async () => {
      await handleOrderCancelled(pglite, event);
    },
    {
      message: /aggregateId mismatch/i,
    }
  );
});

