import { readReactivationTicket } from '../services/auth/src/reactivation-ticket.js';
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, exportJWK, SignJWT, importJWK, type JWK } from 'jose';
import * as oidc from 'openid-client';
import { createAuthApp } from '../services/auth/src/index.js';
import type { AuthEnv } from '../services/auth/src/types.js';
import { hashSecret, verifyToken } from '../packages/security/src/index.js';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import type { Database } from '../services/auth/src/accounts.js';
import { orderClientScopes, reservationScopes } from '../services/auth/src/service-scopes.js';

let env: AuthEnv;
let providerPrivate: JWK, providerPublic: JWK;
before(async () => {
  const application = await generateKeyPair('RS256', { extractable: true });
  const provider = await generateKeyPair('RS256', { extractable: true });
  providerPrivate = { ...await exportJWK(provider.privateKey), kid: 'google-test-key' };
  providerPublic = { ...await exportJWK(provider.publicKey), kid: 'google-test-key', alg: 'RS256', use: 'sig' };
  env = {
    APP_ENV: 'test', JWT_ISSUER: 'http://127.0.0.1:3001', JWT_AUDIENCE: 'umkm-api',
    JWT_PRIVATE_JWK: JSON.stringify({ ...await exportJWK(application.privateKey), kid: 'application-test-key' }),
    JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(application.publicKey), kid: 'application-test-key' }),
    SESSION_SECRET: 'session-secret-generated-only-for-automated-testing-123',
    OAUTH_CALLBACK_URL: 'http://127.0.0.1:3001/auth/callback',
    ACCOUNTS_JSON: '{"seller-sub":{"userId":"seller-1","role":"seller"},"admin-sub":{"userId":"admin-1","role":"admin"}}',
    SERVICE_CLIENTS_JSON: JSON.stringify([{ clientId: 'order-service', secretHash: await hashSecret('order-client-test-secret'), scopes: ['read:catalog'] }]),
  };
});

test('Auth root provides public documentation links without exposing configuration', async () => {
  const app = createAuthApp();
  const response = await app.request('/', {}, { ...env, FRONTEND_ORIGIN: 'https://market.example.test' });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /text\/html/);
  const body = await response.text();
  assert.ok(body.includes('https://market.example.test/api-docs/swagger/'));
  assert.ok(!body.includes(env.SESSION_SECRET!));
  assert.ok(!body.includes(JSON.parse(env.JWT_PRIVATE_JWK).d));
  assert.equal((await app.request('/unknown', {}, env)).status, 404);
});

test('unconfigured Google is explicit, health is public, callback requires session, JWKS is public-only', async () => {
  const app = createAuthApp();
  assert.equal((await app.request('http://127.0.0.1:3001/health', {}, env)).status, 200);
  const missing = await app.request('http://127.0.0.1:3001/auth/login', {}, env);
  assert.equal(missing.status, 503);
  assert.equal((await missing.json() as { error: { code: string } }).error.code, 'OAUTH_NOT_CONFIGURED');
  assert.equal((await app.request('http://127.0.0.1:3001/auth/callback?code=fake&state=fake', {}, env)).status, 400);
  const jwks = await (await app.request('http://127.0.0.1:3001/.well-known/jwks.json', {}, env)).json() as { keys: JWK[] };
  assert.equal(jwks.keys[0].d, undefined);
  assert.equal(jwks.keys[0].n, JSON.parse(env.JWT_PUBLIC_JWK).n);
});

test('client_credentials cannot escalate scopes, duplicate parameters or credentials', async () => {
  const app = createAuthApp();
  const request = (body: URLSearchParams) => app.request('http://127.0.0.1:3001/auth/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
  }, env);
  const valid = { grant_type: 'client_credentials', client_id: 'order-service', client_secret: 'order-client-test-secret' };
  assert.equal((await request(new URLSearchParams({ ...valid, client_secret: 'wrong' }))).status, 401);
  assert.equal((await request(new URLSearchParams({ ...valid, scope: 'write:catalog' }))).status, 400);
  assert.equal((await request(new URLSearchParams({ ...valid, grant_type: 'password' }))).status, 400);
  const duplicates = new URLSearchParams(valid);
  duplicates.append('client_id', 'attacker');
  assert.equal((await request(duplicates)).status, 400);
  const response = await request(new URLSearchParams(valid));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const json = await response.json() as { access_token: string; expires_in: number };
  assert.equal(json.expires_in, 900);
  assert.deepEqual(await verifyToken(json.access_token, env), { sub: 'service:order-service', role: 'service', scope: 'read:catalog' });
});

test('FR-AUTH-05: order-service receives only requested registered reservation scopes with service identity', async () => {
  const app = createAuthApp();
  const configured = { ...env, SERVICE_CLIENTS_JSON: JSON.stringify([{ clientId: 'order-service', secretHash: await hashSecret('order-test'), scopes: orderClientScopes }]) };
  async function request(scope?: string) {
    return app.request('/auth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: 'order-service', client_secret: 'order-test', ...(scope === undefined ? {} : { scope }) }) }, configured);
  }
  for (const scope of [...reservationScopes, reservationScopes.join(' '), orderClientScopes.join(' '), 'reserve:stock reserve:stock', '  reserve:stock   release:stock  ']) {
    const response = await request(scope); assert.equal(response.status, 200);
    const result = await response.json() as any;
    const expected = [...new Set(scope.trim().split(/\s+/))].join(' ');
    assert.equal(result.scope, expected); assert.equal(result.expires_in, 900);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await verifyToken(result.access_token, env), { sub: 'service:order-service', role: 'service', scope: expected });
  }
  const defaultResponse = await (await request()).json() as any;
  assert.equal((await verifyToken(defaultResponse.access_token, env)).scope, 'read:catalog');
  for (const scope of ['', ' ', 'write:catalog', 'manage:accounts', 'reserve:stock unknown:scope', 'reserve:*', 'x'.repeat(1001)]) {
    const response = await request(scope); assert.equal(response.status, 400);
    const result = await response.json() as any; assert.equal(result.error.code, 'INVALID_SCOPE'); assert.equal(result.access_token, undefined);
  }
});

test('FR-AUTH-05 NFR-SEC-03: reservation grants require both the order client and explicit registry permission', async () => {
  const app = createAuthApp();
  const registered = { ...env, SERVICE_CLIENTS_JSON: JSON.stringify([
    { clientId: 'order-service', secretHash: await hashSecret('order-test'), scopes: ['read:catalog', 'reserve:stock'] },
    { clientId: 'other-service', secretHash: await hashSecret('other-test'), scopes: orderClientScopes },
  ]) };
  const request = (body: URLSearchParams, configured = registered) => app.request('/auth/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
  }, configured);
  const order = { grant_type: 'client_credentials', client_id: 'order-service', client_secret: 'order-test' };
  for (const scope of ['commit:stock', 'release:stock', 'reserve:stock commit:stock']) {
    assert.equal((await request(new URLSearchParams({ ...order, scope }))).status, 400);
  }
  const duplicate = new URLSearchParams({ ...order, scope: 'reserve:stock' }); duplicate.append('scope', 'read:catalog');
  assert.equal((await request(duplicate)).status, 400);
  assert.equal((await request(new URLSearchParams({ ...order, client_secret: 'wrong', scope: 'reserve:stock' }))).status, 401);
  for (const scope of reservationScopes) {
    const response = await request(new URLSearchParams({ ...order, client_id: 'other-service', client_secret: 'other-test', scope }));
    assert.equal(response.status, 400); assert.equal((await response.json() as any).error.code, 'INVALID_SCOPE');
  }
  assert.equal((await request(new URLSearchParams({ ...order, client_id: 'other-service', client_secret: 'other-test', scope: 'read:catalog' }))).status, 200);
  const malformed = { ...env, SERVICE_CLIENTS_JSON: JSON.stringify([{ clientId: 'order-service', secretHash: await hashSecret('order-test'), scopes: 'reserve:stock' }]) };
  assert.equal((await request(new URLSearchParams({ ...order, scope: 'reserve:stock' }), malformed)).status, 400);
});

test('Auth documentation CORS allows only configured frontend origins without credential sharing', async () => {
  const app = createAuthApp();
  const configured = { ...env, FRONTEND_ORIGIN: 'https://docs.example.test', ALLOWED_ORIGINS: 'https://other-trusted.example.test' };
  for (const origin of ['https://docs.example.test', 'https://other-trusted.example.test']) {
    const response = await app.request('/health', { headers: { Origin: origin } }, configured);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.equal(response.headers.get('access-control-allow-credentials'), null);
  }
  const denied = await app.request('/health', { headers: { Origin: 'https://untrusted.example.test' } }, configured);
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
  const options = await app.request('/auth/token', { method: 'OPTIONS', headers: {
    Origin: 'https://docs.example.test', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type',
  } }, configured);
  assert.equal(options.status, 204);
  assert.equal(options.headers.get('access-control-allow-origin'), 'https://docs.example.test');
});

interface ProviderOptions { nonceWrong?: boolean; signatureWrong?: boolean; verifiedEmail?: boolean; subject?: string; ui?: boolean; email?: string; sellerEmails?: Record<string, string>; database?: Database; authEnv?: Partial<AuthEnv> }
async function fixture(options: ProviderOptions = {}) {
  let authorization: URL;
  let exchanges = 0;
  const config = new oidc.Configuration({
    issuer: 'https://accounts.google.com', authorization_endpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    token_endpoint: 'https://oauth2.googleapis.com/token', jwks_uri: 'https://www.googleapis.com/oauth2/v3/certs',
    response_types_supported: ['code'], id_token_signing_alg_values_supported: ['RS256'],
  }, 'local-test-client', 'local-test-client-secret');
  config[oidc.customFetch] = async (input, init) => {
    if (String(input).endsWith('/certs')) return Response.json({ keys: [providerPublic] });
    const params = new URLSearchParams(init?.body as string);
    exchanges++;
    if (exchanges > 1) return Response.json({ error: 'invalid_grant' }, { status: 400 });
    assert.equal(params.get('code'), 'valid-code');
    assert.equal(params.get('redirect_uri'), env.OAUTH_CALLBACK_URL);
    assert.equal(await oidc.calculatePKCECodeChallenge(params.get('code_verifier')!), authorization.searchParams.get('code_challenge'));
    const signing = options.signatureWrong ? JSON.parse(env.JWT_PRIVATE_JWK) as JWK : providerPrivate;
    const token = await new SignJWT({ nonce: options.nonceWrong ? 'wrong-nonce' : authorization.searchParams.get('nonce'),
      email_verified: options.verifiedEmail !== false, email: options.email || 'identity@example.test' })
      .setProtectedHeader({ alg: 'RS256', kid: 'google-test-key' }).setSubject(options.subject || 'seller-sub')
      .setIssuer('https://accounts.google.com').setAudience('local-test-client').setIssuedAt().setExpirationTime('5m')
      .sign(await importJWK(signing, 'RS256'));
    return Response.json({ access_token: 'simulated-provider-token', token_type: 'Bearer', expires_in: 300, id_token: token });
  };
  const app = createAuthApp({ discover: async () => config, database: options.database });
  const configured = { ...env, GOOGLE_CLIENT_ID: 'local-test-client', GOOGLE_CLIENT_SECRET: 'local-test-client-secret', GOOGLE_SELLERS_JSON: JSON.stringify(options.sellerEmails || {}), ...options.authEnv };
  const login = await app.request(`http://127.0.0.1:3001/auth/login?role=admin&userId=attacker${options.ui ? '&ui=1' : ''}`, {}, configured);
  assert.equal(login.status, 302);
  authorization = new URL(login.headers.get('location')!);
  assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authorization.searchParams.get('prompt'), 'select_account');
  const setCookie = login.headers.get('set-cookie')!;
  assert.match(setCookie, /HttpOnly/i); assert.match(setCookie, /SameSite=Lax/i);
  assert.ok(!setCookie.includes(authorization.searchParams.get('state')!));
  const cookie = setCookie.split(';')[0];
  const callback = (state = authorization.searchParams.get('state')!, suppliedCookie = cookie) => app.request(
    `http://127.0.0.1:3001/auth/callback?code=valid-code&state=${encodeURIComponent(state)}`,
    { headers: { Cookie: suppliedCookie } }, configured,
  );
  return { app, configured, authorization, cookie, callback };
}

test('Google OIDC validates real library PKCE/state/nonce/signature and uses server-assigned role', async () => {
  const { callback } = await fixture();
  const result = await callback();
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.match(result.headers.get('set-cookie')!, /Max-Age=0/i);
  const json = await result.json() as { access_token: string };
  assert.deepEqual(await verifyToken(json.access_token, env), { sub: 'seller-1', role: 'seller', scope: 'read:catalog write:catalog' });
  assert.equal((await callback()).status, 401); // Provider rejects the same one-use code, even with original state cookie.
});

test('browser login delivers application token only to configured frontend via nonce-protected postMessage', async () => {
  const flow = await fixture({ ui: true });
  const response = await flow.callback();
  const html = await response.text();
  assert.match(response.headers.get('content-type') || '', /text\/html/);
  assert.match(response.headers.get('content-security-policy') || '', /script-src 'nonce-/);
  assert.equal(response.headers.get('cross-origin-opener-policy'), 'unsafe-none');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(html, /postMessage/);
  assert.match(html, /http:\/\/127\.0\.0\.1:5173/);
  assert.doesNotMatch(html, /postMessage\([^;]+,"\*"/);
  assert.doesNotMatch(html, /simulated-provider-token/);
  const token = /"access_token":"([^"]+)"/.exec(html)![1];
  assert.equal((await verifyToken(token, env)).role, 'seller');
  const failed = await (await fixture({ ui: true, nonceWrong: true })).callback();
  const failedHtml = await failed.text();
  assert.match(failedHtml, /Login gagal/);
  assert.doesNotMatch(failedHtml, /access_token/);
  const rejected = await flow.app.request('http://127.0.0.1:3001/auth/login?ui=1&origin=https://attacker.test', {}, { ...flow.configured, FRONTEND_ORIGIN: 'https://trusted.test/path' });
  assert.equal(rejected.status, 503);
});

test('unprovisioned Google identity defaults to buyer and server can provision admin', async () => {
  const unknown = await (await fixture({ subject: 'new-google-account' })).callback();
  const buyerToken = await unknown.json() as { access_token: string };
  assert.deepEqual(await verifyToken(buyerToken.access_token, env), { sub: 'google:new-google-account', role: 'buyer', scope: 'read:catalog' });
  const admin = await (await fixture({ subject: 'admin-sub' })).callback();
  const adminToken = await admin.json() as { access_token: string };
  assert.equal((await verifyToken(adminToken.access_token, env)).role, 'admin');
});

test('explicit verified Gmail enrollment assigns only seller; other addresses cannot acquire this access', async () => {
  const sellerEmails = { 'seller.fixture@gmail.com': 'demo:seller-d', 'external@example.test': 'demo:seller-d' };
  const flow = await fixture({ subject: 'new-subject', email: 'seller.fixture@gmail.com', sellerEmails });
  const result = await flow.callback();
  const body = await result.json() as { access_token: string };
  assert.deepEqual(await verifyToken(body.access_token, env), { sub: 'demo:seller-d', role: 'seller', scope: 'read:catalog write:catalog' });
  for (const email of ['other.fixture@gmail.com', 'external@example.test']) {
    const response = await (await fixture({ subject: 'new-subject', email, sellerEmails })).callback();
    const json = await response.json() as { access_token: string };
    assert.equal((await verifyToken(json.access_token, env)).role, 'buyer');
  }
  for (const bad of [{ verifiedEmail: false }, { signatureWrong: true }]) {
    const response = await (await fixture({ ...bad, subject: 'new-subject', email: 'seller.fixture@gmail.com', sellerEmails })).callback();
    assert.equal(response.status, 401);
  }
  const existing = await (await fixture({ subject: 'admin-sub', email: 'seller.fixture@gmail.com', sellerEmails })).callback();
  assert.equal((await verifyToken((await existing.json() as { access_token: string }).access_token, env)).role, 'admin');
});

test('callback rejects wrong state, nonce, signature, unverified email and tampered cookie', async () => {
  assert.equal((await (await fixture()).callback('wrong-state')).status, 401);
  for (const options of [{ nonceWrong: true }, { signatureWrong: true }, { verifiedEmail: false }]) {
    assert.equal((await (await fixture(options)).callback()).status, 401);
  }
  const pending = await fixture();
  const badCookie = pending.cookie.slice(0, -4) + 'xxxx';
  assert.equal((await pending.callback(undefined, badCookie)).status, 401);
});

test('production rejects insecure callback and HTTPS login sets Secure cookie', async () => {
  const { app, configured } = await fixture();
  const bad = await app.request('http://127.0.0.1:3001/auth/login', {}, { ...configured, APP_ENV: 'production' });
  assert.equal(bad.status, 503);
  const good = await app.request('https://market.example.test/auth/login', {}, {
    ...configured, APP_ENV: 'production', OAUTH_CALLBACK_URL: 'https://market.example.test/auth/callback',
  });
  assert.equal(good.status, 302);
  assert.match(good.headers.get('set-cookie')!, /Secure/i);
});

test('FR-AUTH-06/08/09: real OIDC callback persists users, preserves legacy owner ID, issues changed role only on next login and rejects suspended accounts', async () => {
  const pg = new PGlite();
  const database: Database = {
    query: (sql, values) => pg.query<any>(sql, values), close: async () => {},
    transaction: work => pg.transaction(tx => work({ query: (sql, values) => tx.query<any>(sql, values) })),
  };
  try {
    await pg.exec(await readFile(new URL('../services/auth/migrations/001_users_and_seller_applications.sql', import.meta.url), 'utf8'));
    await pg.exec(await readFile(new URL('../services/auth/migrations/003_admin_audit_log.sql', import.meta.url), 'utf8'));
    await pg.query("INSERT INTO auth_users(id,google_sub,email,display_name,role) VALUES('demo:seller-d','seller-sub','legacy@example.test','Legacy','seller')");
    const authEnv: Partial<AuthEnv> = { AUTH_STORAGE: 'postgres', ADMIN_GOOGLE_SUBJECTS: '["new-admin"]' };
    const legacy = await (await fixture({ database, authEnv })).callback();
    assert.equal((await verifyToken((await legacy.json() as any).access_token, env)).sub, 'demo:seller-d');
    const loginBuyer = await fixture({ database, authEnv, subject: 'new-buyer' });
    const oldToken = (await (await loginBuyer.callback()).json() as any).access_token;
    const buyer = await verifyToken(oldToken, env); assert.equal(buyer.role, 'buyer');
    const loginAdmin = await fixture({ database, authEnv, subject: 'new-admin' });
    const adminToken = (await (await loginAdmin.callback()).json() as any).access_token;
    const submit = await loginBuyer.app.request('/seller-applications', {
      method: 'POST', headers: { Authorization: `Bearer ${oldToken}`, 'Content-Type': 'application/json' },
      body: '{"shopName":"Kopi","shopDescription":"Dari petani lokal"}',
    }, loginBuyer.configured);
    assert.equal(submit.status, 201); const application = await submit.json() as any;
    const approve = await loginAdmin.app.request(`/admin/seller-applications/${application.id}/approve`, {
      method: 'POST', headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, body: '{}',
    }, loginAdmin.configured);
    assert.equal(approve.status, 200); assert.equal((await verifyToken(oldToken, env)).role, 'buyer');
    const newLogin = await (await fixture({ database, authEnv, subject: 'new-buyer' })).callback();
    const changed = await verifyToken((await newLogin.json() as any).access_token, env);
    assert.equal(changed.role, 'seller'); assert.equal(changed.sub, buyer.sub);
    await pg.query("UPDATE auth_users SET status='SUSPENDED' WHERE id=$1", [buyer.sub]);
    const suspended = await (await fixture({ database, authEnv, subject: 'new-buyer' })).callback();
    assert.equal(suspended.status, 403);
    assert.equal((await suspended.json() as any).error.code, 'ACCOUNT_SUSPENDED');
    const suspendedBrowser = await (await fixture({ database, authEnv, subject: 'new-buyer', ui: true })).callback();
    const suspendedHtml = await suspendedBrowser.text();
    assert.match(suspendedHtml, /"error":"ACCOUNT_SUSPENDED"/);
    const ticket = /"reactivation_token":"([^"]+)"/.exec(suspendedHtml)?.[1];
    assert.ok(ticket, 'verified suspended Google user receives an appeal capability');
    assert.equal((await readReactivationTicket(ticket, env)).userId, buyer.sub);
    await assert.rejects(verifyToken(ticket, env));
    assert.doesNotMatch(suspendedHtml, /access_token|new-buyer|legacy@example/);
    const invalidBrowser = await (await fixture({ database, authEnv, subject: 'new-buyer', ui: true, signatureWrong: true })).callback();
    assert.doesNotMatch(await invalidBrowser.text(), /ACCOUNT_SUSPENDED|access_token|reactivation_token/);
    const down: Database = { ...database, transaction: async () => { throw new Error('secret database connection'); } };
    const failure = await (await fixture({ database: down, authEnv })).callback();
    assert.equal(failure.status, 503); assert.doesNotMatch(await failure.text(), /secret database|legacy@example/);
    const unavailableBrowser = await (await fixture({ database: down, authEnv, ui: true })).callback();
    assert.doesNotMatch(await unavailableBrowser.text(), /ACCOUNT_SUSPENDED|secret database|access_token|reactivation_token/);
  } finally { await pg.close(); }
});

const frontend = 'http://127.0.0.1:5173';
const refreshCookieOf = (response: Response) => response.headers.getSetCookie().find(value => value.startsWith('umkm.refresh='));

test('browser login sets an HttpOnly refresh cookie; the JSON login does not', async () => {
  const browser = await (await fixture({ ui: true })).callback();
  const cookie = refreshCookieOf(browser)!;
  assert.ok(cookie, 'browser login sets the refresh cookie');
  assert.match(cookie, /HttpOnly/i); assert.match(cookie, /Path=\/auth/i); assert.match(cookie, /Max-Age=604800/i);
  assert.doesNotMatch(await browser.text(), new RegExp(cookie.split(';')[0].split('=')[1].slice(0, 20)));
  assert.equal(refreshCookieOf(await (await fixture()).callback()), undefined);
});

test('/auth/refresh issues a new access token from the cookie, keeps the original expiry and rejects other callers', async () => {
  const flow = await fixture({ ui: true });
  const login = await flow.callback();
  const cookie = refreshCookieOf(login)!.split(';')[0];
  const refresh = (headers: Record<string, string>) => flow.app.request('http://127.0.0.1:3001/auth/refresh', { method: 'POST', headers }, flow.configured);

  const ok = await refresh({ Origin: frontend, Cookie: cookie });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('access-control-allow-origin'), frontend);
  assert.equal(ok.headers.get('access-control-allow-credentials'), 'true');
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  const token = (await ok.json() as any).access_token;
  assert.deepEqual(await verifyToken(token, env), { sub: 'seller-1', role: 'seller', scope: 'read:catalog write:catalog' });
  const renewed = refreshCookieOf(ok)!;
  assert.ok(Number(/Max-Age=(\d+)/i.exec(renewed)![1]) <= 604800);

  // CSRF defence: only the configured frontend origin may use the cookie.
  assert.equal((await refresh({ Cookie: cookie })).status, 403);
  assert.equal((await refresh({ Origin: 'https://attacker.test', Cookie: cookie })).status, 403);
  // No session: quiet answer without an error status.
  assert.equal((await refresh({ Origin: frontend })).status, 204);
  // A cookie that is not a refresh token, including a valid access token, is refused and cleared.
  for (const value of ['garbage', token]) {
    const refused = await refresh({ Origin: frontend, Cookie: `umkm.refresh=${value}` });
    assert.equal(refused.status, 401);
    assert.match(refreshCookieOf(refused)!, /Max-Age=0/i);
  }
  // The login state cookie cannot be replayed as a refresh token.
  assert.equal((await refresh({ Origin: frontend, Cookie: `umkm.refresh=${flow.cookie.split('=')[1]}` })).status, 401);
});

test('/auth/logout clears the refresh cookie and only answers the configured frontend', async () => {
  const flow = await fixture({ ui: true });
  const logout = (headers: Record<string, string>) => flow.app.request('http://127.0.0.1:3001/auth/logout', { method: 'POST', headers }, flow.configured);
  const cleared = await logout({ Origin: frontend });
  assert.equal(cleared.status, 204);
  assert.match(refreshCookieOf(cleared)!, /Max-Age=0/i);
  assert.equal((await logout({ Origin: 'https://attacker.test' })).status, 403);
  assert.equal((await logout({})).status, 403);
});

test('production refresh cookie is Secure and SameSite=None for the cross-site frontend', async () => {
  const flow = await fixture({ ui: true, authEnv: {
    APP_ENV: 'production', OAUTH_CALLBACK_URL: 'https://market.example.test/auth/callback', FRONTEND_ORIGIN: 'https://front.example.test',
  } });
  const config = flow.configured;
  const logout = await flow.app.request('https://market.example.test/auth/logout', { method: 'POST', headers: { Origin: 'https://front.example.test' } }, config);
  const cookie = refreshCookieOf(logout)!;
  assert.match(cookie, /Secure/i); assert.match(cookie, /SameSite=None/i); assert.match(cookie, /HttpOnly/i);
});

test('refresh re-reads the account: a changed role applies, a suspended or removed user is signed out', async () => {
  const pg = new PGlite();
  const database: Database = {
    query: (sql, values) => pg.query<any>(sql, values), close: async () => {},
    transaction: work => pg.transaction(tx => work({ query: (sql, values) => tx.query<any>(sql, values) })),
  };
  try {
    await pg.exec(await readFile(new URL('../services/auth/migrations/001_users_and_seller_applications.sql', import.meta.url), 'utf8'));
    await pg.exec(await readFile(new URL('../services/auth/migrations/003_admin_audit_log.sql', import.meta.url), 'utf8'));
    const authEnv: Partial<AuthEnv> = { AUTH_STORAGE: 'postgres', ADMIN_GOOGLE_SUBJECTS: '[]' };
    const flow = await fixture({ database, authEnv, subject: 'refresh-buyer', ui: true });
    const cookie = refreshCookieOf(await flow.callback())!.split(';')[0];
    const refresh = () => flow.app.request('http://127.0.0.1:3001/auth/refresh', { method: 'POST', headers: { Origin: frontend, Cookie: cookie } }, flow.configured);
    const first = await verifyToken((await (await refresh()).json() as any).access_token, env);
    assert.equal(first.role, 'buyer');
    await pg.query("UPDATE auth_users SET role='seller' WHERE id=$1", [first.sub]);
    assert.equal((await verifyToken((await (await refresh()).json() as any).access_token, env)).role, 'seller');
    // A database outage is not a sign-out: the cookie stays and no detail leaks.
    const down: Database = { ...database, transaction: async () => { throw new Error('secret database connection'); } };
    const unavailable = await createAuthApp({ database: down }).request('http://127.0.0.1:3001/auth/refresh',
      { method: 'POST', headers: { Origin: frontend, Cookie: cookie } }, flow.configured);
    assert.equal(unavailable.status, 503); assert.equal(refreshCookieOf(unavailable), undefined);
    assert.doesNotMatch(await unavailable.text(), /secret database/);
    await pg.query("UPDATE auth_users SET status='SUSPENDED' WHERE id=$1", [first.sub]);
    const suspended = await refresh();
    assert.equal(suspended.status, 401); assert.match(refreshCookieOf(suspended)!, /Max-Age=0/i);
    await pg.query("UPDATE auth_users SET status='ACTIVE' WHERE id=$1", [first.sub]);
    await pg.query('DELETE FROM auth_users WHERE id=$1', [first.sub]);
    assert.equal((await refresh()).status, 401);
  } finally { await pg.close(); }
});
