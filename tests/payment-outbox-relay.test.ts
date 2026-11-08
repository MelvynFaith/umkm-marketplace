import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Ajv2020 } from 'ajv/dist/2020.js';
import ajvFormats from 'ajv-formats';
import { PGlite } from '@electric-sql/pglite';
import { MockQueue } from '../services/payment/src/lib/queue-adapter.js';
import { buildPaymentEvent } from '../services/payment/src/lib/outbox.js';
import { runOutboxRelay, type QueueProducer } from '../services/payment/src/relay/outbox-relay.js';
import paymentWorker, { type PaymentEnv } from '../services/payment/src/index.js';

const addFormats = (ajvFormats as any).default ?? ajvFormats;
const paymentId = '11111111-1111-4111-8111-111111111111';
const orderId = '22222222-2222-4222-8222-222222222222';
const eventPayment = {
  id: paymentId,
  order_id: orderId,
  amount: 25000,
  currency: 'IDR',
};

let pglite: PGlite;
let validatePaymentFailed: (value: unknown) => boolean;

async function insertOutbox(
  type: 'payment.failed' | 'payment.succeeded',
  options: {
    status?: 'PENDING' | 'SENT' | 'FAILED';
    attempts?: number;
    nextRetryAt?: string;
    payload?: Record<string, unknown>;
  } = {}
): Promise<Record<string, unknown>> {
  const event = buildPaymentEvent(
    { ...eventPayment, id: crypto.randomUUID(), order_id: crypto.randomUUID() },
    type,
    type === 'payment.failed' ? 'FAILED' : undefined
  );
  const payload = options.payload ?? event.payload;
  await pglite.query(
    `INSERT INTO outbox (
      event_id, event_type, aggregate_id, payload, status, attempts, next_retry_at
    ) VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::timestamptz, NOW()))`,
    [
      event.eventId,
      event.type,
      event.aggregateId,
      JSON.stringify(payload),
      options.status ?? 'PENDING',
      options.attempts ?? 0,
      options.nextRetryAt ?? null,
    ]
  );
  return payload;
}

before(async () => {
  pglite = new PGlite();
  const ddl = await readFile(
    new URL('../services/payment/migrations/001_payment_tables.sql', import.meta.url),
    'utf8'
  );
  await pglite.exec(ddl);

  const ajv = new Ajv2020({ strict: true, allErrors: true });
  addFormats(ajv);
  const schemasRoot = new URL('../packages/events/schemas/', import.meta.url);
  const defsSchema = JSON.parse(
    await readFile(new URL('definitions.schema.json', schemasRoot), 'utf8')
  );
  const envelopeSchema = JSON.parse(
    await readFile(new URL('envelope.schema.json', schemasRoot), 'utf8')
  );
  const failedSchema = JSON.parse(
    await readFile(new URL('payment.failed.schema.json', schemasRoot), 'utf8')
  );
  ajv.addSchema(defsSchema, 'definitions.schema.json');
  ajv.addSchema(envelopeSchema, 'envelope.schema.json');
  ajv.addSchema(failedSchema, 'payment.failed.schema.json');
  const validator = ajv.getSchema('payment.failed.schema.json');
  if (!validator) throw new Error('Failed to compile payment.failed.schema.json');
  validatePaymentFailed = value => Boolean(validator(value));
});

after(async () => {
  if (pglite) await pglite.close();
});

beforeEach(async () => {
  await pglite.exec('TRUNCATE outbox CASCADE');
});

test('runOutboxRelay publishes PENDING outbox events and marks them SENT', async () => {
  await insertOutbox('payment.succeeded');
  await insertOutbox('payment.failed');
  const queue = new MockQueue();

  const stats = await runOutboxRelay(pglite, queue);

  assert.equal(queue.calls.length, 2);
  assert.equal(stats.processed, 2);
  assert.equal(stats.published, 2);
  const rows = await pglite.query(
    'SELECT status, sent_at FROM outbox ORDER BY created_at'
  ) as { rows: Array<{ status: string; sent_at: string | null }> };
  assert.ok(rows.rows.every(row => row.status === 'SENT' && row.sent_at !== null));
});

test('runOutboxRelay skips SENT and FAILED rows', async () => {
  await insertOutbox('payment.failed', { status: 'PENDING' });
  await insertOutbox('payment.failed', { status: 'SENT' });
  await insertOutbox('payment.failed', { status: 'FAILED' });
  const queue = new MockQueue();

  const stats = await runOutboxRelay(pglite, queue);

  assert.equal(queue.calls.length, 1);
  assert.equal(stats.processed, 1);
  assert.equal(stats.published, 1);
});

test('runOutboxRelay skips rows scheduled for a future retry', async () => {
  await insertOutbox('payment.failed', {
    nextRetryAt: new Date(Date.now() + 60 * 60_000).toISOString(),
  });
  const queue = new MockQueue();

  const stats = await runOutboxRelay(pglite, queue);

  assert.equal(queue.calls.length, 0);
  assert.equal(stats.processed, 0);
});

test('runOutboxRelay retries transient queue failure with backoff', async () => {
  await insertOutbox('payment.failed');
  const queue = new MockQueue({ failFirstN: 1 });

  const stats = await runOutboxRelay(pglite, queue);

  assert.equal(stats.processed, 1);
  assert.equal(stats.retried, 1);
  assert.equal(stats.published, 0);
  const result = await pglite.query(
    'SELECT status, attempts, next_retry_at FROM outbox'
  );
  const row = result.rows[0] as any;
  assert.equal(row.status, 'PENDING');
  assert.equal(Number(row.attempts), 1);
  assert.ok(new Date(row.next_retry_at).getTime() > Date.now());
});

test('runOutboxRelay marks FAILED after five attempts', async () => {
  await insertOutbox('payment.failed', { attempts: 4 });
  const queue = new MockQueue({ failEventTypes: ['payment.failed'] });

  const stats = await runOutboxRelay(pglite, queue);

  assert.equal(stats.deadLettered, 1);
  const result = await pglite.query(
    'SELECT status, attempts, last_error FROM outbox'
  );
  const row = result.rows[0] as any;
  assert.equal(row.status, 'FAILED');
  assert.equal(Number(row.attempts), 5);
  assert.match(row.last_error, /SIMULATED_QUEUE_FAILURE/);
  assert.match(row.last_error, /max retries reached/);
});

test('runOutboxRelay preserves and validates the payment event envelope', async () => {
  const payload = await insertOutbox('payment.failed');
  const queue = new MockQueue();

  await runOutboxRelay(pglite, queue);

  const message = queue.calls[0].message as Record<string, unknown>;
  const result = await pglite.query('SELECT event_id FROM outbox');
  assert.equal(message.eventId, (result.rows[0] as any).event_id);
  assert.equal(message.type, 'payment.failed');
  assert.deepEqual(message, payload);
  assert.equal(validatePaymentFailed(message), true);
});

test('runOutboxRelay handles concurrent at-least-once delivery without losing rows', async () => {
  await insertOutbox('payment.failed');
  await insertOutbox('payment.succeeded');
  const firstQueue = new MockQueue();
  const secondQueue = new MockQueue();

  const results = await Promise.all([
    runOutboxRelay(pglite, firstQueue),
    runOutboxRelay(pglite, secondQueue),
  ]);
  const calls = firstQueue.calls.length + secondQueue.calls.length;
  const statuses = await pglite.query('SELECT status FROM outbox');

  assert.equal(calls, 2);
  assert.ok(results.every(result => result.published >= 0));
  assert.ok((statuses.rows as any[]).every(row => row.status === 'SENT'));
});

test('runOutboxRelay truncates long queue errors to the outbox limit', async () => {
  await insertOutbox('payment.failed');
  const queue: QueueProducer = {
    async send() {
      throw new Error('x'.repeat(500));
    },
  };

  await runOutboxRelay(pglite, queue);

  const result = await pglite.query('SELECT last_error FROM outbox');
  const lastError = (result.rows[0] as any).last_error as string;
  assert.ok(lastError.length <= 255);
});

test('outbox relay development endpoint is hidden outside development', async () => {
  const env: PaymentEnv = {
    APP_ENV: 'production',
    JWT_ISSUER: 'https://auth.example.test',
    JWT_AUDIENCE: 'umkm-api',
    JWT_PUBLIC_JWK: '{}',
  };
  const response = await paymentWorker.fetch(
    new Request('https://payment.test/dev/run-outbox-relay', { method: 'POST' }),
    env
  );
  const body = await response.json() as any;

  assert.equal(response.status, 404);
  assert.equal(body.error.code, 'NOT_FOUND');
});

test('scheduled handler returns safely when database is not configured', async () => {
  const env: PaymentEnv = {
    APP_ENV: 'test',
    JWT_ISSUER: 'https://auth.example.test',
    JWT_AUDIENCE: 'umkm-api',
    JWT_PUBLIC_JWK: '{}',
  };

  await paymentWorker.scheduled(
    { cron: '* * * * *', scheduledTime: Date.now() } as ScheduledEvent,
    env,
    {} as ExecutionContext
  );
});
