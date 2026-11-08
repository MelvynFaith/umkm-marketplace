import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

if (!existsSync('services/auth/.dev.vars') || !existsSync('services/catalog/.dev.vars')) {
  throw new Error('Jalankan npm run setup terlebih dahulu');
}
const gatewayMode = process.argv.includes('--gateway');
const paymentMode = process.argv.includes('--payment');
if (paymentMode && !gatewayMode) throw new Error('--payment memerlukan --gateway');
const services = [ ['auth', '3001', '9231'], ['catalog', '3002', '9232'] ];
if (gatewayMode) {
  services.push(['order', '3003', '9233'], ['gateway', '3000', '9230']);
  if (paymentMode) services.push(['payment', '3004', '9234']);
  console.log('Sesi 09: gateway http://127.0.0.1:3000. Untuk Google login, daftarkan callback http://127.0.0.1:3000/auth/callback.');
}
const children = services.map(([service, port, inspector]) =>
  spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--config', service === 'gateway' ? 'gateway/wrangler.jsonc' : `services/${service}/wrangler.jsonc`, '--local', '--ip', '127.0.0.1', '--port', port, '--inspector-port', inspector,
    ...(gatewayMode && service === 'auth' ? ['--var', 'OAUTH_CALLBACK_URL:http://127.0.0.1:3000/auth/callback'] : []),
    ...(service === 'payment' ? ['--var', 'APP_ENV:development'] : [])], {
    stdio: 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
  }));
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill();
}
for (const child of children) {
  child.on('error', () => stop(1));
  child.on('exit', code => { if (!stopping) stop(code || 1); });
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop());
