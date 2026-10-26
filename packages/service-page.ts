import { html } from 'hono/html';

interface PageEnv { APP_ENV?: string; FRONTEND_ORIGIN?: string; ALLOWED_ORIGINS?: string }
function docsOrigin(env: PageEnv): string | undefined {
  const configured = env.FRONTEND_ORIGIN || env.ALLOWED_ORIGINS?.split(',')[0]?.trim();
  if (!configured) return env.APP_ENV === 'production' ? undefined : 'http://127.0.0.1:5173';
  try {
    const url = new URL(configured);
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (url.username || url.password || url.origin !== configured ||
      (url.protocol !== 'https:' && !(env.APP_ENV !== 'production' && local && url.protocol === 'http:'))) return undefined;
    return url.origin;
  } catch { return undefined; }
}

export function servicePage(service: 'auth' | 'catalog', env: PageEnv) {
  const origin = docsOrigin(env);
  const catalog = service === 'catalog';
  const title = catalog ? 'Catalog API — GraphQL' : 'Auth API — REST';
  return html`<!doctype html><html lang="id"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · Pasar UMKM</title>
    <style>body{margin:0;color:#222;background:#f6f6f6;font:16px/1.6 system-ui,sans-serif}header{background:#1761bd;color:white;padding:20px}main{max-width:760px;margin:40px auto;padding:28px;background:white;border:1px solid #ddd;border-radius:8px}h1{line-height:1.2}a{color:#125fbd}nav{display:flex;gap:20px;flex-wrap:wrap}code{overflow-wrap:anywhere}li{margin:12px 0}@media(max-width:820px){main{margin:20px;padding:20px}}</style>
    </head><body><header>Pasar UMKM / API</header><main><p>Fondasi sesi 08 · Kelompok D</p><h1>${title}</h1>
    <p>${catalog ? 'Gunakan POST /graphql dengan body JSON berisi query GraphQL. Halaman GET ini hanya menyediakan petunjuk; query tidak dijalankan dari address bar browser.' : 'Service autentikasi menyediakan login Google, public JWKS, dan penerbitan token layanan.'}</p>
    <h2>Endpoint</h2><ul><li><a href="/health"><code>GET /health</code></a> — periksa proses service.</li>
    ${catalog ? html`<li><code>POST /graphql</code> — query dan mutation Catalog.</li><li><code>PATCH /partner/products/:id/stock</code> — perbarui stok dengan API key partner.</li>` : html`<li><a href="/.well-known/jwks.json"><code>GET /.well-known/jwks.json</code></a> — public signing key.</li><li><a href="/auth/login"><code>GET /auth/login</code></a> — mulai login Google.</li><li><code>POST /auth/token</code> — token layanan melalui client credentials.</li>`}</ul>
    ${origin ? html`<h2>Dokumentasi dan website</h2><nav><a href="${origin}/api-docs/${catalog ? 'apollo' : 'swagger'}/">${catalog ? 'Buka Apollo Sandbox' : 'Buka Swagger UI'}</a><a href="${origin}/">Buka Pasar UMKM</a></nav>` : html`<p>Tautan dokumentasi belum dikonfigurasi. Hubungi pengelola untuk alamat Swagger atau Apollo.</p>`}
    <p>Halaman ini tidak memeriksa koneksi database atau keberhasilan login. Gunakan endpoint dan pengujian yang sesuai.</p></main></body></html>`;
}

export const servicePageCsp = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
