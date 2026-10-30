import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { getIntrospectionQuery } from 'graphql';

// Read-only smoke checks against local Wrangler. No credential files are read,
// no Google login is automated, and no mutations or partner writes are issued.
const base = 'http://127.0.0.1:3000';
const checks: { name: string; status: number }[] = [];
async function check(name: string, path: string, expected: number, init?: RequestInit) {
  const response = await fetch(base + path, { ...init, redirect: 'manual', signal: AbortSignal.timeout(15000) });
  assert.equal(response.status, expected, `${name}: HTTP ${response.status}, diharapkan ${expected}${response.status === 429 ? '; tunggu Retry-After sebelum mengulang' : ''}`);
  assert.match(response.headers.get('X-Correlation-ID') || '', /^[a-f\d-]{36}$/i);
  const body = await response.json() as any;
  checks.push({ name, status: response.status });
  console.log(`PASS ${name} (HTTP ${response.status})`);
  return body;
}
const query = (text: string): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: text }) });
let passed = false;
let phase = 'Health dan route';
try {
  for (const [path, service] of [['/health', 'gateway'], ['/auth/health', 'auth'], ['/catalog/health', 'catalog']]) {
    assert.equal((await check(`${service} health`, path, 200)).service, service);
  }
  phase = 'Katalog publik';
  const catalog = await check('Public catalog through binding', '/graphql', 200, query('{ products(first: 2) { nodes { id name } } }'));
  assert.ok(Array.isArray(catalog.data?.products?.nodes));
  phase = 'Introspection';
  assert.ok((await check('Apollo introspection', '/graphql', 200, query(getIntrospectionQuery()))).data?.__schema);
  phase = 'Penolakan token, route internal dan method';
  await check('Invalid bearer rejected', '/graphql', 401, { ...query('{ __typename }'), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer invalid' } });
  await check('Internal route blocked', '/internal/reservations', 404);
  await check('Wrong method rejected', '/auth/token', 405);
  passed = true;
  console.log('Pemeriksaan gateway lokal lulus. Login Google dan deployment produksi belum termasuk.');
} catch {
  console.error(`FAIL ${phase}. Pastikan npm run dev:session09 aktif; jika kuota habis, tunggu 10 detik dan ulangi.`);
  process.exitCode = 1;
} finally {
  await mkdir('.local', { recursive: true });
  await writeFile('.local/gateway-smoke-last-run.json', JSON.stringify({ checkedAt: new Date().toISOString(), gateway: base, checks, passed, failedPhase: passed ? null : phase, mutationsPerformed: false, googleLoginVerified: false }, null, 2) + '\n');
}
