import { createServer } from 'node:http';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { randomBytes } from 'node:crypto';
import * as oidc from 'openid-client';

// Local migration utility: Google verifies identity; no application token is
// issued, no database is changed, and all captured profiles stay in .local.
const origin = 'http://127.0.0.1:3001';
const callback = origin + '/auth/callback';
const destination = '.local/auth-sellers-import.json';
interface RecordRow { id: string; googleSub: string; email: string; displayName: string; role: 'seller'; status: 'ACTIVE' }
interface Pending { verifier: string; state: string; nonce: string; expires: number }

async function main() {
  const env = parseEnv(await readFile('services/auth/.dev.vars', 'utf8'));
  if (env.AUTH_STORAGE !== 'registry' || env.OAUTH_CALLBACK_URL !== callback || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) throw new Error();
  const sellers: unknown = JSON.parse(env.GOOGLE_SELLERS_JSON || '{}');
  if (!sellers || Array.isArray(sellers) || typeof sellers !== 'object') throw new Error();
  const mappings = new Map(Object.entries(sellers));
  if (mappings.size !== 2 || new Set(mappings.values()).size !== 2 || [...mappings].some(([email, id]) => !/^[^\s@]+@gmail\.com$/.test(email) || typeof id !== 'string' || !id || id.length > 200)) throw new Error();
  const administrator = JSON.parse(await readFile('.local/auth-admin-import.json', 'utf8'));
  if (!Array.isArray(administrator) || administrator.length !== 1 || administrator[0].role !== 'admin') throw new Error();
  const captures = new Map<string, RecordRow>();
  try {
    const saved = JSON.parse(await readFile(destination, 'utf8'));
    if (!Array.isArray(saved)) throw new Error();
    for (const row of saved) {
      if (!row || mappings.get(row.email) !== row.id || !/^[0-9]{1,255}$/.test(row.googleSub) || row.googleSub === administrator[0].googleSub || row.role !== 'seller' || row.status !== 'ACTIVE') throw new Error();
      captures.set(row.id, row);
    }
  } catch (error) { if ((error as { code?: string }).code !== 'ENOENT') throw error; }
  if (process.argv.includes('--check')) {
    console.log(JSON.stringify({ configured: true, expectedSellers: mappings.size, capturedSellers: captures.size, databaseContacted: false })); return;
  }
  const config = await oidc.discovery(new URL('https://accounts.google.com'), env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET);
  oidc.enableNonRepudiationChecks(config);
  const pending = new Map<string, Pending>();
  let saving = Promise.resolve();
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    try {
      if (req.headers.host !== '127.0.0.1:3001' || req.method !== 'GET') { res.writeHead(400); res.end('Permintaan tidak valid.'); return; }
      const url = new URL(req.url || '/', origin);
      for (const [key, item] of pending) if (item.expires < Date.now()) pending.delete(key);
      if (url.pathname === '/health') { res.end('Verifikasi identitas seller lokal aktif.'); return; }
      if (url.pathname === '/auth/login') {
        if (pending.size >= 20) { res.writeHead(429); res.end('Tunggu sebentar lalu ulangi.'); return; }
        const session = randomBytes(32).toString('base64url');
        const item = { verifier: oidc.randomPKCECodeVerifier(), state: oidc.randomState(), nonce: oidc.randomNonce(), expires: Date.now() + 300_000 };
        pending.set(session, item);
        res.setHeader('Set-Cookie', `umkm.seller-migration=${session}; HttpOnly; SameSite=Lax; Path=/auth; Max-Age=300`);
        const location = oidc.buildAuthorizationUrl(config, { redirect_uri: callback, scope: 'openid email profile', state: item.state, nonce: item.nonce,
          code_challenge: await oidc.calculatePKCECodeChallenge(item.verifier), code_challenge_method: 'S256', prompt: 'select_account' });
        res.writeHead(302, { Location: location.href }); res.end(); return;
      }
      if (url.pathname !== '/auth/callback') { res.writeHead(404); res.end('Buka /auth/login untuk memulai.'); return; }
      const session = /(?:^|;\s*)umkm\.seller-migration=([A-Za-z0-9_-]+)/.exec(req.headers.cookie || '')?.[1] || '';
      const item = pending.get(session); pending.delete(session);
      res.setHeader('Set-Cookie', 'umkm.seller-migration=; HttpOnly; SameSite=Lax; Path=/auth; Max-Age=0');
      if (!item || item.expires < Date.now()) throw new Error();
      const tokens = await oidc.authorizationCodeGrant(config, url, { pkceCodeVerifier: item.verifier, expectedState: item.state, expectedNonce: item.nonce, idTokenExpected: true });
      const claims = tokens.claims();
      const email = typeof claims?.email === 'string' ? claims.email.toLowerCase() : '';
      const id = mappings.get(email);
      if (!claims || claims.email_verified !== true || !/^[0-9]{1,255}$/.test(claims.sub) || typeof id !== 'string' || claims.sub === administrator[0].googleSub) throw new Error();
      if ([...captures.values()].some(row => row.googleSub === claims.sub && row.id !== id) || (captures.has(id) && captures.get(id)!.googleSub !== claims.sub)) throw new Error();
      const name = typeof claims.name === 'string' ? claims.name.trim() : '';
      captures.set(id, { id, googleSub: claims.sub, email, displayName: [...(name || 'Seller')].slice(0, 120).join(''), role: 'seller', status: 'ACTIVE' });
      saving = saving.catch(() => {}).then(async () => {
        await mkdir('.local', { recursive: true });
        await writeFile(destination + '.tmp', JSON.stringify([...captures.values()], null, 2) + '\n', { mode: 0o600 });
        await rename(destination + '.tmp', destination);
      });
      await saving;
      console.log(JSON.stringify({ capturedSellers: captures.size, expectedSellers: mappings.size, databaseContacted: false }));
      res.end(`Identitas seller terverifikasi dan disimpan lokal (${captures.size}/${mappings.size}).\nID pemilik toko lama dipertahankan.\n${captures.size === mappings.size ? 'Kedua akun selesai. Kembali ke chat dan balas sudah.' : 'Buka http://127.0.0.1:3001/auth/login lagi dan pilih akun seller satunya.'}`);
    } catch { res.writeHead(400); res.end('Verifikasi belum berhasil. Gunakan akun seller yang sudah terdaftar dan mulai lagi dari http://127.0.0.1:3001/auth/login.'); }
  });
  server.on('error', () => { console.error('SELLER_CAPTURE_SERVER_FAILED'); process.exitCode = 1; });
  server.listen(3001, '127.0.0.1', () => console.log('Buka http://127.0.0.1:3001/auth/login untuk verifikasi dua seller lama.'));
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.close());
}
main().catch(() => { console.error('SELLER_CAPTURE_CONFIGURATION_FAILED'); process.exitCode = 1; });
