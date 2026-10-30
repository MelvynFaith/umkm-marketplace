import { open, readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { spawnSync } from 'node:child_process';
import { hasScope, verifyToken, type SecurityEnv } from '../packages/security/src/index.js';

// Read a Google-login response supplied locally by the user. Never mint tokens or
// print identities, credentials, request bodies, or raw provider/server errors.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const endpoint = 'http://127.0.0.1:3002';
const limit = 64 * 1024;
class VerificationError extends Error {
  constructor(readonly code: string) { super(code); }
}
function requireCheck(condition: unknown, code: string): asserts condition {
  if (!condition) throw new VerificationError(code);
}

function within(directory: string, path: string): boolean {
  const part = relative(directory, path);
  return !!part && !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep);
}

async function readToken(input: string): Promise<string> {
  const directory = resolve(root, '.local');
  const path = resolve(root, input);
  requireCheck(within(directory, path), 'TOKEN_FILE_MUST_BE_IN_LOCAL');
  let actualDirectory: string, actualPath: string;
  try { [actualDirectory, actualPath] = await Promise.all([realpath(directory), realpath(path)]); }
  catch { throw new VerificationError('TOKEN_FILE_REQUIRED'); }
  requireCheck(within(actualDirectory, actualPath), 'TOKEN_FILE_MUST_BE_IN_LOCAL');
  const ignored = spawnSync('git', ['check-ignore', '--quiet', '--', relative(root, path)], { cwd: root, stdio: 'ignore' });
  requireCheck(ignored.status === 0, 'TOKEN_FILE_MUST_BE_GIT_IGNORED');
  const file = await open(actualPath, 'r').catch(() => { throw new VerificationError('TOKEN_FILE_REQUIRED'); });
  let text: string;
  try {
    const info = await file.stat();
    requireCheck(info.isFile() && info.size > 0 && info.size <= limit, 'TOKEN_FILE_INVALID_SIZE');
    // Limit bytes actually read, including if another local process grows the file.
    const buffer = Buffer.alloc(limit + 1);
    const result = await file.read(buffer, 0, buffer.length, 0);
    requireCheck(result.bytesRead <= limit, 'TOKEN_FILE_INVALID_SIZE');
    text = buffer.subarray(0, result.bytesRead).toString('utf8').replace(/^\uFEFF/, '');
  } finally { await file.close(); }
  let response: unknown;
  try { response = JSON.parse(text); }
  catch { throw new VerificationError('TOKEN_FILE_MUST_CONTAIN_LOGIN_JSON'); }
  const token = response && typeof response === 'object' && !Array.isArray(response)
    ? (response as { access_token?: unknown }).access_token : undefined;
  requireCheck(typeof token === 'string' && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token), 'TOKEN_FILE_MUST_CONTAIN_LOGIN_JSON');
  return token as string;
}

interface Product { id: string; price: number; shop: { id: string } }
interface Result {
  errors?: Array<{ extensions?: { code?: string } }>;
  data?: { own?: Product | null; other?: Product | null; updateProduct?: { id: string; price: number } | null } | null;
}
async function request(path: '/health' | '/graphql', body?: object, token?: string): Promise<Response> {
  try {
    return await fetch(endpoint + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(20_000),
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch { throw new VerificationError('CATALOG_REQUEST_FAILED'); }
}
async function graphql(query: string, token?: string, variables?: object): Promise<{ status: number; body: Result }> {
  const response = await request('/graphql', { query, variables }, token);
  let body: Result;
  try { body = await response.json() as Result; }
  catch { throw new VerificationError('CATALOG_RESPONSE_INVALID'); }
  requireCheck(body && typeof body === 'object', 'CATALOG_RESPONSE_INVALID');
  return { status: response.status, body };
}
const query = '{ own:product(id:"p-1"){id price shop{id}} other:product(id:"p-2"){id price shop{id}} }';
const mutation = 'mutation Update($input:UpdateProductInput!){updateProduct(input:$input){id price}}';
async function readProducts(token?: string): Promise<[Product, Product]> {
  const result = await graphql(query, token);
  requireCheck(result.status === 200 && !result.body.errors?.length, 'CATALOG_TOKEN_READ_FAILED');
  const own = result.body.data?.own, other = result.body.data?.other;
  requireCheck(own?.id === 'p-1' && own.shop?.id === 'shop-d' && Number.isInteger(own.price) &&
    other?.id === 'p-2' && other.shop?.id === 'shop-other' && Number.isInteger(other.price), 'DEMO_PRODUCTS_REQUIRED');
  return [own!, other!];
}
function denied(result: { status: number; body: Result }, code: string): boolean {
  return result.status === 200 && !!result.body.errors?.some(error => error.extensions?.code === code) && !result.body.data?.updateProduct;
}

async function main(): Promise<void> {
  const [role, file = '.local/google-login.json', ...extra] = process.argv.slice(2);
  requireCheck((role === 'buyer' || role === 'seller') && extra.length === 0, 'USAGE_BUYER_OR_SELLER_OPTIONAL_LOCAL_FILE');
  const token = await readToken(file);
  let config: ReturnType<typeof parseEnv>;
  try { config = parseEnv(await readFile(resolve(root, 'services/catalog/.dev.vars'), 'utf8')); }
  catch { throw new VerificationError('CATALOG_LOCAL_CONFIG_REQUIRED'); }
  requireCheck(config.APP_ENV === 'development' && config.CATALOG_STORAGE === 'postgres', 'DEVELOPMENT_NEON_CONFIG_REQUIRED');
  requireCheck(config.JWT_ISSUER && config.JWT_AUDIENCE && config.JWT_PUBLIC_JWK, 'CATALOG_JWT_CONFIG_REQUIRED');
  const env: SecurityEnv = { JWT_ISSUER: config.JWT_ISSUER, JWT_AUDIENCE: config.JWT_AUDIENCE, JWT_PUBLIC_JWK: config.JWT_PUBLIC_JWK };
  let identity;
  try { identity = await verifyToken(token, env); }
  catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
    throw new VerificationError(code === 'ERR_JWT_EXPIRED' ? 'TOKEN_EXPIRED' : 'TOKEN_SIGNATURE_OR_CLAIMS_INVALID');
  }
  requireCheck(identity.role === role, 'TOKEN_ROLE_MISMATCH');
  requireCheck(hasScope(identity, 'read:catalog') && (role !== 'seller' || hasScope(identity, 'write:catalog')), 'TOKEN_SCOPE_MISMATCH');
  console.log(`PASS JWT valid; role=${identity.role}; scope=${identity.scope}`);

  const healthResponse = await request('/health');
  let health: { service?: string; status?: string; storage?: string };
  try { health = await healthResponse.json() as typeof health; }
  catch { throw new VerificationError('CATALOG_HEALTH_INVALID'); }
  requireCheck(healthResponse.status === 200 && health?.service === 'catalog' && health.status === 'ok' && health.storage === 'postgres', 'CATALOG_NEON_NOT_READY');
  const original = await readProducts(token);
  console.log('PASS Catalog menerima JWT hasil login dan membaca dua produk demo dari Neon.');

  const anonymous = await graphql(mutation, undefined, { input: { id: original[0].id, price: original[0].price } });
  requireCheck(denied(anonymous, 'UNAUTHENTICATED'), 'ANONYMOUS_MUTATION_NOT_DENIED');
  console.log('PASS mutation tanpa token ditolak.');
  const own = await graphql(mutation, token, { input: { id: original[0].id, price: original[0].price } });
  if (role === 'buyer') {
    requireCheck(denied(own, 'FORBIDDEN'), 'BUYER_MUTATION_NOT_DENIED');
    console.log('PASS buyer tidak dapat memperbarui produk.');
  } else {
    requireCheck(own.status === 200 && !own.body.errors?.length && own.body.data?.updateProduct?.id === original[0].id &&
      own.body.data.updateProduct.price === original[0].price, 'SELLER_OWN_PRODUCT_UPDATE_FAILED');
    console.log('PASS seller memperbarui produk tokonya dengan nilai harga semula.');
    const other = await graphql(mutation, token, { input: { id: original[1].id, price: original[1].price } });
    requireCheck(denied(other, 'FORBIDDEN'), 'SELLER_OTHER_SHOP_NOT_DENIED');
    console.log('PASS seller tidak dapat memperbarui produk toko lain.');
  }
  const invalid = await request('/graphql', { query }, 'invalid.' + token);
  requireCheck(invalid.status === 401, 'INVALID_TOKEN_NOT_DENIED');
  console.log('PASS token rusak ditolak HTTP 401.');
  const final = await readProducts();
  requireCheck(final.every((product, index) => product.id === original[index].id && product.price === original[index].price), 'DEMO_PRICES_CHANGED');
  console.log('PASS kedua harga demo tetap sama dan query publik tersedia tanpa token.');
  console.log('Verifikasi selesai; token tidak ditampilkan atau disimpan oleh script.');
}

try { await main(); }
catch (error) {
  const code = error instanceof VerificationError ? error.code : 'VERIFICATION_FAILED';
  console.error(`FAIL ${code}`);
  process.exitCode = 1;
}
