import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { migrationChecksumMatches } from '../scripts/auth-migration-checksum.js';
import { authRuntimeGrants } from '../scripts/auth-runtime-grants.js';

test('Auth migration checksum tolerates checkout line endings but rejects changed SQL', () => {
  const sql = 'CREATE TABLE test (id text);\n-- migration\n';
  const hash = (text: string) => createHash('sha256').update(text).digest('hex');
  assert.equal(migrationChecksumMatches(sql, hash(sql.replaceAll('\n', '\r\n'))), true);
  assert.equal(migrationChecksumMatches(sql.replaceAll('\n', '\r\n'), hash(sql)), true);
  assert.equal(migrationChecksumMatches(sql.replace('text', 'uuid'), hash(sql)), false);
});

test('Migrated Auth runtime needs every reactivation grant and cannot delete requests', async () => {
  const db = new PGlite();
  try {
    for (const file of ['001_users_and_seller_applications.sql', '002_reactivation_requests.sql', '003_admin_audit_log.sql']) {
      await db.exec(await readFile(new URL('../services/auth/migrations/' + file, import.meta.url), 'utf8'));
    }
    await db.exec(`CREATE ROLE auth_runtime;
      GRANT USAGE ON SCHEMA public TO auth_runtime;
      GRANT SELECT, INSERT, UPDATE ON auth_users, auth_seller_applications TO auth_runtime;
      GRANT SELECT, UPDATE ON auth_onboarding_lock TO auth_runtime;
      GRANT SELECT, INSERT ON auth_admin_audit_log TO auth_runtime;
      SET ROLE auth_runtime;`);
    assert.equal(await authRuntimeGrants(db), false);
    await db.exec('RESET ROLE; GRANT SELECT ON auth_reactivation_requests TO auth_runtime; SET ROLE auth_runtime');
    assert.equal(await authRuntimeGrants(db), false, 'SELECT alone is insufficient');
    await db.exec('RESET ROLE; GRANT INSERT ON auth_reactivation_requests TO auth_runtime; SET ROLE auth_runtime');
    assert.equal(await authRuntimeGrants(db), false, 'UPDATE is also required');
    await db.exec('RESET ROLE; GRANT UPDATE ON auth_reactivation_requests TO auth_runtime; SET ROLE auth_runtime');
    assert.equal(await authRuntimeGrants(db), true);
    await assert.rejects(db.exec('DELETE FROM auth_reactivation_requests'), /permission denied/);
  } finally { await db.close(); }
});
