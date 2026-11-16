import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { PGlite } from '@electric-sql/pglite';
import { Hono } from 'hono';
import { generateKeyPair, exportJWK } from 'jose';
import { createGatewayApp, type GatewayEnv } from '../gateway/src/index.js';
import { createAuthApp } from '../services/auth/src/index.js';
import type { AuthEnv } from '../services/auth/src/types.js';
import { issueToken } from '../packages/security/src/index.js';
import { handleOrderCreated } from '../services/payment/src/consumers/order-events.js';
import { MockMidtransClient } from '../services/payment/src/lib/midtrans-client.js';
import { MockQueue } from '../services/payment/src/lib/queue-adapter.js';
import { runProviderWorker } from '../services/payment/src/jobs/provider-worker.js';
import { runOutboxRelay } from '../services/payment/src/relay/outbox-relay.js';
import { registerPaymentsRoute } from '../services/payment/src/routes/payments.js';
import { registerWebhooksRoute } from '../services/payment/src/routes/webhooks.js';
import { computeSignature } from '../services/payment/src/lib/midtrans-signature.js';
import type { Env } from '../services/payment/src/lib/db.js';

const root = new URL('../', import.meta.url);
const output = new URL('.local/payment-demo/', root);
const pg = new PGlite();
const steps: { name: string; evidence: unknown }[] = [];
const record = (name: string, evidence: unknown) => { steps.push({ name, evidence }); console.log(`PASS ${name}`); };
const checkedAt = new Date().toISOString();
let passed = false;
try {
  await pg.exec(await readFile(new URL('services/payment/migrations/001_payment_tables.sql', root), 'utf8'));
  await pg.exec(await readFile(new URL('services/payment/migrations/002_xendit_invoice_expiry.sql', root), 'utf8'));
  const event = JSON.parse(await readFile(new URL('packages/events/examples/order.created.json', root), 'utf8'));
  event.occurredAt = checkedAt;
  event.data.buyerId = 'demo:payment-buyer';
  event.data.expiresAt = new Date(Date.now() + 3600000).toISOString();
  const orderId = event.data.orderId;
  const count = async (table: 'payment' | 'provider_jobs' | 'inbox' | 'outbox' | 'webhook_events') =>
    Number((await pg.query<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);
  const state = async () => (await pg.query<{ status: string }>('SELECT status FROM payment WHERE order_id=$1', [orderId])).rows[0].status;

  await handleOrderCreated(pg, event);
  assert.equal(await state(), 'PENDING');
  assert.equal(await count('payment'), 1);
  assert.equal(await count('provider_jobs'), 1);
  record('01 order.created -> PENDING payment and provider job', { event, status: await state() });
  await handleOrderCreated(pg, event);
  assert.equal(await count('payment'), 1);
  assert.equal(await count('provider_jobs'), 1);
  assert.equal(await count('inbox'), 1);
  record('02 Duplicate order event creates no extra payment or job', { payments: 1, jobs: 1, inbox: 1 });

  const provider = await runProviderWorker(pg, new MockMidtransClient('success'));
  assert.equal(provider.succeeded, 1);
  assert.equal(await state(), 'READY');
  record('03 Mock Snap provider -> READY', provider);

  const pair = await generateKeyPair('RS256', { extractable: true });
  const authEnv: AuthEnv = { APP_ENV: 'test', JWT_ISSUER: 'https://demo-auth.example.test', JWT_AUDIENCE: 'umkm-api',
    JWT_PRIVATE_JWK: JSON.stringify({ ...await exportJWK(pair.privateKey), kid: 'demo-payment-key' }),
    JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(pair.publicKey), kid: 'demo-payment-key' }),
    SESSION_SECRET: 'isolated-demo-payment-session-secret-32-characters', OAUTH_CALLBACK_URL: 'https://demo-auth.example.test/auth/callback' };
  const paymentEnv: Env = { ...authEnv, MIDTRANS_SERVER_KEY: 'isolated-demo-signature-key', MIDTRANS_IS_PRODUCTION: 'false' };
  const payment = new Hono<{ Bindings: Env }>();
  const factory = () => ({ database: pg });
  registerPaymentsRoute(payment, factory);
  let confirmations = 0;
  registerWebhooksRoute(payment, factory, { statusConfirmer: async (id, key, production) => {
    assert.equal(id, orderId); assert.equal(key, paymentEnv.MIDTRANS_SERVER_KEY); assert.equal(production, false);
    confirmations++;
    return { ok: true, snapshot: { orderId, transactionId: 'demo-midtrans-transaction', statusCode: '200',
      grossAmount: '70000.00', transactionStatus: 'settlement', fraudStatus: 'accept' } };
  } });
  const auth = createAuthApp();
  const gatewayEnv: GatewayEnv = { APP_ENV: 'test', JWT_ISSUER: authEnv.JWT_ISSUER, JWT_AUDIENCE: authEnv.JWT_AUDIENCE,
    AUTH: { fetch: async r => auth.fetch(r, authEnv) }, CATALOG: { fetch: async () => new Response(null, { status: 404 }) },
    PAYMENT: { fetch: async r => payment.fetch(r, paymentEnv) }, RATE_LIMITER: {} as DurableObjectNamespace };
  const gateway = createGatewayApp({ consume: async () => ({ allowed: true, retryAfter: 10 }), log: () => {} });
  const token = (sub: string) => issueToken({ sub, role: 'buyer', scope: 'read:catalog' }, authEnv);
  const call = async (name: string, path: string, expected: number, init?: RequestInit, verify?: (body: any) => void) => {
    const response = await gateway.request(`https://demo-gateway.example.test${path}`, init, gatewayEnv);
    const body = await response.json();
    assert.equal(response.status, expected);
    assert.ok(response.headers.get('x-correlation-id'));
    verify?.(body);
    record(name, { method: init?.method || 'GET', path, httpStatus: response.status,
      correlationId: response.headers.get('x-correlation-id'), response: body });
    return body;
  };
  const path = `/payments?orderId=${orderId}`;
  const buyerHeaders = { Authorization: `Bearer ${await token(event.data.buyerId)}` };
  await call('04 Buyer reads mock payment URL through Gateway', path, 200, { headers: buyerHeaders }, body => {
    assert.equal(body.status, 'READY'); assert.equal(body.orderId, orderId); assert.equal(body.amount, 70000);
    assert.match(body.paymentUrl, /^https:\/\/mock\.midtrans\//);
  });
  await call('05 Anonymous lookup denied', path, 401);
  await call('06 Other buyer cannot read this payment', path, 404, { headers: { Authorization: `Bearer ${await token('demo:other-buyer')}` } });
  const payload = { order_id: orderId, status_code: '200', gross_amount: '70000.00', transaction_id: 'demo-midtrans-transaction',
    transaction_status: 'settlement', signature_key: await computeSignature({ orderId, statusCode: '200', grossAmount: '70000.00', serverKey: paymentEnv.MIDTRANS_SERVER_KEY! }) };
  const notification = (body: object): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  await call('07 Invalid webhook signature denied', '/webhooks/midtrans', 401, notification({ ...payload, signature_key: '0'.repeat(128) }), body => assert.equal(body.error.code, 'INVALID_SIGNATURE'));
  assert.equal(await state(), 'READY'); assert.equal(await count('outbox'), 0); assert.equal(confirmations, 0);
  await call('08 Valid signature + mocked Status API -> SUCCEEDED', '/webhooks/midtrans', 200, notification(payload), body => {
    assert.equal(body.paymentStatus, 'SUCCEEDED'); assert.equal(body.duplicate, false);
  });
  assert.equal(await state(), 'SUCCEEDED'); assert.equal(await count('outbox'), 1);
  await call('09 Duplicate webhook acknowledged without extra outbox', '/webhooks/midtrans', 200, notification(payload), body => assert.equal(body.duplicate, true));
  assert.equal(await count('outbox'), 1); assert.equal(await count('webhook_events'), 1);
  await call('10 Buyer sees SUCCEEDED through Gateway', path, 200, { headers: buyerHeaders }, body => assert.equal(body.status, 'SUCCEEDED'));

  const queue = new MockQueue();
  const relay = await runOutboxRelay(pg, queue);
  assert.equal(relay.published, 1); assert.equal(queue.calls.length, 1);
  const published = queue.calls[0].message as { type: string; data: { orderId: string } };
  assert.equal(published.type, 'payment.succeeded'); assert.equal(published.data.orderId, orderId);
  const repeatedRelay = await runOutboxRelay(pg, queue);
  assert.equal(repeatedRelay.published, 0); assert.equal(queue.calls.length, 1);
  assert.equal((await pg.query<{ status: string }>('SELECT status FROM outbox')).rows[0].status, 'SENT');
  record('11 Outbox -> mock Queue; repeated relay sends no extra event', { relay, repeatedRelay, published });
  passed = true;
} catch (error) {
  console.error('FAIL Payment local demo', error instanceof Error ? error.message : 'Unknown error');
  process.exitCode = 1;
} finally {
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const scope = 'In-process Web Request/Response through actual Gateway and Payment handlers; PGlite, fixture JWT, mock Snap, mock Status API and mock Queue. No socket HTTP server, Neon, Google OAuth, Cloudflare Queue delivery, Order API, or real Midtrans payment.';
  const report = { checkedAt, revision, scope, passed, productionDataMutated: false, steps };
  await mkdir(output, { recursive: true });
  await writeFile(new URL('report.json', output), JSON.stringify(report, null, 2) + '\n');
  await writeFile(new URL('report.md', output), [
    '# Bukti demo Payment lokal', '', `Waktu UTC: ${checkedAt}`, '', `Revisi dasar: ${revision} (termasuk script demo di working tree).`, '',
    `Hasil: **${passed ? 'PASS' : 'FAIL'}**, ${steps.length}/11 langkah selesai.`, '', scope, '',
    'Token, signature dan key tidak disertakan dalam bukti. URL mock bukan halaman checkout yang dapat digunakan.', '',
    ...steps.flatMap(step => [`## ${step.name}`, '', '```json', JSON.stringify(step.evidence, null, 2), '```', '']),
  ].join('\n'));
  await pg.close();
  console.log(JSON.stringify({ passed, completedSteps: steps.length, report: '.local/payment-demo/report.md', productionDataMutated: false }));
}
