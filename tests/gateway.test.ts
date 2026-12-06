import { createOrderApp } from '../services/order/src/index.js';
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { exportJWK, generateKeyPair } from 'jose';
import { getIntrospectionQuery } from 'graphql';
import { createGatewayApp, type GatewayEnv, type ServiceBinding } from '../gateway/src/index.js';
import { consumeWindow, type Counter } from '../gateway/src/rate-limit.js';
import { createAuthApp } from '../services/auth/src/index.js';
import type { AuthEnv } from '../services/auth/src/types.js';
import { createCatalogApp } from '../services/catalog/src/index.js';
import type { CatalogEnv } from '../services/catalog/src/types.js';
import { hashSecret, issueToken } from '../packages/security/src/index.js';

let authEnv: AuthEnv;
let catalogEnv: CatalogEnv;
const partnerKey = 'gateway-test-partner-key-with-scope';
before(async () => {
  const pair = await generateKeyPair('RS256', { extractable: true });
  const shared = {
    APP_ENV: 'test' as const, JWT_ISSUER: 'http://127.0.0.1:3001', JWT_AUDIENCE: 'umkm-api',
    JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(pair.publicKey), kid: 'gateway-test' }),
  };
  authEnv = { ...shared, JWT_PRIVATE_JWK: JSON.stringify({ ...await exportJWK(pair.privateKey), kid: 'gateway-test' }),
    SESSION_SECRET: 'gateway-tests-only-session-secret-32-characters', OAUTH_CALLBACK_URL: 'http://127.0.0.1:3000/auth/callback' };
  catalogEnv = { ...shared, CATALOG_STORAGE: 'memory', PARTNER_KEYS_JSON: JSON.stringify([
    { hash: await hashSecret(partnerKey), shopId: 'shop-d', scope: 'write:stock', expiresAt: new Date(Date.now() + 86400000).toISOString() },
  ]) };
});
function harness(overrides: Partial<GatewayEnv> = {}) {
  const auth = createAuthApp(), catalog = createCatalogApp();
  const counters = new Map<string, Counter>();
  const calls: { binding: string; request: Request }[] = [];
  const logs: object[] = [];
  let clock = Date.now();
  const bind = (name: string, app: typeof auth | typeof catalog, env: AuthEnv | CatalogEnv): ServiceBinding => ({
    fetch: async request => { calls.push({ binding: name, request: request.clone() as Request }); return app.fetch(request, env as never); },
  });
  const env: GatewayEnv = {
    APP_ENV: 'test', AUTH: bind('auth', auth, authEnv), CATALOG: bind('catalog', catalog, catalogEnv),
    RATE_LIMITER: {} as DurableObjectNamespace, JWT_ISSUER: authEnv.JWT_ISSUER, JWT_AUDIENCE: authEnv.JWT_AUDIENCE,
    ALLOWED_ORIGINS: 'http://127.0.0.1:5173,https://studio.apollographql.com', ...overrides,
  };
  const app = createGatewayApp({ now: () => clock, log: entry => logs.push(entry), consume: async key => {
    const result = consumeWindow(counters.get(key), clock, Number(env.RATE_LIMIT || 20), 10000);
    counters.set(key, result.counter);
    return result.decision;
  } });
  return { env, calls, logs, counters, advance: (ms: number) => { clock += ms; },
    request: (path: string, init?: RequestInit) => app.request(`http://gateway.test${path}`, init, env),
    graphql: (query: string, token?: string, headers: Record<string, string> = {}) => app.request('http://gateway.test/graphql', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: JSON.stringify({ query }),
    }, env),
  };
}
const seller = () => issueToken({ sub: 'demo:seller-d', role: 'seller', scope: 'read:catalog write:catalog' }, authEnv);
const buyer = () => issueToken({ sub: 'test:buyer', role: 'buyer', scope: 'read:catalog' }, authEnv);
const query = '{ products(first: 2) { nodes { id name price available shop { id name } } } }';
const mutation = (id: string) => `mutation { updateProduct(input: { id: "${id}", price: 35000 }) { id price } }`;

test('Order/Payment role gates follow the contract before any service call', async () => {
  let calls = 0;
  const binding: ServiceBinding = { fetch: async () => { calls++; return Response.json({ ok: true }); } };
  const h = harness({ ORDER: binding, PAYMENT: binding, RATE_LIMIT: '1000' });
  const tokens = await Promise.all((['buyer', 'seller', 'admin', 'service'] as const).map(role => issueToken({ sub: `role:${role}`, role, scope: 'read:catalog reserve:stock commit:stock release:stock' }, authEnv)));
  const operations: [string, string, string[]][] = [
    ['/orders', 'POST', ['buyer']], ['/orders', 'GET', ['buyer', 'seller']],
    ['/orders/order-1', 'GET', ['buyer', 'seller']], ['/orders/order-1/cancel', 'POST', ['buyer']],
    ['/orders/order-1/ship', 'POST', ['seller']], ['/orders/order-1/complete', 'POST', ['buyer']],
    ['/payments?orderId=order-1', 'GET', ['buyer']],
  ];
  for (const [path, method, roles] of operations) {
    const before = calls;
    assert.equal((await h.request(path, { method })).status, 401);
    assert.equal((await h.request(path, { method, headers: { Authorization: 'Bearer invalid', 'X-Role': roles[0] } })).status, 401);
    assert.equal(calls, before);
    for (const [i, role] of ['buyer', 'seller', 'admin', 'service'].entries()) {
      const previous = calls;
      assert.equal((await h.request(path, { method, headers: { Authorization: `Bearer ${tokens[i]}` } })).status, roles.includes(role) ? 200 : 403, `${method} ${path} ${role}`);
      assert.equal(calls, previous + (roles.includes(role) ? 1 : 0));
    }
  }
});

test('Order proxy preserves checkout idempotency, bytes, query and responses without trusting identity headers', async () => {
  const token = await buyer(), id = crypto.randomUUID(), correlationId = crypto.randomUUID();
  const body = '{ "items": [{"productId":"p-1", "quantity":2}] }';
  let calls = 0;
  const h = harness({ ORDER: { fetch: async request => {
    calls++;
    assert.equal(new URL(request.url).origin, 'https://order.internal');
    assert.equal(new URL(request.url).pathname, '/orders');
    assert.equal(new URL(request.url).search, '?test=bytes');
    assert.equal(request.headers.get('Idempotency-Key'), id);
    assert.equal(request.headers.get('Authorization'), `Bearer ${token}`);
    assert.equal(request.headers.get('X-Correlation-ID'), correlationId);
    for (const header of ['cookie', 'x-api-key', 'x-role', 'x-user-id', 'x-shop-id', 'x-forwarded-host']) assert.equal(request.headers.get(header), null);
    assert.equal(await request.text(), body);
    return Response.json({ id: 'order-1' }, { status: 201, headers: { Location: '/orders/order-1', 'Idempotent-Replayed': 'true' } });
  } } });
  const response = await h.request('/orders?test=bytes', { method: 'POST', headers: {
    Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': id,
    'X-Correlation-ID': correlationId, Origin: 'http://127.0.0.1:5173', Cookie: 'private=value',
    'X-API-Key': 'should-not-forward', 'X-Role': 'admin', 'X-User-ID': 'someone', 'X-Shop-ID': 'other', 'X-Forwarded-Host': 'evil.test',
  }, body });
  assert.equal(response.status, 201); assert.equal(calls, 1);
  assert.equal(response.headers.get('Location'), '/orders/order-1');
  assert.equal(response.headers.get('Idempotent-Replayed'), 'true');
  assert.match(response.headers.get('Access-Control-Expose-Headers')!, /Idempotent-Replayed/);
});

test('Order owns idempotency validation, ownership and transitions; gateway does not retry failures', async () => {
  let calls = 0;
  const h = harness({ ORDER: { fetch: async request => {
    calls++;
    if (new URL(request.url).pathname === '/orders') {
      assert.equal(request.headers.get('Idempotency-Key'), null);
      return Response.json({ error: { code: 'IDEMPOTENCY_KEY_REQUIRED' } }, { status: 400 });
    }
    return Response.json({ error: { code: 'NOT_FOUND' } }, { status: 404 });
  } } });
  const token = await buyer();
  assert.equal((await h.request('/orders', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: '{}' })).status, 400);
  const hidden = await h.request('/orders/hidden', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(hidden.status, 404); assert.equal((await hidden.json() as any).error.code, 'NOT_FOUND');
  assert.equal(calls, 2);
  for (const status of [409, 503]) {
    let attempts = 0;
    const failing = harness({ ORDER: { fetch: async () => { attempts++; return Response.json({ error: { code: status === 409 ? 'INVALID_TRANSITION' : 'CATALOG_UNAVAILABLE' } }, { status }); } } });
    assert.equal((await failing.request('/orders/one/cancel', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: '{}' })).status, status);
    assert.equal(attempts, 1);
  }
});

test('Payment lookup preserves orderId and Xendit webhook bytes without requiring user JWT or forwarding credentials', async () => {
  const notification = '{ "order_id":"order-1", "signature_key":"synthetic-body-marker" }';
  let calls = 0;
  const h = harness({ PAYMENT: { fetch: async request => {
    calls++;
    const url = new URL(request.url);
    assert.equal(url.origin, 'https://payment.internal');
    if (url.pathname === '/payments') {
      assert.equal(url.search, '?orderId=order-1');
      assert.ok(request.headers.get('Authorization'));
      return Response.json({ error: { code: 'NOT_FOUND' } }, { status: 404 });
    }
    assert.equal(url.pathname, '/webhooks/xendit');
    assert.equal(await request.text(), notification);
    for (const header of ['authorization', 'cookie', 'x-api-key', 'x-user-id']) assert.equal(request.headers.get(header), null);
    return Response.json({ error: { code: 'INVALID_CALLBACK_TOKEN' } }, { status: 403 });
  } } });
  assert.equal((await h.request('/payments?orderId=order-1', { headers: { Authorization: `Bearer ${await buyer()}` } })).status, 404);
  const response = await h.request('/webhooks/xendit', { method: 'POST', headers: {
    Authorization: 'Bearer unrelated-invalid-user-token', 'Content-Type': 'application/json', Cookie: 'private=1', 'X-API-Key': 'secret-key', 'X-User-ID': 'admin',
  }, body: notification });
  assert.equal(response.status, 403); assert.equal((await response.json() as any).error.code, 'INVALID_CALLBACK_TOKEN');
  assert.equal(calls, 2);
  assert.ok(!JSON.stringify(h.logs).includes('synthetic-body-marker'));
});

test('Order health mapping, CORS checkout and method allowlists work without publishing internal APIs', async () => {
  const h = harness({ ORDER: { fetch: async request => {
    assert.equal(new URL(request.url).pathname, '/health'); return Response.json({ service: 'order', status: 'ok' });
  } } });
  assert.equal((await h.request('/orders/health')).status, 200);
  const headers = { Origin: 'http://127.0.0.1:5173', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type,idempotency-key' };
  assert.equal((await h.request('/orders', { method: 'OPTIONS', headers })).status, 204);
  assert.equal((await h.request('/orders', { method: 'OPTIONS', headers: { ...headers, 'Access-Control-Request-Headers': 'x-user-id' } })).status, 403);
  assert.equal((await h.request('/payments', { method: 'POST' })).status, 405);
  for (const path of ['/internal/reservations', '/orders/one/refund', '/payments/one', '/webhooks/other', '/orders/one/cancel/extra']) assert.equal((await h.request(path)).status, 404);
});

test('Payment health is publicly routed to the Payment Worker health endpoint', async () => {
  const h = harness({ PAYMENT: { fetch: async request => {
    assert.equal(new URL(request.url).pathname, '/health');
    return Response.json({ service: 'payment-service', status: 'ok' });
  } } });
  const response = await h.request('/payments/health');
  assert.equal(response.status, 200);
  assert.equal((await response.json() as any).service, 'payment-service');
});

test('Prepared service bindings inherit timeout and body limits', async () => {
  let calls = 0;
  const h = harness({ UPSTREAM_TIMEOUT_MS: '10', ORDER: { fetch: async () => { calls++; return new Promise(() => {}); } } });
  const headers = { Authorization: `Bearer ${await buyer()}` };
  assert.equal((await h.request('/orders', { method: 'POST', headers, body: 'x'.repeat(65537) })).status, 413);
  assert.equal(calls, 0);
  assert.equal((await h.request('/orders', { method: 'POST', headers, body: '{}' })).status, 504);
  assert.equal(calls, 1);
});

test('[GW9-02 NFR-API-02] prepared Order/Payment routes fail closed without bindings', async () => {
  const h = harness();
  for (const [path, method] of [
    ['/orders', 'POST'], ['/orders/order-1/ship', 'POST'], ['/orders/order-1/complete', 'POST'],
    ['/payments?orderId=order-1', 'GET'], ['/webhooks/xendit', 'POST'],
  ]) {
    const jwt = path.endsWith('/ship') ? await seller() : await buyer();
    const response = await h.request(path, { method, headers: { Authorization: `Bearer ${jwt}` } });
    assert.equal(response.status, 503);
    const body = await response.json() as any;
    assert.equal(body.error.code, 'SERVICE_NOT_CONFIGURED');
    assert.equal(body.error.correlationId, response.headers.get('X-Correlation-ID'));
  }
  assert.equal(h.calls.filter(call => call.binding !== 'auth').length, 0);
});

test('[GW9-07 NFR-PERF-01] identity quota spans IPs and changing partner keys cannot evade the IP quota', async () => {
  const h = harness({ APP_ENV: 'production', RATE_LIMIT: '2' });
  const token = await buyer();
  for (const ip of ['192.0.2.1', '192.0.2.2']) assert.equal((await h.graphql(query, token, { 'CF-Connecting-IP': ip })).status, 200);
  const blocked = await h.graphql(query, token, { 'CF-Connecting-IP': '192.0.2.3' });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('Retry-After'), '10');
  const partner = harness({ RATE_LIMIT: '2' });
  for (let index = 0; index < 3; index++) {
    const response = await partner.request('/partner/products/p-1/stock', {
      method: 'PATCH', headers: { 'X-API-Key': `unregistered-partner-key-${index}` }, body: '{"onHand":10}',
    });
    assert.equal(response.status, index < 2 ? 401 : 429);
  }
  assert.equal(partner.calls.filter(call => call.binding === 'catalog').length, 2);
});

test('[GW9-06 FR-PTR-01/02 NFR-SEC-04] Catalog rejects expired and revoked partner keys behind gateway without modifying stock', async () => {
  for (const record of [
    { expiresAt: '2000-01-01T00:00:00Z', revoked: false },
    { expiresAt: '2100-01-01T00:00:00Z', revoked: true },
  ]) {
    const catalog = createCatalogApp();
    const env = { ...catalogEnv, PARTNER_KEYS_JSON: JSON.stringify([
      { hash: await hashSecret(partnerKey), shopId: 'shop-d', scope: 'write:stock', ...record },
    ]) };
    const h = harness({ CATALOG: { fetch: async request => catalog.fetch(request, env) } });
    const stock = async () => (await (await h.graphql('{ product(id: "p-1") { available } }')).json() as any).data.product.available;
    const before = await stock();
    const response = await h.request('/partner/products/p-1/stock', {
      method: 'PATCH', headers: { 'X-API-Key': partnerKey, 'Content-Type': 'application/json' }, body: '{"onHand":999}',
    });
    assert.equal(response.status, 401);
    assert.equal(await stock(), before);
  }
});

test('[GW9-02/11 NFR-API-02 NFR-OBS-01] gateway routes Auth/Catalog and exposes liveness without inventing future services', async () => {
  const h = harness();
  const before = Date.now();
  const health = await (await h.request('/health')).json() as any;
  assert.equal(health.stage, 'uas');
  assert.match(health.time, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.ok(Math.abs(Date.parse(health.time) - before) < 5000, 'health time is the current server time');
  assert.equal(h.calls.length, 0);
  assert.equal((await (await h.request('/auth/health')).json() as any).service, 'auth');
  assert.equal((await (await h.request('/catalog/health')).json() as any).service, 'catalog');
  assert.equal((await h.request('/graphql')).status, 200);
  assert.equal((await h.request('/')).status, 200);
  for (const path of ['/orders/one/refund', '/payments/one', '/internal/reservations', '/auth/token/extra', '//evil.test/graphql', '/graphql/extra']) {
    const response = await h.request(path);
    assert.equal(response.status, 404, path);
    assert.equal((await response.json() as any).error.code, 'NOT_FOUND');
  }
  const method = await h.request('/auth/token');
  assert.equal(method.status, 405);
  assert.equal(method.headers.get('Allow'), 'POST, OPTIONS');
});

test('[GW9-03 AR-01 FR-CAT-04/05] anonymous catalog and complete Apollo introspection work through gateway', async () => {
  const h = harness();
  const response = await h.graphql(query);
  assert.equal(response.status, 200);
  assert.equal((await response.json() as any).data.products.nodes.length, 2);
  const introspection = await h.graphql(getIntrospectionQuery());
  assert.equal(introspection.status, 200);
  assert.ok((await introspection.json() as any).data.__schema);
});

test('[GW9-04/12 NFR-SEC-02/03] gateway verifies seller JWT through Auth JWKS; Catalog still enforces scope and ownership', async () => {
  const h = harness();
  const token = await seller();
  assert.equal((await (await h.graphql(mutation('p-1'), token)).json() as any).data.updateProduct.price, 35000);
  assert.equal((await (await h.graphql(mutation('p-2'), token)).json() as any).errors[0].extensions.code, 'FORBIDDEN');
  assert.equal((await (await h.graphql(mutation('p-1'), await buyer())).json() as any).errors[0].extensions.code, 'FORBIDDEN');
  assert.equal(h.calls.filter(call => new URL(call.request.url).pathname === '/.well-known/jwks.json').length, 1);
  h.advance(61000);
  assert.equal((await h.graphql(query, token)).status, 200);
  assert.equal(h.calls.filter(call => new URL(call.request.url).pathname === '/.well-known/jwks.json').length, 2);
});

test('[GW9-04/12 NFR-SEC-02/03] JWT cache shares in-flight JWKS fetch without sharing identities between users', async () => {
  const h = harness();
  const responses = await Promise.all([seller(), buyer()].map(async token => h.graphql(query, await token)));
  assert.ok(responses.every(response => response.status === 200));
  assert.equal(h.calls.filter(call => new URL(call.request.url).pathname === '/.well-known/jwks.json').length, 1);
});

test('[GW9-03/04 NFR-SEC-02] invalid supplied token is rejected even for public catalog and never forwarded', async () => {
  const h = harness();
  const signed = await seller();
  const parts = signed.split('.');
  parts[1] = Buffer.from(JSON.stringify({ role: 'admin' })).toString('base64url');
  const tokens = [
    'not-a-jwt', parts.join('.'),
    await issueToken({ sub: 'buyer', role: 'buyer', scope: 'read:catalog' }, authEnv, { expiresIn: '-1s' }),
    await issueToken({ sub: 'buyer', role: 'buyer', scope: 'read:catalog' }, authEnv, { audience: 'wrong-api' }),
    await issueToken({ sub: 'buyer', role: 'buyer', scope: 'read:catalog' }, { ...authEnv, JWT_ISSUER: 'https://wrong.test' }),
  ];
  for (const token of tokens) assert.equal((await h.graphql(query, token)).status, 401);
  assert.equal(h.calls.filter(call => call.binding === 'catalog').length, 0);
  assert.equal((await h.graphql(query, undefined, { Authorization: 'Basic fake' })).status, 401);
});

test('[GW9-08 NFR-SEC-03] caller cannot forge role/shop headers or proxy headers to gain permission', async () => {
  const h = harness();
  const response = await h.graphql(mutation('p-1'), undefined, {
    'X-User-ID': 'demo:seller-d', 'X-Role': 'seller', 'X-Shop-ID': 'shop-d',
    Forwarded: 'host=attacker.test', 'X-Forwarded-Host': 'attacker.test', 'X-API-Key': partnerKey,
    Cookie: 'private-cookie',
  });
  assert.equal((await response.json() as any).errors[0].extensions.code, 'UNAUTHENTICATED');
  const headers = h.calls.find(call => call.binding === 'catalog')!.request.headers;
  for (const name of ['x-user-id', 'x-role', 'x-shop-id', 'forwarded', 'x-forwarded-host', 'x-api-key', 'cookie']) assert.equal(headers.has(name), false, name);
});

test('[GW9-06 FR-PTR-01/02 NFR-SEC-04] partner gate checks syntax but Catalog owns key validity, scope and shop checks', async () => {
  const h = harness();
  const init = (key?: string): RequestInit => ({ method: 'PATCH', headers: { 'Content-Type': 'application/json', ...(key ? { 'X-API-Key': key } : {}) }, body: '{"onHand":10}' });
  assert.equal((await h.request('/partner/products/p-1/stock', init())).status, 401);
  assert.equal((await h.request('/partner/products/p-1/stock', init('short'))).status, 401);
  assert.equal((await h.request('/partner/products/p-1/stock', init('invalid-long-enough-partner-key'))).status, 401);
  assert.equal((await h.request('/partner/products/p-2/stock', init(partnerKey))).status, 403);
  assert.equal((await h.request('/partner/products/p-1/stock', init(partnerKey))).status, 200);
});

test('[GW9-07 NFR-PERF-01] rate limits IP before verification, return Retry-After, reset and ignore spoofed local IP', async () => {
  const h = harness({ RATE_LIMIT: '2' });
  assert.equal((await h.request('/')).status, 200);
  assert.equal((await h.request('/', { headers: { 'CF-Connecting-IP': '8.8.8.8', 'X-Forwarded-For': '8.8.8.8' } })).status, 200);
  const denied = await h.request('/', { headers: { 'CF-Connecting-IP': '1.1.1.1' } });
  assert.equal(denied.status, 429);
  assert.equal(denied.headers.get('Retry-After'), '10');
  assert.equal(h.counters.size, 1);
  h.advance(10000);
  assert.equal((await h.request('/')).status, 200);
});

test('[GW9-07 NFR-PERF-01] fixed window saturates instead of growing on denied requests', () => {
  let counter: Counter | undefined;
  let accepted = 0;
  for (let index = 0; index < 100; index++) {
    const result = consumeWindow(counter, 1000, 20, 10000);
    counter = result.counter;
    if (result.decision.allowed) accepted++;
  }
  assert.equal(accepted, 20);
  assert.equal(counter!.count, 20);
  assert.equal(consumeWindow(counter, 11000, 20, 10000).decision.allowed, true);
});

test('[GW9-05 FR-AUTH-01] OAuth redirects, cookies and query strings remain intact without following redirect', async () => {
  const requests: Request[] = [];
  const h = harness({ AUTH: { fetch: async request => {
    requests.push(request);
    return new Response(null, { status: 302, headers: {
      Location: 'https://accounts.google.com/test-only', 'Set-Cookie': 'umkm.oauth=test; HttpOnly; Path=/auth; SameSite=Lax',
      'Cross-Origin-Opener-Policy': 'unsafe-none', 'Access-Control-Allow-Origin': '*',
    } });
  } } });
  const response = await h.request('/auth/login?ui=1', { headers: { Cookie: 'umkm.oauth=old', 'X-Forwarded-Host': 'attacker.test' } });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('Location'), 'https://accounts.google.com/test-only');
  assert.match(response.headers.get('Set-Cookie')!, /HttpOnly/);
  assert.equal(response.headers.get('Cross-Origin-Opener-Policy'), 'unsafe-none');
  assert.equal(response.headers.has('Access-Control-Allow-Origin'), false);
  assert.equal(new URL(requests[0].url).search, '?ui=1');
  assert.equal(requests[0].redirect, 'manual');
  assert.equal(requests[0].headers.get('Cookie'), 'umkm.oauth=old');
  assert.equal(requests[0].headers.has('X-Forwarded-Host'), false);
});

test('[GW9-08/10 NFR-OBS-02] proxy preserves JSON bytes and correlation ID without parsing business input', async () => {
  let received = '';
  let receivedId = '';
  const h = harness({ CATALOG: { fetch: async request => {
    received = await request.text(); receivedId = request.headers.get('X-Correlation-ID')!;
    return Response.json({ accepted: true }, { headers: { 'X-Correlation-ID': 'untrusted-upstream-id' } });
  } } });
  const id = crypto.randomUUID();
  const text = ' { "query": "{ product(id: \\"kopi\\") { name } }", "label": "kopi ☕" } ';
  const response = await h.request('/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Correlation-ID': id }, body: text });
  assert.equal(response.status, 200);
  assert.equal(received, text);
  assert.equal(receivedId, id);
  assert.equal(response.headers.get('X-Correlation-ID'), id);
});

test('[GW9-08 NFR-SEC-07] actual streamed body size is bounded, including when Content-Length is absent', async () => {
  const h = harness();
  const stream = new ReadableStream({ start(controller) {
    controller.enqueue(new Uint8Array(32768)); controller.enqueue(new Uint8Array(32769)); controller.close();
  } });
  const response = await h.request('/graphql', { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
  assert.equal(response.status, 413);
  assert.equal(h.calls.length, 0);
  assert.equal((await h.request('/graphql', { method: 'POST', headers: { 'Content-Length': '70000' }, body: '{}' })).status, 413);
  assert.equal((await h.request('/graphql', { method: 'POST', headers: { 'Content-Encoding': 'gzip' }, body: '{}' })).status, 415);
});

test('[GW9-13 FR-CAT-04 NFR-SEC-03] CORS permits frontend and Apollo preflight, rejects arbitrary origin and headers', async () => {
  const h = harness();
  for (const origin of ['http://127.0.0.1:5173', 'https://studio.apollographql.com']) {
    const response = await h.request('/graphql', { method: 'OPTIONS', headers: {
      Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type, authorization',
    } });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(response.headers.has('Access-Control-Allow-Credentials'), false);
  }
  assert.equal(h.calls.length, 0);
  const blocked = await h.request('/graphql', { headers: { Origin: 'https://attacker.test' } });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.headers.has('Access-Control-Allow-Origin'), false);
  assert.equal((await h.request('/graphql', { method: 'OPTIONS', headers: { Origin: 'http://127.0.0.1:5173', 'Access-Control-Request-Method': 'DELETE' } })).status, 403);
});

test('[GW9-09 NFR-REL-01/02] upstream failures/timeouts are sanitized and mutations are not retried', async () => {
  let attempts = 0;
  const h = harness({ CATALOG: { fetch: async () => { attempts++; throw new Error('private-database-url-and-secret'); } } });
  const failure = await h.graphql(query);
  assert.equal(failure.status, 502);
  assert.doesNotMatch(await failure.text(), /private-database|secret/);
  assert.equal(attempts, 1);
  const slow = harness({ UPSTREAM_TIMEOUT_MS: '20', CATALOG: { fetch: async () => new Promise(() => {}) } });
  assert.equal((await slow.graphql(query)).status, 504);
  const keysDown = harness({ AUTH: { fetch: async () => new Response(null, { status: 503 }) } });
  assert.equal((await keysDown.graphql(query, await seller())).status, 503);
  assert.equal((await keysDown.graphql(query)).status, 200);
});

test('[GW9-07/10/12 NFR-SEC-08] rate limiter outage fails closed; gateway logs no token, cookie, query or partner key', async () => {
  const down = createGatewayApp({ log: () => {}, consume: async () => { throw new Error('limiter secret'); } });
  assert.equal((await down.request('http://gateway.test/graphql', { method: 'POST', body: '{}' }, harness().env)).status, 503);
  const h = harness();
  const token = await seller();
  const response = await h.request('/graphql?private=secret-query', { method: 'POST', headers: {
    Authorization: `Bearer ${token}`, Cookie: 'private-cookie', 'X-API-Key': partnerKey, 'Content-Type': 'application/json', 'X-Correlation-ID': 'not-a-uuid',
  }, body: JSON.stringify({ query }) });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('X-Correlation-ID')!, /^[a-f\d-]{36}$/);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const logs = JSON.stringify(h.logs);
  for (const secret of [token, 'private-cookie', partnerKey, 'secret-query', 'Authorization']) assert.ok(!logs.includes(secret));
});

test('[GW9-04/10 NFR-OBS-02] correlation ID reaches JWKS lookup and Catalog without forwarding credentials to JWKS', async () => {
  const h = harness();
  const id = crypto.randomUUID();
  const response = await h.graphql(query, await seller(), { 'X-Correlation-ID': id, Cookie: 'private-cookie' });
  assert.equal(response.status, 200);
  assert.equal(h.calls.length, 2);
  for (const call of h.calls) assert.equal(call.request.headers.get('X-Correlation-ID'), id);
  const jwks = h.calls.find(call => call.binding === 'auth')!.request;
  assert.equal(jwks.headers.has('Authorization'), false);
  assert.equal(jwks.headers.has('Cookie'), false);
});

test('[GW9-08/09 NFR-REL-01] response body limits and deadlines also apply after upstream headers arrive', async () => {
  let cancelled = false;
  const slow = harness({ UPSTREAM_TIMEOUT_MS: '20', CATALOG: { fetch: async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('{')); },
    cancel() { cancelled = true; },
  })) } });
  assert.equal((await slow.graphql(query)).status, 504);
  assert.equal(cancelled, true);
  const huge = harness({ CATALOG: { fetch: async () => new Response(new Uint8Array(1024 * 1024 + 1)) } });
  const response = await huge.graphql(query);
  assert.equal(response.status, 502);
  assert.equal((await response.json() as any).error.code, 'UPSTREAM_RESPONSE_TOO_LARGE');
});


test('real Order health binding preserves correlation and cannot enable checkout', async () => {
  const order = createOrderApp();
  const h = harness({ ORDER_HEALTH: { fetch: async request => order.fetch(request, { APP_ENV: 'test' }) }, RATE_LIMIT: '1000' });
  const id = crypto.randomUUID();
  const response = await h.request('/orders/health', { headers: { 'X-Correlation-ID': id } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { service: 'order', status: 'ok' });
  assert.equal(response.headers.get('X-Correlation-ID'), id);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal((await h.request('/orders')).status, 401);
  for (const method of ['GET', 'POST']) {
    const rejected = await h.request('/orders', { method, headers: { Authorization: `Bearer ${await buyer()}` } });
    assert.equal(rejected.status, 503);
    assert.equal((await rejected.json() as any).error.code, 'SERVICE_NOT_CONFIGURED');
  }
  assert.equal((await h.request('/internal/reservations')).status, 404);
});


test('Xendit callback forwards verification token and bytes without user credentials; Payment health is public', async () => {
  const body = JSON.stringify({ id: 'invoice', external_id: 'order', status: 'PAID' });
  const h = harness({ PAYMENT: { fetch: async request => {
    if (new URL(request.url).pathname === '/health') return Response.json({ service: 'payment-service', status: 'ok' });
    assert.equal(new URL(request.url).pathname, '/webhooks/xendit');
    assert.equal(request.headers.get('x-callback-token'), 'unit-only-callback-token');
    assert.equal(request.headers.get('authorization'), null);
    assert.equal(request.headers.get('cookie'), null);
    assert.equal(await request.text(), body);
    return Response.json({ status: 'OK' });
  } } });
  assert.equal((await h.request('/payments/health')).status, 200);
  assert.equal((await h.request('/webhooks/xendit', { method: 'POST', headers: {
    'content-type': 'application/json', 'x-callback-token': 'unit-only-callback-token', authorization: 'Bearer invalid', cookie: 'private=1',
  }, body })).status, 200);
});

test('session routes forward the cookie and Origin to Auth, return Set-Cookie and allow credentials only for them', async () => {
  const h = harness();
  const frontend = 'http://127.0.0.1:5173';
  const refresh = await h.request('/auth/refresh', { method: 'POST', headers: { Origin: frontend, Cookie: 'umkm.refresh=garbage' } });
  assert.equal(refresh.status, 401);
  assert.equal(refresh.headers.get('access-control-allow-origin'), frontend);
  assert.equal(refresh.headers.get('access-control-allow-credentials'), 'true');
  assert.match(refresh.headers.getSetCookie().join(), /umkm\.refresh=;.*Max-Age=0/i);
  const upstream = h.calls.at(-1)!.request;
  assert.equal(upstream.headers.get('cookie'), 'umkm.refresh=garbage');
  assert.equal(upstream.headers.get('origin'), frontend);

  const logout = await h.request('/auth/logout', { method: 'POST', headers: { Origin: frontend } });
  assert.equal(logout.status, 204);
  assert.equal(logout.headers.get('access-control-allow-credentials'), 'true');
  assert.match(logout.headers.getSetCookie().join(), /Max-Age=0/i);

  // Another trusted origin gets CORS from the gateway, but Auth still refuses a cookie session from it.
  const studio = await h.request('/auth/refresh', { method: 'POST', headers: { Origin: 'https://studio.apollographql.com', Cookie: 'umkm.refresh=garbage' } });
  assert.equal(studio.status, 403);
  assert.equal((await h.request('/auth/refresh', { method: 'POST', headers: { Origin: 'https://attacker.test' } })).status, 403);
  assert.equal((await h.request('/auth/refresh')).status, 405);

  const preflight = await h.request('/auth/refresh', { method: 'OPTIONS', headers: { Origin: frontend, 'Access-Control-Request-Method': 'POST' } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
  const other = await h.request('/auth/health', { headers: { Origin: frontend } });
  assert.equal(other.headers.get('access-control-allow-credentials'), null);
});

test('catalog image upload and fetch routes enforce seller role and preserve image cache headers', async () => {
  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
  const h = harness({
    CATALOG: {
      fetch: async request => {
        const path = new URL(request.url).pathname;
        if (request.method === 'POST' && path === '/images') {
          return Response.json({ id: '77777777-7777-4777-8777-777777777777', path: '/catalog/images/77777777-7777-4777-8777-777777777777', contentType: 'image/png', size: pngBytes.byteLength }, { status: 201 });
        }
        if (request.method === 'GET' && path === '/images/77777777-7777-4777-8777-777777777777') {
          return new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=31536000, immutable' } });
        }
        return new Response(null, { status: 404 });
      },
    },
  });
  const sellerToken = await seller();
  const buyerToken = await buyer();

  assert.equal((await h.request('/catalog/images', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: pngBytes })).status, 401);
  assert.equal((await h.request('/catalog/images', { method: 'POST', headers: { Authorization: `Bearer ${buyerToken}`, 'Content-Type': 'image/png' }, body: pngBytes })).status, 403);

  const uploaded = await h.request('/catalog/images', {
    method: 'POST',
    headers: { Authorization: `Bearer ${sellerToken}`, 'Content-Type': 'image/png' },
    body: pngBytes,
  });
  assert.equal(uploaded.status, 201);
  assert.equal((await uploaded.json() as { path: string }).path, '/catalog/images/77777777-7777-4777-8777-777777777777');

  const fetched = await h.request('/catalog/images/77777777-7777-4777-8777-777777777777');
  assert.equal(fetched.status, 200);
  assert.equal(fetched.headers.get('content-type'), 'image/png');
  assert.equal(fetched.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.deepEqual(Buffer.from(await fetched.arrayBuffer()), pngBytes);
});
