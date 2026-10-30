# API Gateway - Sesi 09

Gateway Hono/Cloudflare Workers tersedia untuk pengembangan lokal. Auth dan Catalog dipanggil melalui **service bindings**; gateway tidak membaca database atau menghitung aturan bisnis produk. Rincian langkah uji ada di [panduan sesi 09](../docs/project/sesi-09-implementation.md).

## Menjalankan

```powershell
npm run dev:session09
```

Gateway tersedia di `http://127.0.0.1:3000`, Auth di port 3001 dan Catalog di port 3002. Terminal kedua untuk frontend yang melewati gateway:

```powershell
npm run dev:frontend:gateway
```

Saat backend aktif, jalankan `npm run verify:gateway` di terminal lain untuk delapan pemeriksaan read-only. Hasilnya tidak menyatakan login Google atau deployment produksi sudah terverifikasi.

Google memerlukan tambahan authorized redirect URI `http://127.0.0.1:3000/auth/callback`. `dev:session09` mengganti callback Auth hanya untuk proses tersebut; file secret lokal dipertahankan. Health check bukan bukti Google login berhasil.

Untuk gateway saja ketika dua service sudah aktif: `npm run dev:gateway`. Mode itu mempertahankan callback yang dipakai proses Auth yang sudah berjalan; gunakan `dev:session09` untuk alur login melalui gateway.

## Route Aktif

| Method | Path gateway | Tujuan |
|---|---|---|
| GET | `/` | Petunjuk route JSON |
| GET | `/health` | Liveness gateway, tidak memeriksa database |
| GET | `/auth/health` | Auth `/health` |
| GET | `/catalog/health` | Catalog `/health` |
| GET | `/auth/login`, `/auth/callback` | Auth; cookie/redirect tetap utuh |
| POST | `/auth/token` | Client credentials pada Auth |
| GET | `/.well-known/jwks.json` | Public JWKS pada Auth |
| GET | `/graphql` | Panduan Catalog |
| POST | `/graphql` | Query/mutation Catalog |
| PATCH | `/partner/products/{id}/stock` | API partner Catalog |

Path di luar daftar, termasuk `/internal/*`, `/orders` dan `/payments`, mendapat `404`. Metode salah pada path dikenal mendapat `405` dan `Allow`. `OPTIONS` tersedia untuk preflight dengan origin/metode/header yang diizinkan.

## Keamanan dan Batas

- Token opsional pada katalog publik; token yang disertakan wajib valid. Verifikasi memakai JWKS Auth melalui binding, RS256, issuer, audience, role, scope dan expiry maksimal 15 menit. JWKS di-cache 60 detik; key baru terlihat setelah TTL. Rotasi harus mempertahankan key lama selama token lama masih berlaku.
- Auth dan Catalog tetap memverifikasi kredensial sendiri. Scope mutation dan ownership ditentukan Catalog, termasuk penolakan buyer/seller toko lain.
- Penghitung **Durable Object berbasis SQLite** membatasi 20 request per 10 detik pada setiap bucket IP serta bucket identitas/partner jika ada. Transaksi storage menyerialkan request bersamaan; alarm membersihkan counter yang kedaluwarsa. Fixed window masih memungkinkan lonjakan di batas dua window.
- IP produksi berasal dari `CF-Connecting-IP` pada ingress Cloudflare. Lokal memakai bucket bersama dan mengabaikan header IP buatan klien. Pengguna satu NAT berbagi kuota IP; berganti token/key tidak membebaskan kuota IP.
- Gateway menyaring format key partner; hash, expiry, scope dan toko diverifikasi Catalog. Kegagalan limiter/JWKS tidak membebaskan akses terproteksi.
- Request dibatasi 64 KiB dari byte aktual, termasuk tanpa `Content-Length`. Body diteruskan tanpa parsing/serialisasi JSON. Body terkompresi ditolak. Respons dibatasi 1 MiB dan dibuffer agar timeout 5 detik mencakup pembacaan respons; belum proxy streaming untuk file besar.
- Header identitas/proxy buatan klien dibuang. Cookie hanya diteruskan ke Auth, key hanya ke route partner. Redirect tidak diikuti gateway sehingga `Location`, cookie OAuth dan kebijakan popup tetap diterima browser.
- Correlation ID UUID diteruskan; log hanya route template, metode, status dan durasi. Token, cookie, query string dan body tidak dicatat. Respons API tidak di-cache bersama.
- CORS hanya untuk daftar origin konfigurasi. Upstream tidak dapat memperluas CORS gateway. Alat non-browser tetap dapat membaca katalog publik tanpa login.

## Konfigurasi dan Deployment

`wrangler.jsonc` memuat binding `AUTH`, `CATALOG`, `RATE_LIMITER`, serta `APP_ENV`, `JWT_ISSUER`, `JWT_AUDIENCE`, `ALLOWED_ORIGINS`, `RATE_LIMIT` dan `UPSTREAM_TIMEOUT_MS`. Gateway tidak memerlukan private RSA key, Google secret, database URL atau registry partner.

Konfigurasi ini untuk lokal. Untuk production, `npm run deploy:gateway:prepare` membuat konfigurasi terisi secara privat dan `npm run deploy:cloudflare` mempublikasikan gateway. Gateway online tersedia di `https://umkm-d-gateway-sesi09.bambangh31-umkm-d.workers.dev`; frontend tetap memakai alamat sebelumnya. Auth/Catalog memakai service bindings, dengan `workers.dev` dan preview dinonaktifkan. Migrasi dan langkah verifikasi dicatat di [deployment Cloudflare](../docs/project/deployment-cloudflare.md). Service binding saja tidak otomatis menutup URL publik Worker; pemeriksaan ingress tetap wajib.

Referensi: [service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/), [pengembangan beberapa Worker](https://developers.cloudflare.com/workers/local-development/multi-workers/), [Durable Object storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/).
