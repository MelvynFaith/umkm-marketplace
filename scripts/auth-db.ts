import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseEnv } from 'node:util';
import pg from 'pg';
import { resolve, relative, isAbsolute } from 'node:path';

// Explicit --apply is required. Never reuse Catalog's connection or read its vars.
async function main() {
  const mode = process.argv[2];
  if (!['migrate', 'import'].includes(mode)) throw new Error('INVALID_MODE');
  const directory = 'services/auth/migrations';
  const migrations = (await readdir(directory)).filter(n => /^\d+_[a-z_]+\.sql$/.test(n)).sort();
  const records = [];
  if (mode === 'import') {
    const args = process.argv.slice(3).filter(a => a !== '--apply');
    if (args.length !== 1) throw new Error('USE_PRIVATE_LOCAL_IMPORT_FILE');
    const privatePath = relative(resolve('.local'), resolve(args[0]));
    if (!privatePath || privatePath.startsWith('..') || isAbsolute(privatePath)) throw new Error('USE_PRIVATE_LOCAL_IMPORT_FILE');
    const input: unknown = JSON.parse(await readFile(args[0], 'utf8'));
    if (!Array.isArray(input) || !input.length || input.length > 1000) throw new Error('INVALID_IMPORT');
    const subjects = new Set(), ids = new Set();
    for (const row of input) {
      if (!row || typeof row !== 'object' || Object.keys(row).some(k => !['id', 'googleSub', 'email', 'displayName', 'role', 'status'].includes(k)) ||
        typeof row.id !== 'string' || !row.id || row.id.length > 200 || typeof row.googleSub !== 'string' || !row.googleSub || row.googleSub.length > 255 ||
        typeof row.email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(row.email) || row.email.length > 320 ||
        typeof row.displayName !== 'string' || !row.displayName.trim() || [...row.displayName].length > 120 ||
        !['buyer', 'seller', 'admin'].includes(row.role) || !['ACTIVE', 'SUSPENDED'].includes(row.status) || ids.has(row.id) || subjects.has(row.googleSub)) throw new Error('INVALID_IMPORT');
      ids.add(row.id); subjects.add(row.googleSub); records.push(row);
    }
  }
  if (!process.argv.includes('--apply')) {
    console.log(JSON.stringify({ dryRun: true, mode, migrations, importCount: records.length, databaseContacted: false })); return;
  }
  const file = await readFile('services/auth/.dev.vars', 'utf8').catch(() => '');
  const env = { ...parseEnv(file), ...process.env };
  const connection = env.AUTH_DIRECT_DATABASE_URL;
  if (!connection || !env.AUTH_DATABASE_NAME) throw new Error('AUTH_DIRECT_DATABASE_URL_AND_DATABASE_NAME_REQUIRED');
  const url = new URL(connection);
  if (url.searchParams.get('sslmode') !== 'verify-full' || url.hostname.includes('-pooler') || decodeURIComponent(url.pathname.slice(1)) !== env.AUTH_DATABASE_NAME) throw new Error('AUTH_DIRECT_DATABASE_MISMATCH_OR_TLS_INVALID');
  const client = new pg.Client({ connectionString: connection, connectionTimeoutMillis: 5000 });
  try {
    await client.connect(); await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout='10000ms'");
    await client.query("SET LOCAL lock_timeout='5000ms'");
    await client.query('SELECT pg_advisory_xact_lock(62009)');
    if (mode === 'migrate') {
      await client.query('CREATE TABLE IF NOT EXISTS auth_schema_migrations(name text PRIMARY KEY,sha256 text NOT NULL)');
      for (const name of migrations) {
        const sql = await readFile(`${directory}/${name}`, 'utf8');
        const hash = createHash('sha256').update(sql).digest('hex');
        const old = (await client.query('SELECT sha256 FROM auth_schema_migrations WHERE name=$1', [name])).rows[0];
        // Accept the same SQL checked out with LF or CRLF; preserve the recorded checksum.
        const equivalentHashes = [hash, ...[sql.replace(/\r\n/g, '\n'), sql.replace(/\r?\n/g, '\r\n')].map(text => createHash('sha256').update(text).digest('hex'))];
        if (old && !equivalentHashes.includes(old.sha256)) throw new Error('MIGRATION_CHECKSUM_CHANGED');
        if (!old) { await client.query(sql); await client.query('INSERT INTO auth_schema_migrations(name,sha256) VALUES($1,$2)', [name, hash]); }
      }
    } else {
      const guard = await client.query('SELECT singleton FROM auth_onboarding_lock WHERE singleton FOR UPDATE');
      if (guard.rows.length !== 1) throw new Error('AUTH_LOCK_MISSING');
      for (const row of records) {
        const old = (await client.query('SELECT id,google_sub,role,status FROM auth_users WHERE id=$1 OR google_sub=$2', [row.id, row.googleSub])).rows;
        if (old.length) {
          if (old.length !== 1 || old[0].id !== row.id || old[0].google_sub !== row.googleSub || old[0].role !== row.role || old[0].status !== row.status) throw new Error('IMPORT_IDENTITY_CONFLICT');
          continue;
        }
        await client.query('INSERT INTO auth_users(id,google_sub,email,display_name,role,status) VALUES($1,$2,$3,$4,$5,$6)', [row.id, row.googleSub, row.email, row.displayName, row.role, row.status]);
      }
    }
    await client.query('COMMIT'); console.log(JSON.stringify({ applied: true, mode, importCount: records.length }));
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
  finally { await client.end().catch(() => {}); }
}
main().catch(error => {
  const raw = error instanceof Error ? error.message : '';
  console.error(JSON.stringify({ ok: false, code: /^[A-Z_]+$/.test(raw) ? raw : 'AUTH_DATABASE_OPERATION_FAILED' })); process.exitCode = 1;
});
