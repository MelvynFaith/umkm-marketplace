import { before, beforeEach, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { EncryptJWT, exportJWK, generateKeyPair } from 'jose';
import { createAccounts, type Database } from '../services/auth/src/accounts.js';
import { createAuthApp } from '../services/auth/src/index.js';
import type { AuthEnv } from '../services/auth/src/types.js';
import { issueToken } from '../packages/security/src/index.js';
import { createGatewayApp, type GatewayEnv } from '../gateway/src/index.js';
import { reactivationTicket } from '../services/auth/src/reactivation-ticket.js';

const pg = new PGlite();
const database: Database = {
  query: async (sql, values) => pg.query<any>(sql, values), close: async () => {},
  transaction: work => pg.transaction(tx => work({ query: (sql, values) => tx.query<any>(sql, values) })),
};
let env: AuthEnv;
before(async () => {
  await pg.exec(await readFile(new URL('../services/auth/migrations/001_users_and_seller_applications.sql', import.meta.url), 'utf8'));
  await pg.exec(await readFile(new URL('../services/auth/migrations/002_reactivation_requests.sql', import.meta.url), 'utf8'));
  await pg.exec(await readFile(new URL('../services/auth/migrations/003_admin_audit_log.sql', import.meta.url), 'utf8'));
  const pair = await generateKeyPair('RS256', { extractable: true });
  env = { APP_ENV: 'test', JWT_ISSUER: 'https://auth.test', JWT_AUDIENCE: 'umkm-api',
    JWT_PRIVATE_JWK: JSON.stringify({ ...await exportJWK(pair.privateKey), kid: 'accounts-test' }),
    JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(pair.publicKey), kid: 'accounts-test' }),
    SESSION_SECRET: 'test-only-session-secret-at-least-32-characters', OAUTH_CALLBACK_URL: 'https://auth.test/auth/callback', AUTH_STORAGE: 'postgres' };
});
beforeEach(async () => {
  await pg.exec('TRUNCATE auth_seller_applications, auth_users CASCADE');
  for (const [id, role] of [['admin', 'admin'], ['admin2', 'admin'], ['buyer', 'buyer'], ['other', 'buyer'], ['demo:seller-d', 'seller']]) {
    await pg.query('INSERT INTO auth_users(id,google_sub,email,display_name,role) VALUES($1,$1,$2,$1,$3)', [id, `${id.replaceAll(':', '-')}@example.test`, role]);
  }
});
after(() => pg.close());
const store = () => createAccounts(database);
const token = (id: string, role: 'buyer' | 'seller' | 'admin' | 'service', scope = role === 'admin' ? 'read:catalog manage:accounts' : 'read:catalog') => issueToken({ sub: id, role, scope }, env);
async function request(path: string, method = 'GET', data?: object, id = 'buyer', role: 'buyer' | 'seller' | 'admin' | 'service' = 'buyer', db = database) {
  const app = createAuthApp({ database: db });
  return app.request(path, { method, headers: { Authorization: `Bearer ${await token(id, role)}`, 'Content-Type': 'application/json' }, ...(data ? { body: JSON.stringify(data) } : {}) }, env);
}
const submit = () => request('/seller-applications', 'POST', { shopName: 'Kopi Lokal', shopDescription: 'Kopi dari petani lokal' });

test('Reactivation requires a purpose-bound Google capability, remains suspended and deduplicates pending requests', async () => {
  await store().suspend('admin', 'buyer');
  const ticket = await reactivationTicket('buyer', env);
  const ticketKey = new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(env.SESSION_SECRET)));
  const expired = await new EncryptJWT({purpose:'reactivation'}).setProtectedHeader({alg:'dir',enc:'A256GCM'}).setSubject('buyer').setJti(crypto.randomUUID()).setIssuedAt(Math.floor(Date.now()/1000)-700).setExpirationTime(Math.floor(Date.now()/1000)-100).setIssuer(env.JWT_ISSUER).setAudience('zenta-reactivation').encrypt(ticketKey);
  for (const invalid of [expired, 'forged', await token('buyer', 'buyer'), await reactivationTicket('buyer', {...env, JWT_ISSUER:'https://other.test'})]) {
    assert.equal((await request('/auth/reactivation-requests','POST',{ticket:invalid,reason:'Mohon tinjau akun'})).status,401);
  }
  const first = await request('/auth/reactivation-requests','POST',{ticket,reason:'Mohon tinjau akun'});
  assert.equal(first.status,200); const saved = await first.json() as any;
  const replay = await request('/auth/reactivation-requests','POST',{ticket:await reactivationTicket('buyer',env),reason:'Pengajuan ulang'});
  assert.deepEqual(await replay.json(),saved);
  assert.equal((await pg.query<any>("SELECT status FROM auth_users WHERE id='buyer'")).rows[0].status,'SUSPENDED');
  assert.equal((await pg.query<any>('SELECT * FROM auth_reactivation_requests')).rows.length,1);
  assert.equal((await request('/auth/reactivation-requests','POST',{ticket,reason:' ',userId:'other'})).status,400);
  assert.equal((await request('/auth/reactivation-requests','POST',{ticket:await reactivationTicket('other',env),reason:'Aktif'})).status,409);
});

test('Reactivation approval requires active database admin and restores the same seller identity', async () => {
  const user = 'demo:seller-d'; await store().suspend('admin',user);
  const submitted = await request('/auth/reactivation-requests','POST',{ticket:await reactivationTicket(user,env),reason:'Uji pemulihan seller'});
  const {id} = await submitted.json() as any;
  const path = `/admin/reactivation-requests/${id}/approve`;
  assert.equal((await request(path,'POST',{},'buyer','buyer')).status,403);
  assert.equal((await request(path,'POST',{},'buyer','admin')).status,403);
  const list = await request('/admin/reactivation-requests','GET',undefined,'admin','admin');
  assert.equal((await list.json() as any).items[0].userId,user);
  await store().suspend('admin2','admin');
  assert.equal((await request(path,'POST',{},'admin','admin')).status,403);
  assert.equal((await request(path,'POST',{},'admin2','admin')).status,200);
  const restored = (await pg.query<any>('SELECT id,role,status FROM auth_users WHERE id=$1',[user])).rows[0];
  assert.deepEqual(restored,{id:user,role:'seller',status:'ACTIVE'});
  assert.equal((await request(path,'POST',{},'admin2','admin')).status,409);
});

test('Reactivation rejection records a required reason, enforces cooldown and direct activation resolves the queue', async () => {
  await store().suspend('admin','buyer');
  const ticket=await reactivationTicket('buyer',env);
  const {id}=await (await request('/auth/reactivation-requests','POST',{ticket,reason:'Mohon ditinjau'})).json() as any;
  const path=`/admin/reactivation-requests/${id}/reject`;
  assert.equal((await request(path,'POST',{reason:' '},'admin','admin')).status,400);
  assert.equal((await request(path,'POST',{reason:'Informasi belum lengkap'},'admin','admin')).status,200);
  assert.equal((await request('/auth/reactivation-requests','POST',{ticket:await reactivationTicket('buyer',env),reason:'Ulang'})).status,409);
  await pg.exec("UPDATE auth_reactivation_requests SET reviewed_at=now()-interval '25 hours'");
  assert.equal((await request('/auth/reactivation-requests','POST',{ticket,reason:'Replay tiket lama'})).status,409);
  assert.equal((await request('/auth/reactivation-requests','POST',{ticket:await reactivationTicket('buyer',env),reason:'Sudah dilengkapi'})).status,200);
  await store().reactivate('admin','buyer');
  assert.equal((await store().reactivations('admin')).items.length,0);
  assert.equal((await request('/admin/reactivation-requests?cursor=invalid','GET',undefined,'admin','admin')).status,400);
});

test('Gateway exposes appeal submission without an access token but protects the admin queue', async () => {
  await store().suspend('admin','buyer');
  const auth=createAuthApp({database});
  const gateway=createGatewayApp({consume:async()=>({allowed:true,retryAfter:10}),log:()=>{}});
  const bindings:GatewayEnv={APP_ENV:'test',AUTH:{fetch:async r=>auth.fetch(r,env)},CATALOG:{fetch:async()=>new Response(null,{status:404})},RATE_LIMITER:{} as DurableObjectNamespace,JWT_ISSUER:env.JWT_ISSUER,JWT_AUDIENCE:env.JWT_AUDIENCE};
  const response=await gateway.request('/auth/reactivation-requests',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket:await reactivationTicket('buyer',env),reason:'Melalui gateway'})},bindings);
  assert.equal(response.status,200);
  assert.equal((await gateway.request('/admin/reactivation-requests',{},bindings)).status,401);
});

test('Concurrent reactivation submissions create one pending request without replacing the reason', async () => {
  await store().suspend('admin', 'buyer');
  const tickets = await Promise.all([reactivationTicket('buyer', env), reactivationTicket('buyer', env)]);
  const responses = await Promise.all(tickets.map(ticket => request('/auth/reactivation-requests', 'POST', { ticket, reason: 'Tinjau kembali' })));
  assert.deepEqual(responses.map(response => response.status), [200, 200]);
  const results = await Promise.all(responses.map(response => response.json())) as Array<{ id: string }>;
  assert.equal(results[0].id, results[1].id);
  assert.equal((await pg.query('SELECT id FROM auth_reactivation_requests')).rows.length, 1);
});

test('Reactivation approval rolls back account activation if recording the decision fails', async () => {
  await store().suspend('admin', 'buyer');
  const { id } = await (await request('/auth/reactivation-requests', 'POST', {
    ticket: await reactivationTicket('buyer', env), reason: 'Tinjau kembali',
  })).json() as { id: string };
  const failing: Database = { ...database, transaction: work => database.transaction(tx => work({
    query: (sql, values) => {
      if (sql.startsWith('UPDATE auth_reactivation_requests')) throw new Error('private database failure');
      return tx.query(sql, values);
    },
  })) };
  const failed = await request(`/admin/reactivation-requests/${id}/approve`, 'POST', {}, 'admin', 'admin', failing);
  assert.equal(failed.status, 503);
  assert.doesNotMatch(await failed.text(), /private database/);
  assert.equal((await pg.query<{ status: string }>('SELECT status FROM auth_users WHERE id=$1', ['buyer'])).rows[0].status, 'SUSPENDED');
  assert.equal((await pg.query<{ status: string }>('SELECT status FROM auth_reactivation_requests WHERE id=$1', [id])).rows[0].status, 'PENDING');
  assert.equal((await request(`/admin/reactivation-requests/${id}/approve`, 'POST', {}, 'admin', 'admin')).status, 200);
});

test('Pending reactivation queue paginates without exposing Google identities or losing requests', async () => {
  for (let i = 0; i < 22; i++) {
    const id = `queued-${i}`;
    await pg.query("INSERT INTO auth_users(id,google_sub,email,display_name,status) VALUES($1,$1,$2,$1,'SUSPENDED')", [id, `${id}@example.test`]);
    await store().requestReactivation(id, crypto.randomUUID(), 'Tinjau akun');
  }
  const first = await (await request('/admin/reactivation-requests', 'GET', undefined, 'admin', 'admin')).json() as any;
  assert.equal(first.items.length, 20);
  const second = await (await request(`/admin/reactivation-requests?cursor=${first.nextCursor}`, 'GET', undefined, 'admin', 'admin')).json() as any;
  assert.equal(second.items.length, 2);
  assert.equal(second.nextCursor, null);
  assert.equal(new Set([...first.items, ...second.items].map(item => item.id)).size, 22);
  assert.doesNotMatch(JSON.stringify(first), /google_sub|ticket_id|reactivation_token/);
});

test('Admin user directory requires active database admin and manage:accounts, with no provider identity leakage', async () => {
  const app = createAuthApp({ database });
  assert.equal((await app.request('/admin/users', {}, env)).status, 401);
  for (const [id, role] of [['buyer', 'buyer'], ['demo:seller-d', 'seller'], ['service:order', 'service'], ['buyer', 'admin']] as const) {
    assert.equal((await request('/admin/users', 'GET', undefined, id, role)).status, 403);
  }
  const missingScope = await app.request('/admin/users', { headers: { Authorization: `Bearer ${await token('admin', 'admin', 'read:catalog')}` } }, env);
  assert.equal(missingScope.status, 403);
  const response = await request('/admin/users', 'GET', undefined, 'admin', 'admin');
  assert.equal(response.status, 200); assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const page = await response.json() as any;
  assert.equal(page.items.length, 5); assert.equal(page.nextCursor, null);
  for (const user of page.items) assert.deepEqual(Object.keys(user).sort(), ['displayName', 'email', 'id', 'role', 'status']);
  await pg.query("UPDATE auth_users SET status='SUSPENDED' WHERE id='admin'");
  assert.equal((await request('/admin/users', 'GET', undefined, 'admin', 'admin')).status, 403);
});

test('Admin user filters use literal case-insensitive name/email search and role/status intersection', async () => {
  await pg.query("UPDATE auth_users SET display_name='Toko Café 100%_',email='Buyer@Example.test',status='SUSPENDED' WHERE id='buyer'");
  const get = async (query: string) => (await (await request(`/admin/users?${query}`, 'GET', undefined, 'admin', 'admin')).json() as any).items;
  assert.deepEqual((await get('q=CAF%C3%89&role=buyer&status=SUSPENDED')).map((u: any) => u.id), ['buyer']);
  assert.equal((await get('q=BUYER%40EXAMPLE.TEST')).length, 1);
  assert.equal((await get('q=%25_')).length, 1);
  assert.equal((await get('q=CAF%C3%89&role=seller')).length, 0);
  assert.equal((await get('q=%27%20OR%201%3D1--')).length, 0);
});

test('Admin user pagination preserves filters, bounds inputs and does not repeat IDs', async () => {
  for (let index = 0; index < 23; index++) {
    const id = `page-${String(index).padStart(2, '0')}`;
    await pg.query("INSERT INTO auth_users(id,google_sub,email,display_name,role) VALUES($1,$1,$2,'Pengguna 日本','buyer')", [id, `${id}@example.test`]);
  }
  const base = '/admin/users?q=' + encodeURIComponent('日本') + '&role=buyer&status=ACTIVE&limit=7';
  const ids: string[] = []; let cursor: string | null = null;
  let firstCursor = '';
  do {
    const response = await request(base + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''), 'GET', undefined, 'admin', 'admin');
    assert.equal(response.status, 200);
    const result = await response.json() as any;
    assert.ok(result.items.length <= 7); ids.push(...result.items.map((u: any) => u.id));
    cursor = result.nextCursor; firstCursor ||= cursor || '';
  } while (cursor);
  assert.equal(ids.length, 23); assert.equal(new Set(ids).size, 23);
  assert.deepEqual(ids, [...ids].sort());
  const changed = '/admin/users?q=different&cursor=' + encodeURIComponent(firstCursor);
  assert.equal((await request(changed, 'GET', undefined, 'admin', 'admin')).status, 400);
  for (const query of ['limit=0', 'limit=51', 'limit=1&limit=2', 'q=a&q=b', 'role=service', 'status=DELETED', 'userId=buyer', 'cursor=garbage', 'cursor=', 'q=%00', 'q=' + 'a'.repeat(121)]) {
    assert.equal((await request(`/admin/users?${query}`, 'GET', undefined, 'admin', 'admin')).status, 400, query);
  }
});

test('Gateway forwards admin directory filters and blocks buyer or malformed access without leaking data', async () => {
  const auth = createAuthApp({ database });
  const gateway = createGatewayApp({ consume: async () => ({ allowed: true, retryAfter: 10 }), log: () => {} });
  const bindings: GatewayEnv = { APP_ENV: 'test', AUTH: { fetch: async r => auth.fetch(r, env) },
    CATALOG: { fetch: async () => new Response(null, { status: 404 }) }, RATE_LIMITER: {} as DurableObjectNamespace,
    JWT_ISSUER: env.JWT_ISSUER, JWT_AUDIENCE: env.JWT_AUDIENCE };
  const call = async (role: 'buyer' | 'admin') => gateway.request('/admin/users?q=buyer&role=buyer&status=ACTIVE&limit=1',
    { headers: { Authorization: `Bearer ${await token(role, role)}` } }, bindings);
  assert.equal((await call('buyer')).status, 403);
  const response = await call('admin'); assert.equal(response.status, 200);
  assert.deepEqual((await response.json() as any).items.map((u: any) => u.id), ['buyer']);
  assert.equal((await gateway.request('/admin/users', { method: 'POST' }, bindings)).status, 405);
});

test('Admin reactivation preserves seller identity, restores login and rejects unauthorized or invalid transitions', async () => {
  const id = 'demo:seller-d', path = `/admin/users/${id}/reactivate`;
  await store().suspend('admin', id);
  assert.equal((await request(path, 'POST', {}, 'buyer', 'buyer')).status, 403);
  assert.equal((await request(path, 'POST', {}, 'buyer', 'admin')).status, 403);
  await pg.query("UPDATE auth_users SET status='SUSPENDED' WHERE id='admin2'");
  assert.equal((await request(path, 'POST', {}, 'admin2', 'admin')).status, 403);
  assert.equal((await request(path, 'POST', { role: 'admin' }, 'admin', 'admin')).status, 400);
  assert.equal((await request('/admin/users/missing/reactivate', 'POST', {}, 'admin', 'admin')).status, 404);
  const response = await request(path, 'POST', {}, 'admin', 'admin');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { id, role: 'seller', status: 'ACTIVE' });
  assert.equal((await request(path, 'POST', {}, 'admin', 'admin')).status, 409);
  const user = await store().login({ subject: id, email: 'seller@example.test', name: 'Seller' }, []);
  assert.deepEqual(user, { id, role: 'seller', status: 'ACTIVE' });
});

test('FR-AUTH-06/09: concurrent first login creates one buyer, never trusts legacy registry, and preserves imported identity and suspension', async () => {
  const profile = { subject: 'new-subject', email: 'new@example.test', name: 'Baru' };
  const users = await Promise.all([store().login(profile, []), store().login(profile, [])]);
  assert.equal(users[0].id, users[1].id); assert.equal(users[0].role, 'buyer');
  assert.equal(Number((await pg.query<any>("SELECT count(*) FROM auth_users WHERE google_sub='new-subject'")).rows[0].count), 1);
  const legacy = await store().login({ subject: 'demo:seller-d', email: 'updated@example.test', name: 'Nama baru' }, []);
  assert.equal(legacy.id, 'demo:seller-d'); assert.equal(legacy.role, 'seller');
  await pg.query("UPDATE auth_users SET status='SUSPENDED' WHERE id='demo:seller-d'");
  await assert.rejects(store().login({ subject: 'demo:seller-d', email: 'same@example.test', name: 'X' }, ['demo:seller-d']), { status: 403 });
  const admin = await store().login({ subject: 'bootstrap-admin', email: 'admin@example.test', name: 'Admin' }, ['bootstrap-admin']);
  assert.equal(admin.role, 'admin');
  await pg.query("UPDATE auth_users SET role='buyer' WHERE id=$1", [admin.id]);
  assert.equal((await store().login({ subject: 'bootstrap-admin', email: 'admin@example.test', name: 'Admin' }, ['bootstrap-admin'])).role, 'buyer');
});

test('FR-AUTH-07 NFR-SEC-03: duplicate submissions race safely and client cannot choose role, owner or status', async () => {
  const responses = await Promise.all([submit(), submit()]);
  assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
  assert.equal((await pg.query('SELECT * FROM auth_seller_applications')).rows.length, 1);
  assert.equal((await request('/seller-applications', 'POST', { shopName: 'X', shopDescription: 'Y', role: 'seller' })).status, 400);
  assert.equal((await request('/seller-applications', 'POST', { shopName: '  ', shopDescription: 'Y' })).status, 400);
  assert.equal((await request('/seller-applications', 'POST', { shopName: '😀'.repeat(121), shopDescription: 'Y' })).status, 400);
});

test('FR-AUTH-08: approval is atomic, terminal decisions conflict, and own details are available to prefill only the owner form', async () => {
  const application = await (await submit()).json() as any;
  const decisions = await Promise.all([
    request(`/admin/seller-applications/${application.id}/approve`, 'POST', {}, 'admin', 'admin'),
    request(`/admin/seller-applications/${application.id}/reject`, 'POST', { reason: 'Tidak sesuai' }, 'admin2', 'admin'),
  ]);
  assert.deepEqual(decisions.map(r => r.status).sort(), [200, 409]);
  const row = (await pg.query<any>('SELECT status FROM auth_seller_applications')).rows[0];
  const role = (await pg.query<any>("SELECT role FROM auth_users WHERE id='buyer'")).rows[0].role;
  assert.equal(role, row.status === 'APPROVED' ? 'seller' : 'buyer');
  const own = await request('/seller-applications/me'); assert.equal(own.status, 200);
  assert.equal((await own.json() as any).shopName, 'Kopi Lokal');
  assert.equal((await request('/seller-applications/me', 'GET', undefined, 'other')).status, 404);
  assert.equal((await request('/seller-applications/me?userId=buyer', 'GET', undefined, 'other')).status, 400);
  assert.equal(own.headers.get('Cache-Control'), 'no-store');
});

test('FR-AUTH-08: failure after updating role rolls back both role and application, with no SQL detail in HTTP errors', async () => {
  const application = await (await submit()).json() as any;
  const broken: Database = { ...database, transaction: work => database.transaction(tx => work({ query: (sql, values) => {
    if (sql.includes('UPDATE auth_seller_applications')) throw new Error('private connection secret');
    return tx.query(sql, values);
  } })) };
  const response = await request(`/admin/seller-applications/${application.id}/approve`, 'POST', {}, 'admin', 'admin', broken);
  assert.equal(response.status, 503); assert.doesNotMatch(await response.text(), /private connection|secret|SELECT|UPDATE/);
  assert.equal((await pg.query<any>("SELECT role FROM auth_users WHERE id='buyer'")).rows[0].role, 'buyer');
  assert.equal((await pg.query<any>('SELECT status FROM auth_seller_applications')).rows[0].status, 'PENDING');
});

test('FR-AUTH-08 NFR-SEC-03: JWT role alone cannot grant admin access and suspended admins are rejected before reading data', async () => {
  assert.equal((await request('/admin/seller-applications')).status, 403);
  assert.equal((await request('/admin/seller-applications', 'GET', undefined, 'buyer', 'admin')).status, 403);
  assert.equal((await request('/admin/seller-applications', 'GET', undefined, 'service:order', 'service')).status, 403);
  await pg.query("UPDATE auth_users SET status='SUSPENDED' WHERE id='admin'");
  assert.equal((await request('/admin/seller-applications', 'GET', undefined, 'admin', 'admin')).status, 403);
});

test('FR-AUTH-08: suspension racing approval never permits login and two admins cannot disable each other to leave zero active', async () => {
  const application = await (await submit()).json() as any;
  const responses = await Promise.all([
    request('/admin/users/buyer/suspend', 'POST', {}, 'admin', 'admin'),
    request(`/admin/seller-applications/${application.id}/approve`, 'POST', {}, 'admin2', 'admin'),
  ]);
  assert.equal(responses[0].status, 200);
  assert.ok([200, 409].includes(responses[1].status));
  await assert.rejects(store().login({ subject: 'buyer', email: 'buyer@example.test', name: 'Buyer' }, []), { status: 403 });
  const admins = await Promise.all([
    request('/admin/users/admin2/suspend', 'POST', {}, 'admin', 'admin'),
    request('/admin/users/admin/suspend', 'POST', {}, 'admin2', 'admin'),
  ]);
  assert.deepEqual(admins.map(r => r.status).sort(), [200, 403]);
  assert.equal(Number((await pg.query<any>("SELECT count(*) FROM auth_users WHERE role='admin' AND status='ACTIVE'")).rows[0].count), 1);
});

test('FR-AUTH-07/08: rejected applicants can reapply; pagination preserves microseconds, filter and stable order', async () => {
  const initial = await (await submit()).json() as any;
  assert.equal((await request(`/admin/seller-applications/${initial.id}/reject`, 'POST', { reason: 'Perbaiki deskripsi' }, 'admin', 'admin')).status, 200);
  assert.equal((await submit()).status, 201);
  await store().submit('other', { shopName: 'Lain', shopDescription: 'Deskripsi' });
  await pg.query("UPDATE auth_seller_applications SET created_at='2026-01-01T00:00:00.123456Z' WHERE status='PENDING'");
  const first = await (await request('/admin/seller-applications?limit=1', 'GET', undefined, 'admin', 'admin')).json() as any;
  const next = await (await request(`/admin/seller-applications?limit=1&cursor=${encodeURIComponent(first.nextCursor)}`, 'GET', undefined, 'admin', 'admin')).json() as any;
  assert.equal(first.items.length, 1); assert.equal(next.items.length, 1); assert.notEqual(first.items[0].id, next.items[0].id);
  assert.equal(next.nextCursor, null); assert.match(first.items[0].createdAt, /123456Z$/);
  const malformedDate = btoa(JSON.stringify({ ...JSON.parse(atob(first.nextCursor)), date: '2026-02-30T00:00:00.000000Z' }));
  assert.equal((await request(`/admin/seller-applications?cursor=${encodeURIComponent(malformedDate)}`, 'GET', undefined, 'admin', 'admin')).status, 400);
  assert.equal((await request(`/admin/seller-applications?status=REJECTED&cursor=${encodeURIComponent(first.nextCursor)}`, 'GET', undefined, 'admin', 'admin')).status, 400);
  for (const query of ['limit=51', 'limit=1&limit=2', 'cursor=garbage', 'status=']) assert.equal((await request(`/admin/seller-applications?${query}`, 'GET', undefined, 'admin', 'admin')).status, 400, query);
});

test('NFR-SEC-08 GW9-04: gateway forwards onboarding with verified JWT and Auth fails closed without a database', async () => {
  const auth = createAuthApp({ database });
  const gateway = createGatewayApp({ consume: async () => ({ allowed: true, retryAfter: 10 }), log: () => {} });
  const bindings: GatewayEnv = { APP_ENV: 'test', AUTH: { fetch: async r => auth.fetch(r, env) }, CATALOG: { fetch: async () => new Response(null, { status: 404 }) },
    RATE_LIMITER: {} as DurableObjectNamespace, JWT_ISSUER: env.JWT_ISSUER, JWT_AUDIENCE: env.JWT_AUDIENCE };
  const response = await gateway.request('/seller-applications', { method: 'POST', headers: { Authorization: `Bearer ${await token('buyer', 'buyer')}`, 'Content-Type': 'application/json' }, body: '{"shopName":"Kopi","shopDescription":"Lokal"}' }, bindings);
  assert.equal(response.status, 201);
  const missing = await createAuthApp().request('/seller-applications/me', { headers: { Authorization: `Bearer ${await token('buyer', 'buyer')}` } }, { ...env, AUTH_STORAGE: 'registry' });
  assert.equal(missing.status, 503);
  assert.equal((await request('/admin/users/admin/suspend', 'POST', {}, 'admin', 'admin')).status, 409);
  await store().suspend('admin', 'buyer');
  const reactivated = await gateway.request('/admin/users/buyer/reactivate', { method: 'POST', headers: { Authorization: `Bearer ${await token('admin', 'admin')}`, 'Content-Type': 'application/json' }, body: '{}' }, bindings);
  assert.equal(reactivated.status, 200);
  assert.equal((await reactivated.json() as { status: string }).status, 'ACTIVE');
});


test('own profile is private, follows the JWT subject, excludes provider identifiers and blocks suspended accounts', async () => {
  const app = createAuthApp({ database });
  assert.equal((await app.request('/auth/me', {}, env)).status, 401);
  assert.equal((await request('/auth/me', 'GET', undefined, 'service:order-service', 'service')).status, 403);
  for (const [id, role] of [['buyer', 'buyer'], ['demo:seller-d', 'seller'], ['admin', 'admin']] as const) {
    const response = await request('/auth/me', 'GET', undefined, id, role);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await response.json(), { id, email: `${id.replaceAll(':', '-')}@example.test`, displayName: id, role, status: 'ACTIVE' });
  }
  assert.equal((await request('/auth/me?userId=other')).status, 400);
  await store().suspend('admin', 'buyer');
  assert.equal((await request('/auth/me')).status, 403);
  assert.equal((await request('/auth/me', 'GET', undefined, 'missing')).status, 403);
  const unavailable = await app.request('/auth/me', { headers: { Authorization: `Bearer ${await token('admin', 'admin')}` } }, { ...env, AUTH_STORAGE: 'registry' });
  assert.equal(unavailable.status, 503);
});

test('gateway forwards own-profile requests to Auth without exposing anonymous data', async () => {
  const auth = createAuthApp({ database });
  const gateway = createGatewayApp({ consume: async () => ({ allowed: true, retryAfter: 10 }), log: () => {} });
  const bindings: GatewayEnv = { APP_ENV: 'test', AUTH: { fetch: async r => auth.fetch(r, env) }, CATALOG: { fetch: async () => new Response(null, { status: 404 }) }, RATE_LIMITER: {} as DurableObjectNamespace, JWT_ISSUER: env.JWT_ISSUER, JWT_AUDIENCE: env.JWT_AUDIENCE };
  assert.equal((await gateway.request('/auth/me', {}, bindings)).status, 401);
  const response = await gateway.request('/auth/me', { headers: { Authorization: `Bearer ${await token('buyer', 'buyer')}` } }, bindings);
  assert.equal(response.status, 200);
  assert.equal((await response.json() as { id: string }).id, 'buyer');
});
