# Deployment Cloudflare - Gateway Sesi 09

Status: fondasi sesi 08 yang dipublikasikan pada 26 Oktober 2026 dimigrasikan ke gateway pada 30 Oktober 2026. Gateway menjadi pintu API publik; Auth/Catalog tetap memakai nama Worker lama tetapi akses publik langsung dan preview dinonaktifkan. Alamat website, data Neon, signing key, registry akun dan credential partner/layanan dipertahankan. Pengguna telah mengonfirmasi callback gateway online ditambahkan ke Google; login Google online melalui gateway tetap memerlukan uji browser asli.

## URL Aktif

> **Verifikasi setelah migrasi 2026-10-30:** katalog frontend memuat data melalui gateway; Swagger menjalankan health Auth dan Apollo berhasil introspection. Postman online publik/layanan lulus 8 request dan 15 assertion tanpa kegagalan. API Cloudflare mengonfirmasi ingress dan preview Auth/Catalog nonaktif serta tidak ada custom domain langsung untuk kedua backend. Respons `404` pada URL service lama kini disengaja. Login Google online sampai selesai masih menunggu uji manual.

| Komponen | URL |
|---|---|
| Website | [Pasar UMKM](https://umkm-frontend.bambangh31-umkm-d.workers.dev) |
| Gateway | [Health gateway](https://umkm-gateway.bambangh31-umkm-d.workers.dev/health) |
| Auth melalui gateway | [Health Auth](https://umkm-gateway.bambangh31-umkm-d.workers.dev/auth/health) |
| Catalog melalui gateway | [Health Catalog](https://umkm-gateway.bambangh31-umkm-d.workers.dev/catalog/health) |

Endpoint GraphQL adalah `https://umkm-gateway.bambangh31-umkm-d.workers.dev/graphql`, memakai POST. Frontend, Swagger dan Apollo memakai gateway yang sama. URL publik langsung Auth/Catalog sesi 08 sudah ditutup dan menghasilkan `404`; ini bukan tanda service internal mati. Metadata deployment disimpan di `.local/cloudflare-production/`. Hasil 17 pemeriksaan sebelumnya adalah verifikasi sesi 08; hasil gateway dicatat terpisah dan tidak dinyatakan sebagai login Google atau uji tulis yang belum dilakukan.

## Login dan Persiapan

Gunakan Node.js 24, lalu dari root repository:

```powershell
npx wrangler login
npm run deploy:prepare
npm run deploy:gateway:prepare
```

Login harus menggunakan metode yang terhubung ke akun Cloudflare tujuan. Login GitHub untuk Cloudflare tidak mengubah author commit Git, dan deployment manual tidak memerlukan integrasi GitHub pada repo kelompok. Jika ada beberapa akun Cloudflare yang dapat diakses, tetapkan `CLOUDFLARE_ACCOUNT_ID` secara eksplisit sebelum prepare. Akun perlu memiliki subdomain Workers yang sudah disiapkan.

Prepare membaca daftar akun dan subdomain melalui API resmi Cloudflare. Kredensial OAuth hanya dipakai dalam proses, tidak dicetak. Konfigurasi terisi, key JWT production baru, session secret, credential client layanan, API key partner, dan salinan credential Google/Neon disimpan di `.local/cloudflare-production/` yang diabaikan Git. Signing key dan session secret lokal tidak dipakai untuk production. Menjalankan prepare kembali mempertahankan key production yang sudah dibuat.

`deploy:gateway:prepare` memigrasikan konfigurasi deployment sesi 08 yang sudah disiapkan, menyimpan backup metadata/konfigurasi lama di `session08-backup/`, lalu membuat konfigurasi gateway serta menutup ingress Auth/Catalog. Signing key dan secret production tidak diganti. Setelah mode gateway tercatat, `deploy:prepare` juga mempertahankan mode itu agar redeploy biasa tidak membuka kembali ingress service internal. Mesin baru tetap membutuhkan konfigurasi privat pengelola; clone repository saja tidak menyediakan secret.

Template yang dibagikan tidak berisi credential:

- `services/auth/wrangler.production.jsonc`
- `services/catalog/wrangler.production.jsonc`
- `frontend/wrangler.production.jsonc`

Catalog production memakai Neon yang sudah digunakan pada pengujian lokal. Ini bukan database yang terpisah; perubahan produk dari deployment akan terlihat pada pengujian lokal dan sebaliknya. Script tidak menjalankan migrasi ulang atau mereset data.

## Deploy dan Google OAuth

### Persiapan database Auth dan scope reservasi

Untuk onboarding Auth, siapkan konfigurasi secara terpisah sebelum redeploy:

```powershell
npm run deploy:auth:prepare
npm run deploy:auth:prepare -- --apply
npm run deploy:validate
```

Perintah pertama memeriksa koneksi runtime Auth secara read-only tanpa mengubah file konfigurasi. `--apply` menyimpan hasil hanya pada file privat `.local/cloudflare-production/auth.secrets.json` beserta backup awal di `auth-onboarding-backup/`; tidak mempublikasikan Worker atau menjalankan migrasi. Validasi terakhir membangun frontend/dokumentasi dan dry-run empat bundle tanpa deploy.

Persiapan membaca `AUTH_DATABASE_URL` runtime dan `AUTH_DATABASE_NAME` dari konfigurasi lokal, memerlukan mode PostgreSQL dan TLS `verify-full`, menolak role database berizin administratif, memastikan tabel/izin Auth, minimal satu admin ACTIVE dan ID pemilik seller lama sudah diimpor. Kredensial `AUTH_DIRECT_DATABASE_URL` tidak disalin ke runtime. Signing key JWT, public key Catalog, session secret, credential Google dan hash secret client production tetap dipertahankan; key SSH untuk menandatangani commit Git merupakan key yang berbeda.

Scope `reserve:stock`, `commit:stock` dan `release:stock` ditambahkan pada client production `order-service` yang sudah ada; secret tidak diganti dan grant client lain tidak ditambah. Scope default tetap `read:catalog`. Menjalankan persiapan ulang tidak menggandakan grant. Persiapan ini tidak membuat handler reservasi Catalog atau membuka route `/internal` di gateway publik.

Deploy sekarang memeriksa konfigurasi Auth yang sudah disiapkan dan kesiapan database sebelum mengunggah Worker mana pun. Konfigurasi lama yang masih registry atau scope Order yang belum lengkap ditolak agar redeploy tidak diam-diam mengabaikan penangguhan di database. Backup menyimpan konfigurasi lama untuk audit/pemulihan terencana; jangan mengembalikan mode registry setelah ada penangguhan baru tanpa menilai kembali dampaknya.

### Publikasi

```powershell
npm run deploy:cloudflare
```

Script membangun frontend/dokumentasi dengan URL gateway, memvalidasi empat bundle dengan dry-run, lalu deploy gateway, Auth, Catalog dan frontend. Secret dikirim melalui `--secrets-file`, terpisah dari bundle browser. Gateway memakai Durable Object SQLite untuk counter kuota dan service bindings untuk backend. Tidak ada migrasi ulang/reset Neon, rotasi signing key, commit, push, merge atau perubahan plan berbayar melalui script.

Nama Worker:

| Komponen | Nama |
|---|---|
| Gateway publik | `umkm-gateway` |
| Auth | `umkm-auth` |
| Catalog | `umkm-catalog` |
| Frontend static assets | `umkm-frontend` |

Callback production adalah `https://umkm-gateway.bambangh31-umkm-d.workers.dev/auth/callback`; gateway meneruskannya ke Auth. URI ini harus disimpan pada Google OAuth sebelum perpindahan URL. Issuer JWT tetap memakai identifier Auth sesi 08 agar identitas token konsisten; identifier issuer tidak berarti URL tersebut masih merupakan ingress publik. JWKS diakses melalui gateway/binding. `FRONTEND_ORIGIN` memakai `https://umkm-frontend.bambangh31-umkm-d.workers.dev`; CORS gateway mengizinkan website tersebut dan Apollo Sandbox.

Nama Frontend, Gateway, Auth, dan Catalog telah diseragamkan tanpa akhiran sesi. Worker diganti nama langsung melalui ID yang sama, lalu callback, origin frontend, CORS, bundle frontend, konfigurasi deployment, dan environment Postman mengikuti URL baru. Nama issuer JWT yang tersimpan dipertahankan saat regenerasi konfigurasi.

Setelah deploy, periksa halaman katalog, health Auth/Catalog, public JWKS, GraphQL publik, penolakan token invalid, dan login Google melalui frontend. Health saja bukan bukti koneksi database atau alur login sudah berhasil. Pengujian akses seller tetap memerlukan login baru dengan akun yang diprovisi server.

Reservasi, Order/Payment dan queue belum termasuk deployment ini. Bukti health, query publik, penolakan token dan client credentials tidak menggantikan pengujian Google asli, seller/partner, performa dan failover produksi. Pengguna yang masih membuka bundle website lama perlu refresh agar endpoint API berubah ke gateway.

## Referensi

- [Cloudflare Wrangler CLI](https://developers.cloudflare.com/workers/get-started/guide/)
- [Upload secret bersama kode](https://developers.cloudflare.com/workers/configuration/secrets/)
- [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/get-started/)
- [API subdomain Workers](https://developers.cloudflare.com/api/resources/workers/subresources/subdomains/methods/get/)
