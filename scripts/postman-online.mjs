import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { createLocalJWKSet, jwtVerify } from 'jose';

const root = fileURLToPath(new URL('../', import.meta.url));
const environmentPath = '.local/postman-sesi08.online.environment.json';
const reportPath = '.local/postman-online-last-run.json';
class OnlineError extends Error {}
const check = (value, code) => { if (!value) throw new OnlineError(code); };
const json = async path => JSON.parse(await readFile(new URL('../' + path, import.meta.url), 'utf8'));
const ignored = path => check(spawnSync('git', ['check-ignore', '--quiet', '--', path], { cwd: root, stdio: 'ignore' }).status === 0, 'PRIVATE_FILES_MUST_BE_GIT_IGNORED');
async function save(path, data) {
  ignored(path);
  await mkdir(new URL('../.local/', import.meta.url), { recursive: true });
  await writeFile(new URL('../' + path, import.meta.url), JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
}
const values = environment => Object.fromEntries(environment.values.map(v => [v.key, v.value]));
function setValues(environment, changes) {
  environment.values = environment.values.map(v => ({ ...v, value: changes[v.key] ?? v.value }));
}
async function configuration() {
  ignored(environmentPath); ignored(reportPath);
  const template = await json('postman/sesi-08.online.postman_environment.json');
  const urls = values(template);
  const state = await json('.local/cloudflare-production/state.json');
  check(state.authUrl === urls.auth_base_url && state.catalogUrl === urls.catalog_base_url, 'DEPLOYMENT_URL_MISMATCH');
  const auth = new URL(state.authUrl), catalog = new URL(state.catalogUrl);
  check(auth.protocol === 'https:' && catalog.protocol === 'https:' && auth.origin === state.authUrl && catalog.origin === state.catalogUrl, 'HTTPS_DEPLOYMENT_REQUIRED');
  const config = await json('.local/cloudflare-production/auth.wrangler.json');
  const issuer = state.issuer || state.authUrl;
  check(config.vars.JWT_ISSUER === issuer && config.vars.JWT_AUDIENCE, 'DEPLOYMENT_JWT_CONFIG_REQUIRED');
  return { template, state, issuer, audience: config.vars.JWT_AUDIENCE };
}
async function prepare(config) {
  const credentials = await json('.local/cloudflare-production/client-credentials.json');
  check(credentials.clientId && credentials.clientSecret && credentials.partnerKey, 'DEPLOYMENT_CREDENTIALS_REQUIRED');
  const environment = structuredClone(config.template);
  try {
    const old = await json(environmentPath);
    const previous = values(old);
    if (previous.auth_base_url === config.state.authUrl && previous.catalog_base_url === config.state.catalogUrl)
      setValues(environment, { buyer_token: previous.buyer_token || '', seller_token: previous.seller_token || '' });
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  setValues(environment, { service_client_id: credentials.clientId, service_client_secret: credentials.clientSecret, partner_api_key: credentials.partnerKey, service_token: '' });
  environment.name = 'UMKM Sesi 08 - Online Privat';
  await save(environmentPath, environment);
  return environment;
}
async function publicKeys(config) {
  const response = await fetch(config.state.authUrl + '/.well-known/jwks.json', { redirect: 'error', signal: AbortSignal.timeout(15000) });
  check(response.ok, 'ONLINE_JWKS_UNAVAILABLE');
  return response.json();
}
export async function validateLoginToken(token, keys, issuer, audience, role) {
  check(typeof token === 'string' && token.length < 16384, 'LOGIN_TOKEN_REQUIRED');
  const { payload, protectedHeader } = await jwtVerify(token, createLocalJWKSet(keys), {
    issuer, audience, algorithms: ['RS256'], requiredClaims: ['sub', 'role', 'scope', 'iat', 'exp'], maxTokenAge: '15m',
  });
  check(protectedHeader.typ === 'JWT' && payload.exp > payload.iat && payload.exp - payload.iat <= 900 && payload.exp > Date.now() / 1000 + 60, 'LOGIN_TOKEN_EXPIRED_OR_INVALID');
  check(payload.role === role, 'WRONG_GOOGLE_ACCOUNT_ROLE');
  const scopes = typeof payload.scope === 'string' ? payload.scope.split(' ') : [];
  check(scopes.includes('read:catalog') && (role !== 'seller' || scopes.includes('write:catalog')), 'LOGIN_TOKEN_SCOPE_INVALID');
  // This collection specifically tests shop-d's p-1; do not use the other shop's seller.
  check(role !== 'seller' || payload.sub === 'demo:seller-d', 'SELLER_FOR_SHOP_D_REQUIRED');
  return payload;
}
async function login(config, environment, role) {
  const { chromium } = await import('@playwright/test');
  const keys = await publicKeys(config);
  const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : 'chrome', headless: false });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    console.log(`Login ${role}: selesaikan login Google pada browser yang dibuka. Batas waktu 5 menit.`);
    if (role === 'seller') console.log('Pilih akun pemilik Kedai Rumpun; akun Rumah Laras tidak sesuai skenario ini.');
    else console.log('Pilih akun buyer yang tidak terdaftar sebagai seller.');
    const callback = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.origin === config.state.authUrl && url.pathname === '/auth/callback';
    }, { timeout: 300000 });
    // Attach a handler immediately so a navigation error cannot leave an unhandled rejection.
    callback.catch(() => {});
    await page.goto(config.state.authUrl + '/auth/login');
    const response = await callback;
    check(response.ok(), 'GOOGLE_LOGIN_FAILED_RESTART_LOGIN');
    const body = await response.json();
    await page.goto('about:blank');
    await validateLoginToken(body.access_token, keys, config.issuer, config.audience, role);
    setValues(environment, { [role + '_token']: body.access_token });
    await save(environmentPath, environment);
    console.log(`Token ${role} tersimpan otomatis di file privat; tidak ditampilkan di terminal.`);
  } finally { await browser.close(); }
}
async function run(config, environment, publicOnly) {
  const report = { checkedAt: new Date().toISOString(), credentialMode: 'online-google-login', stage: 'preflight', requests: 0, assertions: 0, failures: 0, passed: false };
  try {
    if (!publicOnly) {
      const v = values(environment), keys = await publicKeys(config);
      for (const role of ['buyer', 'seller']) {
        check(v[role + '_token'], 'RUN_ONLINE_LOGIN_BUYER_AND_SELLER_FIRST');
        await validateLoginToken(v[role + '_token'], keys, config.issuer, config.audience, role);
      }
    }
    const collection = await json('postman/sesi-08.postman_collection.json');
    const folders = collection.item.filter(f => publicOnly ? /^(00 |01 |02 )/.test(f.name) : !f.name.startsWith('90 ')).map(f => f.name);
    const expected = collection.item.filter(f => folders.includes(f.name)).reduce((n, f) => n + f.item.length, 0);
    report.credentialMode = publicOnly ? 'online-public-and-service-client' : 'online-google-login';
    report.stage = 'collection';
    const { default: newman } = await import('newman');
    const result = await new Promise((accept, reject) => newman.run({ collection, environment, folder: folders, reporters: [], ignoreRedirects: true, timeoutRequest: 20000, timeoutScript: 5000, timeout: 180000, abortOnError: true, abortOnFailure: true }, (error, result) => {
      if (error && !result) reject(new OnlineError('ONLINE_POSTMAN_RUN_FAILED'));
      else accept({ result, error: Boolean(error) });
    }));
    const executions = result.result?.run?.executions || [];
    const failures = result.result?.run?.failures || [];
    for (const execution of executions) {
      const pass = !execution.requestError && !execution.assertions?.some(a => a.error);
      const name = String(execution.item?.name || '').replace(/[^a-zA-Z0-9 .:_()/-]/g, '').slice(0, 160);
      console.log(`${pass ? 'PASS' : 'FAIL'} ${name} (HTTP ${Number(execution.response?.code) || 0})`);
    }
    Object.assign(report, { stage: 'completed', requests: executions.length, assertions: Number(result.result?.run?.stats?.assertions?.total) || 0, failures: failures.length });
    report.passed = !result.error && failures.length === 0 && executions.length === expected && report.assertions > 0;
    check(report.passed, 'ONLINE_POSTMAN_ASSERTIONS_FAILED');
  } catch (error) {
    report.errorCode = error instanceof OnlineError ? error.message : 'ONLINE_POSTMAN_CHECK_FAILED';
    throw error;
  } finally {
    report.checkedAt = new Date().toISOString();
    await save(reportPath, report);
    console.log(JSON.stringify(report));
  }
}
async function main() {
  process.chdir(root);
  const [mode, role, ...extra] = process.argv.slice(2);
  check(['prepare', 'login', 'run', 'public'].includes(mode) && extra.length === 0 && (mode === 'login' ? ['buyer', 'seller'].includes(role) : role === undefined), 'USAGE_PREPARE_LOGIN_BUYER_LOGIN_SELLER_PUBLIC_OR_RUN');
  const config = await configuration();
  const environment = await prepare(config);
  if (mode === 'prepare') console.log('Environment online privat siap: ' + environmentPath);
  else if (mode === 'login') await login(config, environment, role);
  else await run(config, environment, mode === 'public');
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try { await main(); }
  catch (error) { console.error('FAIL ' + (error instanceof OnlineError ? error.message : 'ONLINE_POSTMAN_FAILED_CHECK_PRIVATE_CONFIG_OR_LOGIN')); process.exitCode = 1; }
}
