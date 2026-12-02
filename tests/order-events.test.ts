import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { exportJWK, generateKeyPair } from 'jose';
import { Ajv2020 } from 'ajv/dist/2020.js';
import ajvFormats from 'ajv-formats';
import { issueToken, type Identity, type SecurityEnv } from '../packages/security/src/index.js';
import worker, { consumePaymentEvents, createOrderApp, runScheduled, type OrderEnv } from '../services/order/src/index.js';
import { parsePaymentEvent, type EventQueue } from '../services/order/src/events.js';
import type { Database } from '../services/order/src/database.js';
import { handleOrderCreated } from '../services/payment/src/consumers/order-events.js';
import { checkPaymentExpiry, runProviderWorker } from '../services/payment/src/jobs/provider-worker.js';
import { MockXenditClient } from '../services/payment/src/lib/xendit-client.js';
import { runOutboxRelay } from '../services/payment/src/relay/outbox-relay.js';
import { fakeCatalog } from './helpers/fake-catalog.js';

const pg = new PGlite();
const database: Database = {
  query: async (sql, values) => pg.query<any>(sql, values), close: async () => {},
  transaction: work => pg.transaction(tx => work({ query: (sql, values) => tx.query<any>(sql, values) })),
};
const ajv = new Ajv2020({ strict: true });
ajvFormats.default(ajv);
const root = new URL('../packages/events/', import.meta.url);
for (const file of (await readdir(new URL('schemas/', root))).filter(name => name.endsWith('.schema.json'))) {
  ajv.addSchema(JSON.parse(await readFile(new URL(`schemas/${file}`, root), 'utf8')), file);
}
const example = async (type: string) => JSON.parse(await readFile(new URL(`examples/${type}.json`, root), 'utf8'));

let env: OrderEnv & SecurityEnv & { JWT_PRIVATE_JWK: string };
before(async () => {
  await pg.exec(await readFile(new URL('../services/order/migrations/001_orders.sql', import.meta.url), 'utf8'));
  const keys = await generateKeyPair('RS256', { extractable: true });
  env = {
    APP_ENV: 'test', JWT_ISSUER: 'http://127.0.0.1:3001', JWT_AUDIENCE: 'umkm-api',
    JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(keys.publicKey), kid: 'order-events-test' }),
    JWT_PRIVATE_JWK: JSON.stringify({ ...await exportJWK(keys.privateKey), kid: 'order-events-test' }),
  };
});
beforeEach(() => pg.exec('TRUNCATE order_inbox, order_outbox, order_items, order_idempotency_keys, order_orders'));
after(() => pg.close());

const buyer: Identity = { sub: 'test:buyer', role: 'buyer', scope: 'read:catalog' };
const json = async (response: Response) => await response.json() as any;
function memoryQueue() {
  const sent: any[] = [];
  const state = { down: false };
  const queue: EventQueue = { async send(body) { if (state.down) throw new Error('queue unavailable'); sent.push(body); } };
  return { queue, sent, state };
}
// Hono passes this to c.executionCtx; collecting waitUntil lets a test wait for the publish after a response.
function executionContext() {
  const pending: Promise<unknown>[] = [];
  return { ctx: { waitUntil: (work: Promise<unknown>) => { pending.push(work); }, passThroughOnException() {}, props: {} } as unknown as ExecutionContext, settle: () => Promise.all(pending) };
}
async function checkout(catalog = fakeCatalog().catalog, queue?: EventQueue, quantity = 1) {
  const app = createOrderApp({ database, catalog, queue });
  const { ctx, settle } = executionContext();
  const response = await app.request('/orders', {
    method: 'POST', body: JSON.stringify({ items: [{ productId: 'p-1', quantity }] }),
    headers: { Authorization: `Bearer ${await issueToken(buyer, env)}`, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
  }, env, ctx);
  await settle();
  return json(response);
}
function paymentEvent(type: 'payment.succeeded' | 'payment.failed' | 'payment.expired', order: { id: string; totalAmount: number }, data: Record<string, unknown> = {}) {
  const paymentId = crypto.randomUUID();
  return {
    eventId: crypto.randomUUID(), type, version: 1, occurredAt: new Date().toISOString(), correlationId: crypto.randomUUID(),
    producer: 'payment-service', aggregateId: paymentId, aggregateVersion: 2,
    data: { orderId: order.id, paymentId, amount: order.totalAmount, currency: 'IDR',
      ...(type === 'payment.succeeded' ? { paidAt: new Date().toISOString() } : {}), ...(type === 'payment.failed' ? { reason: 'DENIED' } : {}), ...data },
  };
}
function batch(...bodies: unknown[]) {
  const log: string[] = [];
  const messages = bodies.map((body, index) => ({
    id: `m${index}`, body, timestamp: new Date(), attempts: 1, ack: () => log.push(`ack:${index}`), retry: () => log.push(`retry:${index}`),
  }));
  return { batch: { queue: 'payment-events', messages, ackAll() {}, retryAll() {} } as unknown as MessageBatch<unknown>, log };
}
const orderRow = async (id: string) => (await pg.query<any>(`SELECT status, requires_reconciliation AS flagged, paid_at, cancellation_reason
  FROM order_orders WHERE id = $1`, [id])).rows[0];
const outbox = async (type: string) => (await pg.query<any>(`SELECT payload, sent_at FROM order_outbox WHERE event_type = $1`, [type])).rows;

test('AR-02: the hand-written payment event check agrees with the JSON Schemas', async () => {
  for (const type of ['payment.succeeded', 'payment.failed', 'payment.expired']) {
    const valid = await example(type);
    assert.ok(parsePaymentEvent(valid).ok, type);
    assert.ok(ajv.getSchema(`${type}.schema.json`)!(valid), type);
    const broken = [
      { ...valid, producer: 'order-service' }, { ...valid, version: 2 }, { ...valid, eventId: 'x' },
      { ...valid, data: { ...valid.data, currency: 'USD' } }, { ...valid, data: { ...valid.data, amount: -1 } },
      { ...valid, data: { ...valid.data, orderId: undefined } },
    ];
    if (type === 'payment.succeeded') broken.push({ ...valid, data: { ...valid.data, paidAt: 'yesterday' } });
    if (type === 'payment.failed') broken.push({ ...valid, data: { ...valid.data, reason: 'TIMEOUT' } });
    for (const event of broken) {
      assert.equal(parsePaymentEvent(event).ok, false, `${type} ${JSON.stringify(event).slice(0, 80)}`);
      assert.equal(ajv.getSchema(`${type}.schema.json`)!(event), false, 'the schema rejects it too');
    }
  }
  assert.equal(parsePaymentEvent(await example('order.created')).ok, false, 'Order ignores its own events');
  assert.equal(parsePaymentEvent('not json').ok, false);
});

test('NFR-REL-05, ADR-0006: order.created is published right after checkout and marked sent', async () => {
  const { queue, sent } = memoryQueue();
  const order = await checkout(undefined, queue);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'order.created');
  assert.equal(sent[0].data.orderId, order.id);
  assert.ok(ajv.getSchema('order.created.schema.json')!(sent[0]));
  assert.ok((await outbox('order.created'))[0].sent_at);
});

test('ADR-0006: if the queue is down the event waits in the outbox and the Cron sends it later', async () => {
  const { queue, sent, state } = memoryQueue();
  state.down = true;
  const order = await checkout(undefined, queue);
  assert.equal(sent.length, 0);
  assert.equal((await outbox('order.created'))[0].sent_at, null);
  state.down = false;
  assert.equal((await runScheduled(env, { database, catalog: fakeCatalog().catalog, queue })).relayed, 0, 'rows younger than 30 s wait');
  await pg.query(`UPDATE order_outbox SET created_at = now() - interval '1 minute'`);
  assert.equal((await runScheduled(env, { database, catalog: fakeCatalog().catalog, queue })).relayed, 1);
  assert.equal(sent[0].data.orderId, order.id);
  assert.equal((await runScheduled(env, { database, catalog: fakeCatalog().catalog, queue })).relayed, 0, 'a sent row is not sent again');
});

test('FR-PAY-04, NFR-REL-03: payment.succeeded commits the stock once and marks the order PAID', async () => {
  const { catalog, calls, reservations } = fakeCatalog();
  const order = await checkout(catalog);
  const event = paymentEvent('payment.succeeded', order);
  const first = batch(event);
  await consumePaymentEvents(first.batch, env, { database, catalog });
  assert.deepEqual(first.log, ['ack:0']);
  const row = await orderRow(order.id);
  assert.equal(row.status, 'PAID');
  assert.equal(new Date(row.paid_at).toISOString(), event.data.paidAt);
  assert.equal(reservations.get(order.id)!.status, 'COMMITTED');
  const redelivered = batch(event);
  await consumePaymentEvents(redelivered.batch, env, { database, catalog });
  assert.deepEqual(redelivered.log, ['ack:0']);
  assert.equal(calls.commit.length, 1, 'the inbox stops a second commit');
  const failedLater = batch(paymentEvent('payment.failed', order));
  await consumePaymentEvents(failedLater.batch, env, { database, catalog });
  assert.equal((await orderRow(order.id)).status, 'PAID', 'a later failure never downgrades a paid order');
});

test('ADR-0006: a late or mismatched payment is flagged for reconciliation instead of marking PAID', async () => {
  const { catalog, reservations } = fakeCatalog();
  const late = await checkout(catalog);
  reservations.get(late.id)!.status = 'RELEASED';
  const mismatch = await checkout(catalog);
  const run = batch(paymentEvent('payment.succeeded', late), paymentEvent('payment.succeeded', mismatch, { amount: 1 }));
  await consumePaymentEvents(run.batch, env, { database, catalog });
  assert.deepEqual(run.log, ['ack:0', 'ack:1']);
  for (const id of [late.id, mismatch.id]) assert.deepEqual([(await orderRow(id)).status, (await orderRow(id)).flagged], ['PENDING_PAYMENT', true]);
  assert.equal(reservations.get(mismatch.id)!.status, 'ACTIVE', 'a wrong amount does not commit stock');
});

test('TC-21-10: simultaneous deliveries of the same payment success do not flag a paid order', { timeout: 5000 }, async () => {
  const { catalog, calls, reservations } = fakeCatalog();
  const order = await checkout(catalog);
  const commit = catalog.commit;
  let releaseCommits!: () => void;
  const bothStarted = new Promise<void>(resolve => { releaseCommits = resolve; });
  let arrivals = 0;
  catalog.commit = async (...args) => {
    if (++arrivals === 2) releaseCommits();
    await bothStarted;
    return commit(...args);
  };
  const event = paymentEvent('payment.succeeded', order);
  const first = batch(event);
  const second = batch(event);
  await Promise.all([first, second].map(run => consumePaymentEvents(run.batch, env, { database, catalog })));
  assert.deepEqual([first.log, second.log], [['ack:0'], ['ack:0']]);
  assert.equal(calls.commit.length, 2);
  assert.equal(reservations.get(order.id)!.status, 'COMMITTED');
  const row = await orderRow(order.id);
  assert.deepEqual([row.status, row.flagged], ['PAID', false]);
});

test('FR-ORD-06, FR-PAY-04: payment.failed and payment.expired release the stock and publish order.cancelled', async () => {
  const { catalog, stock } = fakeCatalog();
  const failed = await checkout(catalog);
  const expired = await checkout(catalog);
  assert.equal(stock['p-1'], 1);
  const run = batch(paymentEvent('payment.failed', failed), paymentEvent('payment.expired', expired));
  await consumePaymentEvents(run.batch, env, { database, catalog });
  assert.deepEqual(run.log, ['ack:0', 'ack:1']);
  assert.deepEqual([(await orderRow(failed.id)).status, (await orderRow(failed.id)).cancellation_reason], ['CANCELLED', 'PAYMENT_FAILED']);
  assert.equal((await orderRow(expired.id)).status, 'EXPIRED');
  assert.equal(stock['p-1'], 3);
  const reasons = (await outbox('order.cancelled')).map(row => row.payload.data.reason).sort();
  assert.deepEqual(reasons, ['EXPIRED', 'PAYMENT_FAILED']);
  for (const row of await outbox('order.cancelled')) assert.ok(ajv.getSchema('order.cancelled.schema.json')!(row.payload));
});

test('NFR-REL-01: Catalog or database trouble and unknown orders are retried; malformed events are acked and dropped', async () => {
  const { catalog, state } = fakeCatalog();
  const order = await checkout(catalog);
  state.down = true;
  const run = batch(paymentEvent('payment.succeeded', order), { type: 'payment.succeeded' }, paymentEvent('payment.failed', { id: crypto.randomUUID(), totalAmount: 1 }));
  await consumePaymentEvents(run.batch, env, { database, catalog });
  assert.deepEqual(run.log, ['retry:0', 'ack:1', 'retry:2']);
  assert.equal((await orderRow(order.id)).status, 'PENDING_PAYMENT');
  const noDatabase = batch(paymentEvent('payment.succeeded', order));
  await consumePaymentEvents(noDatabase.batch, { APP_ENV: 'test' }, { catalog });
  assert.deepEqual(noDatabase.log, ['retry:0']);
});

test('TC-14-01: expiry check releases stock before the Order fallback deadline without a webhook', async () => {
  const paymentDb = new PGlite();
  try {
    for (const file of ['001_payment_tables.sql', '002_xendit_invoice_expiry.sql']) {
      await paymentDb.exec(await readFile(new URL(`../services/payment/migrations/${file}`, import.meta.url), 'utf8'));
    }
    const { catalog, stock, reservations } = fakeCatalog();
    const order = await checkout(catalog);
    const { payload } = (await outbox('order.created'))[0];
    await handleOrderCreated(paymentDb, payload);
    const provider = new MockXenditClient('success', 'PENDING');
    assert.equal((await runProviderWorker(paymentDb, provider)).succeeded, 1);
    assert.equal(await checkPaymentExpiry(paymentDb, provider, order.id, payload.correlationId), 'retry');
    assert.equal(provider.statusCalls.length, 0);
    await paymentDb.query("UPDATE payment SET expires_at = now() - interval '1 second'");
    await pg.query(`UPDATE order_orders SET created_at = now() - interval '15 minutes 1 second',
      expires_at = now() - interval '1 second', commit_deadline = now() + interval '9 minutes' WHERE id = $1`, [order.id]);
    assert.equal((await runScheduled(env, { database, catalog })).expired, 0);
    assert.equal(await checkPaymentExpiry(paymentDb, provider, order.id, payload.correlationId), 'retry');
    provider.mockedStatus = 'PAID';
    assert.equal(await checkPaymentExpiry(paymentDb, provider, order.id, payload.correlationId), 'unchanged');
    assert.equal(stock['p-1'], 2);

    provider.mockedStatus = 'EXPIRED';
    assert.equal(await checkPaymentExpiry(paymentDb, provider, order.id, payload.correlationId), 'expired');
    assert.equal(await checkPaymentExpiry(paymentDb, provider, order.id, payload.correlationId), 'unchanged');
    const relay = await runOutboxRelay(paymentDb, { async send(event) {
      const run = batch(event);
      await consumePaymentEvents(run.batch, env, { database, catalog });
      assert.deepEqual(run.log, ['ack:0']);
    } });
    assert.equal(relay.published, 1);
    assert.equal((await orderRow(order.id)).status, 'EXPIRED');
    assert.equal(reservations.get(order.id)!.status, 'RELEASED');
    assert.equal(stock['p-1'], 3);
  } finally { await paymentDb.close(); }
});

test('ADR-0006, ADR-0009: the Cron expires unpaid orders after commitDeadline and completes old shipped orders', async () => {
  const { catalog, stock, reservations } = fakeCatalog();
  const { queue, sent } = memoryQueue();
  const unpaid = await checkout(catalog);
  const committed = await checkout(catalog);
  const shipped = await checkout(catalog);
  await pg.query(`UPDATE order_orders SET created_at = now() - interval '30 minutes', updated_at = now(),
    expires_at = now() - interval '15 minutes', commit_deadline = now() - interval '5 minutes' WHERE id = ANY($1::uuid[])`, [[unpaid.id, committed.id]]);
  reservations.get(committed.id)!.status = 'COMMITTED';
  await pg.query(`UPDATE order_orders SET status = 'SHIPPED', paid_at = now() - interval '5 days', shipped_at = now() - interval '4 days' WHERE id = $1`, [shipped.id]);
  await pg.query(`UPDATE order_outbox SET created_at = now() - interval '9 days', sent_at = now() - interval '8 days'`);
  const result = await runScheduled(env, { database, catalog, queue });
  assert.deepEqual(result, { relayed: 0, expired: 1, flagged: 1, completed: 1, cleaned: 3 });
  assert.equal((await orderRow(unpaid.id)).status, 'EXPIRED');
  assert.deepEqual([(await orderRow(committed.id)).status, (await orderRow(committed.id)).flagged], ['PENDING_PAYMENT', true]);
  assert.equal((await orderRow(shipped.id)).status, 'COMPLETED');
  assert.equal(stock['p-1'], 1, 'only the expired order gave its unit back');
  assert.equal((await outbox('order.cancelled'))[0].payload.data.reason, 'EXPIRED');
  await pg.query(`UPDATE order_outbox SET created_at = now() - interval '1 minute'`);
  const next = await runScheduled(env, { database, catalog, queue });
  assert.deepEqual([next.expired, next.flagged, next.relayed], [0, 0, 1], 'a flagged order is not retried every minute');
  assert.equal(sent[0].type, 'order.cancelled');
});

test('TC-21-10: concurrent expiry cron and payment.succeeded leave a PAID order with requiresReconciliation=false', async () => {
  const { catalog } = fakeCatalog();
  const { queue } = memoryQueue();
  const order = await checkout(catalog);
  await pg.query(`UPDATE order_orders SET created_at = now() - interval '30 minutes', updated_at = now(),
    expires_at = now() - interval '15 minutes', commit_deadline = now() - interval '5 minutes' WHERE id = $1`, [order.id]);

  // Simulate payment.succeeded committing stock and marking PAID just before expiry cron runs its release check.
  const run = batch(paymentEvent('payment.succeeded', order));
  const [, cronResult] = await Promise.all([
    consumePaymentEvents(run.batch, env, { database, catalog }),
    runScheduled(env, { database, catalog, queue }),
  ]);

  const finalRow = await orderRow(order.id);
  assert.equal(finalRow.status, 'PAID');
  assert.equal(finalRow.flagged, false, 'a legitimately PAID order must not keep requiresReconciliation=true');
  assert.equal(cronResult.expired, 0);
});

test('the Worker exports fetch, queue and scheduled handlers', () => {
  assert.equal(typeof worker.fetch, 'function');
  assert.equal(typeof worker.queue, 'function');
  assert.equal(typeof worker.scheduled, 'function');
});
