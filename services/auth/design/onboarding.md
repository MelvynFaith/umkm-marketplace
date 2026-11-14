# Usulan Kontrak dan Database Onboarding Auth

**Status:** Kode backend/frontend tersedia lokal dan online dalam mode PostgreSQL; ADR-0009 diterima kelompok pada 14 November 2026. Migrasi versi 001 sudah diterapkan pada database Neon Auth terpisah. Akun admin sudah diimpor dan koneksi runtime berizin terbatas sudah diverifikasi. Dua seller lama sudah diverifikasi lewat Google dan diimpor dengan ID pemilik toko tetap. Mode database dan fitur admin telah di-deploy pada 31 Oktober 2026. Status terbaru serta batas integrasi ada pada [serah-terima Auth/Gateway](../../../docs/project/auth-gateway-handoff.md).

Acuan: [ADR-0009](../../../docs/architecture/adr/0009-seller-onboarding-and-order-completion.md), FR-AUTH-06 sampai 09, FR-CAT-01, NFR-SEC-02/03/06/10, dan [rencana kolaborasi](../../../docs/project/collaboration-plan.md). Requirements dan architecture kelompok tidak diubah. Pilihan rinci tambahan di dokumen ini tetap usulan untuk review.

## Berkas dan Batas

- [OpenAPI onboarding](../openapi-onboarding.proposed.yaml): enam operasi baru melalui gateway, dengan schema, izin, pagination, status code dan envelope error.
- [DDL usulan](schema.proposed.sql): `auth_users` dan `auth_seller_applications`, hanya foreign key dalam Auth.
- [OpenAPI implementasi](../openapi.yaml): login, callback, JWKS, Client Credentials serta operasi onboarding dan aktivasi kembali; memerlukan mode PostgreSQL untuk onboarding. Swagger online telah diperbarui.
- [Migrasi versi 001](../migrations/001_users_and_seller_applications.sql): DDL yang dijalankan hanya melalui perintah migrasi Auth dengan `--apply`.

DDL usulan di `design/` dipertahankan sebagai artefak review. Implementasi memakai migrasi versi 001, store PostgreSQL, handler Auth, route gateway dan halaman frontend. `npm run db:migrate` tetap hanya milik Catalog; gunakan `db:auth:migrate` untuk Auth. Deployment production telah diperbarui; koleksi readiness Auth/Gateway tersedia sebagai tambahan koleksi sesi 08. Dukungan scope reservasi Client Credentials untuk `order-service` sudah ditambahkan sesuai kontrak PR #10; default tetap `read:catalog` dan grant tetap diperiksa terhadap registry server. Konfigurasi production kini memakai database Auth; signing key dan secret client lama tetap dipertahankan.

## Menyiapkan Mode Database

1. Sediakan database Auth dan role migrasi/runtime yang diisolasi dari Catalog. Jangan menyalin URL Catalog sebagai koneksi Auth. Pilih nama, misalnya `umkm_auth`.
2. Pada `services/auth/.dev.vars` privat, isi `AUTH_DATABASE_NAME`, `AUTH_DIRECT_DATABASE_URL` (tanpa pooler, TLS `verify-full`) serta `AUTH_DATABASE_URL` untuk runtime. File contoh hanya berisi placeholder. `ADMIN_GOOGLE_SUBJECTS` adalah JSON array subject provider yang diverifikasi operator, bukan alamat email atau input pengguna.
3. Jalankan `npm run db:auth:migrate` untuk dry-run tanpa kontak database. Setelah database tujuan dan backup diverifikasi, jalankan `npm run db:auth:migrate -- --apply`. Runner memeriksa nama database, mencatat checksum migrasi dan membungkus DDL dalam transaksi; tidak membuat project/database/role Neon secara otomatis.
4. Sebelum mengalihkan login lama, siapkan file privat `.local/auth-users-import.json` berisi array `{id,googleSub,email,displayName,role,status}` dari pemetaan subject terverifikasi. Pertahankan ID seller lama. Jalankan `npm run db:auth:import -- .local/auth-users-import.json` untuk validasi tanpa koneksi; `--apply` mengimpor dalam transaksi. Mapping konflik tidak ditimpa; import ulang tidak mengembalikan role/status lama yang sudah berubah. File/identitas nyata tidak boleh masuk Git atau chat.
5. Setelah migrasi dan import terverifikasi, tetapkan `AUTH_STORAGE="postgres"`, lalu restart Auth dan gateway (`npm run dev:session09`). Jalankan frontend (`npm run dev:frontend:gateway`). Mode default registry tetap tersedia untuk baseline lama, tetapi endpoint onboarding mendapat `503` bila mode database belum diaktifkan; database gagal tidak menyebabkan fallback registry.
6. Di frontend, buyer/seller membuka `#/pengajuan-seller`; admin membuka `#/admin`. Login ulang dibutuhkan setelah approval agar token berikutnya memuat seller. Halaman admin memeriksa status/role database di server, bukan sekadar klaim yang dipakai UI.

Jangan menjalankan perintah `--apply` di production sebelum pemetaan seller lama, backup, isolasi role dan rencana pemulihan diverifikasi. Migrasi versi 001 dan import admin sudah dijalankan pada database Auth. Runtime role dibuat melalui SQL tanpa keanggotaan neon_superuser; koneksi PostgreSQL langsung dan driver runtime sudah diuji. Audit akses runtime terhadap tabel aplikasi Catalog menghasilkan nol tabel yang dapat diakses. Mode PostgreSQL sudah diaktifkan di konfigurasi lokal setelah dua seller lama diimpor. Uji gateway dengan token integrasi membuktikan akses admin ke daftar pengajuan, penolakan anonymous/seller ke endpoint admin, dan akses kedua seller ke produk tokonya; ini belum menggantikan uji login Google melalui frontend setelah peralihan mode.

## Batas Data dan Identitas

Auth memiliki pengguna, role/status dan pengajuan; Catalog memiliki toko, produk dan registry partner. Nama/deskripsi toko pada pengajuan adalah data permohonan, bukan record toko Catalog. Approval hanya mengubah role di Auth. Seller kemudian membuat toko melalui `createShop`; Catalog memeriksa JWT, scope dan constraint satu toko per owner. Tidak ada query atau foreign key lintas database.

`auth_users.id` adalah ID internal stabil untuk JWT `sub` dan referensi owner di Catalog. Google subject unik menjadi kunci login, sedangkan email/nama tampilan adalah profil terverifikasi dari provider, bukan pilihan role dari body. Tidak menyimpan password, access/refresh token Google atau JWT pengguna. Respons admin hanya memuat ID internal, akses dan data pengajuan; email/Google subject tidak diekspos. Log hanya metadata operasi dan correlation ID, bukan isi pengajuan atau reason.

Login pertama membuat buyer ACTIVE, kecuali bootstrap admin melalui `ADMIN_GOOGLE_SUBJECTS` yang dikelola server. Konflik login bersamaan ditangani unique Google subject dan upsert tanpa menimpa role/status yang sudah ada. Registry JSON tidak boleh menjadi fallback saat database gagal; kegagalan database menolak penerbitan token baru dengan error tersanitasi. Pengguna SUSPENDED tidak mendapat token login baru.

## Target Integrasi Pembuatan Toko tanpa Mengisi Data Dua Kali

1. Pengguna login Google sebagai buyer dan mengirim nama/deskripsi calon toko melalui `POST /seller-applications`.
2. Halaman pengajuan membaca `GET /seller-applications/me` untuk pengajuan terbaru pengguna dari JWT `sub`. Endpoint tidak menerima identitas pemohon pilihan klien. Status PENDING ditampilkan sebagai menunggu; REJECTED menampilkan alasan dan pilihan mengajukan kembali. Jika belum ada pengajuan, respons `404` menampilkan form pengajuan baru.
3. Setelah admin menyetujui, pengguna login ulang agar JWT berikutnya memuat seller. Frontend membaca pengajuan APPROVED miliknya lalu menyalin `shopName` dan `shopDescription` sebagai isian awal form pembuatan toko; tidak menyimpan token atau data pengajuan pada URL/localStorage.
4. Frontend lebih dahulu memeriksa apakah pengguna sudah mempunyai toko melalui kontrak Catalog yang akan disepakati. Jika sudah ada, buka Toko Saya. Jika belum, tampilkan form terisi untuk dikonfirmasi. Respons Auth yang datang terlambat tidak menimpa perubahan yang sedang diketik pengguna.
5. Setelah pengguna menekan tombol Buat Toko, frontend memanggil `createShop` Catalog memakai JWT seller baru. Nama input GraphQL final dan field deskripsi perlu disepakati dengan owner Catalog; belum ada SDL `createShop` pada baseline saat ini. Jangan mengarang pemanggilan mutation yang belum diimplementasikan.
6. Catalog tetap menetapkan owner dari JWT dan menegakkan satu toko per owner di database. Klik ganda atau dua tab tidak boleh menghasilkan toko kedua; setelah konflik, frontend membaca toko yang sudah ada. Approval dan pengajuan Auth tidak dianggap record toko atau transaksi lintas database.

Persetujuan ini menaikkan izin menjadi seller, bukan mengunci nama/deskripsi toko selamanya. Isian awal dapat ditinjau/diedit sebelum dikirim sesuai validasi Catalog; jika kelompok ingin moderasi nama toko yang ketat, kebijakan itu perlu disepakati terpisah. Endpoint `/me` tersedia pada kode lokal; tampilan data pengajuan sudah ada, tetapi form `createShop` masih menunggu implementasi Catalog. Indeks riwayat pengguna mendukung pencarian pengajuan terbaru tanpa tabel atau salinan data Catalog di Auth.

## Aturan yang Diusulkan untuk Review

| Bagian | Usulan |
|---|---|
| Submit | Hanya buyer ACTIVE dengan `read:catalog`; userId dari JWT; trim input, tolak field tambahan dan whitespace-only |
| Pengajuan ulang | Buyer aktif boleh mengajukan ulang setelah REJECTED; buat record baru. Tidak ada masa tunggu pada usulan awal; SUSPENDED tidak dapat mengajukan |
| Satu PENDING | Unique index parsial per pengguna; konflik request bersamaan menjadi `409`, bukan dua pengajuan |
| Admin | Role admin dan `manage:accounts`; Auth memeriksa pengguna admin masih ACTIVE pada database sebelum membaca atau mengubah data |
| Keputusan | Hanya PENDING dapat APPROVED/REJECTED; replay keputusan `409`. APPROVED mengubah role buyer menjadi seller dalam transaksi yang sama |
| Reject | Reason operasional 1-500 karakter setelah trim; tidak menyertakan data sensitif. Tidak menaikkan role |
| Suspend | ACTIVE ke SUSPENDED; replay `409`. Usulan menolak diri sendiri dan admin aktif terakhir agar pengelola tidak kehilangan akses |
| Pagination | Filter status default PENDING; limit default 20, maksimum 50. Keyset `(created_at, id)` menurun; cursor opaque mengikat filter, cursor salah `400` |
| Validasi string | Panjang didefinisikan sebagai Unicode code point agar sesuai `char_length` PostgreSQL; validasi runtime harus mengikuti definisi ini |
| Token lama | Perubahan role/status berlaku pada token berikutnya; service lain dapat menerima JWT lama sampai expiry maksimal 15 menit, sesuai ADR-0009 |

Pemeriksaan status admin pada request Auth tidak mengklaim pencabutan JWT langsung di seluruh service. Untuk pengguna yang sudah ada di database, daftar bootstrap admin tidak menaikkan ulang role secara otomatis pada setiap login. Prosedur pemulihan admin perlu dikelola operator tanpa endpoint publik pengubahan role bebas.

## Transaksi dan Konkruensi

1. Submit mengunci row pemohon, memastikan role buyer/status ACTIVE, lalu memasukkan aplikasi PENDING. Unique index menjadi pengaman terakhir terhadap duplikasi.
2. Approve/reject memeriksa aktor admin dan aplikasi di bawah lock transaksi bersama pada langkah 4. Pastikan aktor admin ACTIVE dan aplikasi masih PENDING; approve juga memastikan pemohon buyer ACTIVE. Lock bersama mencegah transaksi Auth lain mengubah status selama pemeriksaan dan keputusan.
3. Approve mengubah aplikasi menjadi APPROVED beserta reviewer/waktu dan role pemohon menjadi seller dalam satu transaksi. Gagal pada salah satu update harus rollback keduanya. Reject menyimpan keputusan/reason tanpa perubahan role. Status final tidak diedit ulang.
4. Implementasi saat ini memakai satu row `auth_onboarding_lock` dengan `SELECT FOR UPDATE` di awal setiap transaksi Auth, termasuk login dan pembacaan admin. Ini menyerialisasi pemeriksaan aktor, approval/reject dan suspend lintas Worker, sehingga transaksi penangguhan admin tidak bisa saling melewati pemeriksaan. Transaksi tidak memuat panggilan Google atau Catalog. Cara ini sengaja sederhana untuk beban awal; throughput perlu diukur sebelum menggantinya dengan lock yang lebih rinci.
5. Transaksi keputusan/suspend yang bersaing tidak boleh mengaktifkan pengguna SUSPENDED atau menaikkan role dari input request. Status, waktu review dan metadata harus memenuhi constraint DDL. Error SQL unik yang dikenal dipetakan ke `409`; detail SQL lain tidak diberikan ke klien.

DDL mengamankan bentuk data, bukan otorisasi. Constraint tidak membuktikan reviewer admin, keputusan aplikasi atomik dengan role, atau satu admin selalu aktif; aturan lintas row tersebut wajib ditegakkan transaksi service dan diuji. Pemilik database/role Auth tidak diberi izin ke tabel Catalog/Order/Payment. Grant role runtime/migrasi dan TLS `verify-full` diverifikasi pada fase migrasi berikutnya, bukan dianggap sudah tersedia.

## Rencana Migrasi Identitas Lama

1. Inventarisasi ID internal yang sudah diterbitkan oleh Auth dan dipakai Catalog, tanpa memasukkan subject/email nyata ke repository.
2. Buat database/role Auth terpisah. Siapkan pemetaan Google subject terverifikasi ke ID internal lama; pertahankan ID seperti identitas sintetis `demo:seller-d` agar owner toko tidak terputus. Email saja tidak cukup menjadi bukti pemetaan baru.
3. Import role/status yang telah diverifikasi operator. Jalur import akun lama merupakan migrasi terkontrol, bukan endpoint agar pengguna mengklaim seller/admin. Akun baru mengikuti pengajuan dan review admin.
4. Uji login lama dan baru, serta ownership dua seller, pada staging. Siapkan backup dan rencana pemulihan yang mempertahankan ID; pemulihan tidak boleh menghidupkan registry lama yang mengabaikan penangguhan baru.
5. Setelah mapping dan isolasi akses terbukti, alihkan Auth ke database lalu hapus sumber role JSON dari mode production. Pertahankan issuer, audience dan signing key kecuali ada rencana rotasi tersendiri. Jangan mengubah owner Catalog secara massal atau membuka ingress langsung.

SQL migrasi dan import admin sudah diverifikasi di Neon. Kredensial runtime dan mode PostgreSQL sudah dipasang pada konfigurasi lokal dan deployment. Credential migrasi tidak dipasang pada Worker. Tes transaksi bersaing dan rollback memakai PostgreSQL WASM PGlite di memori; tes tersebut belum membuktikan performa atau perilaku beban lintas instance Neon.

## Verifikasi Kode Lokal

`npm test` memeriksa SQL migrasi, login pengguna bersamaan, preservasi ID lama, approval/rejection yang bersaing, rollback kegagalan parsial, suspend saat approval, pembatasan admin aktif, cursor dengan presisi mikrodetik, scope/ownership serta kegagalan penyimpanan. OIDC simulasi memakai library asli dan database untuk membuktikan login berikutnya menerbitkan role baru; bukan Google login manual ke Neon.

`npm run test:frontend` menjalankan halaman pengajuan/admin dengan handler Auth dan database SQL terisolasi, plus regresi frontend lama. Persetujuan admin mengubah role dan form menampilkan kembali data pengajuan setelah login ulang. UI belum memanggil `createShop`, karena SDL/handler Catalog itu belum tersedia; nama/deskripsi tersimpan untuk integrasi berikutnya. Suspend tidak mencabut JWT lama di service lain sebelum expiry.

Pemeriksaan secret/konfigurasi production, migrasi nyata, isolasi role, beban lintas instance dan rollback deployment tetap perlu dilakukan sebelum publikasi fitur.

## Skenario Penerimaan dan Integrasi Lanjutan

- FR-AUTH-06/09: dua login pertama serentak membentuk satu pengguna; input request tidak dapat memilih role; bootstrap admin hanya dari subject server; login berikutnya tidak menghapus SUSPENDED.
- FR-AUTH-07: dua submit bersamaan menghasilkan satu PENDING dan satu `409`; buyer lain tidak menjadi owner; input role/status/userId tambahan ditolak.
- FR-AUTH-07/NFR-SEC-03: `/seller-applications/me` hanya mengambil aplikasi milik JWT sub; query userId/status dari klien ditolak. Uji dua buyer, tanpa aplikasi (`404`), dan urutan terbaru dengan waktu sama. Respons tidak disimpan di cache bersama.
- FR-AUTH-08: buyer/seller yang memanggil admin mendapat `403` sebelum lookup objek; service token juga tidak memperoleh izin admin; admin ditangguhkan tidak dapat menggunakan endpoint admin.
- FR-AUTH-08: dua keputusan bersamaan menghasilkan satu perubahan final; kegagalan update role membuat keputusan rollback; approve terhadap pemohon SUSPENDED ditolak.
- FR-AUTH-08/FR-CAT-01: token lama buyer tetap buyer; login baru setelah approval menghasilkan seller; createShop dijalankan dan dibatasi satu toko oleh Catalog, bukan Auth.
- FR-CAT-01/FR-UI-03: form pembuatan toko terisi dari pengajuan APPROVED sendiri setelah reload/login ulang, pengguna mengonfirmasi tanpa mengetik ulang; data hasil fetch tidak menimpa form yang sudah diedit. Akun lain tidak mendapat isian toko tersebut; owner tidak berasal dari data form. Setelah toko terbentuk, membuka alur lagi tidak membuat toko kedua.
- NFR-SEC-03: suspend bersamaan dengan approval tidak menerbitkan akses pengguna SUSPENDED; replay/aksi status tidak sah `409`; dua admin tidak dapat bersamaan menangguhkan admin aktif terakhir.
- NFR-SEC-06/10: runtime role Auth tidak dapat membaca Catalog; respons/log tidak memuat email, subject provider, token, credential database atau body aplikasi.

Tes kontrak memeriksa bentuk OpenAPI dan batas akses yang didokumentasikan. Tes runtime lokal memakai SQL PostgreSQL di memori sebagaimana dijelaskan di atas. Skenario createShop masih menunggu implementasi Catalog. Role runtime Neon serta login/admin database online telah diverifikasi; benchmark dan integrasi sistem lengkap masih menunggu tahap berikutnya.
