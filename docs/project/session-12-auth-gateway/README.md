# Serah-terima sesi 12: Auth + Gateway

**Diperbarui:** 15 November 2026, baseline repo `78c8c45` (#75). Bagian Bambang untuk persiapan akses sistem Kelompok D oleh Kelompok E. Ini panduan akses dan verifikasi komponen pembangun; test plan independen tetap disusun Kelompok E.

Ringkasan status sistem dan pekerjaan lintas service tersedia pada [checklist kesiapan sesi 12](../session-12-readiness.md). Tanggal bukti di bawah menunjukkan kapan pemeriksaan dilakukan; pembaruan panduan ini tidak menjalankan ulang transaksi, membuat akun atau mengubah deployment.

## Status kesiapan

| Bagian | Status dan bukti |
|---|---|
| Auth, Gateway, frontend | Sudah online; [bukti rilis Auth](../auth-reactivation-release.md), [perbaikan tombol cooldown PR #49](https://github.com/MelvynFaith/umkm-marketplace/pull/49) |
| Readiness Auth/Gateway | Pemeriksaan 8 November: 12 request/14 assertion lulus. Setelah pergantian nama Worker, health, JWKS, GraphQL, CORS, token layanan dan redirect login diperiksa kembali |
| Binding terakhir diperiksa | Pemeriksaan Cloudflare 14 November: AUTH, CATALOG, ORDER, ORDER_HEALTH; PAYMENT belum dipasang. Worker Auth/Catalog bernama `umkm-auth` dan `umkm-catalog` |
| Order bisnis | Worker lengkap, Queue dan Cron aktif. Pada 14 November, koleksi Order online memakai akun Google asli lulus 22 request/51 assertion; race stok terakhir tiga putaran dan expiry online juga berhasil. Ini bukti pengembang, bukan hasil independen Kelompok E. Rincian pada [panduan Order](../session-12-order/README.md) |
| Payment | Xendit Test Mode dipilih pada 15 November. Operator melaporkan autentikasi HTTP 200 dan invoice uji Rp10.000 berstatus PENDING; belum membuktikan pembayaran/callback/commit stok. Kode Xendit terbaru dari Benaya belum dipush saat konfirmasi; kode di main masih memakai Midtrans. Deployment Payment dan binding PAYMENT belum dinyatakan siap |
| Dokumentasi API | Swagger gabungan Auth/Order/Payment dan contoh Auth sudah online sejak PR #69; Apollo Sandbox melayani GraphQL Catalog. Kontrak Payment bukan bukti runtime sudah aktif |
| Queue | Keempat queue order-events, order-events-dlq, payment-events dan payment-events-dlq ditemukan pada pemeriksaan 14 November; order-events saat itu belum memiliki consumer |
| Akses awal Kelompok E | Akun Google baru yang tidak diprovisi sebagai admin otomatis menjadi buyer saat login pertama. Akses seller/admin dan toko khusus uji masih perlu disepakati |
| Serah-terima seluruh marketplace | Belum dinyatakan selesai; bergantung pada pemilik service dan penyerahan akun uji |

## Mulai dari sini

| Keperluan | Alamat |
|---|---|
| Website | <https://umkm-frontend.bambangh31-umkm-d.workers.dev/> |
| Login website | <https://umkm-frontend.bambangh31-umkm-d.workers.dev/#/masuk> |
| API Gateway | <https://umkm-gateway.bambangh31-umkm-d.workers.dev> |
| Swagger REST Auth, Order dan Payment | <https://umkm-frontend.bambangh31-umkm-d.workers.dev/api-docs/swagger/> |
| OpenAPI sumber | [Auth](../../../services/auth/openapi.yaml), [Order](../../../services/order/openapi.yaml), [Payment](../../../services/payment/openapi.yaml); kontrak Payment saat ini masih mengikuti kode Midtrans |
| Apollo Sandbox Catalog | <https://umkm-frontend.bambangh31-umkm-d.workers.dev/api-docs/apollo/> |
| Koleksi awal baca-saja | [auth-gateway-handoff.postman_collection.json](../../../postman/auth-gateway-handoff.postman_collection.json) |
| Environment kosong | [auth-gateway-testing.example.postman_environment.json](../../../postman/auth-gateway-testing.example.postman_environment.json) |

### Langsung mencoba sebagai buyer

1. Buka link website atau login di atas dan pilih **Lanjutkan dengan Google** memakai akun Google milik penguji sendiri.
2. Akun Google baru yang tidak terdaftar sebagai admin mendapat role **buyer** secara otomatis. Operator dapat mengidentifikasi akun setelah login pertama; penguji dapat mulai dari link website sebelum menyerahkan email kepada operator. Akun yang sudah ada mempertahankan perannya.
3. Untuk checkout, gunakan hanya toko/produk khusus uji yang pemiliknya sudah menyetujui. Jika fixture belum siap, berhenti setelah memeriksa profil/role dan koordinasikan dengan operator serta pemilik Catalog. Setelah siap, catat stok awal, pilih jumlah 1 dan klik **Beli sekarang**.
4. Buka **Pesanan Saya**, pastikan status **Menunggu pembayaran**, lalu buka detail dan batalkan pesanan.
5. Periksa status **Dibatalkan** dan stok produk kembali ke jumlah awal. Catat waktu, ID pesanan dan screenshot yang menyamarkan identitas pribadi.

Pengujian pembayaran Xendit Test Mode menunggu kode integrasi terbaru, deployment Payment dan binding Gateway. Invoice uji berstatus PENDING tidak berarti order sudah dibayar. Ikuti [status integrasi Payment](../payment-gateway-integration.md); jangan memakai key Midtrans atau mengganti nama provider saja.

### Menyiapkan akun seller dan fixture

1. Penguji memakai akun Google sendiri, login ke website dan memastikan profil awalnya buyer.
2. Buka menu **Pengajuan Seller**, isi nama/deskripsi toko, lalu kirim pengajuan.
3. Bambang atau admin yang ditunjuk memeriksa pemohon dan menyetujui pengajuan lewat menu **Administrasi**. Persetujuan memberi role seller; belum membuat record toko di Catalog.
4. Penguji keluar lalu login Google lagi agar token baru membawa role seller.
5. Seller membuat toko sendiri melalui halaman seller; Catalog membatasi satu toko per seller. Pastikan toko terbaca kembali, misalnya melalui query `myShop`.
6. Bersama pemilik Catalog, siapkan produk khusus uji, catat shop/product ID, stok awal dan langkah reset. Ikuti [fixture dan enam usulan edge case Catalog](../session-12-order/README.md#fixture-catalog-khusus-kelompok-e).
7. Verifikasi akses memakai akun seller tersebut sebelum menandai fixture siap. Toko Uji Order milik pengembang bukan otomatis toko seller Kelompok E.

Akses admin penguji hanya disiapkan bila skenarionya disepakati; jangan membagikan akun admin operator.

### Menguji API dengan Postman

1. Import koleksi baca-saja dan environment di atas ke Postman; pilih environment tersebut.
2. Jalankan folder **00 Public**. Tidak memerlukan akun atau credential. Pemeriksaan 8 November: delapan request/sembilan assertion lulus tanpa credential; Order health diharapkan 200. Folder profil ber-token belum dijalankan sebagai akun Kelompok E.
3. Login Google dari website untuk penggunaan UI; buyer baru dibuat saat login pertama. Untuk token API, buka `/auth/login` melalui Gateway tanpa `ui=1`, selesaikan login Google; callback mode API menampilkan JSON `access_token`. Isi token hanya pada nilai lokal `user_token`, serta set `expected_role` sesuai role akun, lalu jalankan **01 Own profile**.
4. Jangan menaruh token ke URL. Jangan membagikan screenshot JSON callback atau ekspor environment yang terisi. Token aplikasi berlaku maksimal 15 menit; login ulang bila kedaluwarsa. Role baru berlaku pada token yang terbit sesudah login ulang.
5. Ikuti [panduan verifikasi](verification.md) untuk perubahan status memakai akun uji khusus. Koleksi awal di atas tidak mengubah akun, stok, order, atau pembayaran.

Akses penguji melalui URL publik tidak membutuhkan clone, database URL, private JWK, Google Client Secret atau Cloudflare token. Konfigurasi lokal pengembang dijelaskan pada [README Auth](../../../services/auth/README.md), [README Gateway](../../../gateway/README.md) dan [deployment](../deployment-cloudflare.md); bukan credential yang perlu dibagikan kepada penguji.

## Akun dan data uji

Gunakan [accounts.private.example.json](accounts.private.example.json) sebagai format. Salin ke `.local/session12-accounts.private.json` dan isi melalui saluran privat yang disepakati. Jangan menimpa template dengan data nyata di Git. Akun Google penguji harus mereka kuasai sendiri; jangan membagikan password Google atau akun admin operator.

| Slot | Role/scope | Kondisi awal dan kebutuhan |
|---|---|---|
| Buyer A dan Buyer B | buyer; read:catalog | Dua akun Google berbeda, ACTIVE; Buyer A untuk checkout, Buyer B untuk uji penolakan akses order pengguna lain |
| Seller aktif | seller; read:catalog write:catalog | ACTIVE; catat shop ID dan product ID uji miliknya. Ownership diprovisi lewat alur seller/Catalog, tidak berasal dari nama variabel Postman |
| Seller ditangguhkan (bila diperlukan) | seller; read:catalog write:catalog setelah aktif | Akun khusus uji perubahan status; SUSPENDED, tanpa PENDING dan tanpa keputusan dalam 24 jam terakhir untuk skenario permohonan baru |
| Admin penguji (bila disepakati) | admin; read:catalog manage:accounts | ACTIVE, akses terbatas ke lingkungan/data uji yang disepakati. Operator menyiapkan melalui provisioning server; bukan role dari query login |

Pembagian tanggung jawab: Kelompok E menyediakan akun Google milik mereka sendiri dan mengonfirmasi login; Auth membuat akun aplikasi buyer saat login pertama. Bambang/admin memverifikasi akses dan menyetujui pengajuan seller. Seller penguji membuat toko/produk melalui Catalog bersama arahan pemilik Catalog. Kelompok E tetap menyusun test plan dan menjalankan pengujian independen.

Buyer dapat mengajukan seller lewat website; admin meninjau, lalu pengguna login ulang. Jangan menangguhkan diri sendiri atau admin aktif terakhir. Persetujuan akses admin dan penyerahan daftar akun masih perlu diselesaikan oleh operator bersama penguji; template bukan bukti akun-akun tersebut sudah dibuat.

Data Catalog production masih digunakan bersama; jangan menganggap produk yang tampil sebagai fixture yang bebas dihapus. Fixture regresi Order pada panduan Order dimiliki seller pengembang. Fixture khusus Kelompok E belum dianggap tersedia sampai ID, pemilik dan stok awalnya diverifikasi. Siapkan produk khusus bersama pemilik Catalog sebelum menjalankan mutation.

## Peta endpoint

Semua path di bawah relatif ke Gateway. Kontrak field, parameter dan respons lengkap mengikuti OpenAPI, bukan tabel ringkas ini.

| Kelompok | Endpoint utama | Akses |
|---|---|---|
| Kesehatan dan key | GET /health, /auth/health, /orders/health, /.well-known/jwks.json | Publik; liveness dan public key |
| Login | GET /auth/login, /auth/callback | Google OIDC; callback memvalidasi state, PKCE, nonce dan identitas |
| Profil | GET /auth/me | JWT akun aktif; hanya profil pemilik token |
| Token layanan | POST /auth/token | Credential layanan privat; bukan token buyer atau admin |
| Pengajuan seller | POST /seller-applications; GET /seller-applications/me | JWT pengguna sesuai kontrak; hanya data sendiri |
| Administrasi seller | GET /admin/seller-applications; POST /admin/seller-applications/{id}/approve atau /reject | Admin ACTIVE + manage:accounts |
| Direktori akun | GET /admin/users; POST /admin/users/{id}/suspend atau /reactivate | Admin ACTIVE + manage:accounts |
| Pengajuan aktivasi | POST /auth/reactivation-requests | Ticket khusus dari login Google akun ditangguhkan; tidak memakai JWT akses aplikasi |
| Peninjauan aktivasi | GET /admin/reactivation-requests; POST /admin/reactivation-requests/{id}/approve atau /reject | Admin ACTIVE + manage:accounts |
| Catalog | POST /graphql | Query publik; mutation/ownership diverifikasi Catalog |
| Order | GET/POST /orders; GET /orders/{id}; POST /orders/{id}/cancel | Buyer/seller sesuai kontrak dan kepemilikan; create membutuhkan Idempotency-Key UUID |
| Internal | /internal/* | Tidak dibuka oleh Gateway publik; 404 |

Header API: `Authorization: Bearer <token>` bila diperlukan, `Content-Type: application/json` pada body JSON, dan `X-Correlation-ID` UUID opsional untuk penelusuran. Jangan mengirim header buatan untuk menentukan role/user/shop. Gunakan Idempotency-Key UUID yang sama saat mengulang POST /orders dengan body yang sama; key baru dipakai untuk pembelian baru. Kontrak Order lengkap ada di [OpenAPI Order](../../../services/order/openapi.yaml).

## Batas operasi

- Gateway membatasi 20 request per 10 detik per bucket IP serta identitas; pengguna satu jaringan dapat berbagi kuota. Pada 429, ikuti Retry-After, jangan langsung menjalankan load test terhadap production.
- CORS mengikuti origin konfigurasi. Postman bukan browser dan tidak membuktikan CORS berhasil; uji UI dari website yang diizinkan. Jangan membuka origin wildcard untuk penguji.
- Batas request 64 KiB, respons 1 MiB dan timeout upstream 5 detik. Body terkompresi ditolak. X-Correlation-ID membantu menelusuri error tanpa membagikan payload atau token.
- JWT lama dapat tetap berlaku di service lain hingga expiry setelah suspend. Auth sendiri memeriksa akun aktif untuk profil dan operasi admin.
- Pemisahan staging/production belum menjadi bukti yang diselesaikan pada paket ini. Pengujian perubahan data memerlukan akun/fixture khusus dan koordinasi operator.

## Checklist penyerahan

- [x] URL, peta endpoint, OpenAPI, koleksi baca-saja dan environment tanpa credential tersedia.
- [x] Readiness online diperiksa; bukti lokal privat ada di `.local/auth-gateway-online-last-run.json`.
- [x] Batas health versus bisnis dan status binding production dicatat.
- [x] Dokumentasikan alur login Google langsung yang membuat akun buyer baru.
- [ ] Kelompok E mencoba login dan mengonfirmasi penerimaan akses; catat akun/peran penguji secara privat setelah login, lalu sepakati akses seller/admin.
- [ ] Siapkan toko/produk khusus uji bersama pemilik Catalog.
- [x] Deploy Order lengkap dan pasang binding ORDER; run pengembang 14 November dengan akun Google asli lulus 22 request/51 assertion, dilengkapi bukti stok terakhir dan expiry.
- [x] Provider pembayaran dipilih: Xendit Test Mode (konfirmasi operator 15 November).
- [ ] Terima kode Xendit dari Benaya, periksa kontrak/tes dan konfigurasi privat Test Mode, deploy Payment lalu pasang binding PAYMENT.
- [ ] Uji pembayaran, callback yang terautentikasi, duplikasi/retry event, Order PAID, commit stok, ship dan complete bersama pemilik service.
- [ ] Catat versi sistem dan waktu saat Kelompok E menerima akses; status penerimaan tidak diisi otomatis.

Bila ada masalah, sertakan metode/path tanpa token, waktu, status HTTP, pesan error yang sudah disamarkan, correlation ID, peran akun dan revisi/deployment. Gunakan issue bug sesuai [CONTRIBUTING](../../../CONTRIBUTING.md); jangan mengirim credential pada issue publik. Admin/operator menangani akses akun, sedangkan pemilik Order/Payment menangani aturan bisnis service masing-masing.
