// Test stack for the PyTest API suite and the Selenium browser suite (tests-py/).
// Runs the real gateway, Auth (database mode), Catalog, Order and Payment handlers in one process:
// Auth, Order and Payment use in-memory PGlite, Catalog uses its memory store, and events move between
// Order and Payment through the real consumers instead of Cloudflare Queues. Nothing cloud-hosted is contacted.
//
//   node --import tsx scripts/test-stack.ts
//
// Gateway:  http://127.0.0.1:3000 (STACK_GATEWAY_PORT), CORS for http://127.0.0.1:5173 (STACK_FRONTEND_ORIGIN)
// Control:  http://127.0.0.1:3999 (STACK_CONTROL_PORT), test-only, loopback only:
//   GET  /health                      readiness
//   GET  /tokens                      fresh JWTs for the demo identities
//   POST /login-as {"identity":"..."} identity returned by the stubbed browser login
//   POST /pay {"orderId","outcome"}   sends a provider callback with the callback token through the gateway
//                                     (outcome: settlement, deny, cancel or expire)
//   GET  /stock/{productId}           Catalog onHand, reserved and available
// Google login cannot run in CI, so GET /auth/login?ui=1 answers like the real popup with a token for the
// selected identity. Everything after login (JWT checks, roles, ownership) runs through the real code.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { Hono } from 'hono';
import { exportJWK, generateKeyPair } from 'jose';
import { createGatewayApp, type GatewayEnv } from '../gateway/src/index.js';
import { consumeWindow, type Counter } from '../gateway/src/rate-limit.js';
import { createAuthApp } from '../services/auth/src/index.js';
import type { AuthEnv } from '../services/auth/src/types.js';
import type { Database as AuthDatabase } from '../services/auth/src/accounts.js';
import { orderClientScopes } from '../services/auth/src/service-scopes.js';
import { hashSecret, issueToken, type Identity } from '../packages/security/src/index.js';
import { createCatalogApp } from '../services/catalog/src/index.js';
import { createMemoryStore } from '../services/catalog/src/store.js';
import type { CatalogEnv } from '../services/catalog/src/types.js';
import { consumePaymentEvents, createOrderApp, type OrderEnv } from '../services/order/src/index.js';
import type { Database as OrderDatabase } from '../services/order/src/database.js';
import { handleOrderCancelled, handleOrderCreated } from '../services/payment/src/consumers/order-events.js';
import type { XenditClient } from '../services/payment/src/lib/xendit-client.js';
import { MockQueue } from '../services/payment/src/lib/queue-adapter.js';
import { runProviderWorker } from '../services/payment/src/jobs/provider-worker.js';
import { buildPaymentEvent, writeOutboxEvent } from '../services/payment/src/lib/outbox.js';
import { runOutboxRelay } from '../services/payment/src/relay/outbox-relay.js';
import { registerPaymentsRoute } from '../services/payment/src/routes/payments.js';
import { registerWebhooksRoute } from '../services/payment/src/routes/webhooks.js';
import type { Env as PaymentEnv } from '../services/payment/src/lib/db.js';

const gatewayPort = Number(process.env.STACK_GATEWAY_PORT ?? 3000);
const controlPort = Number(process.env.STACK_CONTROL_PORT ?? 3999);
const frontendOrigin = process.env.STACK_FRONTEND_ORIGIN ?? 'http://127.0.0.1:5173';
const gatewayUrl = `http://127.0.0.1:${gatewayPort}`;

async function migrate(db: PGlite, directory: string) {
  for (const name of (await readdir(directory)).filter(file => /^\d+.*\.sql$/.test(file)).sort()) {
    await db.exec(await readFile(`${directory}/${name}`, 'utf8'));
  }
}
const authDb = new PGlite(), orderDb = new PGlite(), paymentDb = new PGlite();
await migrate(authDb, 'services/auth/migrations');
await migrate(orderDb, 'services/order/migrations');
await migrate(paymentDb, 'services/payment/migrations');
const adapter = (pg: PGlite): AuthDatabase & OrderDatabase => ({
  query: (sql: string, values?: any[]) => pg.query<any>(sql, values), close: async () => {},
  transaction: (work: any) => pg.transaction(tx => work({ query: (sql: string, values?: any[]) => tx.query<any>(sql, values) })),
}) as any;
const authDatabase = adapter(authDb), orderDatabase = adapter(orderDb);

// Demo identities. Seller IDs match the shop owners in the Catalog memory store.
const roleScopes = { buyer: 'read:catalog', seller: 'read:catalog write:catalog', admin: 'read:catalog write:catalog manage:accounts' } as const;
const people: Record<string, { sub: string; role: 'buyer' | 'seller' | 'admin'; name: string }> = {
  buyer: { sub: 'demo:buyer', role: 'buyer', name: 'Pembeli Uji' },
  other_buyer: { sub: 'demo:other-buyer', role: 'buyer', name: 'Pembeli Lain' },
  applicant: { sub: 'demo:applicant', role: 'buyer', name: 'Calon Seller' },
  seller: { sub: 'demo:seller-d', role: 'seller', name: 'Seller Kedai Rumpun' },
  other_seller: { sub: 'demo:seller-other', role: 'seller', name: 'Seller Rumah Laras' },
  admin: { sub: 'demo:admin', role: 'admin', name: 'Admin Uji' },
};
for (const [key, person] of Object.entries(people)) {
  await authDb.query(`INSERT INTO auth_users(id, google_sub, email, display_name, role) VALUES ($1, $2, $3, $4, $5)`,
    [person.sub, `stack-${key}`, `${key.replace('_', '-')}@example.test`, person.name, person.role]);
}

const keys = await generateKeyPair('RS256', { extractable: true });
const clientSecret = crypto.randomUUID();
const authEnv: AuthEnv = {
  APP_ENV: 'test', JWT_ISSUER: gatewayUrl, JWT_AUDIENCE: 'umkm-api',
  JWT_PRIVATE_JWK: JSON.stringify({ ...await exportJWK(keys.privateKey), kid: 'test-stack' }),
  JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(keys.publicKey), kid: 'test-stack' }),
  SESSION_SECRET: 'test-stack-only-session-secret-32-characters', OAUTH_CALLBACK_URL: `${gatewayUrl}/auth/callback`,
  FRONTEND_ORIGIN: frontendOrigin, ALLOWED_ORIGINS: frontendOrigin, AUTH_STORAGE: 'postgres', ADMIN_GOOGLE_SUBJECTS: '[]',
  SERVICE_CLIENTS_JSON: JSON.stringify([{ clientId: 'order-service', secretHash: await hashSecret(clientSecret), scopes: orderClientScopes }]),
};
const tokenFor = (name: string) => {
  const person = people[name];
  if (!person) throw new Error(`unknown identity ${name}`);
  return issueToken({ sub: person.sub, role: person.role, scope: roleScopes[person.role] } as Identity, authEnv);
};
let loginIdentity = 'buyer';

const auth = createAuthApp({ database: authDatabase });
const store = createMemoryStore();
const catalog = createCatalogApp({ store });
const catalogEnv: CatalogEnv = { ...authEnv, CATALOG_STORAGE: 'memory' } as CatalogEnv;
const authBinding = {
  async fetch(request: Request) {
    const url = new URL(request.url);
    if (url.pathname === '/auth/login' && url.searchParams.get('ui') === '1') {
      const message = JSON.stringify({ type: 'umkm:login', access_token: await tokenFor(loginIdentity) });
      return new Response(`<!doctype html><script>window.opener.postMessage(${message}, ${JSON.stringify(frontendOrigin)});</script>`,
        { headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    return auth.fetch(request, authEnv);
  },
};
const catalogBinding = { fetch: (request: Request) => catalog.fetch(request, catalogEnv) };

const orderEvents: any[] = [], pending: Promise<unknown>[] = [];
const orderEnv: OrderEnv = {
  ...authEnv, ORDER_CLIENT_ID: 'order-service', ORDER_CLIENT_SECRET: clientSecret,
  AUTH: authBinding, CATALOG: catalogBinding,
  ORDER_EVENTS: { send: async body => { orderEvents.push(structuredClone(body)); } },
} as OrderEnv;
const context = { waitUntil: (work: Promise<unknown>) => { pending.push(work); }, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
const order = createOrderApp({ database: orderDatabase });

// Provider double: returns a checkout URL on the Xendit Test Mode host and reports the status chosen through /pay.
const notified = new Map<string, { status: string; amount: number }>();
const provider: XenditClient = {
  async createInvoice(params) {
    const ref = `stack-${params.orderId}`;
    return { ok: true, invoiceId: ref, invoiceUrl: `https://checkout-staging.xendit.co/web/${ref}`, providerRef: ref };
  },
  // The webhook route confirms a callback against the provider; here the provider is whatever /pay last announced.
  async getInvoiceStatus(invoiceId) {
    const orderId = invoiceId.replace(/^stack-/, '');
    const known = notified.get(orderId);
    if (!known) return { ok: false, permanent: true, error: 'unknown invoice' };
    return { ok: true, status: known.status, externalId: orderId, snapshot: { id: invoiceId, externalId: orderId, status: known.status, amount: known.amount, paidAmount: known.status === 'PAID' ? known.amount : undefined, currency: 'IDR' } };
  },
  async expireInvoice() { return { ok: true }; },
};
const callbackToken = `stack-${crypto.randomUUID()}`;
const paymentEnv: PaymentEnv = { ...authEnv, XENDIT_SECRET_KEY: `stack-${crypto.randomUUID()}`, XENDIT_CALLBACK_TOKEN: callbackToken } as PaymentEnv;
const payment = new Hono<{ Bindings: PaymentEnv }>();
registerPaymentsRoute(payment, () => ({ database: paymentDb as any }));
registerWebhooksRoute(payment, () => ({ database: paymentDb as any }), { xenditClient: provider });

const counters = new Map<string, Counter>();
const gatewayEnv: GatewayEnv = {
  APP_ENV: 'test', JWT_ISSUER: authEnv.JWT_ISSUER, JWT_AUDIENCE: authEnv.JWT_AUDIENCE, ALLOWED_ORIGINS: frontendOrigin,
  AUTH: authBinding, CATALOG: catalogBinding,
  ORDER: { fetch: (request: Request) => order.fetch(request, orderEnv, context) },
  PAYMENT: { fetch: (request: Request) => payment.fetch(request, paymentEnv) },
  RATE_LIMITER: {} as DurableObjectNamespace,
} as GatewayEnv;
// Real windowed counter with a high limit, so suites do not trip the production limit of 20 per 10 seconds.
const gateway = createGatewayApp({ log: () => {}, consume: async key => {
  const result = consumeWindow(counters.get(key), Date.now(), 1000, 10000);
  counters.set(key, result.counter);
  return result.decision;
} });

// Moves events the way the queues would: Order outbox -> Payment consumer -> provider worker -> Payment outbox -> Order consumer.
let chain: Promise<void> = Promise.resolve();
function pump() {
  chain = chain.then(async () => {
    while (pending.length) await Promise.all(pending.splice(0));
    while (orderEvents.length) {
      const event = orderEvents.shift();
      if (event.type === 'order.created') await handleOrderCreated(paymentDb as any, event);
      else if (event.type === 'order.cancelled') await handleOrderCancelled(paymentDb as any, event);
    }
    await runProviderWorker(paymentDb as any, provider);
    const queue = new MockQueue();
    await runOutboxRelay(paymentDb as any, queue);
    for (const call of queue.calls) {
      const batch = { queue: 'payment-events', messages: [{ id: crypto.randomUUID(), body: call.message, timestamp: new Date(), attempts: 1,
        ack() {}, retry() {} }], ackAll() {}, retryAll() {} } as unknown as MessageBatch<unknown>;
      await consumePaymentEvents(batch, orderEnv, { database: orderDatabase });
    }
  }).catch(error => console.error(JSON.stringify({ level: 'error', component: 'test-stack-pump', error: String(error) })));
  return chain;
}
setInterval(() => { void pump(); }, 1000).unref();

async function body(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return chunks.length ? Buffer.concat(chunks) : undefined;
}
async function reply(res: ServerResponse, response: Response) {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, name) => { headers[name] = value; });
  res.writeHead(response.status, headers);
  res.end(Buffer.from(await response.arrayBuffer()));
}

createServer(async (req, res) => {
  try {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (typeof value === 'string') headers.set(name, value);
      else if (Array.isArray(value)) headers.set(name, value.join(', '));
    }
    const raw = await body(req);
    const response = await gateway.fetch(new Request(`${gatewayUrl}${req.url}`, { method: req.method, headers, body: raw }), gatewayEnv);
    await pump();
    await reply(res, response);
  } catch (error) {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'TEST_STACK_ERROR', message: String(error) } }));
  }
}).listen(gatewayPort, '127.0.0.1');

// A Xendit invoice ends as PAID or EXPIRED. The older outcome names of the control API map onto those; deny and cancel have no
// Xendit invoice status, so they publish the payment.failed event directly and test how Order reacts to it.
const outcomes: Record<string, string> = { settlement: 'PAID', expire: 'EXPIRED' };
const failures: Record<string, 'DENIED' | 'CANCELLED'> = { deny: 'DENIED', cancel: 'CANCELLED' };
createServer(async (req, res) => {
  const send = (status: number, data: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
  try {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${controlPort}`);
    const input = req.method === 'POST' ? JSON.parse((await body(req))?.toString() || '{}') : {};
    if (req.method === 'GET' && url.pathname === '/health') return send(200, { status: 'ok', gateway: gatewayUrl });
    if (req.method === 'GET' && url.pathname === '/tokens') {
      return send(200, Object.fromEntries(await Promise.all(Object.keys(people).map(async name => [name, await tokenFor(name)]))));
    }
    if (req.method === 'POST' && url.pathname === '/login-as') {
      if (!people[input.identity]) return send(400, { error: 'unknown identity' });
      loginIdentity = input.identity;
      return send(200, { identity: loginIdentity });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/stock/')) {
      const product = await store.get(decodeURIComponent(url.pathname.slice('/stock/'.length)));
      return product ? send(200, { onHand: product.onHand, reserved: product.reserved, available: product.onHand - product.reserved })
        : send(404, { error: 'unknown product' });
    }
    if (req.method === 'POST' && url.pathname === '/pay') {
      const outcome = input.outcome ?? 'settlement';
      if (!outcomes[outcome] && !failures[outcome]) return send(400, { error: 'unknown outcome' });
      await pump();
      const row = (await orderDb.query<{ total_amount: number }>('SELECT total_amount FROM order_orders WHERE id = $1', [input.orderId])).rows[0];
      if (!row) return send(404, { error: 'unknown order' });
      if (failures[outcome]) {
        const record = (await paymentDb.query<{ id: string; order_id: string; amount: number; currency: string }>(
          'SELECT id, order_id, amount, currency FROM payment WHERE order_id = $1', [input.orderId])).rows[0];
        if (!record) return send(404, { error: 'no payment for this order' });
        await paymentDb.query("UPDATE payment SET status = 'FAILED', updated_at = NOW() WHERE id = $1", [record.id]);
        await writeOutboxEvent(paymentDb as any, buildPaymentEvent(record, 'payment.failed', failures[outcome]));
        await pump(); await pump();
        return send(200, { status: 'OK', paymentStatus: 'FAILED', duplicate: false });
      }
      const amount = Number(row.total_amount), status = outcomes[outcome], invoiceId = `stack-${input.orderId}`;
      notified.set(input.orderId, { status, amount });
      const notification = { id: invoiceId, external_id: input.orderId, status, amount };
      const response = await gateway.fetch(new Request(`${gatewayUrl}/webhooks/xendit`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-callback-token': callbackToken }, body: JSON.stringify(notification) }), gatewayEnv);
      await pump(); await pump();
      return send(response.status, await response.json());
    }
    send(404, { error: 'not found' });
  } catch (error) {
    send(500, { error: String(error) });
  }
}).listen(controlPort, '127.0.0.1');

console.log(JSON.stringify({ level: 'info', component: 'test-stack', gateway: gatewayUrl, control: `http://127.0.0.1:${controlPort}`, frontendOrigin }));
