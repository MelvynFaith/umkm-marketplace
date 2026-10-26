import { readFile, readdir } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import pg from 'pg';

const env = parseEnv(await readFile('services/catalog/.dev.vars', 'utf8'));
const connection = process.env.CATALOG_DIRECT_DATABASE_URL || env.CATALOG_DIRECT_DATABASE_URL || env.CATALOG_DATABASE_URL;
if (!connection) throw new Error('Isi CATALOG_DIRECT_DATABASE_URL pada services/catalog/.dev.vars untuk migrasi Neon');
const url = new URL(connection);
if (url.searchParams.get('sslmode') !== 'verify-full') throw new Error('Koneksi migrasi wajib sslmode=verify-full');
if (url.hostname.includes('-pooler')) throw new Error('Gunakan koneksi DIRECT Neon untuk migrasi, bukan hostname -pooler');
const client = new pg.Client({ connectionString: connection, connectionTimeoutMillis: 10000 });
try {
  await client.connect();
  const directory = 'services/catalog/migrations';
  const files = (await readdir(directory)).filter(name => /^\d+.*\.sql$/.test(name)).sort();
  if (!files.length) throw new Error('Migrasi katalog belum tersedia');
  await client.query('BEGIN');
  for (const name of files) await client.query(await readFile(`${directory}/${name}`, 'utf8'));
  await client.query('COMMIT');
  console.log('Migrasi Catalog selesai. Periksa tabel catalog_shops dan catalog_products di SQL Editor Neon.');
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'MIGRATION_FAILED';
  console.error(`Migrasi gagal (${code.replace(/[^a-zA-Z0-9_]/g, '')}). Periksa koneksi, izin role, serta migrasi; credential tidak ditampilkan.`);
  process.exitCode = 1;
} finally { await client.end().catch(() => {}); }
