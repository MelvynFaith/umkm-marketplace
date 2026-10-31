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

test('[GW9-02 NFR-API-02] contracts for future Order, Payment and admin do not publish unimplemented services', async () => {
  const h = harness();
  for (const [path, method] of [
    ['/orders', 'POST'], ['/orders/order-1/ship', 'POST'], ['/orders/order-1/complete', 'POST'],
    ['/payments?orderId=order-1', 'GET'], ['/webhooks/midtrans', 'POST'],
    ['/seller-applications', 'POST'], ['/seller-applications/me', 'GET'], ['/admin/seller-applications', 'GET'],
  ]) {
    const response = await h.request(path, { method });
    assert.equal(response.status, 404);
    const body = await response.json() as any;
    assert.equal(body.error.code, 'NOT_FOUND');
    assert.equal(body.error.correlationId, response.headers.get('X-Correlation-ID'));
  }
  assert.equal(h.calls.length, 0);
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
  assert.equal((await (await h.request('/health')).json() as any).stage, 'sesi-09');
  assert.equal(h.calls.length, 0);
  assert.equal((await (await h.request('/auth/health')).json() as any).service, 'auth');
  assert.equal((await (await h.request('/catalog/health')).json() as any).service, 'catalog');
  assert.equal((await h.request('/graphql')).status, 200);
  assert.equal((await h.request('/')).status, 200);
  for (const path of ['/orders', '/payments', '/internal/reservations', '/auth/token/extra', '//evil.test/graphql', '/graphql/extra']) {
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
