import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { getIntrospectionQuery } from 'graphql';

// Read-only smoke checks against local Wrangler. No credential files are read,
// no Google login is automated, and no mutations or partner writes are issued.
const base = process.env.GATEWAY_TEST_URL || 'http://127.0.0.1:3000';
const checks: { name: string; requirements: string[]; status: number }[] = [];
async function check(name: string, path: string, expected: number, requirements: string[], init?: RequestInit, expectedCode?: string) {
  const response = await fetch(base + path, { ...init, redirect: 'manual', signal: AbortSignal.timeout(15000) });
  assert.equal(response.status, expected, `${name}: HTTP ${response.status}, diharapkan ${expected}${response.status === 429 ? '; tunggu Retry-After sebelum mengulang' : ''}`);
  const correlationId = response.headers.get('X-Correlation-ID') || '';
  assert.match(correlationId, /^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  if (expected === 405) assert.ok(response.headers.get('Allow')?.split(',').map(value => value.trim()).includes('POST'));
  const body = await response.json() as any;
  if (expected >= 400) {
    assert.equal(body.error?.correlationId, correlationId);
    assert.equal(body.error?.code, expectedCode ?? ({ 401: 'UNAUTHENTICATED', 404: 'NOT_FOUND', 405: 'METHOD_NOT_ALLOWED', 502: 'UPSTREAM_UNAVAILABLE', 503: 'SERVICE_NOT_CONFIGURED' } as Record<number, string>)[expected]);
  }
  checks.push({ name, requirements: [...requirements, 'GW9-10', 'GW9-12'], status: response.status });
  console.log(`PASS ${name} (HTTP ${response.status})`);
  return body;
}
const query = (text: string): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: text }) });
let passed = false;
let phase = 'Health dan route';
try {
  for (const [path, service] of [['/health', 'gateway'], ['/auth/health', 'auth'], ['/catalog/health', 'catalog'], ['/orders/health', 'order']]) {
    assert.equal((await check(`${service} health`, path, 200, ['GW9-11', 'NFR-OBS-01'])).service, service);
  }
  await check('Order business routes remain protected', '/orders', 401, ['NFR-SEC-02']);
  const paymentMode = process.env.PAYMENT_SMOKE_MODE || 'stopped';
  assert.ok(['enabled', 'stopped', 'unbound'].includes(paymentMode), 'Invalid PAYMENT_SMOKE_MODE');
  await check(paymentMode === 'enabled' ? 'Payment handler rejects missing callback token configuration' : 'Payment unavailable without runtime',
    '/webhooks/xendit', paymentMode === 'stopped' ? 502 : 503, ['NFR-API-02'],
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
    paymentMode === 'enabled' ? 'XENDIT_NOT_CONFIGURED' : paymentMode === 'stopped' ? 'UPSTREAM_UNAVAILABLE' : 'SERVICE_NOT_CONFIGURED');
  phase = 'Katalog publik';
  const catalog = await check('Public catalog through binding', '/graphql', 200, ['GW9-03', 'FR-CAT-04'], query('{ products(first: 2) { nodes { id name } } }'));
  assert.ok(Array.isArray(catalog.data?.products?.nodes));
  phase = 'Introspection';
  assert.ok((await check('Apollo introspection', '/graphql', 200, ['GW9-03', 'AR-01'], query(getIntrospectionQuery()))).data?.__schema);
  phase = 'Penolakan token, route internal dan method';
  await check('Invalid bearer rejected', '/graphql', 401, ['GW9-03/04', 'NFR-SEC-02'], { ...query('{ __typename }'), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer invalid' } });
  await check('Internal route blocked', '/internal/reservations', 404, ['GW9-02', 'NFR-API-02']);
  await check('Wrong method rejected', '/auth/token', 405, ['GW9-02', 'NFR-API-02']);
  passed = true;
  console.log('Pemeriksaan gateway lulus. Login Google dan transaksi bisnis Order/Payment belum termasuk.');
} catch {
  console.error(`FAIL ${phase}. Pastikan npm run dev:session09 aktif; jika kuota habis, tunggu 10 detik dan ulangi.`);
  process.exitCode = 1;
} finally {
  await mkdir('.local', { recursive: true });
  await writeFile('.local/gateway-smoke-last-run.json', JSON.stringify({ checkedAt: new Date().toISOString(), gateway: base, checks, passed, failedPhase: passed ? null : phase, mutationsPerformed: false, googleLoginVerified: false }, null, 2) + '\n');
}
