import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { exportJWK, generateKeyPair } from 'jose';
import { hashSecret } from '../packages/security/src/index.js';
import { orderClientScopes } from '../services/auth/src/service-scopes.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const directory = resolve(root, '.local/cloudflare-production');
const commonEnv = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: 'true' };
class DeploymentError extends Error {}
function required(condition: unknown, code: string): asserts condition { if (!condition) throw new DeploymentError(code); }
async function run(script: string, args: string[], env: NodeJS.ProcessEnv = commonEnv): Promise<string> {
  return new Promise((accept, reject) => {
    const child = spawn(process.execPath, [resolve(root, script), ...args], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', chunk => { out += String(chunk); });
    // Commands can carry credentials internally. Never print raw CLI errors or token output.
    child.stderr.resume();
    child.on('error', () => reject(new DeploymentError('COMMAND_START_FAILED')));
    child.on('exit', code => code === 0 ? accept(out) : reject(new DeploymentError(`COMMAND_FAILED_${code}`)));
  });
}
const wrangler = (...args: string[]) => run('node_modules/wrangler/bin/wrangler.js', args);
async function save(name: string, value: unknown) { await writeFile(resolve(directory, name), JSON.stringify(value, null, 2) + '\n'); }
async function json<T>(name: string): Promise<T> { return JSON.parse(await readFile(resolve(directory, name), 'utf8')) as T; }
interface State { accountId: string; authUrl: string; catalogUrl: string; frontendUrl: string; gatewayUrl?: string; issuer?: string }

async function prepareGateway() {
  required(existsSync(resolve(directory, 'state.json')), 'SESSION08_DEPLOYMENT_REQUIRED');
  const old = await json<State>('state.json');
  const oldAuth = await json<any>('auth.wrangler.json');
  const issuer = old.issuer || oldAuth.vars.JWT_ISSUER;
  required(issuer && old.accountId && old.frontendUrl, 'PRODUCTION_METADATA_REQUIRED');
  const frontend = new URL(old.frontendUrl);
  required(frontend.protocol === 'https:' && frontend.hostname.startsWith('umkm-d-frontend-sesi08.'), 'PRODUCTION_FRONTEND_MISMATCH');
  const gatewayUrl = `https://${frontend.hostname.replace('umkm-d-frontend-sesi08.', 'umkm-d-gateway-sesi09.')}`;
  const authSecrets = await json<any>('auth.secrets.json');
  const catalogSecrets = await json<any>('catalog.secrets.json');
  required(authSecrets.JWT_PUBLIC_JWK === catalogSecrets.JWT_PUBLIC_JWK, 'PRODUCTION_KEYS_MISMATCH');
  const backup = resolve(directory, 'session08-backup');
  if (!existsSync(backup)) {
    await mkdir(backup, { recursive: true });
    for (const file of ['state.json', 'auth.wrangler.json', 'catalog.wrangler.json', 'frontend.wrangler.json'])
      await copyFile(resolve(directory, file), resolve(backup, file));
  }
  const state: State = { ...old, gatewayUrl, issuer, authUrl: gatewayUrl, catalogUrl: gatewayUrl };
  for (const service of ['auth', 'catalog']) {
    const config = JSON.parse(await readFile(resolve(root, `services/${service}/wrangler.production.jsonc`), 'utf8'));
    config.main = resolve(root, `services/${service}/src/index.ts`);
    config.account_id = state.accountId;
    config.workers_dev = false;
    config.preview_urls = false;
    config.vars.JWT_ISSUER = issuer;
    config.vars.ALLOWED_ORIGINS = state.frontendUrl;
    if (service === 'auth') { config.vars.OAUTH_CALLBACK_URL = gatewayUrl + '/auth/callback'; config.vars.FRONTEND_ORIGIN = state.frontendUrl; }
    await save(`${service}.wrangler.json`, config);
  }
  const gateway = JSON.parse(await readFile(resolve(root, 'gateway/wrangler.jsonc'), 'utf8'));
  gateway.name = 'umkm-d-gateway-sesi09';
  gateway.main = resolve(root, 'gateway/src/index.ts');
  gateway.account_id = state.accountId;
  gateway.workers_dev = true;
  delete gateway.dev;
  gateway.vars = { ...gateway.vars, APP_ENV: 'production', JWT_ISSUER: issuer, ALLOWED_ORIGINS: state.frontendUrl + ',https://studio.apollographql.com' };
  gateway.services = [{ binding: 'AUTH', service: 'umkm-d-auth-sesi08' }, { binding: 'CATALOG', service: 'umkm-d-catalog-sesi08' }];
  await save('gateway.wrangler.json', gateway);
  await save('state.json', state);
  console.log(JSON.stringify({ prepared: true, gatewayUrl, frontendUrl: state.frontendUrl, googleRedirectUriToAdd: gatewayUrl + '/auth/callback' }));
}

async function prepare() {
  if (existsSync(resolve(directory, 'state.json')) && (await json<State>('state.json')).gatewayUrl) return prepareGateway();
  let user: { loggedIn: boolean; accounts: Array<{ id: string; name: string }> };
  try { user = JSON.parse(await wrangler('whoami', '--json')); }
  catch { throw new DeploymentError('CLOUDFLARE_LOGIN_REQUIRED'); }
  required(user.loggedIn && user.accounts.length, 'CLOUDFLARE_ACCOUNT_REQUIRED');
  const selectedId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const account = selectedId ? user.accounts.find(a => a.id === selectedId) : user.accounts.length === 1 ? user.accounts[0] : undefined;
  required(account, 'SELECT_CLOUDFLARE_ACCOUNT_ID');
  const credential = JSON.parse(await wrangler('auth', 'token', '--json')) as { token?: string; type: string };
  required(credential.token, 'CLOUDFLARE_OAUTH_OR_API_TOKEN_REQUIRED');
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account.id}/workers/subdomain`, {
    headers: { Authorization: `Bearer ${credential.token}` }, signal: AbortSignal.timeout(15000),
  });
  const subdomain = await response.json() as { success: boolean; result?: { subdomain?: string } };
  required(response.ok && subdomain.success && subdomain.result?.subdomain, 'WORKERS_SUBDOMAIN_REQUIRED');
  const suffix = subdomain.result.subdomain;
  const state: State = { accountId: account.id, authUrl: `https://umkm-d-auth-sesi08.${suffix}.workers.dev`,
    catalogUrl: `https://umkm-d-catalog-sesi08.${suffix}.workers.dev`, frontendUrl: `https://umkm-d-frontend-sesi08.${suffix}.workers.dev` };
  await mkdir(directory, { recursive: true });
  if (existsSync(resolve(directory, 'state.json'))) {
    const old = await json<State>('state.json');
    required(old.accountId === state.accountId && old.authUrl === state.authUrl, 'PRODUCTION_ACCOUNT_CHANGED');
  }
  const localAuth = parseEnv(await readFile(resolve(root, 'services/auth/.dev.vars'), 'utf8'));
  const localCatalog = parseEnv(await readFile(resolve(root, 'services/catalog/.dev.vars'), 'utf8'));
  required(localAuth.GOOGLE_CLIENT_ID && localAuth.GOOGLE_CLIENT_SECRET, 'LOCAL_GOOGLE_CONFIG_REQUIRED');
  required(localCatalog.CATALOG_STORAGE === 'postgres' && localCatalog.CATALOG_DATABASE_URL, 'NEON_RUNTIME_CONFIG_REQUIRED');
  required(new URL(localCatalog.CATALOG_DATABASE_URL).searchParams.get('sslmode') === 'verify-full', 'NEON_TLS_REQUIRED');
  if (!existsSync(resolve(directory, 'auth.secrets.json'))) {
    const pair = await generateKeyPair('RS256', { extractable: true });
    const kid = `umkm-production-${crypto.randomUUID()}`;
    const privateKey = { ...await exportJWK(pair.privateKey), kid };
    const publicKey = { ...await exportJWK(pair.publicKey), kid, alg: 'RS256', use: 'sig' };
    const clientSecret = crypto.randomUUID() + crypto.randomUUID();
    const partnerKey = crypto.randomUUID() + crypto.randomUUID();
    await save('client-credentials.json', { clientId: 'order-service', clientSecret, partnerKey });
    await save('auth.secrets.json', { JWT_PRIVATE_JWK: JSON.stringify(privateKey), JWT_PUBLIC_JWK: JSON.stringify(publicKey),
      SESSION_SECRET: crypto.randomUUID() + crypto.randomUUID(), GOOGLE_CLIENT_ID: localAuth.GOOGLE_CLIENT_ID,
      GOOGLE_CLIENT_SECRET: localAuth.GOOGLE_CLIENT_SECRET, ACCOUNTS_JSON: localAuth.ACCOUNTS_JSON || '{}',
      GOOGLE_SELLERS_JSON: localAuth.GOOGLE_SELLERS_JSON || '{}',
      SERVICE_CLIENTS_JSON: JSON.stringify([{ clientId: 'order-service', secretHash: await hashSecret(clientSecret), scopes: orderClientScopes }]),
    });
    await save('catalog.secrets.json', { JWT_PUBLIC_JWK: JSON.stringify(publicKey), CATALOG_DATABASE_URL: localCatalog.CATALOG_DATABASE_URL,
      PARTNER_KEYS_JSON: JSON.stringify([{ hash: await hashSecret(partnerKey), shopId: 'shop-d', scope: 'write:stock',
        expiresAt: new Date(Date.now() + 90 * 86400000).toISOString(), revoked: false }]),
    });
  }
  for (const service of ['auth', 'catalog']) {
    const template = JSON.parse(await readFile(resolve(root, `services/${service}/wrangler.production.jsonc`), 'utf8'));
    template.main = resolve(root, `services/${service}/src/index.ts`);
    template.account_id = state.accountId;
    template.vars.JWT_ISSUER = state.authUrl;
    template.vars.ALLOWED_ORIGINS = state.frontendUrl;
    if (service === 'auth') { template.vars.OAUTH_CALLBACK_URL = state.authUrl + '/auth/callback'; template.vars.FRONTEND_ORIGIN = state.frontendUrl; }
    await save(`${service}.wrangler.json`, template);
  }
  const frontend = JSON.parse(await readFile(resolve(root, 'frontend/wrangler.production.jsonc'), 'utf8'));
  frontend.account_id = state.accountId;
  frontend.assets.directory = resolve(root, 'frontend/dist');
  await save('frontend.wrangler.json', frontend);
  await save('state.json', state);
  console.log(JSON.stringify({ prepared: true, authUrl: state.authUrl, catalogUrl: state.catalogUrl, frontendUrl: state.frontendUrl,
    googleRedirectUriToAdd: state.authUrl + '/auth/callback' }));
}

async function deploy() {
  required(existsSync(resolve(directory, 'state.json')), 'RUN_DEPLOY_PREPARE_FIRST');
  const state = await json<State>('state.json');
  const frontendEnv = { ...commonEnv, VITE_AUTH_URL: state.authUrl, VITE_CATALOG_URL: state.catalogUrl + '/graphql', ...(state.gatewayUrl ? { VITE_GATEWAY_URL: state.gatewayUrl } : {}) };
  await run('scripts/build-api-docs.mjs', [], frontendEnv);
  await run('node_modules/typescript/bin/tsc', ['-p', 'frontend/tsconfig.json']);
  await run('node_modules/vite/bin/vite.js', ['build', '--config', 'frontend/vite.config.ts'], frontendEnv);
  for (const service of [...(state.gatewayUrl ? ['gateway'] : []), 'auth', 'catalog', 'frontend']) {
    await wrangler('deploy', '--dry-run', '--config', resolve(directory, `${service}.wrangler.json`), '--outdir', resolve(directory, `build-${service}`));
  }
  console.log('All production bundles validated');
  if (state.gatewayUrl) {
    console.log('Deploying gateway…');
    await wrangler('deploy', '--config', resolve(directory, 'gateway.wrangler.json'));
    console.log('gateway deployed');
  }
  for (const service of ['auth', 'catalog']) {
    console.log(`Deploying ${service}…`);
    await wrangler('deploy', '--config', resolve(directory, `${service}.wrangler.json`), '--secrets-file', resolve(directory, `${service}.secrets.json`));
    console.log(`${service} deployed`);
  }
  console.log('Deploying frontend…');
  await wrangler('deploy', '--config', resolve(directory, 'frontend.wrangler.json'));
  await save('last-deployment.json', { deployedAt: new Date().toISOString(), ...state });
  console.log(JSON.stringify({ deployed: true, authUrl: state.authUrl, catalogUrl: state.catalogUrl, frontendUrl: state.frontendUrl, gatewayUrl: state.gatewayUrl }));
}

try {
  const mode = process.argv[2];
  if (mode === 'prepare-gateway') await prepareGateway();
  else if (mode === 'prepare') await prepare();
  else if (mode === 'deploy') await deploy();
  else throw new DeploymentError('USAGE_PREPARE_OR_DEPLOY');
} catch (error) {
  console.error(JSON.stringify({ ok: false, code: error instanceof DeploymentError ? error.message : 'DEPLOYMENT_FAILED' }));
  process.exitCode = 1;
}
