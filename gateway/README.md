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
| POST | `/auth/refresh`, `/auth/logout` | Sesi browser pada Auth; gateway meneruskan `Cookie` dan `Origin` serta mengizinkan CORS dengan credentials hanya untuk dua route ini |
| GET | `/.well-known/jwks.json` | Public JWKS pada Auth |
| GET | `/graphql` | Panduan Catalog |
| POST | `/graphql` | Query/mutation Catalog |
| PATCH | `/partner/products/{id}/stock` | API partner Catalog |

Route onboarding juga meneruskan `/seller-applications`, `/seller-applications/me`, daftar/keputusan `/admin/seller-applications`, serta suspend/reactivate `/admin/users/{id}` ke Auth. Auth memeriksa ulang role, scope dan status pengguna di database.

Path di luar allowlist, termasuk `/internal/*`, mendapat `404`. Metode salah pada path dikenal mendapat `405` dan `Allow`. `OPTIONS` tersedia untuk preflight dengan origin/metode/header yang diizinkan.

## Persiapan Integrasi Order dan Payment

Kode gateway menyediakan route berikut berdasarkan [OpenAPI Order](../services/order/openapi.yaml) dan [kontrak integrasi bagian 3](../docs/architecture/contracts.md#3-route-publik-melalui-gateway). Persiapan routing telah dipublikasikan pada 31 Oktober 2026; ini tidak membuat runtime Order/Payment, queue, reservasi, atau transaksi pembayaran dan tidak mengubah status kesepakatan requirements/architecture.

| Method | Path | Binding | Pemeriksaan gateway |
|---|---|---|---|
| GET | `/orders/health` | `ORDER_HEALTH` (fallback `ORDER`), path upstream `/health` | Publik; liveness saja |
| POST | `/orders` | `ORDER` | JWT buyer |
| GET | `/orders`, `/orders/{id}` | `ORDER` | JWT buyer/seller |
| POST | `/orders/{id}/cancel`, `/orders/{id}/complete` | `ORDER` | JWT buyer |
| POST | `/orders/{id}/ship` | `ORDER` | JWT seller |
| GET | `/payments?orderId=...` | `PAYMENT` | JWT buyer |
| POST | `/webhooks/xendit` | `PAYMENT` | Tanpa JWT pengguna; header `X-CALLBACK-TOKEN` diteruskan dan diverifikasi oleh Payment |

Binding `ORDER` dan `PAYMENT` bersifat opsional pada tipe `GatewayEnv`. Konfigurasi aktif sengaja belum menunjuk Worker yang belum dibuat. Tanpa binding, request yang lolos pemeriksaan akses mendapat `503 SERVICE_NOT_CONFIGURED`; request bisnis tanpa JWT tetap mendapat `401`, dan role salah `403`. Route yang tidak dikenal tetap `404`. Tidak ada fallback URL publik dan tidak ada layanan simulasi yang dikirim sebagai implementasi produksi.

Gateway memeriksa signature/issuer/audience/expiry serta role sesuai kontrak. Kontrak Order belum menetapkan scope operasi Order baru, sehingga gateway tidak mengarang scope `write:orders`. Scope reservasi pada client `order-service` adalah izin untuk pemanggilan internal ke Catalog, bukan izin pengguna membuat order. Order/Payment wajib memverifikasi JWT dan menentukan ownership, status, serta aturan bisnis sendiri. Order memvalidasi ID UUID, body dan kewajiban `Idempotency-Key`; gateway hanya membatasi bentuk segmen path, meneruskan key, query dan byte body tanpa parsing bisnis atau retry mutation.

`Idempotency-Key` diizinkan pada CORS preflight dan diteruskan hanya untuk `POST /orders`. Header respons `Location` serta `Idempotent-Replayed` diekspos untuk browser. Cookie, header role/user/shop dan API key partner tidak diteruskan ke Order/Payment. Webhook meneruskan byte payload ke Payment tanpa Authorization pengguna; Payment harus memvalidasi callback Xendit dan menyimpan hasil secara aman sebelum merespons sukses. Gateway tidak menganggap payload yang lolos proxy sebagai pembayaran sah.

Setelah pemilik service menyediakan Worker asli, tambahkan binding pada konfigurasi Wrangler gateway yang digunakan. Contoh berikut memakai nama development yang harus dicocokkan dengan Worker milik kelompok:

```json
{
  "services": [
    { "binding": "AUTH", "service": "umkm-auth" },
    { "binding": "CATALOG", "service": "umkm-catalog" },
    { "binding": "ORDER", "service": "umkm-order" },
    { "binding": "PAYMENT", "service": "umkm-payment" }
  ]
}
```

Untuk lokal, jalankan Worker tujuan bersama gateway agar binding tersedia. Untuk production, gunakan nama Worker production asli pada konfigurasi privat; tetap tutup ingress langsung service. Generator `deploy:gateway:prepare` mempertahankan binding Order/Payment yang sudah ada. Worker baru hanya dipilih secara eksplisit lewat environment `ORDER_WORKER_NAME` dan/atau `PAYMENT_WORKER_NAME` saat menjalankan generator. Biarkan variabel tidak terisi jika service belum dibuat; jangan memasukkan nama contoh. Generator tidak membuat atau men-deploy service lain. Rilis integrasi penuh memerlukan pengujian terhadap service asli, ownership, signature webhook, idempotensi, queue dan kegagalan antarkomponen.

`tests/gateway.test.ts` memakai binding simulasi untuk memeriksa matriks role, `503` tanpa binding, penerusan key/body/query, response replay, CORS, batas ukuran/timeout dan penolakan route internal. Hasil ini bukan bukti checkout atau pembayaran sudah berjalan.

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

Konfigurasi ini untuk lokal. Untuk production, `npm run deploy:gateway:prepare` membuat konfigurasi terisi secara privat dan `npm run deploy:cloudflare` mempublikasikan gateway. Gateway online tersedia di `https://umkm-gateway.bambangh31-umkm-d.workers.dev`; frontend memakai `https://umkm-frontend.bambangh31-umkm-d.workers.dev`. Auth/Catalog memakai service bindings, dengan `workers.dev` dan preview dinonaktifkan. Migrasi dan langkah verifikasi dicatat di [deployment Cloudflare](../docs/project/deployment-cloudflare.md). Service binding saja tidak otomatis menutup URL publik Worker; pemeriksaan ingress tetap wajib.

Referensi: [service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/), [pengembangan beberapa Worker](https://developers.cloudflare.com/workers/local-development/multi-workers/), [Durable Object storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/).

## Integrasi kerangka Order (2 November 2026)

`ORDER_HEALTH` menghubungkan hanya `GET /orders/health` ke Worker Order asli
(`/health`). Binding `ORDER` tetap dipakai untuk endpoint bisnis dan belum
terpasang pada deployment ini. Karena itu health dapat menjawab 200, sedangkan
request order dengan JWT yang sah tetap mendapat 503 `SERVICE_NOT_CONFIGURED`.
Health bukan bukti checkout, database, reservasi, atau queue sudah tersedia.
Jika `ORDER_HEALTH` tidak ada, health memakai binding `ORDER` bila tersedia.

`npm run dev:session09` menjalankan Auth, Catalog, Order dan Gateway lokal.
`npm run verify:gateway` memeriksa health Order melalui binding asli.
`npm run deploy:order:health:check` memvalidasi paket, kemudian
`npm run deploy:order:health` mempublikasikan kerangka Order lebih dahulu dan
Gateway sesudahnya. Konfigurasi privat mengambil akun deployment yang sudah
ada; tidak membutuhkan secret baru. Ingress langsung Worker Order dan preview
URL tetap ditutup. Generator konfigurasi Gateway mempertahankan `ORDER_HEALTH`
agar deployment ulang tidak menghapus koneksi ini.

Verifikasi deployment 2 November 2026: health Gateway/Auth/Catalog/Order
menjawab 200; query katalog dan introspection berhasil; token tidak sah dan
order anonim ditolak 401; webhook Payment tanpa binding menjawab 503; route
internal ditolak 404 dan metode salah 405. URL publik langsung Order `/health`
menjawab 404. Sebelas smoke check lulus lokal dan online, ditambah 110 tes
backend. Uji ini tidak mencakup login Google baru atau transaksi checkout.

## Status sampai sesi 11 (8 November 2026)

Ringkasan terkini ada di [serah-terima Auth/Gateway](../docs/project/auth-gateway-handoff.md). Payment sudah mempunyai runtime di repo dan binding development, dengan tes integrasi handler lokal; keterangan awal bahwa runtime belum dibuat di bagian persiapan di atas adalah konteks implementasi 31 Oktober. Production masih memasang AUTH, CATALOG dan ORDER_HEALTH, belum binding bisnis ORDER/PAYMENT. Worker Payment belum ditemukan pada akun gateway saat pemeriksaan ulang.

Readiness online lulus 12 request/14 assertion setelah skrip mengenali ORDER_HEALTH. Health 200 tidak berarti checkout terhubung. Jangan memasang binding bisnis sebelum konfigurasi service terkait siap. Tidak ada pengiriman event Queue atau transaksi Xendit online yang dibuktikan oleh pemeriksaan ini.
