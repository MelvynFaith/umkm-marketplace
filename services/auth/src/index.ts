import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import { servicePage, servicePageCsp } from '../../../packages/service-page.js';
import { cors } from 'hono/cors';
import { EncryptJWT, jwtDecrypt } from 'jose';
import * as oidc from 'openid-client';
import { issueToken, matchesSecret, publicJwks, type Identity, type Role } from '../../../packages/security/src/index.js';
import type { AuthEnv } from './types.js';
import { AccountError, type Database } from './accounts.js';
import { bootstrapAdmins, mountOnboarding, withAccounts } from './onboarding.js';
import { reactivationTicket } from './reactivation-ticket.js';
import { reservationScopes, orderClientScopes } from './service-scopes.js';

type AuthContext = Context<{ Bindings: AuthEnv; Variables: { correlationId: string } }>;
export interface AuthDependencies {
  discover?: (env: AuthEnv) => Promise<oidc.Configuration>;
  database?: Database;
  log?: (entry: Record<string, unknown>) => void;
}
const cookieName = 'umkm.oauth';
const encoder = new TextEncoder();
const roleScopes: Record<Exclude<Role, 'service'>, string> = {
  buyer: 'read:catalog', seller: 'read:catalog write:catalog', admin: 'read:catalog write:catalog manage:accounts',
};

function fail(c: AuthContext, status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 500 | 503, code: string, message: string) {
  return c.json({ error: { code, message, correlationId: c.get('correlationId') } }, status);
}
function callbackUrl(env: AuthEnv): URL {
  const url = new URL(env.OAUTH_CALLBACK_URL);
  if (url.pathname !== '/auth/callback' || url.search || url.hash || url.username || url.password) throw new Error('Callback URI tidak valid');
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(['development', 'test'].includes(env.APP_ENV) && loopback && url.protocol === 'http:')) throw new Error('Callback wajib HTTPS; HTTP hanya untuk loopback lokal');
  return url;
}
async function stateKey(env: AuthEnv): Promise<Uint8Array> {
  if (typeof env.SESSION_SECRET !== 'string' || env.SESSION_SECRET.length < 32) throw new Error('SESSION_SECRET minimal 32 karakter');
  return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(env.SESSION_SECRET)));
}
function cookieOptions(env: AuthEnv) {
  return { httpOnly: true, sameSite: 'Lax' as const, secure: callbackUrl(env).protocol === 'https:', path: '/auth', maxAge: 300 };
}
const refreshCookie = 'umkm.refresh';
const refreshSeconds = 7 * 24 * 60 * 60;
function refreshOptions(env: AuthEnv) {
  const secure = callbackUrl(env).protocol === 'https:';
  // Frontend and gateway are different sites (both under workers.dev), so the browser sends this cookie
  // cross-site only with SameSite=None; Secure. Local HTTP development is same-site and uses Lax.
  return { httpOnly: true, secure, sameSite: secure ? 'None' as const : 'Lax' as const, path: '/auth' };
}
// The refresh token is an encrypted JWT, not an access token: only /auth/refresh accepts it (own audience).
async function sealRefresh(identity: Identity, expiresAt: number, env: AuthEnv) {
  return new EncryptJWT({ role: identity.role }).setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: 'JWT' })
    .setSubject(identity.sub).setIssuedAt().setExpirationTime(expiresAt).setIssuer(env.JWT_ISSUER).setAudience('umkm-refresh')
    .encrypt(await stateKey(env));
}
function accountIdentity(subject: string, email: unknown, env: AuthEnv): Identity {
  const registry: unknown = JSON.parse(env.ACCOUNTS_JSON || '{}');
  if (!registry || typeof registry !== 'object' || Array.isArray(registry)) throw new Error('Registry akun tidak valid');
  if (!Object.hasOwn(registry, subject)) {
    // Only Gmail addresses from an already verified Google ID token are eligible.
    // Subject provisioning takes precedence; email is a server-side enrollment alias,
    // never the application's user ID or a value taken from the login request.
    const sellers: unknown = JSON.parse(env.GOOGLE_SELLERS_JSON || '{}');
    if (!sellers || typeof sellers !== 'object' || Array.isArray(sellers)) throw new Error('Registry seller tidak valid');
    const address = typeof email === 'string' ? email.toLowerCase() : '';
    if (/^[^\s@]+@gmail\.com$/.test(address) && Object.hasOwn(sellers, address)) {
      const userId = (sellers as Record<string, unknown>)[address];
      if (typeof userId !== 'string' || !userId.trim()) throw new Error('Provisioning seller tidak valid');
      return { sub: userId, role: 'seller', scope: roleScopes.seller };
    }
    return { sub: `google:${subject}`, role: 'buyer', scope: roleScopes.buyer };
  }
  const entry = (registry as Record<string, { userId?: unknown; role?: unknown }>)[subject];
  if (!entry || typeof entry.userId !== 'string' || !entry.userId || !['buyer', 'seller', 'admin'].includes(String(entry.role))) throw new Error('Provisioning akun tidak valid');
  const role = entry.role as Exclude<Role, 'service'>;
  return { sub: entry.userId, role, scope: roleScopes[role] };
}

function frontendOrigin(env: AuthEnv): string {
  const value = env.FRONTEND_ORIGIN || (['development', 'test'].includes(env.APP_ENV) ? 'http://127.0.0.1:5173' : '');
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.href !== `${url.origin}/` || url.username || url.password ||
    (url.protocol !== 'https:' && !(env.APP_ENV !== 'production' && local && url.protocol === 'http:'))) throw new Error('Origin frontend tidak valid');
  return url.origin;
}

function browserReply(c: AuthContext, origin: string, data: object) {
  const nonce = crypto.randomUUID();
  c.header('Cross-Origin-Opener-Policy', 'unsafe-none');
  c.header('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`);
  c.header('Referrer-Policy', 'no-referrer');
  const message = JSON.stringify({ type: 'umkm:login', ...data }).replaceAll('<', '\\u003c');
  // The opener closes this window after validating the message. Closing here can
  // race delivery and cause the opener to report a cancelled login.
  return c.html(`<!doctype html><html lang="id"><meta charset="utf-8"><title>Login ZENTA</title><body><p>Proses login selesai. Kembali ke jendela ZENTA.</p><script nonce="${nonce}">if(window.opener){window.opener.postMessage(${message},${JSON.stringify(origin)});}</script></body></html>`);
}

export function createAuthApp(dependencies: AuthDependencies = {}) {
  const app = new Hono<{ Bindings: AuthEnv; Variables: { correlationId: string } }>();
  app.use('*', async (c, next) => {
    const supplied = c.req.header('X-Correlation-ID') || '';
    const id = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(supplied) ? supplied : crypto.randomUUID();
    c.set('correlationId', id);
    c.header('X-Correlation-ID', id);
    c.header('Cache-Control', 'no-store');
    c.header('Cross-Origin-Opener-Policy', 'same-origin');
    await next();
  });

  app.use('*', async (c, next) => {
    const started = performance.now();
    await next();
    const entry = { service: 'auth', correlationId: c.get('correlationId'), method: c.req.method,
      path: c.req.path, status: c.res.status, durationMs: Math.max(0, Math.round(performance.now() - started)) };
    try { (dependencies.log ?? (value => console.log(JSON.stringify(value))))(entry); }
    catch { /* Logging failure must not break authentication. */ }
  });
  app.use('*', secureHeaders({ crossOriginOpenerPolicy: false }));
  app.use('*', cors({ origin: (origin, c) => {
    const allowed = (c.env.ALLOWED_ORIGINS || '').split(',').map((value: string) => value.trim()).filter(Boolean);
    try { allowed.push(frontendOrigin(c.env)); } catch { /* Unconfigured origins stay disallowed. */ }
    return allowed.includes(origin) ? origin : undefined;
  }, allowMethods: ['GET', 'POST', 'OPTIONS'], allowHeaders: ['Content-Type', 'Authorization', 'X-Correlation-ID'],
  exposeHeaders: ['X-Correlation-ID'] }));
  app.onError((_error, c) => fail(c, 500, 'INTERNAL_ERROR', 'Kesalahan internal'));
  app.notFound(c => fail(c, 404, 'NOT_FOUND', 'Route tidak ditemukan'));
  app.get('/', c => {
    c.header('Content-Security-Policy', servicePageCsp);
    return c.html(servicePage('auth', c.env));
  });
  app.get('/health', c => c.json({ service: 'auth', status: 'ok', stage: 'sesi-08' }));
  app.get('/.well-known/jwks.json', c => c.json(publicJwks(c.env)));

  // Cache public provider discovery metadata per client, never user state or tokens.
  const configurations = new Map<string, Promise<oidc.Configuration>>();
  async function google(env: AuthEnv) {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return null;
    if (dependencies.discover) {
      const config = await dependencies.discover(env);
      oidc.enableNonRepudiationChecks(config);
      return config;
    }
    const cacheKey = env.GOOGLE_CLIENT_ID;
    if (!configurations.has(cacheKey)) configurations.set(cacheKey, oidc.discovery(
      new URL('https://accounts.google.com'), env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET,
    ).then(config => { oidc.enableNonRepudiationChecks(config); return config; }).catch(error => { configurations.delete(cacheKey); throw error; }));
    return configurations.get(cacheKey)!;
  }

  app.get('/auth/login', async c => {
    let uiOrigin: string | undefined;
    if (c.req.query('ui') === '1') {
      try { uiOrigin = frontendOrigin(c.env); }
      catch { return fail(c, 503, 'FRONTEND_NOT_CONFIGURED', 'Konfigurasi frontend belum valid'); }
      c.header('Cross-Origin-Opener-Policy', 'unsafe-none');
    }
    const config = await google(c.env);
    if (!config) return uiOrigin ? browserReply(c, uiOrigin, { error: 'Konfigurasi Google OAuth belum tersedia.' }) : fail(c, 503, 'OAUTH_NOT_CONFIGURED', 'Konfigurasi Google OAuth belum tersedia');
    let redirect: URL, key: Uint8Array;
    try { redirect = callbackUrl(c.env); key = await stateKey(c.env); }
    catch { return uiOrigin ? browserReply(c, uiOrigin, { error: 'Konfigurasi login belum valid.' }) : fail(c, 503, 'AUTH_NOT_CONFIGURED', 'Konfigurasi callback atau session belum valid'); }
    const verifier = oidc.randomPKCECodeVerifier(), state = oidc.randomState(), nonce = oidc.randomNonce();
    const pending = await new EncryptJWT({ verifier, state, nonce, redirectUri: redirect.href, ...(uiOrigin ? { uiOrigin } : {}) })
      .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: 'JWT' }).setIssuedAt().setExpirationTime('5m')
      .setIssuer(c.env.JWT_ISSUER).setAudience('umkm-oauth-state').encrypt(key);
    setCookie(c, cookieName, pending, cookieOptions(c.env));
    return c.redirect(oidc.buildAuthorizationUrl(config, {
      redirect_uri: redirect.href, scope: 'openid email profile', state, nonce,
      // Always show the Google account chooser so a different account can sign in after logout.
      prompt: 'select_account',
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256',
    }).href);
  });

  app.get('/auth/callback', async c => {
    const cookie = getCookie(c, cookieName);
    // The authorization server enforces one-use codes. Clearing the browser's encrypted
    // state cookie additionally prevents a normal callback replay from carrying state.
    deleteCookie(c, cookieName, { path: '/auth', secure: new URL(c.env.OAUTH_CALLBACK_URL).protocol === 'https:', httpOnly: true, sameSite: 'Lax' });
    if (!cookie) return fail(c, 400, 'LOGIN_SESSION_REQUIRED', 'Mulai login ulang; cookie sesi tidak tersedia');
    let uiOrigin: string | undefined;
    try {
      const redirect = callbackUrl(c.env);
      const { payload } = await jwtDecrypt(cookie, await stateKey(c.env), {
        issuer: c.env.JWT_ISSUER, audience: 'umkm-oauth-state', keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
        requiredClaims: ['iat', 'exp'], maxTokenAge: '5m',
      });
      if (typeof payload.verifier !== 'string' || typeof payload.state !== 'string' || typeof payload.nonce !== 'string' || payload.redirectUri !== redirect.href) throw new Error('State tidak valid');
      if (typeof payload.uiOrigin === 'string' && payload.uiOrigin === frontendOrigin(c.env)) uiOrigin = payload.uiOrigin;
      const config = await google(c.env);
      if (!config) return fail(c, 503, 'OAUTH_NOT_CONFIGURED', 'Konfigurasi Google OAuth belum tersedia');
      const current = new URL(redirect);
      current.search = new URL(c.req.url).search;
      const tokens = await oidc.authorizationCodeGrant(config, current, {
        pkceCodeVerifier: payload.verifier, expectedState: payload.state, expectedNonce: payload.nonce, idTokenExpected: true,
      });
      const claims = tokens.claims();
      if (!claims?.sub || claims.email_verified !== true) throw new Error('Identitas belum terverifikasi');
      let identity: Identity;
      if (c.env.AUTH_STORAGE === 'postgres') {
        if (claims.sub.length > 255 || typeof claims.email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(claims.email) || claims.email.length > 320) throw new Error('Identitas provider invalid');
        const admins = bootstrapAdmins(c.env.ADMIN_GOOGLE_SUBJECTS);
        const name = typeof claims.name === 'string' ? claims.name.trim() : '';
        const user = await withAccounts(c.env, dependencies.database, accounts => accounts.login({
          subject: claims.sub!, email: claims.email as string, name: [...(name || 'Pengguna')].slice(0, 120).join(''),
        }, admins));
        identity = { sub: user.id, role: user.role, scope: roleScopes[user.role] };
      } else {
        if ((c.env.AUTH_STORAGE && c.env.AUTH_STORAGE !== 'registry') || c.env.AUTH_DATABASE_URL) throw new AccountError(503, 'SERVICE_UNAVAILABLE', 'Mode database Auth belum valid');
        identity = accountIdentity(claims.sub, claims.email, c.env);
      }
      const result = { access_token: await issueToken(identity, c.env), token_type: 'Bearer', expires_in: 900 };
      // Only browser logins get a session cookie; the JSON flow used by Postman does not.
      if (uiOrigin) setCookie(c, refreshCookie, await sealRefresh(identity, Math.floor(Date.now() / 1000) + refreshSeconds, c.env),
        { ...refreshOptions(c.env), maxAge: refreshSeconds });
      return uiOrigin ? browserReply(c, uiOrigin, result) : c.json(result);
    } catch (error) {
      if (uiOrigin) return browserReply(c, uiOrigin, { error: error instanceof AccountError && error.code === 'ACCOUNT_SUSPENDED'
        ? 'ACCOUNT_SUSPENDED' : 'Login gagal divalidasi. Silakan mulai login ulang.',
        ...(error instanceof AccountError && error.code === 'ACCOUNT_SUSPENDED' && error.userId
          ? { reactivation_token: await reactivationTicket(error.userId, c.env) } : {}) });
      if (error instanceof AccountError) return fail(c, error.status, error.code, error.message);
      return fail(c, 401, 'LOGIN_VALIDATION_FAILED', 'Login gagal divalidasi; mulai login ulang');
    }
  });

  app.use('/auth/token', bodyLimit({ maxSize: 4096, onError: c => fail(c, 413, 'BODY_TOO_LARGE', 'Body melebihi batas') }));
  // Browser session: the frontend asks for a new access token with the HttpOnly cookie (it cannot read the cookie).
  // The cookie travels cross-site, so the request must come from the configured frontend origin (CSRF defence);
  // a browser always sends Origin on a cross-site POST.
  function fromFrontend(c: AuthContext) {
    try { return c.req.header('Origin') === frontendOrigin(c.env); } catch { return false; }
  }
  app.post('/auth/refresh', async c => {
    if (!fromFrontend(c)) return fail(c, 403, 'ORIGIN_NOT_ALLOWED', 'Origin tidak diizinkan');
    c.header('Access-Control-Allow-Credentials', 'true');
    const sealed = getCookie(c, refreshCookie);
    if (!sealed) return c.body(null, 204);
    const clear = () => deleteCookie(c, refreshCookie, refreshOptions(c.env));
    let session: { sub: string; role: Exclude<Role, 'service'>; exp: number };
    try {
      const { payload } = await jwtDecrypt(sealed, await stateKey(c.env), {
        issuer: c.env.JWT_ISSUER, audience: 'umkm-refresh', keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'], requiredClaims: ['sub', 'iat', 'exp'],
      });
      if (typeof payload.sub !== 'string' || !['buyer', 'seller', 'admin'].includes(String(payload.role)) || typeof payload.exp !== 'number') throw new Error();
      session = { sub: payload.sub, role: payload.role as Exclude<Role, 'service'>, exp: payload.exp };
    } catch { clear(); return fail(c, 401, 'SESSION_INVALID', 'Sesi tidak valid atau kedaluwarsa; masuk kembali'); }
    let identity: Identity = { sub: session.sub, role: session.role, scope: roleScopes[session.role] };
    if (c.env.AUTH_STORAGE === 'postgres') {
      try {
        // Role and status are read again, so a suspended user or a changed role takes effect at the next refresh.
        const user = await withAccounts(c.env, dependencies.database, accounts => accounts.profile(session.sub));
        identity = { sub: user.id, role: user.role, scope: roleScopes[user.role as Exclude<Role, 'service'>] };
      } catch (error) {
        if (error instanceof AccountError && error.status === 503) return fail(c, 503, 'SERVICE_UNAVAILABLE', 'Penyimpanan Auth belum tersedia');
        if (error instanceof AccountError) { clear(); return fail(c, 401, 'SESSION_INVALID', 'Sesi tidak valid atau kedaluwarsa; masuk kembali'); }
        throw error;
      }
    }
    // The new cookie keeps the original expiry, so a session lasts at most seven days from login.
    setCookie(c, refreshCookie, await sealRefresh(identity, session.exp, c.env), { ...refreshOptions(c.env), maxAge: Math.max(1, session.exp - Math.floor(Date.now() / 1000)) });
    return c.json({ access_token: await issueToken(identity, c.env), token_type: 'Bearer', expires_in: 900 });
  });
  app.post('/auth/logout', c => {
    if (!fromFrontend(c)) return fail(c, 403, 'ORIGIN_NOT_ALLOWED', 'Origin tidak diizinkan');
    c.header('Access-Control-Allow-Credentials', 'true');
    deleteCookie(c, refreshCookie, refreshOptions(c.env));
    return c.body(null, 204);
  });

  app.post('/auth/token', async c => {
    if (c.req.header('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/x-www-form-urlencoded') return fail(c, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Gunakan application/x-www-form-urlencoded');
    const body = new URLSearchParams(await c.req.text());
    for (const key of ['grant_type', 'client_id', 'client_secret', 'scope']) if (body.getAll(key).length > 1) return fail(c, 400, 'INVALID_REQUEST', 'Parameter tidak boleh berulang');
    if (body.get('grant_type') !== 'client_credentials') return fail(c, 400, 'UNSUPPORTED_GRANT_TYPE', 'Grant type tidak didukung');
    const clients: unknown = JSON.parse(c.env.SERVICE_CLIENTS_JSON || '[]');
    if (!Array.isArray(clients)) throw new Error('Registry client tidak valid');
    const registered = clients.find((value: unknown) => value && typeof value === 'object' && (value as { clientId?: unknown }).clientId === body.get('client_id')) as { clientId: string; secretHash: string; scopes: unknown } | undefined;
    if (!registered || !await matchesSecret(body.get('client_secret') || '', registered.secretHash)) return fail(c, 401, 'INVALID_CLIENT', 'Credential client tidak valid');
    const rawScope = body.get('scope') ?? 'read:catalog';
    const requested = rawScope.trim().split(/\s+/);
    const allowedScopes = registered.scopes;
    const known = new Set<string>(orderClientScopes);
    const reservations = new Set<string>(reservationScopes);
    if (rawScope.length > 1000 || !Array.isArray(allowedScopes) || requested.some(scope => !known.has(scope) || !allowedScopes.includes(scope) ||
      (reservations.has(scope) && registered.clientId !== 'order-service'))) return fail(c, 400, 'INVALID_SCOPE', 'Scope tidak diizinkan');
    const scope = [...new Set(requested)].join(' ');
    return c.json({ access_token: await issueToken({ sub: `service:${registered.clientId}`, role: 'service', scope }, c.env), token_type: 'Bearer', expires_in: 900, scope });
  });
  mountOnboarding(app, dependencies.database);
  return app;
}

const app = createAuthApp();
export default { fetch: app.fetch };
