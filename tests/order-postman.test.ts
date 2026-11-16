import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { exportJWK, generateKeyPair } from 'jose';
import newman from 'newman';
import { issueToken, type Identity } from '../packages/security/src/index.js';
import { createOrderApp, type OrderEnv } from '../services/order/src/index.js';
import type { Database } from '../services/order/src/database.js';
import { createGatewayApp, type GatewayEnv } from '../gateway/src/index.js';
import { consumeWindow, type Counter } from '../gateway/src/rate-limit.js';
import { createAuthApp } from '../services/auth/src/index.js';
import type { AuthEnv } from '../services/auth/src/types.js';
import { fakeCatalog } from './helpers/fake-catalog.js';

// Runs postman/order.postman_collection.json with Newman against the real gateway and Order code
// (PGlite and a contract-following fake Catalog), so the collection stays correct for the online run.
const pg = new PGlite();
after(() => pg.close());
const database: Database = {
  query: async (sql, values) => pg.query<any>(sql, values), close: async () => {},
  transaction: work => pg.transaction(tx => work({ query: (sql, values) => tx.query<any>(sql, values) })),
};

await pg.exec(await readFile(new URL('../services/order/migrations/001_orders.sql', import.meta.url), 'utf8'));

// Starts the real gateway, Auth and Order on a loopback port and runs one collection against it with Newman.
async function runCollection(file: string, extra: (base: string, values: Record<string, string>) => Promise<Record<string, string>> = async () => ({})) {
  const keys = await generateKeyPair('RS256', { extractable: true });
  const env: OrderEnv & { JWT_ISSUER: string; JWT_AUDIENCE: string; JWT_PUBLIC_JWK: string; JWT_PRIVATE_JWK: string } = {
    APP_ENV: 'test', JWT_ISSUER: 'http://127.0.0.1:3001', JWT_AUDIENCE: 'umkm-api',
    JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(keys.publicKey), kid: 'postman-test' }),
    JWT_PRIVATE_JWK: JSON.stringify({ ...await exportJWK(keys.privateKey), kid: 'postman-test' }),
  };
  const authEnv: AuthEnv = { APP_ENV: 'test', JWT_ISSUER: env.JWT_ISSUER, JWT_AUDIENCE: env.JWT_AUDIENCE, JWT_PUBLIC_JWK: env.JWT_PUBLIC_JWK,
    JWT_PRIVATE_JWK: env.JWT_PRIVATE_JWK, SESSION_SECRET: 'postman-tests-only-session-secret-32-chars', OAUTH_CALLBACK_URL: 'http://127.0.0.1:3000/auth/callback' };
  const auth = createAuthApp();
  const { catalog } = fakeCatalog();
  const order = createOrderApp({ database, catalog });
  const counters = new Map<string, Counter>();
  const gatewayEnv: GatewayEnv = {
    APP_ENV: 'test', JWT_ISSUER: env.JWT_ISSUER, JWT_AUDIENCE: env.JWT_AUDIENCE, RATE_LIMIT: '1000', RATE_LIMITER: {} as DurableObjectNamespace,
    AUTH: { fetch: async request => auth.fetch(request, authEnv as never) }, CATALOG: { fetch: async () => new Response(null, { status: 503 }) },
    ORDER: { fetch: async request => order.fetch(request, env) },
  };
  const gateway = createGatewayApp({ consume: async key => {
    const result = consumeWindow(counters.get(key), Date.now(), 1000, 10000);
    counters.set(key, result.counter);
    return result.decision;
  } });
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(name, value);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const response = await gateway.fetch(new Request(`http://127.0.0.1${req.url}`, { method: req.method, headers, body }), gatewayEnv);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const token = (sub: string, role: Identity['role'], scope: string) => issueToken({ sub, role, scope }, env);
    const values = {
      gateway_base_url: `http://127.0.0.1:${port}`,
      buyer_token: await token('test:buyer', 'buyer', 'read:catalog'),
      other_buyer_token: await token('test:other-buyer', 'buyer', 'read:catalog'),
      seller_token: await token('demo:seller-d', 'seller', 'read:catalog write:catalog'),
      product_id: 'p-2', other_shop_product_id: 'p-9',
    };
    Object.assign(values, await extra(values.gateway_base_url, values));
    const environment = { name: 'test', values: Object.entries(values).map(([key, value]) => ({ key, value, enabled: true })) };
    const collection = JSON.parse(await readFile(new URL(`../postman/${file}`, import.meta.url), 'utf8'));
    const summary = await new Promise<import('newman').Summary>((resolve, reject) => newman.run({ collection, environment, reporters: [] },
      (error, result) => error ? reject(error) : resolve(result)));
    const failures = summary.run.failures.map(failure => `${failure.source?.name}: ${failure.error?.test ?? failure.error?.message}`);
    assert.deepEqual(failures, []);
    return summary.run.stats;
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('Postman Order collection passes against the gateway and Order', async () => {
  const stats = await runCollection('order.postman_collection.json');
  assert.equal(stats.requests.total, 22);
  assert.ok(stats.assertions.total >= 50);
});

// Payment is not part of this harness, so the order is checked out through the gateway and then marked PAID in
// the database, the state Order reaches after payment.succeeded commits the stock.
test('Postman after-payment collection ships and completes a PAID order', async () => {
  const stats = await runCollection('order-paid-flow.postman_collection.json', async (base, values) => {
    const created = await fetch(`${base}/orders`, {
      method: 'POST', body: JSON.stringify({ items: [{ productId: values.product_id, quantity: 1 }] }),
      headers: { Authorization: `Bearer ${values.buyer_token}`, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    });
    assert.equal(created.status, 201);
    const { id } = await created.json() as { id: string };
    await pg.query(`UPDATE order_orders SET status = 'PAID', paid_at = now() WHERE id = $1`, [id]);
    return { paid_order_id: id };
  });
  assert.equal(stats.requests.total, 15);
  assert.ok(stats.assertions.total >= 35);
});
