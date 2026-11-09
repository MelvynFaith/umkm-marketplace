import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import newman from 'newman';
import { gatewayReadiness } from './auth-gateway-readiness.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
const reportPath = '.local/auth-gateway-online-last-run.json';
let reportAllowed = false;
const report = { checkedAt: new Date().toISOString(), requests: 0, assertions: 0, failures: 0, passed: false, businessDataMutated: false, realOrderPaymentIntegration: false };
const json = async path => JSON.parse(await readFile(resolve(root, path), 'utf8'));
try {
  if (spawnSync('git', ['check-ignore', '--quiet', '--', reportPath], { stdio: 'ignore' }).status !== 0) throw new Error('PRIVATE_REPORT_REQUIRED');
  reportAllowed = true;
  const directory = '.local/cloudflare-production/';
  const [state, gateway, credentials, collection] = await Promise.all([
    json(directory + 'state.json'), json(directory + 'gateway.wrangler.json'), json(directory + 'client-credentials.json'),
    json('postman/auth-gateway.postman_collection.json'),
  ]);
  const url = new URL(state.gatewayUrl);
  if (url.protocol !== 'https:' || url.origin !== state.gatewayUrl || !url.hostname.startsWith('umkm-d-gateway-sesi09.') || !url.hostname.endsWith('.workers.dev') || !credentials.clientId || !credentials.clientSecret) throw new Error('DEPLOYMENT_CONFIG_INVALID');
  const readiness = gatewayReadiness(gateway.services);
  Object.assign(report, readiness);
  const environment = { name: 'Auth Gateway private runtime', values: Object.entries({
    gateway_base_url: state.gatewayUrl, frontend_origin: state.frontendUrl,
    service_client_id: credentials.clientId, service_client_secret: credentials.clientSecret, service_token: '',
    expected_order_health_status: String(readiness.expectedOrderHealthStatus),
  }).map(([key, value]) => ({ key, value, enabled: true })) };
  const result = await new Promise((accept, reject) => newman.run({ collection, environment, reporters: [],
    ignoreRedirects: true, timeoutRequest: 20000, timeout: 180000, abortOnError: true, abortOnFailure: true,
  }, (error, result) => error && !result ? reject(new Error('RUN_FAILED')) : accept({ error: Boolean(error), result })));
  const failures = result.result?.run?.failures || [];
  const executions = result.result?.run?.executions || [];
  for (const execution of executions) console.log(`${execution.requestError || execution.assertions?.some(row => row.error) || failures.some(row => row.source?.id === execution.item.id) ? 'FAIL' : 'PASS'} ${execution.item.name} (HTTP ${execution.response?.code || 0})`);
  Object.assign(report, { requests: executions.length, assertions: result.result?.run?.stats?.assertions?.total || 0, failures: result.result?.run?.failures?.length || 0 });
  report.passed = !result.error && report.failures === 0 && report.requests === collection.item.length && report.assertions > 0;
  if (!report.passed) process.exitCode = 1;
} catch { report.errorCode = 'AUTH_GATEWAY_VERIFICATION_FAILED'; process.exitCode = 1; }
finally {
  report.checkedAt = new Date().toISOString();
  if (reportAllowed) {
    await mkdir(resolve(root, '.local'), { recursive: true });
    await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  }
  console.log(JSON.stringify(report));
}
