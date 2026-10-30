import { spawn } from 'node:child_process';

const env = { ...process.env, VITE_AUTH_URL: 'http://127.0.0.1:3000', VITE_CATALOG_URL: 'http://127.0.0.1:3000/graphql', VITE_GATEWAY_URL: 'http://127.0.0.1:3000' };
const build = spawn(process.execPath, ['scripts/build-api-docs.mjs'], { stdio: 'inherit', env });
const code = await new Promise<number | null>((resolve, reject) => { build.on('exit', resolve); build.on('error', reject); });
if (code !== 0) throw new Error('Dokumentasi API lokal gagal disiapkan');
const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'frontend/vite.config.ts'], { stdio: 'inherit', env });
vite.on('error', () => { process.exitCode = 1; });
vite.on('exit', code => { process.exitCode = code || 0; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => vite.kill());
