import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Hono } from 'hono';
import { PGlite } from '@electric-sql/pglite';
import { handleOrderCreated } from '../services/payment/src/consumers/order-events.js';
import { MockXenditClient, type XenditClient } from '../services/payment/src/lib/xendit-client.js';
import { runNow } from '../services/payment/src/lib/run-now.js';
import { registerWebhooksRoute } from '../services/payment/src/routes/webhooks.js';
import type { Env } from '../services/payment/src/lib/db.js';

// NFR-PERF-04: invoices and payment.* events are processed right after the event that created them,
// without waiting for the Cron trigger. Cron stays as the retry safety net.
const ORDER_ID = '77777777-7777-4777-8777-777777777777';
const TOKEN = 'run-now-callback-token';
let pglite: PGlite;

before(async () => {
  pglite = new PGlite();
  for (const name of ['001_payment_tables.sql', '002_xendit_invoice_expiry.sql']) {
    await pglite.exec(await readFile(new URL(`../services/payment/migrations/${name}`, import.meta.url), 'utf8'));
  }
});
after(async () => { await pglite.close(); });
beforeEach(async () => { await pglite.exec('TRUNCATE payment, inbox, outbox, provider_jobs, cancelled_orders, webhook_events CASCADE;'); });

const orderCreated = () => ({
  eventId: '55555555-5555-4555-8555-555555555556', type: 'order.created', version: 1, occurredAt: new Date().toISOString(),
  correlationId: '99999999-9999-4999-8999-999999999990', producer: 'order-service', aggregateId: ORDER_ID, aggregateVersion: 1,
  data: { orderId: ORDER_ID, buyerId: 'buyer-1', shopId: 'shop-1', reservationId: '66666666-6666-4666-8666-666666666667',
    items: [{ productId: 'p-1', name: 'Produk', quantity: 1, unitPrice: 50000, subtotal: 50000 }], totalAmount: 50000, currency: 'IDR',
    expiresAt: new Date(Date.now() + 3600_000).toISOString() },
});
const sent: unknown[] = [];
const queue = { send: async (message: unknown) => { sent.push(message); } };
const row = async (sql: string) => (await pglite.query(sql)).rows as any[];

test('NFR-PERF-04: runNow creates the invoice for a new order without Cron', async () => {
  await handleOrderCreated(pglite, orderCreated());
  assert.equal((await row('SELECT status FROM provider_jobs'))[0].status, 'PENDING');
  const client = new MockXenditClient('success');
  await runNow(pglite, client, queue, { providers: true });
  assert.equal(client.calls.length, 1);
  assert.equal((await row('SELECT status FROM payment'))[0].status, 'READY');
  assert.equal((await row('SELECT status FROM provider_jobs'))[0].status, 'COMPLETED');
});

test('NFR-PERF-04: runNow publishes pending outbox events without Cron', async () => {
  sent.length = 0;
  const expired = orderCreated();
  expired.data.expiresAt = new Date(Date.now() - 1000).toISOString(); // already expired: writes payment.expired to the outbox
  await handleOrderCreated(pglite, expired);
  assert.equal((await row("SELECT count(*)::int n FROM outbox WHERE status='PENDING'"))[0].n, 1);
  await runNow(pglite, null, queue, { relay: true });
  assert.equal(sent.length, 1);
  assert.equal((await row("SELECT count(*)::int n FROM outbox WHERE status='PENDING'"))[0].n, 0);
});

test('NFR-PERF-04: runNow swallows a provider failure and leaves the job for Cron', async () => {
  await handleOrderCreated(pglite, orderCreated());
  const failing: XenditClient = {
    createInvoice: async () => { throw new Error('boom'); },
    expireInvoice: async () => ({ ok: true }),
    getInvoiceStatus: async () => ({ ok: false, permanent: false, error: 'x' }) as any,
  };
  await assert.doesNotReject(runNow(pglite, failing, queue, { providers: true }));
  assert.notEqual((await row('SELECT status FROM provider_jobs'))[0].status, 'COMPLETED');
});

test('NFR-PERF-04: a paid callback triggers one immediate publish, a duplicate callback does not', async () => {
  await pglite.query(
    `INSERT INTO payment (id, order_id, buyer_id, shop_id, amount, currency, status, payment_url, provider_ref, expires_at)
     VALUES ('44444444-4444-4444-8444-444444444446', $1, 'buyer-1', 'shop-1', 50000, 'IDR', 'READY', 'https://checkout.xendit.co/x', 'inv-3', NOW() + INTERVAL '1 hour')`, [ORDER_ID]);
  const client: XenditClient = {
    createInvoice: async () => ({ ok: false, permanent: true, error: 'NOT_USED' }),
    expireInvoice: async () => ({ ok: true }),
    getInvoiceStatus: async id => ({ ok: true, status: 'PAID', externalId: ORDER_ID,
      snapshot: { id, externalId: ORDER_ID, status: 'PAID', amount: 50000, paidAmount: 50000, currency: 'IDR' } }),
  };
  let triggers = 0;
  const app = new Hono<{ Bindings: Env }>();
  registerWebhooksRoute(app, () => ({ database: pglite }), { xenditClient: client, afterCommit: async () => { triggers++; } });
  const call = () => app.request('/webhooks/xendit', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-callback-token': TOKEN },
    body: JSON.stringify({ id: 'inv-3', external_id: ORDER_ID, status: 'PAID', amount: 50000 }),
  }, { APP_ENV: 'test', JWT_PUBLIC_JWK: '{}', JWT_ISSUER: 'x', JWT_AUDIENCE: 'x', XENDIT_SECRET_KEY: 'k', XENDIT_CALLBACK_TOKEN: TOKEN } as Env);
  assert.equal((await call()).status, 200);
  assert.equal(triggers, 1);
  assert.equal((await call()).status, 200);
  assert.equal(triggers, 1);
});
