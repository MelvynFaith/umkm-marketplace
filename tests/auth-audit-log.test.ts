import { before, beforeEach, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { exportJWK, generateKeyPair } from 'jose';
import { createAccounts, type Database } from '../services/auth/src/accounts.js';
import { createAuthApp } from '../services/auth/src/index.js';
import type { AuthEnv } from '../services/auth/src/types.js';
import { issueToken } from '../packages/security/src/index.js';

// NFR-SEC-10: every administrative decision is recorded with who, what, whom and when, atomically with the
// decision, using only internal identifiers.
const pg = new PGlite();
const database: Database = {
  query: async (sql, values) => pg.query<any>(sql, values), close: async () => {},
  transaction: work => pg.transaction(tx => work({ query: (sql, values) => tx.query<any>(sql, values) })),
};
let env: AuthEnv;
before(async () => {
  for (const file of ['001_users_and_seller_applications.sql', '002_reactivation_requests.sql', '003_admin_audit_log.sql']) {
    await pg.exec(await readFile(new URL(`../services/auth/migrations/${file}`, import.meta.url), 'utf8'));
  }
  const pair = await generateKeyPair('RS256', { extractable: true });
  env = { APP_ENV: 'test', JWT_ISSUER: 'https://auth.test', JWT_AUDIENCE: 'umkm-api',
    JWT_PRIVATE_JWK: JSON.stringify({ ...await exportJWK(pair.privateKey), kid: 'audit-test' }),
    JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(pair.publicKey), kid: 'audit-test' }),
    SESSION_SECRET: 'audit-test-only-session-secret-32-characters', OAUTH_CALLBACK_URL: 'https://auth.test/auth/callback', AUTH_STORAGE: 'postgres' };
});
beforeEach(async () => {
  await pg.exec('TRUNCATE auth_seller_applications, auth_users CASCADE');
  for (const [id, role] of [['admin', 'admin'], ['admin2', 'admin'], ['buyer', 'buyer'], ['other', 'buyer']]) {
    await pg.query('INSERT INTO auth_users(id,google_sub,email,display_name,role) VALUES($1,$1,$2,$1,$3)', [id, `${id}@example.test`, role]);
  }
});
after(() => pg.close());

const accounts = () => createAccounts(database);
const rows = async () => (await pg.query<any>('SELECT * FROM auth_admin_audit_log ORDER BY occurred_at, id')).rows;
const call = async (path: string, who = 'admin', role: 'buyer' | 'admin' = 'admin', data: object = {}) => {
  const token = await issueToken({ sub: who, role, scope: role === 'admin' ? 'read:catalog manage:accounts' : 'read:catalog' }, env);
  return createAuthApp({ database }).request(path, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Correlation-ID': 'c0ffee00-0000-4000-8000-000000000001' },
    body: JSON.stringify(data) }, env);
};
const apply = (shop = 'Kopi Lokal') => accounts().submit('buyer', { shopName: shop, shopDescription: 'Kopi dari petani lokal' });

test('NFR-SEC-10: approving and rejecting a seller application is recorded with the target and application', async () => {
  const application: any = await apply();
  await accounts().decide('admin', application.id, true, null, 'corr-approve');
  await pg.query("UPDATE auth_users SET role='buyer' WHERE id='buyer'");
  const second: any = await apply('Kopi Dua');
  await accounts().decide('admin2', second.id, false, 'Data belum lengkap', 'corr-reject');
  const log = await rows();
  assert.deepEqual(log.map(row => [row.admin_id, row.action, row.target_user_id, row.target_ref, row.correlation_id]), [
    ['admin', 'SELLER_APPLICATION_APPROVED', 'buyer', application.id, 'corr-approve'],
    ['admin2', 'SELLER_APPLICATION_REJECTED', 'buyer', second.id, 'corr-reject'],
  ]);
  assert.ok(log.every(row => row.occurred_at instanceof Date || typeof row.occurred_at === 'string'));
});

test('NFR-SEC-10: suspend and reactivate, which left no trace before, are recorded', async () => {
  await accounts().suspend('admin', 'other', 'corr-suspend');
  await accounts().reactivate('admin2', 'other', 'corr-reactivate');
  assert.deepEqual((await rows()).map(row => [row.admin_id, row.action, row.target_user_id, row.target_ref, row.correlation_id]), [
    ['admin', 'USER_SUSPENDED', 'other', null, 'corr-suspend'],
    ['admin2', 'USER_REACTIVATED', 'other', null, 'corr-reactivate'],
  ]);
});

test('NFR-SEC-10: a reactivation request review is recorded with the request ID', async () => {
  await accounts().suspend('admin', 'buyer');
  const request: any = await accounts().requestReactivation('buyer', crypto.randomUUID(), 'Mohon tinjau akun');
  await accounts().reviewReactivation('admin2', request.id, true, null, 'corr-review');
  const [, review] = await rows();
  assert.deepEqual([review.admin_id, review.action, review.target_user_id, review.target_ref, review.correlation_id],
    ['admin2', 'REACTIVATION_REQUEST_APPROVED', 'buyer', request.id, 'corr-review']);
});

test('NFR-SEC-10: the HTTP routes pass the gateway correlation ID into the record', async () => {
  const response = await call('/admin/users/other/suspend');
  assert.equal(response.status, 200);
  const [entry] = await rows();
  assert.equal(entry.action, 'USER_SUSPENDED');
  assert.match(entry.correlation_id, /^[0-9a-f-]{36}$/, 'the response carries a correlation ID that the record also stores');
  assert.equal(entry.correlation_id, response.headers.get('X-Correlation-ID'));
});

test('NFR-SEC-10: a refused decision leaves no record, and a failed record undoes the decision', async () => {
  await assert.rejects(accounts().suspend('admin', 'admin'), /Status sudah berubah/, 'an admin cannot suspend themselves');
  await assert.rejects(accounts().suspend('buyer', 'other'), /Akun atau izin tidak sesuai/, 'a non-admin cannot suspend');
  assert.equal((await rows()).length, 0);
  assert.equal((await call('/admin/users/other/suspend', 'buyer', 'buyer')).status, 403);
  assert.equal((await rows()).length, 0);

  await pg.exec('ALTER TABLE auth_admin_audit_log RENAME TO auth_admin_audit_log_away');
  try { await assert.rejects(accounts().suspend('admin', 'other')); }
  finally { await pg.exec('ALTER TABLE auth_admin_audit_log_away RENAME TO auth_admin_audit_log'); }
  assert.equal((await pg.query<any>("SELECT status FROM auth_users WHERE id='other'")).rows[0].status, 'ACTIVE', 'no decision without its record');
});

test('NFR-SEC-10: the record keeps only internal identifiers and cannot be changed or removed', async () => {
  await accounts().suspend('admin', 'other', 'corr-1');
  const columns = (await pg.query<{ column_name: string }>("SELECT column_name FROM information_schema.columns WHERE table_name='auth_admin_audit_log'")).rows.map(row => row.column_name).sort();
  assert.deepEqual(columns, ['action', 'admin_id', 'correlation_id', 'id', 'occurred_at', 'target_ref', 'target_user_id']);
  await assert.rejects(pg.query("UPDATE auth_admin_audit_log SET action='USER_REACTIVATED'"), /append-only/);
  await assert.rejects(pg.query('DELETE FROM auth_admin_audit_log'), /append-only/);
  await assert.rejects(pg.query("INSERT INTO auth_admin_audit_log(admin_id,action,target_user_id) VALUES('admin','ANYTHING','other')"), /check constraint|violates/i);
  await assert.rejects(pg.query("INSERT INTO auth_admin_audit_log(admin_id,action,target_user_id) VALUES('nobody','USER_SUSPENDED','other')"), /foreign key|violates/i);
  assert.equal((await rows()).length, 1);
});

test('NFR-SEC-06/10: the runtime role needs only SELECT and INSERT on the audit log', async () => {
  await pg.exec(`CREATE ROLE audit_runtime;
    GRANT USAGE ON SCHEMA public TO audit_runtime;
    GRANT SELECT, INSERT ON auth_admin_audit_log TO audit_runtime;
    SET ROLE audit_runtime;`);
  try {
    await pg.query("INSERT INTO auth_admin_audit_log(admin_id,action,target_user_id) VALUES('admin','USER_SUSPENDED','other')");
    assert.equal((await pg.query<any>('SELECT * FROM auth_admin_audit_log')).rows.length, 1);
    await assert.rejects(pg.query("UPDATE auth_admin_audit_log SET action='USER_REACTIVATED'"), /permission denied/);
    await assert.rejects(pg.query('DELETE FROM auth_admin_audit_log'), /permission denied/);
  } finally { await pg.exec('RESET ROLE; REVOKE ALL ON auth_admin_audit_log FROM audit_runtime; REVOKE USAGE ON SCHEMA public FROM audit_runtime; DROP ROLE audit_runtime'); }
});
