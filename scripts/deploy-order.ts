import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { orderSecrets, orderWorkerConfig, OrderDeploymentError } from './order-deployment-config.js';

// Full Order deployment: prepare (private files only), validate (dry-run) and deploy (Order Worker only).
// The gateway ORDER binding is a separate step through npm run deploy:gateway:prepare.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const directory = resolve(root, '.local/cloudflare-production');
const configPath = resolve(directory, 'order.wrangler.json');
const secretsPath = resolve(directory, 'order.secrets.json');
const json = async (name: string) => JSON.parse(await readFile(resolve(directory, name), 'utf8'));

function wrangler(...args: string[]): Promise<void> {
  return new Promise((accept, reject) => {
    const child = spawn(process.execPath, [resolve(root, 'node_modules/wrangler/bin/wrangler.js'), ...args],
      // Wrangler output is shown (for example a missing queue); secret values from --secrets-file are not printed.
      { cwd: root, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: 'true' }, stdio: ['ignore', 'inherit', 'inherit'] });
    child.on('error', () => reject(new OrderDeploymentError('COMMAND_START_FAILED')));
    child.on('exit', code => code === 0 ? accept() : reject(new OrderDeploymentError(`WRANGLER_FAILED_${code}`)));
  });
}

async function prepare() {
  if (!existsSync(resolve(directory, 'state.json'))) throw new OrderDeploymentError('RUN_ON_THE_PRODUCTION_OPERATOR_MACHINE');
  const state = await json('state.json');
  const auth = await json('auth.secrets.json');
  const catalog = await json('catalog.secrets.json');
  const credentials = existsSync(resolve(directory, 'client-credentials.json')) ? await json('client-credentials.json') : {};
  const local = parseEnv(await readFile(resolve(root, 'services/order/.dev.vars'), 'utf8').catch(() => ''));
  const source = { ...local, ...process.env };
  const secrets = await orderSecrets(source, auth, source.ORDER_CLIENT_SECRET || credentials.clientSecret,
    [auth.AUTH_DATABASE_URL, catalog.CATALOG_DATABASE_URL]);
  const template = JSON.parse(await readFile(resolve(root, 'services/order/wrangler.production.jsonc'), 'utf8'));
  const config = orderWorkerConfig(template, state, resolve(root, 'services/order/src/index.ts'));
  await writeFile(configPath, JSON.stringify(config, null, 2) + '\n');
  await writeFile(secretsPath + '.tmp', JSON.stringify(secrets, null, 2) + '\n', { mode: 0o600 });
  await rename(secretsPath + '.tmp', secretsPath);
  console.log(JSON.stringify({ prepared: true, worker: config.name, deployed: false }));
}

async function deploy(validateOnly: boolean) {
  if (!existsSync(configPath) || !existsSync(secretsPath)) throw new OrderDeploymentError('RUN_DEPLOY_ORDER_PREPARE_FIRST');
  await wrangler('deploy', '--dry-run', '--config', configPath, '--outdir', resolve(directory, 'build-order'));
  if (validateOnly) { console.log(JSON.stringify({ validated: true, deployed: false })); return; }
  await wrangler('deploy', '--config', configPath, '--secrets-file', secretsPath);
  console.log(JSON.stringify({ deployed: true, worker: 'umkm-order',
    next: 'Set ORDER_WORKER_NAME=umkm-order, run npm run deploy:gateway:prepare, then deploy the prepared gateway config' }));
}

try {
  const mode = process.argv[2];
  if (mode === 'prepare') await prepare();
  else if (mode === 'validate') await deploy(true);
  else if (mode === 'deploy') await deploy(false);
  else throw new OrderDeploymentError('USAGE_PREPARE_VALIDATE_OR_DEPLOY');
} catch (error) {
  console.error(JSON.stringify({ ok: false, code: error instanceof OrderDeploymentError ? error.message : 'ORDER_DEPLOYMENT_FAILED' }));
  process.exitCode = 1;
}
