import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gatewayServiceBindings } from './gateway-deployment-config.js';

// Deploy only the merged Order skeleton and health integration. No secrets required.
const directory = resolve('.local/cloudflare-production');
const read = async (name: string) => JSON.parse(await readFile(resolve(directory, name), 'utf8'));
const state = await read('state.json');
const gateway = await read('gateway.wrangler.json');
if (!state.accountId || gateway.account_id !== state.accountId || gateway.name !== 'umkm-d-gateway-sesi09') throw new Error('GATEWAY_DEPLOYMENT_MISMATCH');
const order = JSON.parse(await readFile('services/order/wrangler.jsonc', 'utf8'));
order.main = resolve('services/order/src/index.ts');
order.account_id = state.accountId;
order.vars = { APP_ENV: 'production' };
order.workers_dev = false;
order.preview_urls = false;
delete order.dev;
// Health only: local bindings, queues and crons name local Workers and are not part of this deployment.
delete order.services;
delete order.queues;
delete order.triggers;
const preparedGateway = { ...gateway, services: gatewayServiceBindings(gateway.services, { orderHealth: order.name }) };
await mkdir(directory, { recursive: true });
const candidate = resolve(directory, 'gateway-order-health.wrangler.json');
const orderPath = resolve(directory, 'order-health.wrangler.json');
await writeFile(candidate, JSON.stringify(preparedGateway, null, 2) + '\n');
await writeFile(orderPath, JSON.stringify(order, null, 2) + '\n');
const wrangler = (...args: string[]) => {
  const result = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...args], { stdio: 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  if (result.status !== 0) throw new Error('ORDER_HEALTH_DEPLOYMENT_FAILED');
};
for (const config of [orderPath, candidate]) wrangler('deploy', '--dry-run', '--config', config);
if (!process.argv.includes('--dry-run') && !process.argv.includes('validate')) {
  wrangler('deploy', '--config', orderPath);
  wrangler('deploy', '--config', candidate);
  await writeFile(resolve(directory, 'gateway.wrangler.json'), JSON.stringify(preparedGateway, null, 2) + '\n');
  console.log(JSON.stringify({ deployed: true, healthUrl: state.gatewayUrl + '/orders/health', businessRoutesEnabled: Boolean(preparedGateway.services.find((row: { binding: string }) => row.binding === 'ORDER')), directOrderIngress: false }));
}
