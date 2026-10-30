# Deployment Cloudflare Sesi 08

Status: Auth, Catalog dan frontend berhasil di-deploy pada 26 Oktober 2026 dari checkout branch frontend, tanpa mengubah `main`. Sebanyak 17 pemeriksaan API production lulus. Pemeriksaan browser membaca dua produk dari Neon tanpa error JavaScript dan tanpa overflow horizontal pada viewport mobile. Callback HTTPS sudah ditambahkan ke Google OAuth oleh pengguna; penyelesaian login Google asli pada domain online belum diverifikasi.

## URL Aktif

> **Pemeriksaan 2026-10-30:** URL Auth dan Catalog di bawah mengembalikan `404` dengan `error code: 1042`. Hanya halaman frontend yang terbuka, sehingga katalog online tidak dapat memuat data. Deployment perlu diperiksa ulang oleh pemilik akun Cloudflare.

| Komponen | URL |
|---|---|
| Website | [Pasar UMKM](https://umkm-d-frontend-sesi08.bambangh31-umkm-d.workers.dev) |
| Auth | [Health Auth](https://umkm-d-auth-sesi08.bambangh31-umkm-d.workers.dev/health) |
| Catalog | [Health Catalog](https://umkm-d-catalog-sesi08.bambangh31-umkm-d.workers.dev/health) |

Endpoint GraphQL adalah `https://umkm-d-catalog-sesi08.bambangh31-umkm-d.workers.dev/graphql`, memakai POST. Hasil verifikasi dan waktu deployment disimpan di `.local/cloudflare-production/`. Pemeriksaan production mencakup read publik, JWT layanan, penolakan mutation anonim/layanan, API key partner lintas toko, CORS, dan callback produksi. Uji tulis partner memakai stok semula; harga dan stok publik dipastikan tetap sama.

## Login dan Persiapan

Gunakan Node.js 24, lalu dari root repository:

```powershell
npx wrangler login
npm run deploy:prepare
```

Login harus menggunakan metode yang terhubung ke akun Cloudflare tujuan. Login GitHub untuk Cloudflare tidak mengubah author commit Git, dan deployment manual tidak memerlukan integrasi GitHub pada repo kelompok. Jika ada beberapa akun Cloudflare yang dapat diakses, tetapkan `CLOUDFLARE_ACCOUNT_ID` secara eksplisit sebelum prepare. Akun perlu memiliki subdomain Workers yang sudah disiapkan.

Prepare membaca daftar akun dan subdomain melalui API resmi Cloudflare. Kredensial OAuth hanya dipakai dalam proses, tidak dicetak. Konfigurasi terisi, key JWT production baru, session secret, credential client layanan, API key partner, dan salinan credential Google/Neon disimpan di `.local/cloudflare-production/` yang diabaikan Git. Signing key dan session secret lokal tidak dipakai untuk production. Menjalankan prepare kembali mempertahankan key production yang sudah dibuat.

Template yang dibagikan tidak berisi credential:

- `services/auth/wrangler.production.jsonc`
- `services/catalog/wrangler.production.jsonc`
- `frontend/wrangler.production.jsonc`

Catalog production memakai Neon yang sudah digunakan pada pengujian lokal. Ini bukan database yang terpisah; perubahan produk dari deployment akan terlihat pada pengujian lokal dan sebaliknya. Script tidak menjalankan migrasi ulang atau mereset data.

## Deploy dan Google OAuth

```powershell
npm run deploy:cloudflare
```

Script membangun frontend dengan URL HTTPS Auth dan Catalog hasil prepare, memvalidasi bundle ketiga Worker dengan dry-run, lalu deploy Auth, Catalog, dan frontend. Secret dikirim melalui `--secrets-file`, terpisah dari source dan bundle browser. Template development tidak diubah. Tidak ada commit, push, merge, atau perubahan plan berbayar yang dijalankan oleh script.

Nama Worker:

| Komponen | Nama |
|---|---|
| Auth | `umkm-d-auth-sesi08` |
| Catalog | `umkm-d-catalog-sesi08` |
| Frontend static assets | `umkm-d-frontend-sesi08` |

Prepare menampilkan URL callback HTTPS yang harus ditambahkan ke Google Auth Platform, Clients, Authorized redirect URIs. Pertahankan callback lokal yang sudah ada. Callback production tetap memakai path `/auth/callback` di Worker Auth. `FRONTEND_ORIGIN` dan origin CORS Catalog dibatasi ke frontend production.

Setelah deploy, periksa halaman katalog, health Auth/Catalog, public JWKS, GraphQL publik, penolakan token invalid, dan login Google melalui frontend. Health saja bukan bukti koneksi database atau alur login sudah berhasil. Pengujian akses seller tetap memerlukan login baru dengan akun yang diprovisi server.

Gateway lengkap, reservasi, Order/Payment dan queue belum termasuk deployment ini. Ini adalah publikasi fondasi Auth/Catalog dan antarmuka frontend yang sudah tersedia.

## Referensi

- [Cloudflare Wrangler CLI](https://developers.cloudflare.com/workers/get-started/guide/)
- [Upload secret bersama kode](https://developers.cloudflare.com/workers/configuration/secrets/)
- [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/get-started/)
- [API subdomain Workers](https://developers.cloudflare.com/api/resources/workers/subresources/subdomains/methods/get/)
