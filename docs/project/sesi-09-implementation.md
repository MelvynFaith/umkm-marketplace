# Implementasi Lokal Sesi 09

**Lingkup:** Gateway di depan Auth dan Catalog sesi 08. Kebutuhan terkait: C-02, NFR-SEC-01/02, NFR-API-02, NFR-PERF-01 dan NFR-OBS-01/02. Rancangan sistem lengkap tetap di [gateway-design](../architecture/gateway-design.md). Ini panduan kode, terpisah dari tugas rancangan gateway 1-2 halaman untuk bahan bagian 4.1 laporan.

**Status kerja sesi 09:** Requirements dan arsitektur sedang diprioritaskan untuk review melalui [kebutuhan gateway](../requirements/sesi-09-gateway.md), [rancangan](../architecture/gateway-design.md) dan [kontrak](../architecture/contracts.md). Kode serta hasil uji di bawah adalah prototipe lokal/kandidat integrasi, bukan penetapan persetujuan kelompok atau penggantian tugas pengumpulan menjadi kode.

## Menjalankan

Dari root repository, gunakan Node.js 24 dan dependency yang sudah terpasang. Auth/Catalog memakai `.dev.vars` lokal yang sudah ada. Untuk checkout baru jalankan `npm ci` dan `npm run setup` dahulu; setup tidak menimpa konfigurasi yang sudah ada.

Terminal pertama:

```powershell
npm run dev:session09
```

Terminal kedua:

```powershell
npm run dev:frontend:gateway
```

Buka `http://127.0.0.1:5173/`. Login dan GraphQL frontend melalui gateway `http://127.0.0.1:3000`. Swagger/Apollo lokal ikut memakai gateway; health Auth menjadi `/auth/health`, sedangkan `/health` adalah liveness gateway.

Untuk Google, tambahkan **`http://127.0.0.1:3000/auth/callback`** di Authorized redirect URIs client yang sama, tanpa menghapus callback sesi 08. `dev:session09` mengatur callback ini pada proses Auth; issuer JWT tetap mengikuti konfigurasi sesi 08 agar kompatibel dengan Catalog. Ulangi login dari awal setelah berganti mode. Token CLI/test tidak membuktikan login Google asli.

Mode lama `npm run dev` dan `npm run dev:frontend` tetap tersedia untuk akses sesi 08. Hentikan proses lama sebelum mode sesi 09 agar port tidak bentrok.

## Contoh Request

PowerShell:

```powershell
Invoke-RestMethod http://127.0.0.1:3000/health
Invoke-RestMethod http://127.0.0.1:3000/auth/health
Invoke-RestMethod http://127.0.0.1:3000/catalog/health

$catalogRequest = @{ query = '{ products(first: 2) { nodes { id name price available shop { id name } } } }' } | ConvertTo-Json
Invoke-RestMethod http://127.0.0.1:3000/graphql -Method Post -ContentType 'application/json' -Body $catalogRequest
```

Query publik tidak memerlukan login. Seller tetap memakai `Authorization: Bearer <JWT aplikasi>`; partner memakai `X-API-Key`. Jangan memasukkan token asli ke file yang di-commit. Scope dan ownership tetap diperiksa Catalog. Daftar route/kebijakan ada di [gateway/README](../../gateway/README.md).

## Pemeriksaan

```powershell
npm run typecheck
npm test
npm run check:workers
npm run lint:docs
npm run verify:gateway
```

Tes gateway menghubungkan aplikasi Auth dan Catalog asli ke store memory terisolasi: query publik/introspection, JWKS, token invalid, buyer/seller/partner, lintas toko, spoofing header, proxy body/cookie/redirect, CORS, body limit, timeout, rate limit dan log tersanitasi. Uji tulis tidak memakai data Neon. Verifikasi runtime Wrangler diperlukan terpisah untuk service bindings dan transaksi Durable Object yang tidak dijalankan oleh test Node.

`verify:gateway` memerlukan `dev:session09` aktif. Delapan pemeriksaan read-only mencakup health gateway/Auth/Catalog, query publik, introspection, serta penolakan bearer invalid, route internal dan metode salah. Perintah tidak membaca file credential atau melakukan mutation. Hasil terbaru disimpan di `.local/gateway-smoke-last-run.json`; jika kuota lokal sedang habis, tunggu 10 detik lalu ulangi. Pemeriksaan ini tidak menggantikan login Google asli atau uji isolasi produksi.

CI menyiapkan key/credential development acak dengan `npm run setup`, menjalankan tiga Worker lokal dengan Catalog memory, menunggu port siap, lalu menjalankan `verify:gateway`. Tidak ada credential Google/Neon asli atau deployment cloud pada pemeriksaan ini. Status CI aktual tetap diperiksa pada commit yang dipublikasikan.

### Hasil Lokal 2026-10-30

- Verifikasi awal: typecheck, 48 tes backend (15 gateway), 11 tes browser frontend, lint Markdown, serta dry-run build Auth/Catalog/Gateway lulus. Verifikasi lanjutan setelah perbaikan correlation ID pada fetch JWKS: 50 tes backend (17 gateway) lulus, termasuk pembatasan/timeout saat body upstream belum selesai. Delapan pemeriksaan `verify:gateway` pada runtime lokal juga lulus.
- Pada runtime Wrangler lokal, service bindings Auth/Catalog terhubung; gateway membaca dua produk dari Catalog yang memakai Postgres/Neon. JWT demo lokal seller diverifikasi melalui JWKS dan dapat membaca `myProducts`; token rusak ditolak. Ini bukan pengujian login Google asli dan tidak melakukan mutation terhadap Neon.
- Tiga puluh request bersamaan pada counter Durable Object aktual menghasilkan 20 respons sukses dan 10 respons `429` dengan `Retry-After`; window berikutnya menerima request lagi.
- Browser memuat dua produk melalui gateway; Swagger menjalankan `/auth/health` melalui gateway, dan Apollo Sandbox berhasil introspection pada `/graphql` gateway. Tombol login menargetkan gateway dan redirect Auth memakai callback port 3000. Tes browser otomatis ini berhenti sebelum penyelesaian login Google asli.
- Setelah memperbaiki pendaftaran redirect URI port 3000, pengguna mengonfirmasi login Google melalui frontend lokal berhasil. Bukti tahap ini adalah konfirmasi manual pengguna, bukan pemeriksaan JWT atau sesi browser oleh skrip. Role seller, akses toko dan perubahan produk menggunakan JWT hasil login tersebut belum diverifikasi pada tahap ini; tes ownership otomatis memakai store memory tetap terpisah.
- Metadata tanpa token tersimpan lokal pada `.local/gateway-week09-verification.json` dan `.local/gateway-week09-browser-verification.json`. Hasil ini tidak membuktikan batas CPU/biaya, redundansi atau deployment cloud sesi 09.

### Hasil Online 2026-10-30

Gateway berhasil di-deploy dan website tetap pada alamat semula. Verifikasi browser online lulus untuk katalog, Swagger health Auth, dan introspection Apollo melalui gateway. Postman publik/layanan lulus 8 request dan 15 assertion. API Cloudflare mengonfirmasi ingress dan preview Auth/Catalog dinonaktifkan, tanpa custom domain langsung. Redirect login memakai callback gateway yang sudah didaftarkan; penyelesaian Google login online belum diuji manual. Metadata lokal ada di `.local/cloudflare-production/gateway-browser-verification.json` dan `gateway-ingress-verification.json`.

## Batas dan Tahap Berikutnya

**Pembaruan 31 Oktober 2026:** bagian hasil 30 Oktober di atas dipertahankan sebagai riwayat. Onboarding database, admin, aktivasi kembali, scope reservasi serta persiapan routing Order/Payment kini sudah dipublikasikan. Route yang dikenal tanpa binding asli memberi `503` setelah pemeriksaan izin; route internal tetap `404`. Tidak ada implementasi Order/Payment atau reservasi yang diklaim selesai. Status dan bukti terkini ada pada [serah-terima Auth/Gateway](auth-gateway-handoff.md). Pengguna sudah mengonfirmasi login/admin/seller online; tidak perlu mengulang pengujian manual yang sama untuk setiap pembaruan dokumentasi.

- Runtime Order, Payment, reservasi, validasi webhook Midtrans, queue dan load balancing tingkat aplikasi belum diimplementasikan. Routing proxy dan tes service simulasi untuk kontrak Order/Payment telah tersedia; validasi pembayaran tetap milik Payment.
- Gateway tidak mengambil alih validasi bisnis. Stok, harga, owner dan key partner tetap dimiliki Catalog.
- Health gateway hanya membuktikan prosesnya merespons. Health upstream juga bukan bukti login Google/database berhasil.
- Kuota 20 request per 10 detik perlu dievaluasi terhadap beban kelompok. Ada batas fixed window dan kuota NAT; target performa belum dinyatakan tercapai.
- Login Google, akses kedua seller, edit produk, persetujuan, suspend/reactivate dan batas halaman admin telah dikonfirmasi manual pengguna. Pada lingkungan baru, callback tetap harus didaftarkan persis; kode tidak mengubah konfigurasi provider.
- Gateway Auth/Catalog sudah dipublikasikan online; frontend/Swagger/Apollo memakai gateway dan URL langsung service lama ditutup. Website, signing key dan data Neon dipertahankan. Panduan dan batasnya ada di [deployment Cloudflare](deployment-cloudflare.md).
- Pendaftaran callback dan penyelesaian login Google pada gateway online telah dikonfirmasi pengguna. Gangguan platform dan rollback produksi belum diuji.
