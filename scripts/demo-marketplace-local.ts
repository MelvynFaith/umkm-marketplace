import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { PGlite } from '@electric-sql/pglite';
import { Hono } from 'hono';
import { exportJWK, generateKeyPair } from 'jose';
import { createGatewayApp, type GatewayEnv } from '../gateway/src/index.js';
import { createAuthApp } from '../services/auth/src/index.js';
import type { AuthEnv } from '../services/auth/src/types.js';
import { orderClientScopes } from '../services/auth/src/service-scopes.js';
import { hashSecret, issueToken } from '../packages/security/src/index.js';
import { createCatalogApp } from '../services/catalog/src/index.js';
import { createMemoryStore } from '../services/catalog/src/store.js';
import type { CatalogEnv } from '../services/catalog/src/types.js';
import { consumePaymentEvents, createOrderApp, type OrderEnv } from '../services/order/src/index.js';
import type { Database } from '../services/order/src/database.js';
import { handleOrderCancelled, handleOrderCreated } from '../services/payment/src/consumers/order-events.js';
import { MockXenditClient } from '../services/payment/src/lib/xendit-client.js';
import { MockQueue } from '../services/payment/src/lib/queue-adapter.js';
import { runProviderWorker } from '../services/payment/src/jobs/provider-worker.js';
import { runOutboxRelay } from '../services/payment/src/relay/outbox-relay.js';
import { registerPaymentsRoute } from '../services/payment/src/routes/payments.js';
import { registerWebhooksRoute } from '../services/payment/src/routes/webhooks.js';
import type { Env } from '../services/payment/src/lib/db.js';

// No .dev.vars, cloud database, provider credential or real Queue is read.
const root = new URL('../', import.meta.url);
const output = new URL('.local/marketplace-demo/', root);
const orderDb = new PGlite(), paymentDb = new PGlite();
const steps: { name: string; evidence: unknown }[] = [];
const record = (name: string, evidence: unknown) => { steps.push({ name, evidence }); console.log(`PASS ${name}`); };
const checkedAt = new Date().toISOString();
let passed = false;
try {
  await orderDb.exec(await readFile(new URL('services/order/migrations/001_orders.sql', root), 'utf8'));
  await paymentDb.exec(await readFile(new URL('services/payment/migrations/001_payment_tables.sql', root), 'utf8'));
  await paymentDb.exec(await readFile(new URL('services/payment/migrations/002_xendit_invoice_expiry.sql', root), 'utf8'));
  const database: Database = {
    query: (sql, values) => orderDb.query<any>(sql, values), close: async () => {},
    transaction: work => orderDb.transaction(tx => work({ query: (sql, values) => tx.query<any>(sql, values) })),
  };
  const keys = await generateKeyPair('RS256', { extractable: true });
  const clientSecret = crypto.randomUUID();
  const authEnv: AuthEnv = {
    APP_ENV: 'test', JWT_ISSUER: 'https://isolated-auth.example.test', JWT_AUDIENCE: 'umkm-api',
    JWT_PRIVATE_JWK: JSON.stringify({ ...await exportJWK(keys.privateKey), kid: 'marketplace-demo' }),
    JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(keys.publicKey), kid: 'marketplace-demo' }),
    SESSION_SECRET: 'isolated-marketplace-demo-session-secret', OAUTH_CALLBACK_URL: 'https://isolated-auth.example.test/auth/callback',
    SERVICE_CLIENTS_JSON: JSON.stringify([{ clientId: 'order-service', secretHash: await hashSecret(clientSecret), scopes: orderClientScopes }]),
  };
  const auth = createAuthApp(), store = createMemoryStore();
  const catalog = createCatalogApp({ store });
  const catalogEnv: CatalogEnv = { ...authEnv, CATALOG_STORAGE: 'memory' };
  const orderEvents: any[] = [], pending: Promise<unknown>[] = [];
  const orderEnv: OrderEnv = {
    ...authEnv, ORDER_CLIENT_ID: 'order-service', ORDER_CLIENT_SECRET: clientSecret,
    AUTH: { fetch: async request => auth.fetch(request, authEnv) },
    CATALOG: { fetch: async request => catalog.fetch(request, catalogEnv) },
    ORDER_EVENTS: { send: async body => { orderEvents.push(structuredClone(body)); } },
  };
  const context = { waitUntil: (work: Promise<unknown>) => { pending.push(work); }, passThroughOnException() {}, props: {} } as ExecutionContext;
  const settle = async () => { while (pending.length) await Promise.all(pending.splice(0)); };
  const order = createOrderApp({ database });
  const paymentEnv: Env = { ...authEnv, XENDIT_SECRET_KEY: 'isolated-demo-secret-key', XENDIT_CALLBACK_TOKEN: 'isolated-demo-callback-token' };
  const payment = new Hono<{ Bindings: Env }>();
  registerPaymentsRoute(payment, () => ({ database: paymentDb }));
  let paidOrder: { id: string; totalAmount: number };
  let confirmations = 0;
  const xendit = new MockXenditClient('success');
  xendit.getInvoiceStatus = async invoiceId => {
    assert.equal(invoiceId, `mock-inv-${paidOrder.id}`); confirmations++;
    return { ok: true, status: 'PAID', externalId: paidOrder.id, snapshot: { id: invoiceId, externalId: paidOrder.id, status: 'PAID', amount: paidOrder.totalAmount, paidAmount: paidOrder.totalAmount, currency: 'IDR' } };
  };
  registerWebhooksRoute(payment, () => ({ database: paymentDb }), { xenditClient: xendit });
  const env: GatewayEnv = {
    APP_ENV: 'test', JWT_ISSUER: authEnv.JWT_ISSUER, JWT_AUDIENCE: authEnv.JWT_AUDIENCE,
    AUTH: orderEnv.AUTH!, CATALOG: orderEnv.CATALOG!,
    ORDER: { fetch: async request => order.fetch(request, orderEnv, context) },
    PAYMENT: { fetch: async request => payment.fetch(request, paymentEnv) }, RATE_LIMITER: {} as DurableObjectNamespace,
  };
  const gateway = createGatewayApp({ consume: async () => ({ allowed: true, retryAfter: 10 }), log: () => {} });
  const buyer = await issueToken({ sub: 'demo:flow-buyer', role: 'buyer', scope: 'read:catalog' }, authEnv);
  const other = await issueToken({ sub: 'demo:flow-other', role: 'buyer', scope: 'read:catalog' }, authEnv);
  const seller = await issueToken({ sub: 'demo:seller-d', role: 'seller', scope: 'read:catalog write:catalog' }, authEnv);
  async function call(name: string, path: string, expected: number, token?: string, body?: object, method = body ? 'POST' : 'GET', key?: string, callbackToken?: string) {
    const response = await gateway.request('https://isolated-gateway.example.test' + path, {
      method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}), ...(callbackToken ? { 'X-Callback-Token': callbackToken } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }, env);
    const result = await response.json() as any;
    await settle();
    assert.equal(response.status, expected, name);
    record(name, { method, path, httpStatus: response.status, correlationId: response.headers.get('x-correlation-id'), response: result });
    return { body: result, response };
  }
  const key = crypto.randomUUID(), items = { items: [{ productId: 'p-1', quantity: 2 }] };
  paidOrder = (await call('01 Checkout through Gateway and actual Auth/Catalog reservation', '/orders', 201, buyer, items, 'POST', key)).body;
  assert.equal(paidOrder.totalAmount, 70000); assert.equal((await store.get('p-1'))!.reserved, 2);
  assert.equal(orderEvents.length, 1); assert.equal(orderEvents[0].type, 'order.created');
  const replay = await call('02 Idempotent checkout reserves once', '/orders', 201, buyer, items, 'POST', key);
  assert.equal(replay.body.id, paidOrder.id); assert.equal(replay.response.headers.get('Idempotent-Replayed'), 'true');
  assert.equal(orderEvents.length, 1); assert.equal((await store.get('p-1'))!.reserved, 2);
  await call('03 Another buyer cannot read the order', '/orders/' + paidOrder.id, 404, other);
  await handleOrderCreated(paymentDb, orderEvents[0]);
  await handleOrderCreated(paymentDb, orderEvents[0]);
  assert.equal((await paymentDb.query('SELECT id FROM payment')).rows.length, 1);
  assert.equal((await paymentDb.query('SELECT id FROM provider_jobs')).rows.length, 1);
  record('04 Actual order.created delivered twice to Payment consumer', { payments: 1, providerJobs: 1 });
  const provider = await runProviderWorker(paymentDb, xendit);
  assert.equal(provider.succeeded, 1);
  const ready = await call('05 Buyer reads mock payment URL through Gateway', '/payments?orderId=' + paidOrder.id, 200, buyer);
  assert.equal(ready.body.status, 'READY'); assert.match(ready.body.paymentUrl, /^https:\/\/mock\.xendit\.co\//);
  await call('06 Another buyer cannot read the payment', '/payments?orderId=' + paidOrder.id, 404, other);
  const payload = { id: `mock-inv-${paidOrder.id}`, external_id: paidOrder.id, status: 'PAID', amount: paidOrder.totalAmount };
  await call('07 Invalid callback token rejected', '/webhooks/xendit', 401, undefined, payload, 'POST', undefined, 'wrong-token');
  assert.equal(confirmations, 0);
  const success = await call('08 Valid callback token and mocked Invoice API settle payment', '/webhooks/xendit', 200, undefined, payload, 'POST', undefined, paymentEnv.XENDIT_CALLBACK_TOKEN);
  assert.equal(success.body.paymentStatus, 'SUCCEEDED');
  const duplicate = await call('09 Duplicate callback creates no extra payment event', '/webhooks/xendit', 200, undefined, payload, 'POST', undefined, paymentEnv.XENDIT_CALLBACK_TOKEN);
  assert.equal(duplicate.body.duplicate, true);
  const queue = new MockQueue();
  assert.equal((await runOutboxRelay(paymentDb, queue)).published, 1);
  assert.equal((await runOutboxRelay(paymentDb, queue)).published, 0);
  assert.equal(queue.calls.length, 1);
  const event = queue.calls[0].message;
  const delivery = async () => {
    let acknowledgements = 0, retries = 0;
    const batch = { queue: 'payment-events', messages: [{ id: 'isolated-message', body: event, timestamp: new Date(), attempts: 1,
      ack: () => { acknowledgements++; }, retry: () => { retries++; } }], ackAll() {}, retryAll() {} } as unknown as MessageBatch<unknown>;
    await consumePaymentEvents(batch, orderEnv, { database });
    assert.equal(acknowledgements, 1); assert.equal(retries, 0);
  };
  await delivery(); await delivery();
  assert.equal((await orderDb.query('SELECT * FROM order_inbox')).rows.length, 1);
  assert.equal((await store.get('p-1'))!.onHand, 8); assert.equal((await store.get('p-1'))!.reserved, 0);
  record('10 Actual payment.succeeded delivered twice commits stock once', { inbox: 1, onHand: 8, reserved: 0 });
  assert.equal((await call('11 Buyer reads PAID order', '/orders/' + paidOrder.id, 200, buyer)).body.status, 'PAID');
  assert.equal((await call('12 Seller ships paid order', '/orders/' + paidOrder.id + '/ship', 200, seller, undefined, 'POST')).body.status, 'SHIPPED');
  assert.equal((await call('13 Buyer completes shipped order', '/orders/' + paidOrder.id + '/complete', 200, buyer, undefined, 'POST')).body.status, 'COMPLETED');
  const cancelled = (await call('14 Create a separate unpaid order', '/orders', 201, buyer, { items: [{ productId: 'p-1', quantity: 1 }] }, 'POST', crypto.randomUUID())).body;
  const created = orderEvents.find(e => e.type === 'order.created' && e.aggregateId === cancelled.id);
  assert.ok(created); await handleOrderCreated(paymentDb, created);
  assert.equal((await call('15 Buyer cancels unpaid order and releases reservation', '/orders/' + cancelled.id + '/cancel', 200, buyer, undefined, 'POST')).body.status, 'CANCELLED');
  const cancellation = orderEvents.find(e => e.type === 'order.cancelled' && e.aggregateId === cancelled.id);
  assert.ok(cancellation); await handleOrderCancelled(paymentDb, cancellation); await handleOrderCancelled(paymentDb, cancellation);
  assert.equal((await paymentDb.query<{ status: string }>('SELECT status FROM payment WHERE order_id=$1', [cancelled.id])).rows[0].status, 'CANCELLED');
  assert.equal((await store.get('p-1'))!.reserved, 0); assert.equal((await store.get('p-1'))!.onHand, 8);
  record('16 Actual order.cancelled reaches Payment without stock loss', { paymentStatus: 'CANCELLED', onHand: 8, reserved: 0 });
  passed = true;
} catch (error) {
  console.error('FAIL Marketplace local demo:', error instanceof Error ? error.message : 'Unknown error');
  process.exitCode = 1;
} finally {
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const scope = 'Actual Gateway, Auth token/JWKS, Catalog reservation, Order API/consumer and Payment handlers in-process. Separate PGlite Order/Payment databases, memory Catalog, generated JWT, mocked service-binding transport, in-memory Queue delivery, mock Snap and mock Status API. No Neon, Google login, socket HTTP, Cloudflare Queue delivery or real Xendit transaction.';
  const report = { checkedAt, revision, passed, scope, productionDataMutated: false, completedSteps: steps.length, steps };
  await mkdir(output, { recursive: true });
  await writeFile(new URL('report.json', output), JSON.stringify(report, null, 2) + '\n');
  await writeFile(new URL('report.md', output), [
    '# Bukti integrasi marketplace lokal', '', `Waktu UTC: ${checkedAt}`, '', `Revisi: ${revision} (termasuk perubahan script pada working tree).`, '',
    `Hasil: **${passed ? 'PASS' : 'FAIL'}**, ${steps.length}/16 langkah.`, '', scope, '',
    'Token, signature dan key tidak ditulis ke laporan. URL mock bukan halaman pembayaran yang dapat digunakan.', '',
    ...steps.flatMap(step => [`## ${step.name}`, '', '```json', JSON.stringify(step.evidence, null, 2), '```', '']),
  ].join('\n'));
  await Promise.all([orderDb.close(), paymentDb.close()]);
  console.log(JSON.stringify({ passed, completedSteps: steps.length, report: '.local/marketplace-demo/report.md', productionDataMutated: false }));
}
