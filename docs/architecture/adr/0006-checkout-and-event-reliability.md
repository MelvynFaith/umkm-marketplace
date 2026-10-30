# ADR-0006: Siklus Reservasi dan Keandalan Event Checkout

- **Status:** Accepted (berlaku saat PR revisi ini disetujui kelompok)
- **Tanggal:** 2026-10-25, direvisi 2026-10-30
- **Pengambil keputusan:** Owner Order (Efraim Melvyn Rafelino Lahai) dan owner Payment (Benaya Nathanael Yeroham); owner Catalog (Benedictus Erlangga) untuk aturan reservasi
- **Kebutuhan terkait:** FR-CAT-06, FR-ORD-02 sampai 06, FR-ORD-08, FR-PAY-01 sampai 04, NFR-REL-03 sampai 05

## Konteks

ADR-0004 menetapkan komunikasi Order-Payment lewat event. Detail reservasi, pembayaran terlambat dan kegagalan di antara penyimpanan data/penerbitan event perlu disepakati sebelum masing-masing anggota menulis implementasi. Baseline Cloudflare Workers/Queues dipilih pada ADR-0005, tetapi implementasi checkout/event menunggu tahap berikutnya; proposal ini tidak mengubah ADR-0002 sampai 0004.

## Opsi yang Dipertimbangkan

1. Simpan order lalu publish langsung, deduplikasi best-effort di memory.
2. Transactional outbox di producer dan inbox di consumer, dengan transisi status dan operasi stok idempoten.

## Keputusan

Opsi 2 dipilih. Opsi 1 kehilangan event jika proses mati di antara penyimpanan order dan publish, dan deduplikasi di memory hilang saat Worker berganti instance.

### Batas Transaksi dan Pemilik Data

- MVP satu toko per order, IDR integer, satu identitas transaksi payment per order.
- Catalog memiliki `onHand`, `reserved`, reservasi dan TTL. `available = onHand - reserved`, tidak boleh negatif.
- Order memegang snapshot harga, mengatur cancel/expiry serta meminta reserve/commit/release ke Catalog dengan Client Credentials. Payment tidak menulis stok atau tabel order.
- Auth, Catalog, Order dan Payment hanya membaca database miliknya. Panggilan internal stok tidak dibuka sebagai route gateway publik.

### Reservasi dan Kompensasi

- `reserve(orderId, items)` atomik untuk semua item satu order; replay request sama mengembalikan reservasi sama. Payload berbeda untuk identitas sama ditolak.
- Reservasi menyimpan `reservationId`, `orderId`, items, `expiresAt` absolut dan status `ACTIVE`, `COMMITTED`, `RELEASED` atau `EXPIRED`.
- `commit` mengurangi `onHand` dan `reserved`; `release/expire` hanya mengurangi `reserved`. Replay tidak mengulangi efek. Transisi menggunakan pemeriksaan status/transaksi database, bukan read-then-write tanpa lock.
- Catalog menolak commit baru ketika reservasi masih `ACTIVE` tetapi sudah melewati expiry. Replay reservasi yang sudah `COMMITTED` selalu mengembalikan hasil sukses terdahulu meskipun waktu retry sudah lewat expiry. Perubahan stok partner di bawah jumlah yang direservasi ditolak. Race commit/expiry diselesaikan atomik di Catalog.
- `release` terhadap reservasi `COMMITTED` menghasilkan konflik/no-op tanpa membalik stok. Order harus menyerialkan proses cancel dan sukses bayar atau menggunakan transisi bersyarat yang setara. Jika commit stok sudah berhasil tetapi Order belum sempat menjadi `PAID`, cancel tidak boleh mengakui `CANCELLED` hanya karena status lokal masih `PENDING_PAYMENT`; lanjutkan `PAID` atau tandai rekonsiliasi.
- Jika reservasi berhasil tetapi order gagal disimpan, Order mencoba release memakai identitas reservasi yang sama. TTL dan pekerjaan rekonsiliasi membersihkan orphan jika proses mati sebelum kompensasi.
- Order menyimpan `expiresAt` yang sama; pekerjaan expiry melepas reservasi secara idempoten dan menerbitkan `order.cancelled` dengan alasan expiry. Payment menyelaraskan batas pembayaran dengan expiry dan tidak membuka pembayaran baru setelahnya.

### Outbox, Inbox dan Retry

- Producer menyimpan perubahan bisnis dan baris outbox dalam satu transaksi database lokal. Publish broker boleh terjadi kemudian; ACK publisher hanya menandai outbox terkirim, bukan menghapus riwayat bisnis.
- Consumer menyimpan `(consumerName, eventId)` unik dan perubahan bisnis dalam satu transaksi; ACK broker setelah commit. Event duplikat di-ACK tanpa efek tambahan.
- Panggilan eksternal Midtrans tidak digabung secara palsu ke transaksi SQL. Consumer menyimpan pekerjaan payment secara durable, lalu worker memprosesnya memakai `orderId` stabil. Jika hasil request timeout tidak pasti, cari status transaksi yang sama sebelum retry; jangan membuat payment dengan identitas baru.
- Retry transient memakai backoff dan jumlah percobaan terbatas. Kegagalan permanen masuk antrean gagal/DLQ atau tabel gagal durable untuk triage dan replay terkontrol dengan `eventId` asal.
- Outbox menjamin intent tercatat; tidak menjamin exactly-once delivery atau menghilangkan kebutuhan idempotensi.

### State dan Pembayaran Terlambat

- Saat normal: Order `PENDING_PAYMENT` menerima `payment.succeeded`, meminta commit stok idempoten, lalu menjadi `PAID`. Jika proses mati setelah commit, redelivery/rekonsiliasi memakai reservasi sama dan menyelesaikan transisi.
- `CANCELLED`/`EXPIRED` tidak otomatis kembali `PAID`. `payment.failed`/`payment.expired` tidak pernah menurunkan `PAID`/`COMPLETED`.
- Jika payment sukses tetapi stok sudah expired/dilepas, atau terjadi konflik terminal, simpan transaksi dan tandai `requiresReconciliation`; jangan diam-diam memenuhi order tanpa stok atau menghilangkan pembayaran.
- Tindakan lanjut pembayaran terlambat dilakukan operator untuk Sandbox; refund otomatis tetap di luar lingkup. Kondisi ini harus terlihat di log/record pengujian dan akun pembeli tidak boleh mendapat klaim order berhasil dipenuhi.
- Metadata versi transaksi producer dan aturan transisi dipakai bersama deduplikasi `eventId`; deduplikasi saja tidak menjamin urutan event benar.

## Detail Implementasi pada Cloudflare Workers (Revisi 2026-10-30)

Bagian ini menetapkan cara setiap aturan di atas dijalankan, agar Order, Payment dan Catalog membangunnya dengan cara yang sama.

### 1. Catalog Menentukan Pemenang Cancel dan Pembayaran

Tidak ada lock lintas service. Status reservasi di Catalog menjadi satu-satunya penentu:

- Jalur pembayaran: Order memanggil `commit` lebih dulu. Order baru menjadi `PAID` jika commit berhasil.
- Jalur cancel dan expiry: Order memanggil `release` lebih dulu. Order baru menjadi `CANCELLED` atau `EXPIRED` jika release berhasil.
- Catalog mengubah status reservasi secara atomik dari `ACTIVE`, sehingga hanya satu dari `commit` dan `release` yang berhasil. `release` terhadap reservasi `COMMITTED` mendapat `409`, dan cancel ditolak dengan `409 INVALID_TRANSITION` ([kontrak Order](../../../services/order/openapi.yaml)).
- `commit` terhadap reservasi yang sudah `RELEASED` atau `EXPIRED` mendapat `409`. Order menandai `requiresReconciliation`, lalu Payment menangani pembayaran itu sebagai pembayaran terlambat.
- Setelah Catalog menjawab, Order mengubah statusnya dengan update bersyarat (`WHERE status = 'PENDING_PAYMENT'`). Jika update tidak mengenai baris, proses lain sudah menyelesaikan transisi dan hasilnya dibaca ulang.

### 2. Reservasi Tanpa Lock Baca

Catalog mereservasi setiap item dengan satu update bersyarat di dalam satu transaksi:

```sql
UPDATE catalog_products
SET reserved = reserved + $quantity
WHERE id = $productId AND shop_id = $shopId AND on_hand - reserved >= $quantity;
```

Jika satu item mengenai 0 baris, seluruh transaksi di-rollback dan Catalog menjawab `409 STOCK_CONFLICT`. Pola ini tidak memerlukan `SELECT ... FOR UPDATE`. Constraint `reserved <= on_hand` yang sudah ada menjadi pengaman kedua. `commit` mengurangi `on_hand` dan `reserved` dengan update bersyarat yang sama dalam transaksi yang mengubah status reservasi.

### 3. Relay Outbox

- Setelah transaksi bisnis commit, producer langsung mengirim event ke queue dengan `ctx.waitUntil`, lalu menandai baris outbox `sentAt`.
- Satu Cron Trigger per service berjalan setiap menit dan mengirim ulang baris outbox yang belum memiliki `sentAt` dan berumur lebih dari 30 detik.
- Pengiriman ganda dapat terjadi jika proses mati setelah publish tetapi sebelum `sentAt` tersimpan. Inbox consumer menyerap duplikat ini.
- Baris outbox yang sudah terkirim dihapus setelah 7 hari.

### 4. Retry dan Dead-Letter Queue

- Consumer memanggil `message.ack()` hanya setelah transaksi inbox dan perubahan bisnis commit. Kegagalan sementara memakai `message.retry()`.
- Setiap pesan wajib berakhir dengan `ack()` atau `retry()` secara eksplisit. Pesan yang tidak ditandai dianggap berhasil ketika handler `queue()` selesai tanpa error, sehingga kegagalan yang tertelan akan menghilangkan event. Jika handler melempar error, seluruh batch diulang.
- Konfigurasi consumer: `max_retries = 5`, `retry_delay = 30` detik, dan `dead_letter_queue` per queue (`order-events-dlq`, `payment-events-dlq`).
- Pesan di DLQ ditinjau manual dan diputar ulang dengan `eventId` asal. Tidak dibuat tabel gagal terpisah.
- Retensi pesan paket gratis 24 jam. Pesan DLQ yang tidak ditinjau dalam 24 jam hilang, tetapi intent tetap ada di outbox producer dan dapat dikirim ulang.

### 5. Expiry Pembayaran dan Identitas Transaksi Midtrans

- Payment memakai `orderId` sebagai `order_id` Midtrans. Midtrans menolak `order_id` yang sudah dipakai setelah pembeli memilih metode pembayaran, sehingga satu order tidak dapat dibayar dua kali.
- Payment mengirim objek `expiry` Snap dengan `start_time` = waktu order dibuat (format `YYYY-MM-DD HH:MM:SS +0700`), `unit = minute`, dan `duration` sampai `expiresAt` order (15 menit). `start_time` wajib diisi: tanpa nilai itu hitungan mundur Midtrans baru dimulai saat pembeli memilih metode pembayaran, sehingga Virtual Account dapat tetap aktif setelah reservasi stok dilepas.
- Payment juga mengirim `page_expiry` dengan batas yang sama, karena token dan halaman Snap berlaku 24 jam secara default.
- Jika permintaan ke Midtrans timeout, Payment memeriksa Status API untuk `order_id` yang sama sebelum mencoba lagi. Status `404` berarti transaksi belum dibuat dan request dapat diulang dengan `order_id` yang sama.
- Webhook dijawab `200` hanya setelah notifikasi tersimpan. Midtrans mengulang notifikasi yang gagal paling banyak 5 kali dalam sekitar 6 jam, lalu berhenti.
- Cron Payment juga memeriksa Status API untuk transaksi `PENDING` yang sudah melewati `expiresAt`, agar webhook yang tidak sampai tetap terdeteksi. Midtrans juga menyarankan Status API untuk notifikasi yang datang terlambat atau tidak berurutan.
- Order menjalankan expiry dari Cron yang sama dengan relay: order `PENDING_PAYMENT` yang melewati `expiresAt` diproses dengan jalur release pada butir 1.

### 6. Anggaran Paket Gratis

| Sumber daya | Batas paket gratis | Pemakaian rancangan |
|---|---|---|
| Queues | 10.000 operasi per hari; satu pesan memakai 3 operasi (tulis, baca, hapus) dan setiap retry menambah 1 operasi baca | Minimal 9 operasi per checkout (3 event), cukup untuk sekitar 1.000 checkout per hari tanpa retry |
| Cron Triggers | 5 per akun; CPU 10 ms per eksekusi | 2 Cron: Order (relay, expiry, penyelesaian otomatis) dan Payment (relay, rekonsiliasi). Waktu tunggu jaringan dan database tidak dihitung sebagai CPU |
| Retensi pesan | 24 jam | Outbox menyimpan intent lebih lama dari retensi queue |

Angka ini diukur ulang sebelum code freeze. Jika uji beban Kelompok E melampaui batas, kelompok memutuskan paket berbayar lewat ADR baru.

## Sumber yang Diperiksa (2026-10-30)

- Cloudflare: [Queues pricing](https://developers.cloudflare.com/queues/platform/pricing/), [Queues limits](https://developers.cloudflare.com/queues/platform/limits/), [Queues JavaScript API](https://developers.cloudflare.com/queues/configuration/javascript-apis/), [delivery guarantees](https://developers.cloudflare.com/queues/reference/delivery-guarantees/), [Workers limits](https://developers.cloudflare.com/workers/platform/limits/).
- Midtrans: [Snap advanced feature (expiry, order_id)](https://docs.midtrans.com/docs/snap-advanced-feature), [HTTP notification](https://docs.midtrans.com/docs/https-notification-webhooks), [Get Transaction Status](https://docs.midtrans.com/reference/get-transaction-status).
- Dokumentasi Queues tidak menjamin urutan pesan. Aturan `aggregateVersion` dan transisi status monoton tetap diperlukan.

## Konsekuensi

- Memerlukan tabel outbox/inbox, satu Cron per service untuk relay, expiry dan rekonsiliasi, serta konfigurasi DLQ.
- Order tetap dapat dibuat saat Payment/broker sementara tidak tersedia karena intent ada pada outbox; respons tidak menjanjikan payment URL sudah tersedia.
- Catalog wajib menyediakan transisi reservasi atomik sebelum Order dapat diuji end-to-end. Sampai itu tersedia, Order memakai mock Catalog yang mengikuti kontrak.
- Otorisasi service memakai Client Credentials dengan scope `reserve:stock`, `commit:stock` dan `release:stock` ([kontrak](../contracts.md#6-kontrak-internal-catalog)).
- Test wajib mencakup proses mati sebelum publish, redelivery, stok terakhir bersamaan, timeout provider, cancel bersamaan dengan pembayaran sukses, expiry, dan pembayaran terlambat.

Lihat [katalog event](../events.md), [kontrak integrasi](../contracts.md), dan [kriteria penerimaan](../../requirements/acceptance-criteria.md).
