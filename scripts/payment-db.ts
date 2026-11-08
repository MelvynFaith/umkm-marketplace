import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseEnv } from 'node:util';
import pg from 'pg';

// Payment Service Migration Runner. Explicit --apply is required for migrate.
// Payment requires an isolated database (NFR-SEC-06); never reuse credentials from other services.
async function main() {
  const mode = process.argv[2] ?? 'status';
  if (!['migrate', 'status'].includes(mode)) {
    throw new Error('INVALID_MODE: Gunakan "migrate" atau "status"');
  }

  const directory = 'services/payment/migrations';
  const migrations = (await readdir(directory)).filter(n => /^\d+.*\.sql$/.test(n)).sort();
  if (!migrations.length) {
    throw new Error(`Migrasi payment belum tersedia di ${directory}`);
  }

  if (mode === 'migrate' && !process.argv.includes('--apply')) {
    console.log(JSON.stringify({ dryRun: true, mode: 'migrate', migrations, databaseContacted: false }));
    return;
  }

  const file = await readFile('services/payment/.dev.vars', 'utf8').catch(() => '');
  const env = { ...parseEnv(file), ...process.env };
  const connection = env.PAYMENT_DIRECT_DATABASE_URL;
  if (!connection) {
    throw new Error('PAYMENT_DIRECT_DATABASE_URL not set. Pastikan konfigurasi services/payment/.dev.vars tersedia.');
  }

  let url: URL;
  try {
    url = new URL(connection);
  } catch {
    throw new Error('Format PAYMENT_DIRECT_DATABASE_URL tidak valid.');
  }

  if (url.hostname.includes('-pooler')) {
    throw new Error('Gunakan koneksi DIRECT Neon untuk migrasi, bukan hostname -pooler');
  }
  if (url.searchParams.get('sslmode') !== 'verify-full') {
    throw new Error('Koneksi migrasi wajib sslmode=verify-full');
  }

  const client = new pg.Client({ connectionString: connection, connectionTimeoutMillis: 5000 });

  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout='10000ms'");
    await client.query("SET LOCAL lock_timeout='5000ms'");
    await client.query('SELECT pg_advisory_xact_lock(62004)');

    await client.query('CREATE TABLE IF NOT EXISTS payment_schema_migrations (name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');

    if (mode === 'status') {
      const rows = (await client.query('SELECT name, sha256, applied_at FROM payment_schema_migrations')).rows as Array<{
        name: string;
        sha256: string;
        applied_at: string;
      }>;
      const appliedMap = new Map(rows.map(r => [r.name, r]));
      const report = [];

      for (const name of migrations) {
        const sql = await readFile(`${directory}/${name}`, 'utf8');
        const hash = createHash('sha256').update(sql).digest('hex');
        const applied = appliedMap.get(name);

        if (!applied) {
          report.push({ name, status: 'PENDING' });
        } else if (applied.sha256 !== hash) {
          report.push({ name, status: 'CHECKSUM_MISMATCH', recordedHash: applied.sha256, currentHash: hash });
        } else {
          report.push({ name, status: 'APPLIED', appliedAt: applied.applied_at });
        }
      }

      await client.query('COMMIT');
      console.log(JSON.stringify({ ok: true, mode: 'status', migrations: report }, null, 2));
      return;
    }

    if (mode === 'migrate') {
      for (const name of migrations) {
        const sql = await readFile(`${directory}/${name}`, 'utf8');
        const hash = createHash('sha256').update(sql).digest('hex');
        const old = (await client.query('SELECT sha256 FROM payment_schema_migrations WHERE name=$1', [name])).rows[0] as
          | { sha256: string }
          | undefined;

        if (old && old.sha256 !== hash) {
          throw new Error(`MIGRATION_CHECKSUM_CHANGED: Berkas ${name} telah dimodifikasi setelah diterapkan.`);
        }
        if (!old) {
          await client.query(sql);
          await client.query('INSERT INTO payment_schema_migrations (name, sha256) VALUES ($1, $2)', [name, hash]);
        }
      }

      await client.query('COMMIT');
      console.log(JSON.stringify({ applied: true, mode: 'migrate', migrationsCount: migrations.length }));
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end().catch(() => {});
  }
}

main().catch(error => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`ERROR: ${message}`);
  process.exitCode = 1;
});
