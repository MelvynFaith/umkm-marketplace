import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { generateKeyPair, exportJWK } from 'jose';
import { randomBytes } from 'node:crypto';
import { hashSecret } from '../packages/security/src/index.js';
import { orderClientScopes } from '../services/auth/src/service-scopes.js';

const root = new URL('../', import.meta.url);
process.chdir(fileURLToPath(root));
const exists = (path: string) => access(path).then(() => true, () => false);
const localPath = '.local/development.json';
await mkdir('.local', { recursive: true });

if (!await exists(localPath)) {
  if (await exists('services/auth/.dev.vars') || await exists('services/catalog/.dev.vars')) {
    throw new Error('Sudah ada .dev.vars; setup berhenti agar key lama tidak tertimpa. Pulihkan .local/development.json atau siapkan konfigurasi secara manual.');
  }
  const keys = await generateKeyPair('RS256', { extractable: true });
  const publicJwk = { ...await exportJWK(keys.publicKey), kid: 'umkm-sesi08', alg: 'RS256', use: 'sig' };
  const privateJwk = { ...await exportJWK(keys.privateKey), kid: publicJwk.kid, alg: 'RS256', use: 'sig' };
  const state = {
    environment: 'development',
    publicJwk,
    privateJwk,
    sessionSecret: randomBytes(32).toString('hex'),
    orderClientSecret: randomBytes(32).toString('hex'),
    partnerKey: randomBytes(32).toString('hex'),
    partnerExpiresAt: new Date(Date.now() + 90 * 86_400_000).toISOString(),
    demoActors: {
      buyer: { sub: 'demo:buyer', role: 'buyer', scope: 'read:catalog' },
      seller: { sub: 'demo:seller-d', role: 'seller', scope: 'read:catalog write:catalog' },
      admin: { sub: 'demo:admin', role: 'admin', scope: 'manage:accounts' },
    },
  };
  await writeFile(localPath, JSON.stringify(state, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
}

const state = JSON.parse(await readFile(localPath, 'utf8'));
if (state.environment !== 'development') throw new Error('Konfigurasi setup harus development');
const shared = {
  APP_ENV: 'development',
  JWT_ISSUER: 'http://127.0.0.1:3001',
  JWT_AUDIENCE: 'umkm-api',
  JWT_PUBLIC_JWK: JSON.stringify(state.publicJwk),
  ALLOWED_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173,https://studio.apollographql.com',
};
const auth = {
  ...shared,
  JWT_PRIVATE_JWK: JSON.stringify(state.privateJwk),
  SESSION_SECRET: state.sessionSecret,
  GOOGLE_CLIENT_ID: '',
  GOOGLE_CLIENT_SECRET: '',
  OAUTH_CALLBACK_URL: 'http://127.0.0.1:3001/auth/callback',
  ACCOUNTS_JSON: '{}',
  SERVICE_CLIENTS_JSON: JSON.stringify([{ clientId: 'order-service', secretHash: await hashSecret(state.orderClientSecret), scopes: orderClientScopes }]),
};
const catalog = {
  ...shared,
  CATALOG_STORAGE: 'memory',
  CATALOG_DATABASE_URL: '',
  CATALOG_DIRECT_DATABASE_URL: '',
  PARTNER_KEYS_JSON: JSON.stringify([{ hash: await hashSecret(state.partnerKey), shopId: 'shop-d', scope: 'write:stock', expiresAt: state.partnerExpiresAt, revoked: false }]),
};
for (const [path, values] of Object.entries({ 'services/auth/.dev.vars': auth, 'services/catalog/.dev.vars': catalog })) {
  if (await exists(path)) continue;
  // Single quotes preserve the JSON text verbatim in dotenv/Wrangler parsing.
  const lines = Object.entries(values).map(([name, value]) => {
    if (String(value).includes("'")) throw new Error('Nilai setup mengandung tanda kutip yang tidak didukung');
    return `${name}='${value}'`;
  });
  await writeFile(path, '# LOCAL ONLY - generated; ignored by Git\n' + lines.join('\n') + '\n', { flag: 'wx', mode: 0o600 });
}
console.log('Setup selesai. .dev.vars dan key lokal dibuat tanpa menampilkan secret. Jalankan npm run dev.');
