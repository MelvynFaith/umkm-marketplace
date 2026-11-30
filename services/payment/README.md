# Payment Service (ZENTA)

Owner: Benaya Nathanael Yeroham. Integrasi baru memakai **Xendit Test Mode**.
Kode Xendit berasal dari branch feat/order-event-integration; perbaikan review
menambahkan konfirmasi API, penanganan expiry/cancel dan konfigurasi deployment.
Tes lokal tidak membuktikan Payment sudah dideploy atau pembayaran online berhasil.

## Kontrak dan endpoint

- [OpenAPI](openapi.yaml), termasuk contoh request/response dan error.
- [Rencana uji online Order/Payment](../../docs/project/order-payment-online-plan.md).
- [Panduan Gateway](../../docs/project/payment-gateway-integration.md).

| Endpoint melalui Gateway | Akses | Perilaku |
|---|---|---|
| GET /payments/health | Publik | Liveness; dipetakan ke /health Worker, bukan pemeriksaan database/provider |
| GET /payments?orderId={uuid} | JWT buyer pemilik order | Status dan URL invoice saat READY; order orang lain 404 |
| POST /webhooks/xendit | x-callback-token | Konfirmasi status/jumlah lewat API Xendit sebelum transaksi SQL dan outbox |

Endpoint development /dev/run-provider-worker dan /dev/run-outbox-relay hanya
aktif dengan APP_ENV=development. Ingress langsung Worker production ditutup.

## Alur dan keandalan

Order mengirim order.created/order.cancelled melalui order-events. Inbox membuat
pemrosesan event idempoten; pembuatan payment dan provider job dicatat atomik.
Invoice dibuat di luar transaksi SQL lalu provider_ref dan URL disimpan. Consumer
memprosesnya segera setelah order.created diterima, dan webhook yang sah menerbitkan
payment.* segera setelah commit. Cron berjalan lebih jarang sebagai jaring pengaman
yang mengulang pekerjaan yang gagal. Pekerjaan diambil dengan FOR UPDATE SKIP LOCKED,
jadi pemicu langsung dan Cron tidak mengerjakan job yang sama dua kali.
Nama job CREATE_SNAP dipertahankan untuk kompatibilitas skema database; pada
client Xendit job tersebut membuat invoice, bukan memanggil Midtrans.

- Order yang sudah kedaluwarsa tidak mendapat invoice baru. Invoice duration
  tidak diperpanjang menjadi minimum 60 detik; ada cadangan waktu untuk timeout API.
- Consumer menjadwalkan pemeriksaan expiry per order pada antrean internal
  `order-events`. Setelah tenggat, Payment mengonfirmasi status invoice ke Xendit
  dan menerbitkan `payment.expired` agar Order melepas stok. Jika status belum
  bisa dipastikan, antrean mencoba lagi. Cron 15 menit tetap menjadi cadangan.
- Saat respons pembuatan invoice hilang, retry mencari invoice lewat external_id
  sebelum mencoba POST lagi. Job RUNNING yang ditinggalkan lebih dari dua menit
  dapat diproses ulang dengan jalur pemulihan tersebut.
- Callback diautentikasi sebelum GET invoice. Invoice ID, external_id, currency,
  amount dan paid_amount diverifikasi. Body callback bukan sumber kebenaran.
- Lock payment, dedupe dan outbox mencegah event sukses ganda. Event payment.*
  mengikuti schema v1 yang diterima Order. HTTP 200 dikirim setelah SQL COMMIT;
  provider/database yang sementara tidak tersedia menghasilkan 503.
- Cancel/expiry menutup invoice melalui API Xendit. Kegagalan ditangani ulang oleh
  job EXPIRE_INVOICE yang persisten sampai penutupan berhasil. Invoice yang dibuat bersamaan dengan cancel tetap
  dicatat agar tidak kehilangan pekerjaan penutupan. Penutupan bersifat eventual;
  masih ada jeda sampai Cron berikutnya.
- Pembayaran yang terlambat atau jumlahnya berbeda menandai requires_reconciliation
  tanpa mengirim payment.succeeded. Refund otomatis berada di luar lingkup.

Order menerima hasil payment.succeeded/payment.failed/payment.expired lewat
payment-events. Tidak ada panggilan bisnis sinkron Order ke Payment.

## Konfigurasi privat

Salin [.dev.vars.example](.dev.vars.example) ke services/payment/.dev.vars.
Jangan commit atau membagikan file yang terisi.

| Variabel | Kegunaan |
|---|---|
| PAYMENT_PROVIDER | xendit pada deployment baru |
| XENDIT_TEST_MODE | true; deployment menolak mode lain |
| XENDIT_SECRET_KEY | Secret API Test Mode berawalan xnd_development_; simpan sebagai Worker secret |
| XENDIT_CALLBACK_TOKEN | Token callback privat dashboard Xendit; Worker secret terpisah dari API key |
| PAYMENT_DATABASE_URL | Koneksi runtime pooled, sslmode=verify-full, database terpisah |
| PAYMENT_DATABASE_NAME | Nama database yang diizinkan untuk deployment |
| PAYMENT_DIRECT_DATABASE_URL | Koneksi direct khusus migrasi; tidak di-upload ke Worker |
| JWT_PUBLIC_JWK, JWT_ISSUER, JWT_AUDIENCE | Public key dan identitas issuer/audience dari Auth |
| PAYMENT_QUEUE | Binding ke payment-events; diatur Wrangler, bukan teks secret |
| APP_ENV | production pada rilis; test hanya untuk database/provider terisolasi |

Tidak ada fallback mock pada client Xendit production yang kehilangan key.
Unit test menginjeksi client palsu dan PGlite; key produksi tidak digunakan.

## Menjalankan dan menguji

Jalankan npm run dev:session09 -- --payment untuk menghubungkan Gateway dan Payment
lokal. Isi konfigurasi privat bila memakai database/provider nyata. Untuk tes
terisolasi, jalankan npm test, npm run typecheck dan npm run test:frontend.
Koleksi [Postman Xendit](../../postman/payment-xendit.postman_collection.json)
membutuhkan ID invoice/order uji yang memang dibuat Payment untuk skenario callback.

## Migrasi database

Gunakan npm run db:payment:status untuk memeriksa skema, dan
npm run db:payment:migrate -- --apply hanya bila migrasi memang perlu diterapkan.
Runner memakai koneksi direct, memeriksa checksum migrasi dan tidak memakai
koneksi runtime pooled. Migrasi 002_xendit_invoice_expiry.sql wajib diterapkan
sebelum Worker baru berjalan; migrasi ini menambahkan job EXPIRE_INVOICE tanpa
mengubah migrasi 001.

## Deployment Test Mode di Cloudflare

1. Gunakan konfigurasi operator yang berlaku di .local/cloudflare-production/:
   state.json, auth.secrets.json, catalog.secrets.json dan order.secrets.json.
2. Isi konfigurasi privat Payment dengan key/callback token Xendit Test Mode,
   XENDIT_TEST_MODE=true dan koneksi database Payment yang terisolasi.
3. Verifikasi dan terapkan migrasi 002 sesuai bagian migrasi di atas.
   Pastikan empat Queue tersedia pada akun Cloudflare yang sama. Antrean lama
   tidak perlu dihapus: payment kedaluwarsa/cancel tidak membuat invoice baru.
4. Jalankan npm run deploy:payment:prepare, npm run deploy:payment:validate,
   lalu npm run deploy:payment. Validasi memeriksa database secara read-only,
   izin role, isolasi database, Test Mode dan secret yang bukan placeholder.
5. Pasang binding PAYMENT di Gateway, deploy Gateway dan frontend dari revisi
   yang memuat Xendit. Jangan memakai konfigurasi development untuk menimpa production.
6. Pada dashboard Xendit Test Mode, arahkan callback invoice ke
   <https://umkm-gateway.bambangh31-umkm-d.workers.dev/webhooks/xendit>.
   Aktifkan callback expiry bila diperlukan untuk skenario provider.
7. Jalankan rencana uji online, termasuk callback salah, duplikasi, cancel,
   expiry, commit stok, ship dan complete. Catat versi dan stok sebelum/sesudah.

Build/dry-run tidak membuat invoice, mengubah order atau mengatur callback
dashboard. Keberhasilan deployment dan pembayaran harus diverifikasi terpisah.

API yang digunakan: [Xendit Invoice](https://github.com/xendit/xendit-node/blob/master/docs/Invoice.md)
dan [panduan webhook](https://docs.xendit.co/docs/handling-webhooks/).
