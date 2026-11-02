import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseEnv } from 'node:util';
import pg from 'pg';

// Explicit --apply is required. Never reuse another service's connection or read its vars.
async function main() {
  if (process.argv[2] !== 'migrate') throw new Error('INVALID_MODE');
  const directory = 'services/order/migrations';
  const migrations = (await readdir(directory)).filter(n => /^\d+_[a-z_]+\.sql$/.test(n)).sort();
  if (!process.argv.includes('--apply')) {
    console.log(JSON.stringify({ dryRun: true, mode: 'migrate', migrations, databaseContacted: false })); return;
  }
  const file = await readFile('services/order/.dev.vars', 'utf8').catch(() => '');
  const env = { ...parseEnv(file), ...process.env };
  const connection = env.ORDER_DIRECT_DATABASE_URL;
  if (!connection || !env.ORDER_DATABASE_NAME) throw new Error('ORDER_DIRECT_DATABASE_URL_AND_DATABASE_NAME_REQUIRED');
  const url = new URL(connection);
  if (url.searchParams.get('sslmode') !== 'verify-full' || url.hostname.includes('-pooler') || decodeURIComponent(url.pathname.slice(1)) !== env.ORDER_DATABASE_NAME) throw new Error('ORDER_DIRECT_DATABASE_MISMATCH_OR_TLS_INVALID');
  const client = new pg.Client({ connectionString: connection, connectionTimeoutMillis: 5000 });
  try {
    await client.connect(); await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout='10000ms'");
    await client.query("SET LOCAL lock_timeout='5000ms'");
    await client.query('SELECT pg_advisory_xact_lock(62010)');
    await client.query('CREATE TABLE IF NOT EXISTS order_schema_migrations(name text PRIMARY KEY,sha256 text NOT NULL)');
    const applied: string[] = [];
    for (const name of migrations) {
      const sql = await readFile(`${directory}/${name}`, 'utf8');
      const hash = createHash('sha256').update(sql).digest('hex');
      const old = (await client.query('SELECT sha256 FROM order_schema_migrations WHERE name=$1', [name])).rows[0];
      if (old && old.sha256 !== hash) throw new Error('MIGRATION_CHECKSUM_CHANGED');
      if (!old) { await client.query(sql); await client.query('INSERT INTO order_schema_migrations(name,sha256) VALUES($1,$2)', [name, hash]); applied.push(name); }
    }
    await client.query('COMMIT'); console.log(JSON.stringify({ applied: true, migrations: applied }));
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
  finally { await client.end().catch(() => {}); }
}
main().catch(error => {
  const raw = error instanceof Error ? error.message : '';
  console.error(JSON.stringify({ ok: false, code: /^[A-Z_]+$/.test(raw) ? raw : 'ORDER_DATABASE_OPERATION_FAILED' })); process.exitCode = 1;
});
