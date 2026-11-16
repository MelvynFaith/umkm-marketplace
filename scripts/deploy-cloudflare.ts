import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, copyFile, rename } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { exportJWK, generateKeyPair } from 'jose';
import { hashSecret } from '../packages/security/src/index.js';
import { orderClientScopes } from '../services/auth/src/service-scopes.js';
import { prepareAuthSecrets, AuthDeploymentError } from './auth-deployment-config.js';
import pg from 'pg';
import { gatewayServiceBindings } from './gateway-deployment-config.js';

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

async function verifyAuthDatabase(secrets: Record<string, string>) {
  const client = new pg.Client({ connectionString: secrets.AUTH_DATABASE_URL, connectionTimeoutMillis: 5000 });
  try {
    await client.connect(); await client.query('BEGIN READ ONLY');
    await client.query("SET LOCAL statement_timeout='5000ms'");
    const flags = (await client.query('SELECT rolsuper,rolcreatedb,rolcreaterole,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];
    const privileged = (await client.query("SELECT pg_has_role(current_user,'neon_superuser','MEMBER') AS neon,has_database_privilege(current_user,current_database(),'CREATE') AS creates")).rows[0];
    required(flags && !Object.values(flags).some(Boolean) && !privileged.neon && !privileged.creates, 'AUTH_RUNTIME_ROLE_TOO_PRIVILEGED');
    const ready = (await client.query(`SELECT
      (SELECT count(*)::int FROM auth_users WHERE role='admin' AND status='ACTIVE') AS admins,
      EXISTS(SELECT 1 FROM auth_onboarding_lock WHERE singleton) AS guard`)).rows[0];
    // has_table_privilege with a comma list means ANY privilege; check each one.
    for (const [table, permissions] of [['auth_users', ['SELECT', 'INSERT', 'UPDATE']], ['auth_seller_applications', ['SELECT', 'INSERT', 'UPDATE']], ['auth_reactivation_requests', ['SELECT', 'INSERT', 'UPDATE']], ['auth_onboarding_lock', ['SELECT', 'UPDATE']]] as const)
      for (const permission of permissions) required((await client.query('SELECT has_table_privilege(current_user,$1,$2) AS ok', [table, permission])).rows[0].ok, 'AUTH_RUNTIME_GRANTS_INCOMPLETE');
    required(ready.admins > 0 && ready.guard, 'AUTH_MIGRATION_AND_ADMIN_REQUIRED');
    let aliases: Record<string, unknown>, accounts: Record<string, { userId?: unknown; role?: unknown }>;
    try { aliases = JSON.parse(secrets.GOOGLE_SELLERS_JSON || '{}'); accounts = JSON.parse(secrets.ACCOUNTS_JSON || '{}'); }
    catch { throw new DeploymentError('LEGACY_AUTH_REGISTRY_INVALID'); }
    required(aliases && accounts && !Array.isArray(aliases) && !Array.isArray(accounts) && typeof aliases === 'object' && typeof accounts === 'object', 'LEGACY_AUTH_REGISTRY_INVALID');
    let owners = 0;
    for (const [email, id] of Object.entries(aliases)) {
      required(typeof id === 'string', 'LEGACY_SELLER_MAPPING_INVALID');
      const result = await client.query("SELECT id FROM auth_users WHERE id=$1 AND lower(email)=$2 AND role='seller'", [id, email.toLowerCase()]);
      required(result.rows.length === 1, 'LEGACY_SELLER_IMPORT_REQUIRED'); owners++;
    }
    for (const [subject, value] of Object.entries(accounts)) {
      required(value && typeof value.userId === 'string' && ['buyer', 'seller', 'admin'].includes(String(value.role)), 'LEGACY_ACCOUNT_MAPPING_INVALID');
      const result = await client.query('SELECT id FROM auth_users WHERE id=$1 AND google_sub=$2 AND role=$3', [value.userId, subject, value.role]);
      required(result.rows.length === 1, 'LEGACY_ACCOUNT_IMPORT_REQUIRED');
    }
    await client.query('COMMIT'); return { legacySellerOwnersVerified: owners, activeAdminPresent: true };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error instanceof DeploymentError) throw error;
    throw new DeploymentError('AUTH_DATABASE_PREFLIGHT_FAILED');
  } finally { await client.end().catch(() => {}); }
}

async function prepareAuth() {
  const state = await json<State>('state.json');
  required(state.gatewayUrl, 'GATEWAY_DEPLOYMENT_REQUIRED');
  const previous = await json<Record<string, string>>('auth.secrets.json');
  const catalog = await json<Record<string, string>>('catalog.secrets.json');
  required(previous.JWT_PUBLIC_JWK === catalog.JWT_PUBLIC_JWK, 'PRODUCTION_KEYS_MISMATCH');
  const local = parseEnv(await readFile(resolve(root, 'services/auth/.dev.vars'), 'utf8'));
  const prepared = prepareAuthSecrets(previous, local);
  const verified = await verifyAuthDatabase(prepared);
  const apply = process.argv.includes('--apply');
  if (apply) {
    const backup = resolve(directory, 'auth-onboarding-backup');
    await mkdir(backup, { recursive: true });
    const file = resolve(backup, 'auth.secrets.json');
    if (!existsSync(file)) await writeFile(file, JSON.stringify(previous, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    const target = resolve(directory, 'auth.secrets.json');
    await writeFile(target + '.tmp', JSON.stringify(prepared, null, 2) + '\n', { mode: 0o600 });
    await rename(target + '.tmp', target);
  }
  console.log(JSON.stringify({ prepared: apply, dryRun: !apply, ...verified, signingKeyPreserved: true, clientSecretPreserved: true, deployed: false }));
}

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
  const previousGateway = existsSync(resolve(directory, 'gateway.wrangler.json')) ? await json<any>('gateway.wrangler.json') : undefined;
  const futureBindings = gatewayServiceBindings(previousGateway?.services, { order: process.env.ORDER_WORKER_NAME, payment: process.env.PAYMENT_WORKER_NAME });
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
  gateway.services = futureBindings;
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

async function deploy(validateOnly = false) {
  required(existsSync(resolve(directory, 'state.json')), 'RUN_DEPLOY_PREPARE_FIRST');
  const state = await json<State>('state.json');
  const auth = await json<Record<string, string>>('auth.secrets.json');
  required(auth.AUTH_STORAGE === 'postgres' && auth.AUTH_DATABASE_URL, 'RUN_AUTH_DEPLOY_PREPARE_FIRST');
  // Validate shape without importing development credentials or changing grants.
  prepareAuthSecrets(auth, { ...auth, AUTH_DATABASE_NAME: new URL(auth.AUTH_DATABASE_URL).pathname.slice(1) });
  const order = JSON.parse(auth.SERVICE_CLIENTS_JSON).find((c: { clientId: string }) => c.clientId === 'order-service');
  required(orderClientScopes.every(scope => order.scopes.includes(scope)), 'ORDER_SCOPE_PREPARATION_REQUIRED');
  await verifyAuthDatabase(auth);
  const frontendEnv = { ...commonEnv, VITE_AUTH_URL: state.authUrl, VITE_CATALOG_URL: state.catalogUrl + '/graphql', ...(state.gatewayUrl ? { VITE_GATEWAY_URL: state.gatewayUrl } : {}) };
  await run('scripts/build-api-docs.mjs', [], frontendEnv);
  await run('node_modules/typescript/bin/tsc', ['-p', 'frontend/tsconfig.json']);
  await run('node_modules/vite/bin/vite.js', ['build', '--config', 'frontend/vite.config.ts'], frontendEnv);
  for (const service of [...(state.gatewayUrl ? ['gateway'] : []), 'auth', 'catalog', 'frontend']) {
    await wrangler('deploy', '--dry-run', '--config', resolve(directory, `${service}.wrangler.json`), '--outdir', resolve(directory, `build-${service}`));
  }
  console.log('All production bundles validated');
  if (validateOnly) {
    console.log(JSON.stringify({ validated: true, deployed: false })); return;
  }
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
  else if (mode === 'prepare-auth') await prepareAuth();
  else if (mode === 'prepare') await prepare();
  else if (mode === 'validate') await deploy(true);
  else if (mode === 'deploy') await deploy();
  else throw new DeploymentError('USAGE_PREPARE_OR_DEPLOY');
} catch (error) {
  console.error(JSON.stringify({ ok: false, code: error instanceof DeploymentError || error instanceof AuthDeploymentError ? error.message : 'DEPLOYMENT_FAILED' }));
  process.exitCode = 1;
}
