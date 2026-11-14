# Status dan Serah-Terima Auth/Gateway

**Ringkasan diperbarui:** 14 November 2026. **Owner:** Bambang Herlambang. Hasil pemeriksaan 8 November tetap disimpan sebagai bukti historis. Persetujuan requirements, review anggota, dan pengujian independen tidak disimpulkan dari hasil pengujian pengembang.

Paket persiapan penguji sesi 12 tersedia pada [panduan serah-terima](session-12-auth-gateway/README.md). Penyerahan akun khusus dan integrasi bisnis belum dinyatakan selesai.

## Ringkasan terkini untuk sesi 12

| Bagian | Status dan batas bukti |
|---|---|
| Auth, Gateway, Catalog dan Order | Health publik melalui Gateway menjawab HTTP 200 pada 13 November. Liveness tidak membuktikan seluruh alur database, Queue atau transaksi |
| Order bisnis | Sudah dideploy dan binding ORDER sudah terpasang sejak PR #54. Bukti create/replay/list/detail/cancel serta pemulihan stok tercatat pada [panduan sesi 12](session-12-auth-gateway/README.md); audit 13 November hanya memeriksa health dan penolakan request anonim |
| Frontend | PR #63 sudah masuk main dan dirilis; keranjang, checkout per toko dan pagination tersedia. CI revisi tersebut lulus 46 tes browser; OAuth/provider pada tes memakai simulasi |
| Payment | Pemeriksaan Cloudflare 14 November menemukan Worker umkm-payment tanpa binding/secret runtime dan Gateway tanpa PAYMENT. Keempat Queue tersedia, tetapi order-events belum memiliki consumer. Key Sandbox lokal belum memenuhi validasi; Midtrans ditunda |
| Dokumentasi REST | PR #69 sudah di-merge dan frontend di-deploy pada 14 November. Swagger online memuat Auth, Order dan Payment beserta contoh Auth; 26 path dan 248 referensi diverifikasi |
| Code freeze penuh | Belum selesai. Lihat [checklist dan paket akses sesi 12](session-12-readiness.md) untuk sisa bukti Postman, akun/data uji dan integrasi pembayaran |

Ringkasan ini menggantikan status deployment dan daftar sisa pekerjaan 8 November di bawah. Akses kelompok ke Cloudflare yang sudah disiapkan berbeda dari penyerahan akun aplikasi dan data uji kepada Kelompok E.

## Status implementasi

| Lingkup | Bukti dan status |
|---|---|
| Google OIDC dan JWT | PKCE, state, nonce, JWT RS256, issuer/audience/expiry; tes di `tests/auth.test.ts` dan `tests/security.test.ts` |
| Identitas dan onboarding | Database Auth terpisah, pengajuan seller, approval/rejection, pemeriksaan admin aktif dan scope; `tests/auth-accounts.test.ts` |
| Administrasi pengguna | Direktori, pencarian, filter, pagination, suspend/reactivate tersedia pada commit `4a69c54` (#36); deployment fitur ini belum diverifikasi dengan akun admin pada pemeriksaan ini |
| Permohonan aktivasi kembali | Sudah di-merge melalui PR #42 dan dirilis dari main d204cb5; API diuji online dengan akun sintetis. Pengguna mengonfirmasi login Google ulang sebagai seller setelah aktivasi admin; pengajuan baru akun nyata ditolak sesuai cooldown; lihat [bukti rilis](auth-reactivation-release.md) |
| Token layanan Order | Scope `read:catalog reserve:stock commit:stock release:stock` dapat diterbitkan; scope asing serta penggunaan token service untuk admin/checkout pengguna ditolak |
| Gateway | Allowlist route, JWT/role, CORS, idempotency header, rate limit, timeout, body limit dan correlation ID tersedia; route internal ditutup |
| Integrasi Payment lokal | Binding PAYMENT tersedia di konfigurasi development; tes handler Gateway/Payment memakai database terisolasi dan provider/Queue simulasi. Lihat [integrasi Payment](payment-gateway-integration.md) |
| Dokumentasi API | OpenAPI Auth, Swagger, koleksi Postman dan skrip verifikasi tersedia; laporan gabungan lama perlu dibaca sesuai tanggal buktinya |

## Deployment yang diperiksa pada 8 November (historis)

Konfigurasi production privat memuat `AUTH`, `CATALOG`, dan `ORDER_HEALTH`. Binding bisnis `ORDER` dan `PAYMENT` belum dipasang. Pemeriksaan Cloudflare 8 November menemukan satu deployment Worker `umkm-order`; Worker `umkm-payment` tidak ditemukan pada akun yang sama (HTTP 404, kode 10007). Jangan menganggap kode Payment yang sudah ada di repo sebagai Worker yang sudah aktif.

`GET /orders/health` online menjawab 200 melalui `ORDER_HEALTH`. Ini hanya liveness. Endpoint Order bisnis yang lolos pemeriksaan izin masih mendapat `503 SERVICE_NOT_CONFIGURED` tanpa binding ORDER; request anonim ditolak 401 dan role salah ditolak 403. Routing kesehatan tidak membuktikan database, reservasi, atau pengiriman event berfungsi.

Auth/Catalog memakai service bindings internal. Konfigurasi privat dan secret tetap berada di lokasi yang diabaikan Git. Pemeriksaan ini tidak mengubah deployment, database bisnis, atau mengirim webhook pembayaran.

## Verifikasi 8 November 2026

| Pemeriksaan | Hasil dan batas bukti |
|---|---|
| `npm run verify:auth-gateway:online` | PASS: 12 request, 14 assertion, 0 kegagalan; `.local/auth-gateway-online-last-run.json`. Tidak mengubah data bisnis dan tidak membuktikan checkout/payment end-to-end |
| `npm run deploy:validate` | PASS: paket production tervalidasi; tidak melakukan deploy |
| `npm run typecheck` | PASS |
| `npm test` | Checkout PR terisolasi: PASS 211 tes backend, 0 gagal. Working tree pengembangan sebelumnya: 215 tes termasuk perubahan aktivasi lokal yang tidak masuk PR ini |

Skrip readiness diperbaiki agar mengenali ORDER_HEALTH selain ORDER, tanpa menyatakan binding bisnis sudah tersedia. Tes regresi `tests/auth-gateway-readiness.test.ts` mencakup kombinasi binding health, Order bisnis dan Payment.

Tes Auth memakai PGlite terisolasi; kebanyakan tes Gateway memakai binding simulasi. `tests/gateway-payment.test.ts` menjalankan handler Gateway dan Payment asli dengan konfirmasi provider simulasi. Login Google manual, role pengguna nyata, transaksi Midtrans Sandbox, dan delivery Cloudflare Queues memerlukan bukti tersendiri. Lokal dan online masih dapat memakai database Auth yang sama; hindari uji perubahan status terhadap akun produksi.

## Sisa pekerjaan integrasi pada 8 November (historis)

| Pekerjaan | Penanggung jawab dan langkah |
|---|---|
| Order siap untuk bisnis | Owner Order menyiapkan JWT, database, koneksi Auth/Catalog, reservasi serta lifecycle/event. Setelah tersedia, Bambang memasang binding ORDER dan memverifikasi routing serta kontrol akses |
| Payment aktif | Owner Payment menyiapkan Worker pada akun gateway, secret, database, Queue dan konfigurasi Midtrans. Setelah tersedia, Bambang memasang PAYMENT dan memverifikasi route serta penerusan webhook |
| Pengujian alur sesi 11 | Bersama pemilik Order/Payment: order.created, payment URL, webhook valid/invalid, duplikasi, retry, cancel dan expiry; hasil lokal bermock belum menjadi hasil online |
| Aktivasi akun setelah rilis | Migrasi/grant 002, publikasi, smoke test API dan konfirmasi Google manual sudah dicatat sesuai [bukti rilis](auth-reactivation-release.md) |
| Persiapan sesi 12 | Lengkapi bukti deployment stabil, akun/data uji serta panduan akses untuk Kelompok E |

Generator mempertahankan binding yang sudah terpasang. Nama Worker bisnis dipilih eksplisit dengan ORDER_WORKER_NAME/PAYMENT_WORKER_NAME setelah kesiapan service dipastikan; jangan mengarahkan ORDER ke deployment health-only hanya agar route terlihat terhubung. Panduan pemasangan ada di [gateway](../../gateway/README.md) dan [integrasi Payment](payment-gateway-integration.md).

## Batas pencapaian

Implementasi utama Auth + Gateway tersedia dan kesiapan akses dasar online telah diperiksa. Checkout dan cancel Order sudah dibuktikan secara terpisah; pembayaran serta integrasi event online seluruh sistem belum selesai. Audit log admin, pencabutan JWT seketika, pemisahan staging/produksi dan evaluasi failover/rollback belum dibuktikan; tidak otomatis menjadi kewajiban baru sesi 11.

Test plan independen untuk sistem D dikerjakan Kelompok E. Pekerjaan D menguji sistem C adalah lingkup Software Testing terpisah dan tidak dikerjakan dalam pembaruan ini.

## Bukti historis

Pada 31 Oktober, revisi `d2e63fe` lulus CI 4/4, 104 tes backend dan 15 tes browser; Postman online publik/layanan lulus 8 request/15 assertion. Pada 7 November, pengujian direktori admin mencatat 210 tes backend dan 24 tes browser lokal lulus. Angka tersebut adalah bukti pada revisi/tanggal masing-masing, bukan jumlah pengujian ulang saat ini.
