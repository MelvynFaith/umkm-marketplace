import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { parseEnv } from 'node:util';
import { issueToken, hashSecret } from '../packages/security/src/index.ts';
import { recordPostmanRun } from './postman-report.ts';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
class LocalError extends Error {}
const check = (value, code) => { if (!value) throw new LocalError(code); };
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const environmentPath = '.local/postman-sesi08.environment.json';
const reportPath = '.local/postman-last-run.json';
const checkIgnored = path => check(spawnSync('git', ['check-ignore', '--quiet', '--', path], { stdio: 'ignore' }).status === 0, 'LOCAL_FILES_MUST_BE_GIT_IGNORED');

async function buildEnvironment() {
  const auth = parseEnv(await readFile('services/auth/.dev.vars', 'utf8'));
  const catalog = parseEnv(await readFile('services/catalog/.dev.vars', 'utf8'));
  const local = await json('.local/development.json');
  check(auth.APP_ENV === 'development' && catalog.APP_ENV === 'development' && local.environment === 'development', 'DEVELOPMENT_ONLY');
  check(auth.JWT_ISSUER === 'http://127.0.0.1:3001' && auth.JWT_ISSUER === catalog.JWT_ISSUER && auth.JWT_AUDIENCE === catalog.JWT_AUDIENCE, 'LOCAL_JWT_CONFIG_MISMATCH');
  const authKey = JSON.parse(auth.JWT_PUBLIC_JWK), catalogKey = JSON.parse(catalog.JWT_PUBLIC_JWK);
  check(authKey.n === catalogKey.n && authKey.e === catalogKey.e, 'LOCAL_PUBLIC_KEYS_MISMATCH');
  const partnerHash = await hashSecret(local.partnerKey);
  const partner = JSON.parse(catalog.PARTNER_KEYS_JSON || '[]').find(key => key.hash === partnerHash);
  check(partner?.shopId === 'shop-d' && partner.scope === 'write:stock' && !partner.revoked && Date.parse(partner.expiresAt) > Date.now(), 'LOCAL_PARTNER_KEY_INVALID_OR_EXPIRED');
  const clientHash = await hashSecret(local.orderClientSecret);
  check(JSON.parse(auth.SERVICE_CLIENTS_JSON || '[]').some(client => client.clientId === 'order-service' && client.secretHash === clientHash &&
    ['read:catalog', 'reserve:stock', 'commit:stock', 'release:stock'].every(scope => client.scopes?.includes(scope))), 'LOCAL_SERVICE_CLIENT_MISMATCH');
  const environment = await json('postman/sesi-08.local.example.postman_environment.json');
  const demoActors = local.demoActors || {
    buyer: { sub: 'demo:buyer', role: 'buyer', scope: 'read:catalog' },
    seller: { sub: 'demo:seller-d', role: 'seller', scope: 'read:catalog write:catalog' },
    admin: { sub: 'demo:admin', role: 'admin', scope: 'manage:accounts' },
  };
  const expiresAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
  const values = {
    auth_base_url: 'http://127.0.0.1:3001', catalog_base_url: 'http://127.0.0.1:3002',
    buyer_token: await issueToken(demoActors.buyer, auth),
    seller_token: await issueToken(demoActors.seller, auth),
    admin_token: await issueToken(demoActors.admin, auth),
    lifecycle_seller_token: await issueToken({
      sub: `postman:seller:${randomUUID()}`, role: 'seller', scope: 'read:catalog write:catalog',
    }, auth),
    partner_key_expires_at: expiresAt,
    release_order_id: randomUUID(),
    commit_order_id: randomUUID(),
    partner_api_key: local.partnerKey, service_client_id: 'order-service', service_client_secret: local.orderClientSecret,
    service_token: '',
  };
  environment.name = 'UMKM Sesi 08 - Kredensial Demo Lokal';
  environment.values = environment.values.map(item => ({ ...item, value: values[item.key] ?? item.value }));
  environment._postman_exported_at = new Date().toISOString();
  return { environment, authKey, storage: catalog.CATALOG_STORAGE };
}

async function ready(authKey, storage) {
  try {
    for (const [port, service] of [[3001, 'auth'], [3002, 'catalog']]) {
      const response = await fetch(`http://127.0.0.1:${port}/health`, { redirect: 'error', signal: AbortSignal.timeout(5000) });
      const body = await response.json();
      check(response.status === 200 && body.service === service && body.status === 'ok', 'LOCAL_SERVICES_NOT_READY_RUN_NPM_RUN_DEV');
      if (service === 'catalog') check(body.storage === storage, 'RESTART_CATALOG_TO_LOAD_LOCAL_CONFIG');
    }
    const response = await fetch('http://127.0.0.1:3001/.well-known/jwks.json', { redirect: 'error', signal: AbortSignal.timeout(5000) });
    const keys = await response.json();
    check(response.ok && keys.keys?.some(key => key.n === authKey.n && key.e === authKey.e), 'RESTART_AUTH_TO_LOAD_LOCAL_KEYS');
  } catch (error) {
    if (error instanceof LocalError) throw error;
    throw new LocalError('LOCAL_SERVICES_NOT_READY_RUN_NPM_RUN_DEV');
  }
}

const describeError = error => error instanceof LocalError ? error.message : 'LOCAL_POSTMAN_SETUP_FAILED';
async function saveReport(report) {
  checkIgnored(reportPath);
  try {
    await mkdir('.local', { recursive: true });
    await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  } catch { throw new LocalError('POSTMAN_REPORT_WRITE_FAILED'); }
  console.log(JSON.stringify(report));
}

async function main() {
  const [mode, ...extra] = process.argv.slice(2);
  check(['prepare', 'run'].includes(mode) && extra.length === 0, 'USAGE_PREPARE_OR_RUN');
  if (mode === 'prepare') {
    checkIgnored(environmentPath);
    const { environment } = await buildEnvironment();
    await mkdir('.local', { recursive: true });
    await writeFile(environmentPath, JSON.stringify(environment, null, 2) + '\n', { mode: 0o600 });
    console.log('Environment demo dibuat otomatis: .local/postman-sesi08.environment.json');
    console.log('Import postman/sesi-08.postman_collection.json dan postman/catalog-lifecycle.postman_collection.json. JWT demo berlaku 15 menit.');
    return;
  }
  await recordPostmanRun(async report => {
    checkIgnored(environmentPath); checkIgnored(reportPath);
    const { environment, authKey, storage } = await buildEnvironment();
    report.storage = storage;
    report.stage = 'preflight';
    await ready(authKey, storage);
    report.stage = 'collection';
    const { default: newman } = await import('newman');
    const collection = await json('postman/sesi-08.postman_collection.json');
    const lifecycle = await json('postman/catalog-lifecycle.postman_collection.json');
    collection.item.push(...lifecycle.item);
    const folders = collection.item.filter(folder => !folder.name.startsWith('90 ')).map(folder => folder.name);
    const expectedRequests = collection.item.filter(folder => folders.includes(folder.name)).reduce((total, folder) => total + folder.item.length, 0);
    const summary = await new Promise((resolve, reject) => {
      newman.run({ collection, environment, folder: folders, reporters: [], ignoreRedirects: true,
        timeoutRequest: 15000, timeoutScript: 5000, timeout: 120000, abortOnError: true, abortOnFailure: true,
      }, (error, result) => {
        // Raw Newman errors and summaries may contain Authorization headers or tokens.
        if (error && !result) reject(new LocalError('POSTMAN_RUN_FAILED'));
        else resolve({ result, error: Boolean(error) });
      });
    });
    const safeName = value => String(value || 'unknown').replace(/[^a-zA-Z0-9 .:_()/-]/g, '').slice(0, 160);
    const executions = summary.result?.run?.executions || [];
    const failures = summary.result?.run?.failures || [];
    for (const execution of executions) {
      const passed = !execution.requestError && !execution.assertions?.some(test => test.error) && !failures.some(failure => failure.source?.id === execution.item?.id);
      console.log(`${passed ? 'PASS' : 'FAIL'} ${safeName(execution.item?.name)} (HTTP ${Number(execution.response?.code) || 0})`);
    }
    for (const failure of failures) console.log(`FAIL ${safeName(failure.source?.name)}: ${safeName(failure.error?.test || failure.error?.name || 'request failed')}`);
    Object.assign(report, {
      stage: 'completed', requests: executions.length,
      assertions: Number(summary.result?.run?.stats?.assertions?.total) || 0,
      failedAssertions: Number(summary.result?.run?.stats?.assertions?.failed) || 0, failures: failures.length,
      passed: !summary.error && failures.length === 0 && executions.length === expectedRequests && Number(summary.result?.run?.stats?.assertions?.total) > 0,
    });
    check(report.passed, 'POSTMAN_ASSERTIONS_FAILED');
  }, saveReport, describeError);
}

try { await main(); }
catch (error) { console.error(`FAIL ${describeError(error)}`); process.exitCode = 1; }
