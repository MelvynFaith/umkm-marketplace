# Fondasi Implementasi Sesi 08

**Ruang lingkup:** Keamanan awal Auth dan Catalog, sesuai [ADR-0007](../architecture/adr/0007-stack-and-session-08-scope.md). Dokumen ini membedakan kode yang disediakan, integrasi eksternal yang perlu dikonfigurasi, dan pekerjaan proyek tahap berikutnya. Ini tidak mengganti laporan rancangan keamanan sesi 08 sepanjang 1-2 halaman.

## 1. Service Lokal

| Service | Alamat lokal | Lingkup awal |
|---|---|---|
| Auth | `http://127.0.0.1:3001` | Google login/callback, JWT RS256, public JWKS dan Client Credentials |
| Catalog | `http://127.0.0.1:3002` | GraphQL publik, update produk terproteksi dan API key partner |

Pada tahap ini pengembang mengakses kedua port lokal secara langsung. Gateway belum diimplementasikan. Rancangan deployment akhir memakai gateway publik dan service internal; konfigurasi Worker tidak berarti deployment sudah dilakukan.

## 2. Menjalankan dan Memeriksa

Gunakan Node.js 24 LTS atau minimal 22.18. Versi 22.16 yang lama belum memenuhi syarat engine dependency GraphQL. File `.nvmrc` mencatat versi utama tooling yang dipakai untuk verifikasi.

```powershell
npm ci
npm run setup
npm run dev
```

Setup membuat material key dan konfigurasi demo pada file lokal yang diabaikan Git, termasuk `.dev.vars` tiap Worker. Jangan menyalin credential dari prototipe atau memasukkannya ke file contoh yang di-commit. Gunakan contoh konfigurasi repo dan isi credential asli hanya secara lokal.

Pada terminal kedua:

```powershell
npm run demo
npm test
npm run typecheck
npm run check:workers
```

`check:workers` adalah pemeriksaan bundle/dry run, bukan deployment. Jalankan perintah di atas untuk mereproduksi verifikasi; hasil aktual tetap menjadi acuan jika kode atau dependensi berubah.

`npm run demo` khusus mode memory development dan sengaja menolak mode Postgres. Setelah konfigurasi dialihkan ke Neon, lakukan pemeriksaan API terhadap data demo secara terpisah.

Verifikasi lokal pada 2026-10-25 menggunakan Node 24.22.1: pemeriksaan TypeScript lulus, 22 test otomatis lulus, kedua bundle Worker berhasil dibangun, dan demo HTTP pada dua runtime Wrangler lokal berhasil. Hasil ini tidak mencakup login Google asli, koneksi Neon asli, atau pengukuran batas CPU paket Workers Free.

Verifikasi lanjutan pada 2026-10-26: migrasi melalui koneksi direct Neon berhasil membuat dua tabel Catalog dan data demo. Catalog pada Wrangler lokal dimulai ulang dengan `CATALOG_STORAGE=postgres`; query GraphQL tanpa Authorization berhasil membaca dua produk, relasi toko, dan atribut khusus kategori melalui koneksi runtime pooled. Isolasi role database belum diuji. Auth lokal telah menjalankan login Google asli melalui browser: redirect HTTP 302 memakai callback sesi 08 dan PKCE S256, lalu callback menghasilkan HTTP 200 setelah validasi OAuth dan penerbitan JWT aplikasi berhasil.

Pengujian `npm run verify:google -- buyer` dan `npm run verify:google -- seller` memakai JWT aplikasi dari respons login Google asli dan berhasil memeriksa signature, issuer, audience serta expiry. Buyer memiliki scope `read:catalog` dan seller memiliki `read:catalog write:catalog`. Catalog Neon menerima token untuk query produk; seller berhasil memperbarui harga produk miliknya ke nilai semula. Mutation anonim ditolak `UNAUTHENTICATED`, mutation buyer serta mutation seller terhadap toko lain ditolak `FORBIDDEN`, dan token rusak ditolak HTTP 401. Harga kedua produk tetap sama dan query publik tanpa login tetap berhasil.

Provisioning seller hanya sementara untuk uji integrasi. Registry Auth dikembalikan ke konfigurasi awal tanpa akun yang diprovisi, backup sementara dihapus, dan Auth dimulai ulang setelah uji. Pemulihan registry tidak langsung mencabut JWT yang sudah terbit; token tersebut mengikuti expiry maksimal 15 menit.

Pada Neon yang sama, update seller pada produk miliknya dan update stok dengan API key partner berhasil. Mutation anonim, mutation seller terhadap produk toko lain, serta API key partner terhadap toko lain ditolak. Uji tulis mengirim nilai awal agar data demo tidak berubah; koneksi direct terpisah memastikan nama, harga dan stok kedua produk tetap sesuai. Setelah Catalog dimulai ulang lagi, query publik tetap membaca kedua produk melalui Postgres. Nilai yang sengaja diubah dan dipertahankan melewati restart belum menjadi bagian pengujian ini.

Untuk memperoleh token seller lokal, jalankan `npm run dev:token -- seller`. Perintah ini menampilkan token sementara pada terminal untuk pengujian lokal; token tersebut tidak dimasukkan ke laporan, screenshot publik atau repository.

## 3. Kontrak Catalog yang Tersedia

- `products(filter, first: 20, after)` menghasilkan `ProductConnection` dengan `nodes` dan `pageInfo { hasNextPage, endCursor }`.
- `product(id)` dan `shop(id)` adalah query publik. Introspection tetap aktif agar SDL dapat diperiksa melalui tooling GraphQL.
- Interface `Product` memiliki tipe makanan dan pakaian. Data mencakup harga integer IDR serta `onHand`, `reserved` dan `available`.
- `updateProduct(input)` menerima ID dan field yang diperbarui seperti `name`, `price`, `onHand`, `expiryDate` atau `size`. Mutation memeriksa identitas seller, scope `write:catalog` dan owner toko dari penyimpanan.
- `PATCH /partner/products/:id/stock` menerima body `{"onHand": 10}`. Key partner tidak boleh mengubah harga atau owner, dan jumlah fisik tidak boleh berada di bawah `reserved`.

Data demo: `p-1` makanan pada `shop-d`, dimiliki `demo:seller-d`; `p-2` pakaian pada `shop-other`, dimiliki `demo:seller-other`. Data ini sintetis, bukan akun atau transaksi pelanggan. Field stok/reservasi belum berarti alur reserve/commit/release sudah diimplementasikan.

## 4. Integrasi Google dan Neon

Google memakai callback sesi 08 persis `http://127.0.0.1:3001/auth/callback`. Callback gateway pada kontrak sistem akhir adalah tahap berikutnya. Isi Client ID/Secret pada konfigurasi lokal Auth dan restart sebelum mencoba login. Pada konfigurasi lokal yang diperiksa 2026-10-26, pengguna menyelesaikan login Google di browser dan Auth merespons callback HTTP 200; sesuai alur endpoint, validasi OAuth/PKCE dan penerbitan JWT aplikasi telah berhasil. Registry `ACCOUNTS_JSON` memetakan Google subject ke `userId` dan role yang diprovisi operator; role tidak diambil dari query/body pengguna. Google subject baru yang belum diprovisi mendapat akses buyer sesuai perilaku Auth. JWT buyer dan seller hasil login Google telah diuji pada Catalog Neon, termasuk penolakan mutation buyer/lintas toko dan keberhasilan update produk seller dengan harga semula. Pemetaan seller sementara telah dipulihkan setelah uji. Test provider simulasi tetap menjadi pemeriksaan protokol yang terpisah dari login asli ini.

Catalog menyediakan adapter/migrasi untuk Neon. Isi koneksi pooled pada CATALOG_DATABASE_URL dan koneksi direct pada CATALOG_DIRECT_DATABASE_URL dengan sslmode=verify-full, jalankan `npm run db:migrate`, lalu gunakan penyimpanan Postgres sesuai konfigurasi service dan restart Catalog. Migrasi adalah skema awal Catalog dan tidak menciptakan tabel Order/Payment yang belum diimplementasikan. Pada 2026-10-26, migrasi, query publik dan pemeriksaan izin tulis seller/partner melalui Neon asli berhasil. Pengujian isolasi izin role masih terpisah karena koneksi awal memakai role owner. Mode memory hanya untuk lokal/test dan kehilangan perubahan saat proses diulang.

## 5. Pemetaan Status ke Requirement

| Requirement | Cakupan sesi 08 | Batas yang masih ada |
|---|---|---|
| FR-AUTH-01/02/04, NFR-SEC-02/08 | Login Google asli, JWT buyer/seller dan izin aksesnya pada Catalog Neon terverifikasi lokal | Belum refresh token, logout/revocation atau deployment cloud |
| FR-AUTH-03 | Role buyer/seller/admin pada identitas token dari konfigurasi server; provisioning seller sementara melalui login Google teruji dan dipulihkan | Belum UI atau CRUD akun admin |
| FR-AUTH-05 | Fondasi Client Credentials dengan scope baca Catalog yang diizinkan | Belum token operasional reservasi karena operasinya belum dibuat |
| AR-01, FR-CAT-03/04/05, NFR-SEC-07 | Interface Product, makanan/pakaian, query publik, filter/paginasi dan introspection disediakan | Batas query diuji pada schema awal; perlu ditinjau saat schema bertambah |
| FR-CAT-02, NFR-SEC-03 | Update produk memeriksa scope dan owner toko; penolakan anonim/lintas toko juga terverifikasi melalui Neon asli | Requirement CRUD penuh belum selesai; create/delete dan pengelolaan toko tahap berikutnya |
| FR-PTR-01/02, NFR-SEC-04 | Key partner hash, scope, toko dan expiry; update onHand dan penolakan lintas toko terverifikasi melalui Neon asli | Belum registry multi-partner dengan endpoint administrasi |
| NFR-SEC-06 | Adapter, migrasi dan query publik melalui Neon asli terverifikasi lokal pada 2026-10-26 | Isolasi akses database per role belum diuji |
| C-02, NFR-SEC-01, NFR-PERF-01 | Rancangan gateway sudah terdokumentasi | Implementasi gateway dan proteksi ingress terpadu menunggu sesi 09 |
| AR-02, FR-CAT-06, FR-ORD-*, FR-PAY-*, NFR-REL-05 | Rancangan dan proposal event/keandalan tetap disimpan | Tidak diimplementasikan pada sesi 08 |

## 6. Tahap Berikutnya

Selesaikan pemeriksaan fondasi sesi 08 terlebih dahulu. Sesi 09 melanjutkan gateway dan pembatasan trafik. Reservasi stok, Order/Payment, outbox/inbox, consumer queue, frontend serta deployment publik terpadu dikerjakan pada tahapnya. Akun/data uji, kontrak dan dokumentasi lengkap ditargetkan siap pada code freeze sesi 12; pengujian independen E terhadap sistem D tetap mengikuti jadwal mata kuliah.

## Verifikasi Backend Terbaru

Pada 2026-10-26, 28 test backend lulus, termasuk delivery token mode popup, pembatasan enrollment Gmail terverifikasi, dan query `myProducts` yang memfilter pemilik toko sebelum pagination. Typecheck dan build dry-run kedua Worker lulus. Enrollment seller lokal telah dikonfigurasi eksplisit oleh operator setelah pengujian sementara sebelumnya; nilai akun nyata tidak disertakan di repository. Komponen browser merupakan commit terpisah dari fondasi backend ini.
