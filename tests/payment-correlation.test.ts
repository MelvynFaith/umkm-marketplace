import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Hono } from 'hono';
import { PGlite } from '@electric-sql/pglite';
import { handleOrderCreated } from '../services/payment/src/consumers/order-events.js';
import { MockXenditClient, type XenditClient } from '../services/payment/src/lib/xendit-client.js';
import { runProviderWorker } from '../services/payment/src/jobs/provider-worker.js';
import { registerWebhooksRoute } from '../services/payment/src/routes/webhooks.js';
import type { Env } from '../services/payment/src/lib/db.js';

// NFR-OBS-02: a payment.* event keeps the correlation ID of the request that caused it.
const ORDER_ID = '33333333-3333-4333-8333-333333333333';
const REQUEST_ID = '99999999-9999-4999-8999-999999999999';
const CALLBACK_ID = '88888888-8888-4888-8888-888888888888';
const TOKEN = 'correlation-test-callback-token';
let pglite: PGlite;

before(async () => {
  pglite = new PGlite();
  for (const name of ['001_payment_tables.sql', '002_xendit_invoice_expiry.sql']) {
    await pglite.exec(await readFile(new URL(`../services/payment/migrations/${name}`, import.meta.url), 'utf8'));
  }
});
after(async () => { await pglite.close(); });
beforeEach(async () => { await pglite.exec('TRUNCATE payment, inbox, outbox, provider_jobs, cancelled_orders, webhook_events CASCADE;'); });

const orderCreated = (expiresAt: string) => ({
  eventId: '55555555-5555-4555-8555-555555555555', type: 'order.created', version: 1, occurredAt: new Date().toISOString(),
  correlationId: REQUEST_ID, producer: 'order-service', aggregateId: ORDER_ID, aggregateVersion: 1,
  data: { orderId: ORDER_ID, buyerId: 'buyer-1', shopId: 'shop-1', reservationId: '66666666-6666-4666-8666-666666666666',
    items: [{ productId: 'p-1', name: 'Produk', quantity: 1, unitPrice: 50000, subtotal: 50000 }], totalAmount: 50000, currency: 'IDR', expiresAt },
});
const correlations = async () => (await pglite.query('SELECT payload FROM outbox')).rows
  .map((row: any) => (typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload).correlationId);

test('order.created to a failed provider call publishes payment.failed with the order correlation ID', async () => {
  await handleOrderCreated(pglite, orderCreated(new Date(Date.now() + 3600_000).toISOString()));
  await runProviderWorker(pglite, new MockXenditClient('permanent-error'));
  assert.deepEqual(await correlations(), [REQUEST_ID]);
});

test('order.created for an already expired order publishes payment.expired with the order correlation ID', async () => {
  await handleOrderCreated(pglite, orderCreated(new Date(Date.now() - 1000).toISOString()));
  assert.deepEqual(await correlations(), [REQUEST_ID]);
});

test('a paid callback publishes payment.succeeded with the callback request ID', async () => {
  await pglite.query(
    `INSERT INTO payment (id, order_id, buyer_id, shop_id, amount, currency, status, payment_url, provider_ref, expires_at)
     VALUES ($1, $2, 'buyer-1', 'shop-1', 50000, 'IDR', 'READY', 'https://checkout.xendit.co/x', 'inv-1', NOW() + INTERVAL '1 hour')`,
    ['44444444-4444-4444-8444-444444444444', ORDER_ID]);
  const client: XenditClient = {
    createInvoice: async () => ({ ok: false, permanent: true, error: 'NOT_USED' }),
    expireInvoice: async () => ({ ok: true }),
    getInvoiceStatus: async id => ({ ok: true, status: 'PAID', externalId: ORDER_ID,
      snapshot: { id, externalId: ORDER_ID, status: 'PAID', amount: 50000, paidAmount: 50000, currency: 'IDR' } }),
  };
  const app = new Hono<{ Bindings: Env }>();
  registerWebhooksRoute(app, () => ({ database: pglite }), { xenditClient: client });
  const response = await app.request('/webhooks/xendit', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-callback-token': TOKEN, 'X-Correlation-ID': CALLBACK_ID },
    body: JSON.stringify({ id: 'inv-1', external_id: ORDER_ID, status: 'PAID', amount: 50000 }),
  }, { APP_ENV: 'test', JWT_PUBLIC_JWK: '{}', JWT_ISSUER: 'x', JWT_AUDIENCE: 'x', XENDIT_SECRET_KEY: 'k', XENDIT_CALLBACK_TOKEN: TOKEN } as Env);
  assert.equal(response.status, 200);
  assert.deepEqual(await correlations(), [CALLBACK_ID]);
});
