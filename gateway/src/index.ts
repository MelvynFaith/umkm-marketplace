import { Hono } from 'hono';
import { decodeProtectedHeader, type JWK } from 'jose';
import { hashSecret, verifyToken, type Identity } from '../../packages/security/src/index.js';
import type { Decision } from './rate-limit.js';
export { GatewayRateLimiter } from './rate-limit.js';

export interface ServiceBinding { fetch(request: Request): Promise<Response> }
export interface GatewayEnv {
  APP_ENV: 'development' | 'test' | 'production';
  AUTH: ServiceBinding;
  CATALOG: ServiceBinding;
  ORDER?: ServiceBinding;
  ORDER_HEALTH?: ServiceBinding;
  PAYMENT?: ServiceBinding;
  RATE_LIMITER: DurableObjectNamespace;
  JWT_ISSUER: string;
  JWT_AUDIENCE: string;
  ALLOWED_ORIGINS?: string;
  RATE_LIMIT?: string;
  UPSTREAM_TIMEOUT_MS?: string;
}
interface Route {
  name: string; service: 'AUTH' | 'CATALOG' | 'ORDER' | 'PAYMENT'; path: string; methods: string[];
  partner?: boolean; webhook?: boolean; roles?: Partial<Record<string, Identity['role'][]>>;
  maxRequestBody?: number; maxResponseBody?: number;
}
interface AccessLog { correlationId: string; route: string; method: string; status: number; durationMs: number }
interface Dependencies {
  consume?: (key: string, env: GatewayEnv) => Promise<Decision>;
  log?: (entry: AccessLog) => void;
  now?: () => number;
}
class GatewayError extends Error {
  constructor(readonly status: 400 | 401 | 403 | 405 | 413 | 415 | 429 | 502 | 503 | 504,
    readonly code: string, message: string) { super(message); }
}
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
const requestLimit = 64 * 1024;
const responseLimit = 1024 * 1024;
const corsHeaders = ['content-type', 'authorization', 'x-api-key', 'x-correlation-id', 'idempotency-key', 'x-callback-token'];

function routeFor(path: string): Route | undefined {
  const auth: Record<string, string[]> = {
    '/auth/reactivation-requests': ['POST'], '/auth/me': ['GET'], '/auth/login': ['GET'], '/auth/callback': ['GET'], '/auth/token': ['POST'], '/auth/refresh': ['POST'], '/auth/logout': ['POST'],
    '/.well-known/jwks.json': ['GET'], '/auth/health': ['GET'],
  };
  if (Object.hasOwn(auth, path)) return { name: path, service: 'AUTH', path: path === '/auth/health' ? '/health' : path, methods: auth[path] };
  if (path === '/admin/reactivation-requests') return { name: path, service: 'AUTH', path, methods: ['GET'], roles: { GET: ['admin'] } };
  if (/^\/admin\/reactivation-requests\/[a-f\d-]{36}\/(approve|reject)$/i.test(path)) return { name: '/admin/reactivation-requests/:id/:action', service: 'AUTH', path, methods: ['POST'], roles: { POST: ['admin'] } };
  if (path === '/seller-applications') return { name: path, service: 'AUTH', path, methods: ['POST'] };
  if (path === '/admin/users') return { name: path, service: 'AUTH', path, methods: ['GET'], roles: { GET: ['admin'] } };
  if (path === '/seller-applications/me' || path === '/admin/seller-applications') return { name: path, service: 'AUTH', path, methods: ['GET'] };
  if (/^\/admin\/seller-applications\/[a-f\d-]{36}\/(approve|reject)$/i.test(path)) return { name: '/admin/seller-applications/:id/:action', service: 'AUTH', path, methods: ['POST'] };
  if (/^\/admin\/users\/[^/]{1,600}\/(suspend|reactivate)$/.test(path)) return { name: path.endsWith('/reactivate') ? '/admin/users/:id/reactivate' : '/admin/users/:id/suspend', service: 'AUTH', path, methods: ['POST'] };
  if (path === '/graphql') return { name: '/graphql', service: 'CATALOG', path, methods: ['GET', 'POST'] };
  if (path === '/catalog/images') {
    return {
      name: '/catalog/images', service: 'CATALOG', path: '/images', methods: ['POST'],
      roles: { POST: ['seller'] }, maxRequestBody: 2 * 1024 * 1024 + 16384,
    };
  }
  if (/^\/catalog\/images\/[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(path)) {
    return {
      name: '/catalog/images/:id', service: 'CATALOG', path: path.replace(/^\/catalog/, ''),
      methods: ['GET'], maxResponseBody: 2 * 1024 * 1024,
    };
  }
  if (path === '/catalog/health') return { name: path, service: 'CATALOG', path: '/health', methods: ['GET'] };
  if (path === '/orders/health') return { name: path, service: 'ORDER', path: '/health', methods: ['GET'] };
  if (path === '/payments/health') return { name: path, service: 'PAYMENT', path: '/health', methods: ['GET'] };
  if (path === '/orders') return { name: path, service: 'ORDER', path, methods: ['GET', 'POST'], roles: { GET: ['buyer', 'seller'], POST: ['buyer'] } };
  const order = /^\/orders\/([A-Za-z0-9_-]{1,100})(?:\/(cancel|ship|complete))?$/.exec(path);
  if (order) {
    const action = order[2];
    return { name: action ? `/orders/:id/${action}` : '/orders/:id', service: 'ORDER', path,
      methods: action ? ['POST'] : ['GET'], roles: action ? { POST: action === 'ship' ? ['seller'] : ['buyer'] } : { GET: ['buyer', 'seller'] } };
  }
  if (path === '/payments') return { name: path, service: 'PAYMENT', path, methods: ['GET'], roles: { GET: ['buyer'] } };
  if (path === '/webhooks/xendit') return { name: path, service: 'PAYMENT', path, methods: ['POST'], webhook: true };
  if (/^\/partner\/products\/[A-Za-z0-9_-]{1,100}\/stock$/.test(path)) {
    return { name: '/partner/products/:id/stock', service: 'CATALOG', path, methods: ['PATCH'], partner: true };
  }
}
function setting(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback;
  const result = Number(value);
  if (!Number.isInteger(result) || result < min || result > max) throw new GatewayError(503, 'GATEWAY_NOT_CONFIGURED', 'Konfigurasi gateway belum valid');
  return result;
}
async function boundedBody(body: ReadableStream<Uint8Array> | null, max: number, upstream = false, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer> | undefined> {
  if (!body) return undefined;
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel();
        throw new GatewayError(upstream ? 502 : 413, upstream ? 'UPSTREAM_RESPONSE_TOO_LARGE' : 'BODY_TOO_LARGE', upstream ? 'Respons service melebihi batas' : 'Body maksimal 64 KiB');
      }
      chunks.push(value);
    }
  } finally { signal?.removeEventListener('abort', cancel); reader.releaseLock(); }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return result;
}
async function deadline<T>(operation: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new GatewayError(504, 'UPSTREAM_TIMEOUT', 'Service tidak merespons tepat waktu'));
      controller.abort();
    }, ms);
  });
  try { return await Promise.race([operation(controller.signal), timeout]); }
  catch (error) {
    if (error instanceof GatewayError) throw error;
    throw new GatewayError(502, 'UPSTREAM_UNAVAILABLE', 'Service tujuan belum dapat diakses');
  } finally { clearTimeout(timer!); }
}
async function consume(key: string, env: GatewayEnv): Promise<Decision> {
  const limit = setting(env.RATE_LIMIT, 20, 1, 10000);
  // API keys and user/IP identifiers never appear in Durable Object names or logs.
  const id = env.RATE_LIMITER.idFromName(await hashSecret(key));
  const result = await deadline(signal => env.RATE_LIMITER.get(id).fetch(new Request('https://limiter.internal/consume', {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ limit, windowMs: 10000 }),
  })).then(async response => {
    if (!response.ok) throw new Error();
    return response.json() as Promise<Decision>;
  }), 2000);
  if (typeof result.allowed !== 'boolean' || !Number.isInteger(result.retryAfter) || result.retryAfter < 1) throw new GatewayError(503, 'RATE_LIMIT_UNAVAILABLE', 'Pembatasan trafik belum tersedia');
  return result;
}

export function createGatewayApp(dependencies: Dependencies = {}) {
  const app = new Hono<{ Bindings: GatewayEnv; Variables: { correlationId: string; route: string } }>();
  const now = dependencies.now || Date.now;
  const log = dependencies.log || ((entry: AccessLog) => console.log(JSON.stringify(entry)));
  const take = dependencies.consume || consume;
  let jwks: { keys: JWK[]; expiresAt: number } | undefined;
  let loadingKeys: Promise<JWK[]> | undefined;

  async function keys(env: GatewayEnv, correlationId: string): Promise<JWK[]> {
    if (jwks && jwks.expiresAt > now()) return jwks.keys;
    if (!loadingKeys) loadingKeys = deadline(async signal => {
      const response = await env.AUTH.fetch(new Request('https://auth.internal/.well-known/jwks.json', {
        signal, headers: { 'X-Correlation-ID': correlationId },
      }));
      if (!response.ok) throw new Error();
      const bytes = await boundedBody(response.body, 16384, true, signal);
      const document: unknown = JSON.parse(new TextDecoder().decode(bytes));
      const records = (document as { keys?: unknown })?.keys;
      if (!Array.isArray(records) || records.length < 1 || records.length > 5) throw new Error();
      const publicKeys = records.map((record: JWK) => {
        if (record.kty !== 'RSA' || !record.n || !record.e || typeof record.kid !== 'string' ||
          record.kid.length > 200 || (record.alg && record.alg !== 'RS256')) throw new Error();
        return { kty: 'RSA', kid: record.kid, n: record.n, e: record.e, alg: 'RS256', use: 'sig' };
      });
      jwks = { keys: publicKeys, expiresAt: now() + 60000 };
      return publicKeys;
    }, setting(env.UPSTREAM_TIMEOUT_MS, 5000, 10, 30000)).finally(() => { loadingKeys = undefined; });
    try { return await loadingKeys; }
    catch { throw new GatewayError(503, 'JWKS_UNAVAILABLE', 'Verifikasi identitas belum tersedia'); }
  }
  async function identity(header: string | undefined, env: GatewayEnv, correlationId: string): Promise<Identity | undefined> {
    if (header === undefined) return undefined;
    const token = /^Bearer ([^\s]{1,8192})$/i.exec(header)?.[1];
    let kid: string;
    try {
      if (!token) throw new Error();
      const protectedHeader = decodeProtectedHeader(token);
      if (protectedHeader.alg !== 'RS256' || protectedHeader.typ !== 'JWT' || typeof protectedHeader.kid !== 'string') throw new Error();
      kid = protectedHeader.kid;
    } catch { throw new GatewayError(401, 'UNAUTHENTICATED', 'Token tidak valid atau kedaluwarsa'); }
    const record = (await keys(env, correlationId)).find(key => key.kid === kid);
    try {
      if (!record) throw new Error();
      return await verifyToken(token!, { ...env, JWT_PUBLIC_JWK: JSON.stringify(record) });
    } catch { throw new GatewayError(401, 'UNAUTHENTICATED', 'Token tidak valid atau kedaluwarsa'); }
  }
  async function quota(key: string, env: GatewayEnv): Promise<Decision> {
    try { return await take(key, env); }
    catch { throw new GatewayError(503, 'RATE_LIMIT_UNAVAILABLE', 'Pembatasan trafik belum tersedia'); }
  }

  app.use('*', async (c, next) => {
    const supplied = c.req.header('X-Correlation-ID') || '';
    c.set('correlationId', uuid.test(supplied) ? supplied : crypto.randomUUID());
    c.set('route', 'unmatched');
    const started = now();
    await next();
    c.header('X-Correlation-ID', c.get('correlationId'));
    if (c.get('route') !== '/catalog/images/:id' || c.res.status !== 200) c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    const origin = c.req.header('Origin');
    const allowed = (c.env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim());
    c.header('Vary', 'Origin');
    if (origin && allowed.includes(origin)) {
      c.header('Access-Control-Allow-Origin', origin);
      // The session cookie is sent cross-site only on these two routes; Auth additionally checks the exact frontend origin.
      if (['/auth/refresh', '/auth/logout'].includes(c.get('route'))) c.header('Access-Control-Allow-Credentials', 'true');
      c.header('Access-Control-Expose-Headers', 'X-Correlation-ID, Retry-After, Location, Idempotent-Replayed');
    }
    log({ correlationId: c.get('correlationId'), route: c.get('route'), method: c.req.method, status: c.res.status, durationMs: Math.max(0, now() - started) });
  });
  app.onError((error, c) => {
    const known = error instanceof GatewayError ? error : new GatewayError(503, 'GATEWAY_UNAVAILABLE', 'Gateway belum dapat memproses permintaan');
    return c.json({ error: { code: known.code, message: known.message, correlationId: c.get('correlationId') } }, known.status);
  });
  app.all('*', async c => {
    const url = new URL(c.req.url);
    const path = url.pathname;
    const route = routeFor(path);
    const localRoute = path === '/' || path === '/health';
    if (!route && !localRoute) return c.json({ error: { code: 'NOT_FOUND', message: 'Route tidak ditemukan', correlationId: c.get('correlationId') } }, 404);
    c.set('route', route?.name || path);
    const methods = route?.methods || ['GET'];
    const origin = c.req.header('Origin');
    if (origin && !(c.env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).includes(origin)) throw new GatewayError(403, 'ORIGIN_NOT_ALLOWED', 'Origin tidak diizinkan');
    if (c.req.method === 'OPTIONS') {
      const requested = c.req.header('Access-Control-Request-Method') || '';
      const headers = (c.req.header('Access-Control-Request-Headers') || '').toLowerCase().split(',').map(value => value.trim()).filter(Boolean);
      if (!origin || !methods.includes(requested) || headers.some(header => !corsHeaders.includes(header))) throw new GatewayError(403, 'PREFLIGHT_DENIED', 'Permintaan preflight tidak diizinkan');
      c.header('Access-Control-Allow-Methods', methods.join(', '));
      c.header('Access-Control-Allow-Headers', corsHeaders.join(', '));
      return c.body(null, 204);
    }
    if (!methods.includes(c.req.method)) {
      c.header('Allow', [...methods, 'OPTIONS'].join(', '));
      throw new GatewayError(405, 'METHOD_NOT_ALLOWED', 'Metode tidak diizinkan untuk route ini');
    }
    if (path === '/health') return c.json({ service: 'gateway', status: 'ok', stage: 'uas', time: new Date().toISOString() });
    // CF-Connecting-IP is set by Cloudflare at its public ingress. Local clients
    // cannot choose their bucket by spoofing forwarding headers.
    const platformIp = c.env.APP_ENV === 'production' ? c.req.header('CF-Connecting-IP') : undefined;
    const ip = platformIp && /^[a-f\d:.]{3,45}$/i.test(platformIp) ? platformIp : 'local-or-unknown';
    const buckets = [`ip:${ip}`];
    const ipDecision = await quota(buckets[0], c.env);
    if (!ipDecision.allowed) { c.header('Retry-After', String(ipDecision.retryAfter)); throw new GatewayError(429, 'RATE_LIMITED', 'Terlalu banyak permintaan; coba lagi nanti'); }
    // Provider notifications authenticate in Payment, independently of user JWTs.
    const caller = route?.webhook ? undefined : await identity(c.req.header('Authorization'), c.env, c.get('correlationId'));
    const roles = route?.roles?.[c.req.method];
    if (roles && !caller) throw new GatewayError(401, 'UNAUTHENTICATED', 'Token pengguna diperlukan');
    if (roles && !roles.includes(caller!.role)) throw new GatewayError(403, 'FORBIDDEN', 'Peran tidak diizinkan untuk operasi ini');
    if (caller) buckets.push(`user:${caller.sub}`);
    if (route?.partner) {
      const key = c.req.header('X-API-Key');
      if (!key || !/^[\x21-\x7e]{16,256}$/.test(key)) throw new GatewayError(401, 'API_KEY_REQUIRED', 'API key partner diperlukan');
      buckets.push(`partner:${await hashSecret(key)}`);
    }
    for (const bucket of buckets.slice(1)) {
      const decision = await quota(bucket, c.env);
      if (!decision.allowed) { c.header('Retry-After', String(decision.retryAfter)); throw new GatewayError(429, 'RATE_LIMITED', 'Terlalu banyak permintaan; coba lagi nanti'); }
    }
    if (path === '/') return c.json({ service: 'gateway', stage: 'uas', endpoints: {
      health: '/health', auth: '/auth/health', catalog: '/catalog/health', order: '/orders/health', payment: '/payments/health',
      login: '/auth/login', jwks: '/.well-known/jwks.json', graphql: '/graphql',
    }, services: { orderConfigured: Boolean(c.env.ORDER), paymentConfigured: Boolean(c.env.PAYMENT) },
    message: 'Auth dan Catalog tersedia. Route Order/Payment disiapkan; binding tidak membuktikan kesiapan service atau queue.' });
    const binding = path === '/orders/health' ? (c.env.ORDER_HEALTH ?? c.env.ORDER) : c.env[route!.service];
    if (!binding || typeof binding.fetch !== 'function') throw new GatewayError(503, 'SERVICE_NOT_CONFIGURED', 'Service tujuan belum dikonfigurasi');
    const maxReq = route?.maxRequestBody ?? requestLimit;
    const maxRes = route?.maxResponseBody ?? responseLimit;
    const length = c.req.header('Content-Length');
    if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > maxReq)) throw new GatewayError(413, 'BODY_TOO_LARGE', maxReq === requestLimit ? 'Body maksimal 64 KiB' : 'Ukuran foto maksimal 2 MiB');
    if (c.req.header('Content-Encoding') && c.req.header('Content-Encoding') !== 'identity') throw new GatewayError(415, 'ENCODING_NOT_SUPPORTED', 'Body terkompresi tidak didukung');
    const body = await boundedBody(c.req.raw.body, maxReq);
    const headers = new Headers();
    for (const name of ['accept', 'accept-language', 'content-type', 'authorization', 'origin', 'x-callback-token']) {
      if (route!.webhook && name === 'authorization') continue;
      if (name === 'x-callback-token' && path !== '/webhooks/xendit') continue;
      const value = c.req.header(name);
      if (value !== undefined) headers.set(name, value);
    }
    if (route!.service === 'AUTH' && c.req.header('Cookie')) headers.set('Cookie', c.req.header('Cookie')!);
    if (route!.partner) headers.set('X-API-Key', c.req.header('X-API-Key')!);
    if (route!.service === 'ORDER' && path === '/orders' && c.req.method === 'POST' && c.req.header('Idempotency-Key') !== undefined)
      headers.set('Idempotency-Key', c.req.header('Idempotency-Key')!);
    headers.set('X-Correlation-ID', c.get('correlationId'));
    const target = new URL(`https://${route!.service.toLowerCase()}.internal`);
    target.pathname = route!.path;
    target.search = url.search;
    const response = await deadline(async signal => {
      const upstream = await binding.fetch(new Request(target, {
        method: c.req.method, headers, body: body?.byteLength ? body : undefined, redirect: 'manual', signal,
      }));
      const data = await boundedBody(upstream.body, maxRes, true, signal);
      const responseHeaders = new Headers(upstream.headers);
      for (const name of [...responseHeaders.keys()]) {
        if (name.toLowerCase().startsWith('access-control-') || ['connection', 'keep-alive', 'transfer-encoding', 'content-length', 'proxy-authenticate', 'proxy-authorization', 'trailer', 'upgrade'].includes(name.toLowerCase())) responseHeaders.delete(name);
      }
      return new Response([204, 205, 304].includes(upstream.status) ? null : data, { status: upstream.status, headers: responseHeaders });
    }, setting(c.env.UPSTREAM_TIMEOUT_MS, 5000, 10, 30000));
    return response;
  });
  return app;
}

export default createGatewayApp();
