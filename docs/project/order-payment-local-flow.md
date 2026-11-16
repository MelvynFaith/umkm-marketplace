# Demo integrasi lokal Order dan Payment melalui Gateway

Pada 9 November 2026, Order events (PR #44) dan halaman checkout (PR #46) sudah masuk `main`. Demo ini menyambungkan handler backend dari revisi tersebut untuk memverifikasi kontrak antar-service tanpa resource production.

```powershell
npm ci
npm run demo:marketplace:local
```

Gunakan Node 24. Script tidak membaca `.dev.vars`, tidak memerlukan akun Google/Cloudflare/Neon/Midtrans dan tidak menghubungi deployment online. Database Order dan Payment dibuat terpisah di PGlite, Catalog memakai store in-memory, JWT ditandatangani dengan key sementara. Service bindings dihubungkan langsung lewat Web Request/Response, Queue mengirim event dalam memori, dan provider Snap/Status API disimulasikan.

| Bagian | Yang benar-benar diuji |
|---|---|
| Gateway → Order → Auth/Catalog | Buyer checkout lewat Gateway, Order mendapat token layanan dari handler Auth asli, Catalog mereservasi stok; request idempotent tidak menggandakan order/reservasi; buyer lain tidak bisa membaca |
| Order → Payment | Event `order.created` dibuat oleh Order asli, lalu dikirim dari antrean in-memory ke consumer Payment. Event berulang tidak menggandakan payment/provider job |
| Payment → Gateway | Mock Snap membuat URL; buyer pemilik bisa membaca, buyer lain ditolak. Signature salah ditolak; signature valid dengan konfirmasi status simulasi menghasilkan SUCCEEDED. Webhook berulang tidak menambah event |
| Payment → Order → Catalog | Relay outbox Payment menerbitkan `payment.succeeded`, consumer Order menerimanya dua kali tetapi stok di-commit sekali. Order berubah PAID, lalu seller mengirim dan buyer menyelesaikan |
| Pembatalan | Order kedua dibatalkan sebelum pembayaran, reservasi dilepas, dan `order.cancelled` dari Order mengubah Payment menjadi CANCELLED meski event diulang |

Pemeriksaan 9 November dan pengulangan 12 November: **16/16 langkah lulus**. Laporan aktual setiap run tersedia di `.local/marketplace-demo/report.md` dan `.local/marketplace-demo/report.json`. Laporan tidak memuat key, JWT atau signature. CI menjalankan perintah yang sama. URL `mock.midtrans` hanyalah hasil simulasi, tidak untuk dibuka atau dibayar.

Ini belum membuktikan checkout browser terhadap deployment live, koneksi Neon, delivery Cloudflare Queues atau transaksi Midtrans Sandbox. Demo lama [Payment lokal](payment-gateway-integration.md) tetap tersedia untuk mengisolasi kontrak Payment dengan event fixture.

## Konfigurasi yang masih diperlukan untuk rilis

Pemeriksaan 9 November: Worker Order ada namun masih hanya health; Worker Payment belum ditemukan pada akun Gateway; daftar Queue kosong. Belum ada perubahan production dalam demo ini.

1. **Order:** dari [Neon Console](https://console.neon.tech/) pilih project/branch dan database Order, klik **Connect**, salin pooled URL ke ORDER_DATABASE_URL dan direct URL ke ORDER_DIRECT_DATABASE_URL. Nama database harus cocok dengan ORDER_DATABASE_NAME dan kedua URL harus memakai sslmode=verify-full. Jangan memakai database Auth/Catalog sebagai pengganti database Order. Jika database belum dibuat, koordinasikan dengan pemilik Order. [Dokumentasi koneksi Neon](https://github.com/neondatabase/website/blob/main/content/docs/connect/connect-from-any-app.md)
2. **Payment:** dari [dashboard Midtrans](https://dashboard.midtrans.com/login) pilih Sandbox, lalu Settings → Access Keys. Isi MIDTRANS_SERVER_KEY melalui konfigurasi privat Payment; gunakan MIDTRANS_IS_PRODUCTION=false untuk uji Sandbox. File contoh tetap tanpa nilai asli. [Dokumentasi dashboard Midtrans](https://docs.midtrans.com/docs/midtrans-dashboard-usage)
3. Siapkan `order-events`, `payment-events`, `order-events-dlq` dan `payment-events-dlq`, serta consumer/producer sesuai konfigurasi Worker. Baru deploy Order dan Payment internal setelah migrasi serta kesiapan provider diperiksa.
4. Pasang binding bisnis ORDER dan PAYMENT pada Gateway setelah kedua Worker siap. Pertahankan binding lama, lalu jalankan smoke test dengan data uji dan webhook Sandbox nyata.

Simpan konfigurasi asli hanya di `services/order/.dev.vars` dan `services/payment/.dev.vars` atau secret store deployment. Jangan menyalin URL database, secret client atau server key ke PR/issue/chat.
