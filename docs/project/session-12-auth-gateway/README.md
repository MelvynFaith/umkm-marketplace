# Serah-terima sesi 12: Auth + Gateway

**Snapshot:** 8 November 2026, baseline repo `442af06`. Bagian Bambang untuk persiapan akses sistem Kelompok D oleh Kelompok E. Ini panduan akses dan verifikasi komponen pembangun; test plan independen tetap disusun Kelompok E.

## Status kesiapan

| Bagian | Status dan bukti |
|---|---|
| Auth, Gateway, frontend | Sudah online; [bukti rilis Auth](../auth-reactivation-release.md), [perbaikan tombol cooldown PR #49](https://github.com/MelvynFaith/umkm-marketplace/pull/49) |
| Readiness Auth/Gateway | Diperiksa ulang: 12 request/14 assertion lulus, tanpa perubahan data bisnis |
| Binding live | AUTH, CATALOG, ORDER_HEALTH; diperiksa melalui konfigurasi live Cloudflare |
| Order bisnis dan Payment | Belum terhubung ke Gateway production; health Order 200 bukan bukti checkout |
| Akun khusus Kelompok E | Belum ditetapkan/diserahkan; template daftar akun privat tersedia, tanpa identitas atau credential nyata |
| Serah-terima seluruh marketplace | Belum dinyatakan selesai; bergantung pada pemilik service dan penyerahan akun uji |

## Mulai dari sini

| Keperluan | Alamat |
|---|---|
| Website | <https://umkm-d-frontend-sesi08.bambangh31-umkm-d.workers.dev/> |
| Login website | <https://umkm-d-frontend-sesi08.bambangh31-umkm-d.workers.dev/#/masuk> |
| API Gateway | <https://umkm-d-gateway-sesi09.bambangh31-umkm-d.workers.dev> |
| Swagger Auth | <https://umkm-d-frontend-sesi08.bambangh31-umkm-d.workers.dev/api-docs/swagger/> |
| OpenAPI sumber | [services/auth/openapi.yaml](../../../services/auth/openapi.yaml) |
| Koleksi awal baca-saja | [auth-gateway-handoff.postman_collection.json](../../../postman/auth-gateway-handoff.postman_collection.json) |
| Environment kosong | [auth-gateway-testing.example.postman_environment.json](../../../postman/auth-gateway-testing.example.postman_environment.json) |

1. Import koleksi baca-saja dan environment di atas ke Postman; pilih environment tersebut.
2. Jalankan folder **00 Public**. Tidak memerlukan akun atau credential. Pemeriksaan 8 November: delapan request/sembilan assertion lulus tanpa credential; Order health diharapkan 200. Folder profil ber-token belum dijalankan sebagai akun Kelompok E.
3. Sesudah akun penguji diprovisi, login Google dari website untuk penggunaan UI. Untuk token API, buka `/auth/login` melalui Gateway tanpa `ui=1`, selesaikan login Google; callback mode API menampilkan JSON `access_token`. Isi token hanya pada nilai lokal `user_token`, serta set `expected_role` sesuai role akun, lalu jalankan **01 Own profile**.
4. Jangan menaruh token ke URL. Jangan membagikan screenshot JSON callback atau ekspor environment yang terisi. Token aplikasi berlaku maksimal 15 menit; login ulang bila kedaluwarsa. Role baru berlaku pada token yang terbit sesudah login ulang.
5. Ikuti [panduan verifikasi](verification.md) untuk perubahan status memakai akun uji khusus. Koleksi awal di atas tidak mengubah akun, stok, order, atau pembayaran.

Akses penguji melalui URL publik tidak membutuhkan clone, database URL, private JWK, Google Client Secret atau Cloudflare token. Konfigurasi lokal pengembang dijelaskan pada [README Auth](../../../services/auth/README.md), [README Gateway](../../../gateway/README.md) dan [deployment](../deployment-cloudflare.md); bukan credential yang perlu dibagikan kepada penguji.

## Akun dan data uji

Gunakan [accounts.private.example.json](accounts.private.example.json) sebagai format. Salin ke `.local/session12-accounts.private.json` dan isi melalui saluran privat yang disepakati. Jangan menimpa template dengan data nyata di Git. Akun Google penguji harus mereka kuasai sendiri; jangan membagikan password Google atau akun admin operator.

| Slot | Role/scope | Kondisi awal dan kebutuhan |
|---|---|---|
| Buyer | buyer; read:catalog | ACTIVE, dapat login; tidak boleh membuka administrasi atau mengubah produk |
| Seller aktif | seller; read:catalog write:catalog | ACTIVE; catat shop ID dan product ID uji miliknya. Ownership diprovisi lewat alur seller/Catalog, tidak berasal dari nama variabel Postman |
| Seller ditangguhkan | seller; read:catalog write:catalog setelah aktif | Akun khusus uji perubahan status; SUSPENDED, tanpa PENDING dan tanpa keputusan dalam 24 jam terakhir untuk skenario permohonan baru |
| Admin penguji | admin; read:catalog manage:accounts | ACTIVE, akses terbatas ke lingkungan/data uji yang disepakati. Operator menyiapkan melalui provisioning server; bukan role dari query login |

Buyer dapat mengajukan seller lewat website; admin meninjau, lalu pengguna login ulang. Jangan menangguhkan diri sendiri atau admin aktif terakhir. Persetujuan akses admin dan penyerahan daftar akun masih perlu diselesaikan oleh operator bersama penguji; template bukan bukti akun-akun tersebut sudah dibuat.

Data Catalog production masih digunakan bersama; jangan menganggap produk yang tampil sebagai fixture yang bebas dihapus. Pada verifikasi rilis, satu seller dapat membaca 10 produk dalam satu toko, tetapi nilai tersebut bukan kontrak dataset tetap untuk penguji. Siapkan produk khusus bersama pemilik Catalog sebelum menjalankan mutation.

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
| Internal | /internal/* | Tidak dibuka oleh Gateway publik; 404 |

Header API: `Authorization: Bearer <token>` bila diperlukan, `Content-Type: application/json` pada body JSON, dan `X-Correlation-ID` UUID opsional untuk penelusuran. Jangan mengirim header buatan untuk menentukan role/user/shop. Idempotency-Key untuk POST /orders termasuk kontrak integrasi berikutnya, bukan bukti route bisnis sudah online.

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
- [ ] Tetapkan identitas Google akun khusus Kelompok E dan serahkan daftar privat.
- [ ] Siapkan toko/produk khusus uji bersama pemilik Catalog.
- [ ] Konfirmasi kesiapan Order/Payment, lalu pasang binding bisnis dan uji integrasi bersama owner.
- [ ] Catat versi sistem dan waktu saat Kelompok E menerima akses; status penerimaan tidak diisi otomatis.

Bila ada masalah, sertakan metode/path tanpa token, waktu, status HTTP, pesan error yang sudah disamarkan, correlation ID, peran akun dan revisi/deployment. Gunakan issue bug sesuai [CONTRIBUTING](../../../CONTRIBUTING.md); jangan mengirim credential pada issue publik. Admin/operator menangani akses akun, sedangkan pemilik Order/Payment menangani aturan bisnis service masing-masing.
