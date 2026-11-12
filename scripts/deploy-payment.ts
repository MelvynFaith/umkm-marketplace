import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import pg from 'pg';
import { paymentSecrets, paymentWorkerConfig, PaymentDeploymentError } from './payment-deployment-config.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const directory = resolve(root, '.local/cloudflare-production');
const json = async (name: string) => JSON.parse(await readFile(resolve(directory, name), 'utf8'));
const fail = (code: string): never => { throw new PaymentDeploymentError(code); };

async function verifyDatabase(connection: string) {
  const client = new pg.Client({ connectionString: connection, connectionTimeoutMillis: 10000 });
  try {
    await client.connect(); await client.query('BEGIN READ ONLY');
    await client.query("SET LOCAL statement_timeout='5000ms'");
    const role = (await client.query('SELECT rolsuper,rolcreatedb,rolcreaterole,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];
    const membership = (await client.query("SELECT pg_has_role(current_user,'neon_superuser','MEMBER') AS privileged,has_database_privilege(current_user,current_database(),'CREATE') AS creates")).rows[0];
    if (!role || Object.values(role).some(Boolean) || membership.privileged || membership.creates) fail('PAYMENT_RUNTIME_ROLE_TOO_PRIVILEGED');
    const grants: Record<string, string[]> = { payment: ['SELECT', 'INSERT', 'UPDATE'], outbox: ['SELECT', 'INSERT', 'UPDATE'],
      inbox: ['SELECT', 'INSERT'], provider_jobs: ['SELECT', 'INSERT', 'UPDATE'], cancelled_orders: ['SELECT', 'INSERT'], webhook_events: ['SELECT', 'INSERT'] };
    for (const [table, permissions] of Object.entries(grants)) {
      for (const permission of permissions) {
        if (!(await client.query('SELECT has_table_privilege(current_user,$1,$2) AS ok', [table, permission])).rows[0].ok) fail('PAYMENT_RUNTIME_GRANTS_INCOMPLETE');
      }
      await client.query(`SELECT 1 FROM ${table} LIMIT 1`);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error instanceof PaymentDeploymentError) throw error;
    fail('PAYMENT_DATABASE_PREFLIGHT_FAILED');
  } finally { await client.end().catch(() => {}); }
}

function wrangler(...args: string[]) {
  return new Promise<void>((accept, reject) => {
    const child = spawn(process.execPath, [resolve(root, 'node_modules/wrangler/bin/wrangler.js'), ...args],
      { cwd: root, env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'inherit', 'inherit'] });
    child.on('error', () => reject(new PaymentDeploymentError('COMMAND_START_FAILED')));
    child.on('exit', code => code === 0 ? accept() : reject(new PaymentDeploymentError(`WRANGLER_FAILED_${code}`)));
  });
}

try {
  const mode = process.argv[2];
  if (!['prepare', 'validate', 'deploy'].includes(mode || '')) fail('USAGE_PREPARE_VALIDATE_OR_DEPLOY');
  if (!existsSync(resolve(directory, 'state.json'))) fail('RUN_ON_THE_PRODUCTION_OPERATOR_MACHINE');
  const [state, auth, catalog] = await Promise.all([json('state.json'), json('auth.secrets.json'), json('catalog.secrets.json')]);
  if (!existsSync(resolve(directory, 'order.secrets.json'))) fail('ORDER_PRODUCTION_CONFIG_REQUIRED');
  const order = await json('order.secrets.json');
  if (!auth.AUTH_DATABASE_URL || !catalog.CATALOG_DATABASE_URL || !order.ORDER_DATABASE_URL) fail('PRODUCTION_DATABASE_METADATA_REQUIRED');
  const local = parseEnv(await readFile(resolve(root, 'services/payment/.dev.vars'), 'utf8').catch(() => ''));
  const secrets = paymentSecrets({ ...local, ...process.env }, auth, [auth.AUTH_DATABASE_URL, catalog.CATALOG_DATABASE_URL, order.ORDER_DATABASE_URL]);
  const template = JSON.parse(await readFile(resolve(root, 'services/payment/wrangler.production.jsonc'), 'utf8'));
  const config = paymentWorkerConfig(template, state, resolve(root, 'services/payment/src/index.ts'));
  await verifyDatabase(secrets.PAYMENT_DATABASE_URL);
  const configPath = resolve(directory, 'payment.wrangler.json'), secretsPath = resolve(directory, 'payment.secrets.json');
  await writeFile(configPath, JSON.stringify(config, null, 2) + '\n');
  await writeFile(secretsPath, JSON.stringify(secrets, null, 2) + '\n', { mode: 0o600 });
  if (mode !== 'prepare') await wrangler('deploy', '--dry-run', '--config', configPath, '--outdir', resolve(directory, 'build-payment'));
  if (mode === 'deploy') await wrangler('deploy', '--config', configPath, '--secrets-file', secretsPath);
  console.log(JSON.stringify({ prepared: true, validated: mode !== 'prepare', deployed: mode === 'deploy', worker: config.name }));
} catch (error) {
  console.error(JSON.stringify({ ok: false, code: error instanceof PaymentDeploymentError ? error.message : 'PAYMENT_DEPLOYMENT_FAILED' }));
  process.exitCode = 1;
}
