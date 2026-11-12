import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { generateKeyPair, exportJWK } from 'jose';
import { createAuthApp } from '../services/auth/src/index.js';
import type { AuthEnv } from '../services/auth/src/types.js';
import type { Database } from '../services/auth/src/accounts.js';
import { createGatewayApp, type GatewayEnv } from '../gateway/src/index.js';
import { issueToken } from '../packages/security/src/index.js';

// No deployment config, production keys, Google credentials or Neon connection is read.
const newman = createRequire(import.meta.url)('newman');
const root = new URL('../', import.meta.url);
const pg = new PGlite();
const server = createServer();
const checkedAt = new Date().toISOString();
try {
  await pg.exec(await readFile(new URL('services/auth/migrations/001_users_and_seller_applications.sql', root), 'utf8'));
  const database: Database = {
    query: (sql, values) => pg.query<any>(sql, values), close: async () => {},
    transaction: work => pg.transaction(tx => work({ query: (sql, values) => tx.query<any>(sql, values) })),
  };
  for (const [id, role] of [['postman-buyer', 'buyer'], ['postman-admin', 'admin']]) {
    await pg.query('INSERT INTO auth_users(id,google_sub,email,display_name,role) VALUES($1,$1,$2,$1,$3)', [id, `${id}@example.test`, role]);
  }
  const pair = await generateKeyPair('RS256', { extractable: true });
  const env: AuthEnv = {
    APP_ENV: 'test', AUTH_STORAGE: 'postgres', JWT_ISSUER: 'https://postman-auth.example.test', JWT_AUDIENCE: 'umkm-api',
    JWT_PRIVATE_JWK: JSON.stringify({ ...await exportJWK(pair.privateKey), kid: 'postman-isolated' }),
    JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(pair.publicKey), kid: 'postman-isolated' }),
    SESSION_SECRET: 'isolated-postman-session-secret-no-production-access',
    OAUTH_CALLBACK_URL: 'http://127.0.0.1:3001/auth/callback',
  };
  const auth = createAuthApp({ database });
  const gateway = createGatewayApp({ consume: async () => ({ allowed: true, retryAfter: 10 }), log: () => {} });
  const bindings: GatewayEnv = {
    APP_ENV: 'test', AUTH: { fetch: async request => auth.fetch(request, env) },
    CATALOG: { fetch: async () => new Response(null, { status: 404 }) },
    RATE_LIMITER: {} as DurableObjectNamespace, JWT_ISSUER: env.JWT_ISSUER, JWT_AUDIENCE: env.JWT_AUDIENCE,
  };
  let receivedRequests = 0;
  server.on('request', (incoming, outgoing) => {
    receivedRequests++;
    void (async () => {
      const parts: Buffer[] = [];
      for await (const part of incoming) parts.push(Buffer.from(part));
      const headers = new Headers();
      for (const [key, value] of Object.entries(incoming.headers)) {
        if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
      }
      const body = Buffer.concat(parts);
      const response = await gateway.fetch(new Request(`http://127.0.0.1${incoming.url}`, {
        method: incoming.method, headers, ...(body.length ? { body } : {}),
      }), bindings);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    })().catch(() => { outgoing.writeHead(500); outgoing.end('{"error":{"code":"ISOLATED_RUNNER_FAILED"}}'); });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('LOOPBACK_SERVER_REQUIRED');
  const base = `http://127.0.0.1:${address.port}`;
  const token = (sub: string, role: 'buyer' | 'admin') => issueToken({ sub, role, scope: role === 'admin' ? 'read:catalog manage:accounts' : 'read:catalog' }, env);
  const environment = { values: Object.entries({
    gateway_base_url: base, buyer_token: await token('postman-buyer', 'buyer'), admin_token: await token('postman-admin', 'admin'),
    test_user_id: 'postman-buyer', application_id: '', allow_test_account_mutations: 'YES_DEDICATED_TEST_ACCOUNT',
  }).map(([key, value]) => ({ key, value, enabled: true })) };
  const collection = JSON.parse(await readFile(new URL('postman/auth-admin.postman_collection.json', root), 'utf8'));
  const collectionSha256 = createHash('sha256').update(JSON.stringify(collection)).digest('hex');
  const blockedCollection = structuredClone(collection);
  blockedCollection.item = [{ ...collection.item[0], item: [collection.item[0].item[7]] }];
  const blockedEnvironment = structuredClone(environment);
  blockedEnvironment.values.find(row => row.key === 'allow_test_account_mutations')!.value = 'NO';
  await new Promise<void>((accept, reject) => {
    newman.run({ collection: blockedCollection, environment: blockedEnvironment, reporters: [],
      timeoutRequest: 10000, timeout: 20000,
    }, (_error: unknown, summary: any) => summary ? accept() : reject(new Error('GUARD_CHECK_FAILED')));
  });
  if (receivedRequests !== 0) throw new Error('OPT_OUT_DID_NOT_BLOCK_HTTP_REQUEST');
  const expected = collection.item[0].item.length;
  const { error, summary } = await new Promise<{ error: boolean; summary: any }>((accept, reject) => {
    newman.run({ collection, environment, folder: '00 Dedicated account lifecycle', reporters: [],
      ignoreRedirects: true, timeoutRequest: 10000, timeout: 120000, abortOnError: true, abortOnFailure: true,
    }, (error: unknown, summary: any) => summary ? accept({ error: Boolean(error), summary }) : reject(new Error('NEWMAN_FAILED')));
  });
  // Evidence is an allowlist of response data; never serialize Newman requests, JWTs, cookies or keys.
  const executions = summary.run.executions.map((execution: any) => {
    let body: any;
    try { body = JSON.parse(execution.response.stream.toString()); } catch { body = { unavailable: true }; }
    const path = execution.request.url.toString().slice(base.length);
    const allowed = new Set(['id','userId','shopName','shopDescription','status','role','displayName','email',
      'createdAt','reviewedAt','reviewedBy','reason','items','nextCursor','error','code','message','correlationId','unavailable']);
    const sanitize = (value: any): any => Array.isArray(value) ? value.map(sanitize) : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).filter(([key]) => allowed.has(key)).map(([key, child]) => [key, sanitize(child)])) : value;
    return { name: execution.item.name, method: execution.request.method, path,
      status: execution.response?.code ?? 0, correlationId: execution.response?.headers.get('x-correlation-id'),
      response: sanitize(body), assertions: (execution.assertions || []).map((row: any) => ({ name: row.assertion, passed: !row.error })),
      requestFailed: Boolean(execution.requestError) };
  });
  const finalUser = (await pg.query<{ id: string; role: string; status: string }>('SELECT id,role,status FROM auth_users WHERE id=$1', ['postman-buyer'])).rows[0];
  const finalStateValid = finalUser?.id === 'postman-buyer' && finalUser?.role === 'seller' && finalUser?.status === 'ACTIVE';
  const passed = !error && summary.run.failures.length === 0 && executions.length === expected && finalStateValid
    && executions.every((row: any) => !row.requestFailed && row.assertions.length > 0 && row.assertions.every((assertion: any) => assertion.passed));
  const report = { checkedAt, source: 'Newman over HTTP -> actual Gateway -> actual Auth -> isolated PGlite',
    googleLogin: 'NOT RUN: fixture JWTs signed with ephemeral local key; no Google OIDC provider contacted',
    onlineAdminMutations: 'NOT RUN', rateLimit: 'Injected allow decision; not evaluated here',
    productionDataMutated: false, collectionSha256, optOutBlockedBeforeHttp: true, requests: executions.length, expectedRequests: expected,
    assertions: summary.run.stats.assertions.total, failures: summary.run.failures.length, finalUser, passed, executions };
  await mkdir(new URL('.local/', root), { recursive: true });
  await writeFile(new URL('.local/postman-auth-admin-last-run.json', root), JSON.stringify(report, null, 2) + '\n');
  const markdown = [
    '# Bukti pengujian Postman Auth/Admin', '', `Waktu UTC: ${checkedAt}. Branch sumber: codex/auth-admin-postman.`, '',
    'Newman mengirim HTTP ke Gateway dan Auth asli dengan database PGlite sementara. Token fixture ditandatangani key lokal sementara. Tidak memakai Neon atau secret production. Rate limiter diganti keputusan allow; bukan pengujian rate limit.', '',
    `Hasil: **${passed ? 'PASS' : 'FAIL'}**; ${executions.length}/${expected} request, ${report.assertions} assertion, ${report.failures} kegagalan.`, '',
    `SHA-256 koleksi (JSON ternormalisasi): \`${collectionSha256}\`. Guard opt-out: PASS, request POST diblokir sebelum HTTP saat izin mutasi NO.`, '',
    '**Login Google asli: NOT RUN. Mutasi admin online: NOT RUN.** Respons profil bukan bukti callback Google berhasil. Pengujian login dengan provider simulasi tersedia terpisah di tests/auth.test.ts.', '',
    '| Request | HTTP aktual | Assertion |', '|---|---|---|',
    ...executions.map((row: any) => `| ${row.name} | ${row.status} | ${row.requestFailed || row.assertions.some((a: any) => !a.passed) ? 'FAIL' : 'PASS'} |`), '',
    '## Bukti respons', '',
    ...executions.flatMap((row: any) => [`### ${row.name}`, '', `\`${row.method} ${row.path}\` → HTTP ${row.status}; correlation ID: \`${row.correlationId}\`.`, '', '```json', JSON.stringify(row.response, null, 2), '```', '']),
    '## Keadaan akhir fixture', '', '```json', JSON.stringify(finalUser, null, 2), '```', '',
    'Database sementara dibuang setelah proses. Ulangi dengan `npm run postman:auth-admin`. JSON bukti lengkap lokal: `.local/postman-auth-admin-last-run.json`.', '',
  ].join('\n');
  await writeFile(new URL('docs/project/auth-admin-postman-evidence.md', root), markdown);
  for (const row of executions) console.log(`${row.requestFailed || row.assertions.some((a: any) => !a.passed) ? 'FAIL' : 'PASS'} ${row.name} (HTTP ${row.status})`);
  console.log(JSON.stringify({ passed, requests: report.requests, assertions: report.assertions, failures: report.failures, productionDataMutated: false }));
  for (const failure of summary.run.failures) console.error(failure.error?.message);
  if (!passed) process.exitCode = 1;
} finally {
  if (server.listening) await new Promise<void>((accept, reject) => server.close(error => error ? reject(error) : accept()));
  await pg.close();
}
