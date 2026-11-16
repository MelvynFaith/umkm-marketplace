// Read-only availability check of the production deployment (NFR-OBS-03, NFR-TEST-03).
// Sends a few anonymous requests through the public gateway and the frontend; it never logs in,
// writes data or needs a secret. Used by .github/workflows/uptime.yml and runnable locally:
//   node scripts/check-production.mjs
// Exit code 0 means every check passed; 1 means at least one failed after one retry.
import { appendFile } from 'node:fs/promises';

const gateway = (process.env.GATEWAY_URL ?? 'https://umkm-gateway.bambangh31-umkm-d.workers.dev').replace(/\/$/, '');
const frontend = (process.env.FRONTEND_URL ?? 'https://umkm-frontend.bambangh31-umkm-d.workers.dev').replace(/\/$/, '');
const timeoutMs = 10_000;

const healthOk = service => async response => {
  const body = await response.json();
  return response.status === 200 && body.status === 'ok' && (!service || body.service === service);
};

const checks = [
  { name: 'Gateway health', url: `${gateway}/health`, ok: healthOk('gateway') },
  { name: 'Auth health', url: `${gateway}/auth/health`, ok: healthOk() },
  { name: 'Catalog health', url: `${gateway}/catalog/health`, ok: healthOk() },
  { name: 'Order health', url: `${gateway}/orders/health`, ok: healthOk('order') },
  { name: 'Payment health', url: `${gateway}/payments/health`, ok: healthOk('payment-service') },
  { name: 'JWKS', url: `${gateway}/.well-known/jwks.json`, ok: async r => r.status === 200 && (await r.json()).keys?.length > 0 },
  {
    name: 'Catalog GraphQL', url: `${gateway}/graphql`,
    init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: '{ __typename }' }) },
    ok: async r => r.status === 200 && (await r.json()).data?.__typename === 'Query',
  },
  { name: 'Order rejects anonymous access', url: `${gateway}/orders`, ok: async r => r.status === 401 },
  {
    name: 'Xendit webhook rejects a missing callback token', url: `${gateway}/webhooks/xendit`,
    init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
    ok: async r => r.status === 401,
  },
  { name: 'Frontend', url: `${frontend}/`, ok: async r => r.status === 200 && (r.headers.get('content-type') ?? '').includes('text/html') },
];

async function run(check) {
  const started = Date.now();
  try {
    const response = await fetch(check.url, { ...check.init, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    const passed = await check.ok(response).catch(() => false);
    return { passed, detail: `HTTP ${response.status}`, ms: Date.now() - started };
  } catch (error) {
    return { passed: false, detail: error.name === 'TimeoutError' ? `timeout ${timeoutMs} ms` : error.message, ms: Date.now() - started };
  }
}

const rows = [];
for (const check of checks) {
  let result = await run(check);
  // One retry absorbs a single network blip or a cold start before a check is reported as failed.
  if (!result.passed) { await new Promise(resolve => setTimeout(resolve, 5000)); result = await run(check); }
  rows.push({ ...check, ...result });
  console.log(`${result.passed ? 'PASS' : 'FAIL'}  ${check.name}  ${result.detail}  ${result.ms} ms`);
}

const failed = rows.filter(row => !row.passed);
const summary = [
  `### Pemeriksaan production ${new Date().toISOString()}`, '',
  '| Pemeriksaan | Hasil | Detail | Waktu |', '|---|---|---|---|',
  ...rows.map(row => `| ${row.name} | ${row.passed ? 'Lulus' : '**Gagal**'} | ${row.detail} | ${row.ms} ms |`), '',
  failed.length ? `${failed.length} pemeriksaan gagal.` : 'Semua pemeriksaan lulus.',
].join('\n');
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
process.exit(failed.length ? 1 : 0);
