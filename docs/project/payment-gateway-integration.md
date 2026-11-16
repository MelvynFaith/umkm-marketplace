# Integrasi Payment melalui Gateway

## Implementasi Xendit yang direview, 16 November 2026

Kode Xendit dari Benaya sudah tersedia di branch feat/order-event-integration. Perbaikan integrasi mencakup callback /webhooks/xendit yang mengonfirmasi status/jumlah lewat API, invoice expiry/cancel, frontend checkout Xendit, OpenAPI dan konfigurasi deploy Test Mode. GET /payments/health dipetakan ke /health Worker. Gunakan [README Payment](../../services/payment/README.md) dan [rencana uji online](order-payment-online-plan.md) untuk jalur baru. Tes/dokumen Midtrans di bawah menjadi regresi historis; tidak membuktikan deployment Xendit.

## Route dan binding

Gateway sudah menyediakan kedua route berikut. Binding lokal `PAYMENT -> umkm-payment` mengikuti nama Worker di `services/payment/wrangler.jsonc` dan commit Payment `96d1319`.

| Route publik | Target binding | Pemeriksaan |
|---|---|---|
| `GET /payments?orderId={uuid}` | `PAYMENT`, path/query tetap | Gateway memverifikasi JWT buyer; Payment memverifikasi JWT lagi dan kepemilikan order |
| `POST /webhooks/midtrans` | `PAYMENT`, body tetap | Tanpa JWT pengguna; Payment memverifikasi signature dan mengonfirmasi Status API Midtrans |

Header credential pengguna tidak diteruskan ke webhook. Endpoint `/dev/*` dan route internal Payment tidak dibuka melalui gateway. Tidak ada panggilan sinkron Order ke Payment; binding ini hanya untuk request klien dan notifikasi provider.

## Menjalankan lokal

Untuk checkout nyata pada handler Order sampai event balik Payment dan commit stok, gunakan [demo marketplace terisolasi](order-payment-local-flow.md). Demo Payment di bawah tetap memakai event order fixture.

### Demo alur lengkap dengan mock

Dari root repository jalankan:

```powershell
npm run demo:payment:local
```

Tidak perlu menjalankan Worker, mengisi `.dev.vars`, menyiapkan key Midtrans atau menyalakan Neon. Script membuat database PGlite sementara dan key JWT baru, lalu membuang database setelah selesai. Script tidak membaca konfigurasi privat.

Urutan demo: event fixture `order.created` diterima consumer Payment → provider job memanggil mock Snap → status READY dan URL mock dibaca buyer lewat Gateway → signature salah ditolak → signature valid dengan konfirmasi Status API simulasi menghasilkan SUCCEEDED → outbox diterbitkan ke mock Queue. Alur juga memeriksa buyer lain ditolak serta pengulangan event order, webhook, dan relay tanpa duplikasi.

Hasil aktual setiap run disimpan di `.local/payment-demo/report.md` dan `.local/payment-demo/report.json`, berisi event fixture, respons handler, correlation ID, statistik relay dan event keluaran. Bukti tidak memuat JWT, key, atau signature. Kegagalan membuat exit code nonzero; hasil PASS mensyaratkan seluruh 11 langkah selesai.

Demo memakai Web Request/Response secara in-process melalui handler Gateway/Payment asli. Service binding, keputusan rate limit dan konfirmasi Status API diinjeksi untuk pengujian; Snap serta Queue memakai mock. Ini bukan socket HTTP, checkout dari frontend/Order API, Google login, transaksi Midtrans asli, atau delivery Cloudflare Queues. URL `mock.midtrans` hanya nilai fixture dan tidak perlu dibuka. Order consumer penerima `payment.succeeded` belum dijalankan dalam demo ini.

### Worker lokal

Siapkan konfigurasi privat Payment sesuai `services/payment/.dev.vars.example`, kemudian:

```powershell
npm run dev:session09 -- --payment
```

Auth, Catalog, Order health, Gateway dan Payment dijalankan bersama. Payment diberi `APP_ENV=development` lewat CLI untuk mode lokal; konfigurasi Worker production tidak diubah menjadi mock. Mode `development` sendiri tidak menjamin Midtrans mock: lihat konfigurasi client Payment. Jangan memakai database production untuk percobaan status pembayaran.

Uji integrasi terisolasi tanpa Neon atau Midtrans:

```powershell
node --import tsx --test tests/gateway-payment.test.ts tests/gateway.test.ts tests/payment-webhook.test.ts tests/payment-get-endpoint.test.ts tests/gateway-deployment-config.test.ts
npm run typecheck
```

Tes integrasi memakai handler Gateway/Payment asli, JWT sementara, PGlite, dan mock konfirmasi Status API. Memeriksa akses buyer, kepemilikan order, signature invalid, signature valid, perubahan status dan satu outbox meski webhook diulang. Ini bukan bukti transaksi Midtrans online.

CI juga menjalankan `dev:session09 -- --payment` tanpa konfigurasi privat Payment dan memakai `PAYMENT_SMOKE_MODE=enabled` untuk smoke check. Respons yang diharapkan adalah `503 MIDTRANS_NOT_CONFIGURED` dari handler Payment asli, bukan `SERVICE_NOT_CONFIGURED` dari gateway. Mode ini khusus runtime tanpa server key; jangan menjalankannya terhadap konfigurasi privat yang sudah berisi key. Smoke check default (`stopped`) mengharapkan `502 UPSTREAM_UNAVAILABLE` karena binding ada tetapi runtime Payment tidak dijalankan; `unbound` hanya untuk gateway yang belum mempunyai binding Payment.

## Keputusan provider pembayaran, 15 November 2026

Keputusan terbaru 15 November 2026: provider yang dipilih adalah **Xendit Test Mode**, menggantikan rencana Midtrans/BayarLab. Operator melaporkan autentikasi HTTP 200 dan pembuatan invoice uji Rp10.000 berstatus PENDING; hasil ini belum dijalankan ulang dalam pembaruan dokumentasi dan belum membuktikan pembayaran, callback atau commit stok. Perubahan Payment Xendit dari Benaya belum dipush saat konfirmasi ini. Kode dan OpenAPI pada main masih memakai Midtrans; panduan lama tetap menjadi referensi implementasi historis, bukan instruksi deploy Xendit. Setelah kode terbaru tersedia, sesuaikan gateway, URL checkout frontend, verifikasi callback, Swagger/Postman dan konfigurasi privat sebelum deployment serta uji end-to-end.

## Pemasangan production

Status 12 November: Worker `umkm-payment` sudah dibuat dan masih berisi Hello World. Database Payment dan role runtime sudah diperiksa, sedangkan Server Key Midtrans Sandbox di laptop operator masih placeholder. Binding PAYMENT dan runtime Payment lengkap belum aktif. Order lengkap, binding ORDER, empat Queue yang dibutuhkan dan Cron Order sudah tersedia.

Owner Payment menyiapkan konfigurasi provider, lalu Bambang menjalankan deployment pada akun Cloudflare gateway. Setelah key Sandbox asli tersedia di file privat, jalankan:

```powershell
npm run deploy:payment:prepare
npm run deploy:payment:validate
npm run deploy:payment
```

Perintah tersebut memeriksa key, isolasi dan izin database pada setiap pemanggilan. Placeholder ditolak dengan `XENDIT_TEST_KEY_REQUIRED` sebelum berkas deployment ditulis. Mode runtime production dan `XENDIT_TEST_MODE=true` memakai provider Sandbox. Rincian prasyarat ada di [README Payment](../../services/payment/README.md#deployment-sandbox-di-cloudflare).

Setelah Worker aktif dan nama dikonfirmasi, operator dapat memakai generator yang sudah ada:

```powershell
$env:PAYMENT_WORKER_NAME = 'umkm-payment'
npm run deploy:gateway:prepare
npx wrangler deploy --dry-run --config .local/cloudflare-production/gateway.wrangler.json
npx wrangler deploy --config .local/cloudflare-production/gateway.wrangler.json
Remove-Item Env:PAYMENT_WORKER_NAME
```

Periksa isi binding privat sebelum deploy. Generator mempertahankan binding Order/Payment yang sudah ada; perintah deploy di atas hanya mempublikasikan Gateway. `gateway/wrangler.jsonc` adalah konfigurasi pengembangan; jangan gunakan langsung untuk menimpa gateway production.

## Pemeriksaan sebelum code freeze

Demo marketplace lokal dijalankan ulang pada 12 November dan lulus **16/16 langkah**: checkout, idempotensi, event berulang, URL pembayaran simulasi, signature salah/benar, Order PAID, pengiriman, penyelesaian, dan pembatalan dengan pemulihan stok. Batas simulasi dijelaskan di [alur Order/Payment lokal](order-payment-local-flow.md).

Code freeze masih menunggu deployment Payment lengkap dan verifikasi Sandbox online. Setelah deployment, catat transaksi Sandbox dan callback `/webhooks/midtrans`, delivery event Queue dua arah, Order PAID, serta skenario gagal, kedaluwarsa, duplikasi dan retry. Hasil demo lokal tetap dipisahkan dari hasil online dan penerimaan akses Kelompok E.

## Signature manual dan batas dummy key

Rumus sesuai implementasi Payment: `SHA512(order_id + status_code + gross_amount + serverKey)`, tanpa pemisah. Nilai `gross_amount` harus sama persis sebagai string, misalnya `25000.00`. Gunakan fungsi `computeSignature` yang tersedia di `services/payment/src/lib/midtrans-signature.ts` pada lingkungan uji privat.

Signature manual hanya membuktikan signature cocok dengan key tersebut. Sesudah verifikasi, handler tetap memanggil Status API Midtrans. Dummy key atau transaksi yang tidak dikenali dapat menghasilkan `503 STATUS_CHECK_FAILED`, bukan keberhasilan webhook. Dengan signature salah, hasil yang diharapkan `401 INVALID_SIGNATURE`. Checkout nyata memerlukan key Sandbox yang valid, transaksi provider, serta event Order/Payment yang terhubung. Jangan membagikan server key atau signature pada bukti publik.
