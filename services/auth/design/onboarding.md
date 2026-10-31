# Usulan Kontrak dan Database Onboarding Auth

**Status:** Proposed; belum ada handler, migrasi yang dijalankan, atau deployment fitur ini.

Acuan: [ADR-0009](../../../docs/architecture/adr/0009-seller-onboarding-and-order-completion.md), FR-AUTH-06 sampai 09, FR-CAT-01, NFR-SEC-02/03/06/10, dan [rencana kolaborasi](../../../docs/project/collaboration-plan.md). Requirements dan architecture kelompok tidak diubah. Pilihan rinci tambahan di dokumen ini tetap usulan untuk review.

## Berkas dan Batas

- [OpenAPI onboarding](../openapi-onboarding.proposed.yaml): enam operasi baru melalui gateway, dengan schema, izin, pagination, status code dan envelope error.
- [DDL usulan](schema.proposed.sql): `auth_users` dan `auth_seller_applications`, hanya foreign key dalam Auth.
- [OpenAPI aktif](../openapi.yaml): kontrak login, callback, JWKS dan Client Credentials yang sudah tersedia; tetap dipakai generator Swagger online.

DDL berada di `design/`, bukan `migrations/`. `npm run db:migrate` saat ini hanya milik Catalog; jangan memakainya untuk DDL Auth. Fitur baru tidak dihubungkan ke runtime, gateway, frontend atau Postman online sampai implementasi dan verifikasi tersedia. Scope reservasi Client Credentials mengikuti kontrak Catalog dalam pekerjaan tersendiri; draft ini tidak mengubah scope aktif `read:catalog`.

## Batas Data dan Identitas

Auth memiliki pengguna, role/status dan pengajuan; Catalog memiliki toko, produk dan registry partner. Nama/deskripsi toko pada pengajuan adalah data permohonan, bukan record toko Catalog. Approval hanya mengubah role di Auth. Seller kemudian membuat toko melalui `createShop`; Catalog memeriksa JWT, scope dan constraint satu toko per owner. Tidak ada query atau foreign key lintas database.

`auth_users.id` adalah ID internal stabil untuk JWT `sub` dan referensi owner di Catalog. Google subject unik menjadi kunci login, sedangkan email/nama tampilan adalah profil terverifikasi dari provider, bukan pilihan role dari body. Tidak menyimpan password, access/refresh token Google atau JWT pengguna. Respons admin hanya memuat ID internal, akses dan data pengajuan; email/Google subject tidak diekspos. Log hanya metadata operasi dan correlation ID, bukan isi pengajuan atau reason.

Login pertama membuat buyer ACTIVE, kecuali bootstrap admin melalui `ADMIN_GOOGLE_SUBJECTS` yang dikelola server. Konflik login bersamaan ditangani unique Google subject dan upsert tanpa menimpa role/status yang sudah ada. Registry JSON tidak boleh menjadi fallback saat database gagal; kegagalan database menolak penerbitan token baru dengan error tersanitasi. Pengguna SUSPENDED tidak mendapat token login baru.

## Alur Pengguna tanpa Mengisi Data Toko Dua Kali

1. Pengguna login Google sebagai buyer dan mengirim nama/deskripsi calon toko melalui `POST /seller-applications`.
2. Halaman pengajuan membaca `GET /seller-applications/me` untuk pengajuan terbaru pengguna dari JWT `sub`. Endpoint tidak menerima identitas pemohon pilihan klien. Status PENDING ditampilkan sebagai menunggu; REJECTED menampilkan alasan dan pilihan mengajukan kembali. Jika belum ada pengajuan, respons `404` menampilkan form pengajuan baru.
3. Setelah admin menyetujui, pengguna login ulang agar JWT berikutnya memuat seller. Frontend membaca pengajuan APPROVED miliknya lalu menyalin `shopName` dan `shopDescription` sebagai isian awal form pembuatan toko; tidak menyimpan token atau data pengajuan pada URL/localStorage.
4. Frontend lebih dahulu memeriksa apakah pengguna sudah mempunyai toko melalui kontrak Catalog yang akan disepakati. Jika sudah ada, buka Toko Saya. Jika belum, tampilkan form terisi untuk dikonfirmasi. Respons Auth yang datang terlambat tidak menimpa perubahan yang sedang diketik pengguna.
5. Setelah pengguna menekan tombol Buat Toko, frontend memanggil `createShop` Catalog memakai JWT seller baru. Nama input GraphQL final dan field deskripsi perlu disepakati dengan owner Catalog; belum ada SDL `createShop` pada baseline saat ini. Jangan mengarang pemanggilan mutation yang belum diimplementasikan.
6. Catalog tetap menetapkan owner dari JWT dan menegakkan satu toko per owner di database. Klik ganda atau dua tab tidak boleh menghasilkan toko kedua; setelah konflik, frontend membaca toko yang sudah ada. Approval dan pengajuan Auth tidak dianggap record toko atau transaksi lintas database.

Persetujuan ini menaikkan izin menjadi seller, bukan mengunci nama/deskripsi toko selamanya. Isian awal dapat ditinjau/diedit sebelum dikirim sesuai validasi Catalog; jika kelompok ingin moderasi nama toko yang ketat, kebijakan itu perlu disepakati terpisah. Endpoint `/me` dan alur isian awal adalah rincian usulan untuk mendukung FR-AUTH-07 dan FR-CAT-01, belum endpoint aktif. Indeks riwayat pengguna pada DDL yang ada sudah mendukung pencarian pengajuan terbaru; tidak diperlukan tabel atau salinan data Catalog di Auth.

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
2. Approve/reject mengunci row aktor admin dan pemohon secara urut berdasarkan ID, lalu row aplikasi. Semua jalur tulis mengikuti urutan kunci yang sama. Pastikan aktor admin ACTIVE dan aplikasi masih PENDING; approve juga memastikan pemohon buyer ACTIVE.
3. Approve mengubah aplikasi menjadi APPROVED beserta reviewer/waktu dan role pemohon menjadi seller dalam satu transaksi. Gagal pada salah satu update harus rollback keduanya. Reject menyimpan keputusan/reason tanpa perubahan role. Status final tidak diedit ulang.
4. Suspend mengunci aktor/target dengan urutan yang sama dan memeriksa ulang izin. Pemeriksaan admin aktif terakhir harus diserialisasi dengan transaksi perubahan admin lain, misalnya memakai advisory transaction lock tetap dalam database Auth. Keputusan mekanisme ini perlu dituntaskan sebelum implementasi.
5. Transaksi keputusan/suspend yang bersaing tidak boleh mengaktifkan pengguna SUSPENDED atau menaikkan role dari input request. Status, waktu review dan metadata harus memenuhi constraint DDL. Error SQL unik yang dikenal dipetakan ke `409`; detail SQL lain tidak diberikan ke klien.

DDL mengamankan bentuk data, bukan otorisasi. Constraint tidak membuktikan reviewer admin, keputusan aplikasi atomik dengan role, atau satu admin selalu aktif; aturan lintas row tersebut wajib ditegakkan transaksi service dan diuji. Pemilik database/role Auth tidak diberi izin ke tabel Catalog/Order/Payment. Grant role runtime/migrasi dan TLS `verify-full` diverifikasi pada fase migrasi berikutnya, bukan dianggap sudah tersedia.

## Rencana Migrasi Identitas Lama

1. Inventarisasi ID internal yang sudah diterbitkan oleh Auth dan dipakai Catalog, tanpa memasukkan subject/email nyata ke repository.
2. Buat database/role Auth terpisah. Siapkan pemetaan Google subject terverifikasi ke ID internal lama; pertahankan ID seperti identitas sintetis `demo:seller-d` agar owner toko tidak terputus. Email saja tidak cukup menjadi bukti pemetaan baru.
3. Import role/status yang telah diverifikasi operator. Jalur import akun lama merupakan migrasi terkontrol, bukan endpoint agar pengguna mengklaim seller/admin. Akun baru mengikuti pengajuan dan review admin.
4. Uji login lama dan baru, serta ownership dua seller, pada staging. Siapkan backup dan rencana pemulihan yang mempertahankan ID; pemulihan tidak boleh menghidupkan registry lama yang mengabaikan penangguhan baru.
5. Setelah mapping dan isolasi akses terbukti, alihkan Auth ke database lalu hapus sumber role JSON dari mode production. Pertahankan issuer, audience dan signing key kecuali ada rencana rotasi tersendiri. Jangan mengubah owner Catalog secara massal atau membuka ingress langsung.

Belum ada pemetaan, import, SQL atau perubahan secret yang dijalankan dalam penyusunan draft ini.

## Skenario Penerimaan Implementasi Berikutnya

- FR-AUTH-06/09: dua login pertama serentak membentuk satu pengguna; input request tidak dapat memilih role; bootstrap admin hanya dari subject server; login berikutnya tidak menghapus SUSPENDED.
- FR-AUTH-07: dua submit bersamaan menghasilkan satu PENDING dan satu `409`; buyer lain tidak menjadi owner; input role/status/userId tambahan ditolak.
- FR-AUTH-07/NFR-SEC-03: `/seller-applications/me` hanya mengambil aplikasi milik JWT sub; query userId/status dari klien ditolak. Uji dua buyer, tanpa aplikasi (`404`), dan urutan terbaru dengan waktu sama. Respons tidak disimpan di cache bersama.
- FR-AUTH-08: buyer/seller yang memanggil admin mendapat `403` sebelum lookup objek; service token juga tidak memperoleh izin admin; admin ditangguhkan tidak dapat menggunakan endpoint admin.
- FR-AUTH-08: dua keputusan bersamaan menghasilkan satu perubahan final; kegagalan update role membuat keputusan rollback; approve terhadap pemohon SUSPENDED ditolak.
- FR-AUTH-08/FR-CAT-01: token lama buyer tetap buyer; login baru setelah approval menghasilkan seller; createShop dijalankan dan dibatasi satu toko oleh Catalog, bukan Auth.
- FR-CAT-01/FR-UI-03: form pembuatan toko terisi dari pengajuan APPROVED sendiri setelah reload/login ulang, pengguna mengonfirmasi tanpa mengetik ulang; data hasil fetch tidak menimpa form yang sudah diedit. Akun lain tidak mendapat isian toko tersebut; owner tidak berasal dari data form. Setelah toko terbentuk, membuka alur lagi tidak membuat toko kedua.
- NFR-SEC-03: suspend bersamaan dengan approval tidak menerbitkan akses pengguna SUSPENDED; replay/aksi status tidak sah `409`; dua admin tidak dapat bersamaan menangguhkan admin aktif terakhir.
- NFR-SEC-06/10: runtime role Auth tidak dapat membaca Catalog; respons/log tidak memuat email, subject provider, token, credential database atau body aplikasi.

Tes kontrak memeriksa bentuk OpenAPI dan batas akses yang didokumentasikan; tes tersebut bukan bukti transaksi PostgreSQL, login database atau endpoint sudah berfungsi. Uji database nyata dan integrasi lintas service dilakukan setelah implementasi.
