# Rencana Uji Online Order dan Payment

**Status:** Siap dipakai setelah Payment dideploy. Disusun 16 November 2026 oleh pemilik Order. Ini pemeriksaan pengembang, bukan pengujian independen Kelompok E.

**Kebutuhan:** FR-ORD-04, FR-ORD-06, FR-ORD-09, FR-ORD-10, FR-PAY-01 sampai 04, FR-CAT-06, NFR-SEC-05, NFR-REL-03 sampai 05. **Keputusan:** [ADR-0004](../architecture/adr/0004-order-payment-event-driven.md), [ADR-0006](../architecture/adr/0006-checkout-and-event-reliability.md), [ADR-0009](../architecture/adr/0009-seller-onboarding-and-order-completion.md).

Rencana ini menguji alur dari checkout sampai `COMPLETED` di production dengan Xendit Test Mode. Order sudah terbukti online untuk checkout, cancel, rebutan stok dan expiry ([hasil 14 November](session-12-order/README.md#hasil-run-online-2026-11-14)). Bagian yang tersisa bergantung pada Payment.

## Syarat kontrak untuk Payment

Periksa butir ini pada kode Payment sebelum deploy. Order hanya menerima event `payment.*` dan tidak memanggil Payment secara langsung.

| No | Syarat | Dasar |
|---|---|---|
| K1 | Event `payment.succeeded`, `payment.failed` dan `payment.expired` mengikuti schema v1 di [packages/events](../../packages/events/README.md): `producer` `payment-service`, `version` 1, `eventId`, `correlationId` dan `aggregateId` berupa UUID, serta `data.orderId` dan `data.paymentId` berupa UUID. `amount` berupa integer rupiah dengan `currency` `IDR`. `paidAt` wajib untuk `succeeded`, dan `reason` (`DENIED`, `CANCELLED` atau `FAILED`) wajib untuk `failed`. | `parsePaymentEvent` di `services/order/src/events.ts`. Event yang tidak valid di-ACK dan hanya dicatat di log, sehingga pembayaran tersebut hilang tanpa retry |
| K2 | `amount` pada `payment.succeeded` adalah jumlah yang benar-benar dibayar dan sama dengan `totalAmount` order. | Order menandai order untuk rekonsiliasi bila jumlah berbeda (ADR-0006) |
| K3 | Callback provider diautentikasi (token callback Xendit dibandingkan secara constant-time). Status dan jumlah dikonfirmasi ke API provider sebelum event diterbitkan. | NFR-SEC-05, FR-PAY-03 |
| K4 | Transaksi provider kedaluwarsa paling lambat pada `expiresAt` order. Order yang sudah lewat `expiresAt` tidak mendapat transaksi baru. | [Desain Order](../design/order-service.md), FR-ORD-06 |
| K5 | `order.cancelled` menutup transaksi provider yang masih aktif agar pembeli tidak dapat membayar order yang sudah batal. Pembayaran yang tetap masuk ditandai untuk rekonsiliasi dan tidak menerbitkan `payment.succeeded`. | ADR-0006 |
| K6 | Callback yang sama diproses sekali. Pengiriman ulang event memakai `eventId` yang sama agar inbox Order menyerapnya. | NFR-REL-03, NFR-REL-05 |
| K7 | Secret Test Mode disimpan sebagai secret Worker, bukan di `vars` pada `wrangler.jsonc`. | C-10, NFR-SEC-08 |
| K8 | Antrean `order-events` sudah menerima `order.created` sejak 12 November tanpa consumer. Sebelum consumer Payment diaktifkan, kosongkan antrean, atau pastikan Payment tidak membuat transaksi untuk order yang sudah batal atau kedaluwarsa. | K4, K5 |
| K9 | `GET /payments?orderId=` hanya melayani buyer pemilik order dan mengembalikan URL pembayaran. Halaman pesanan frontend menerima host checkout Xendit. | FR-PAY-02, tautan `pay` pada respons Order |

### Tindak lanjut review, 16 November 2026

Perbaikan pada branch fix/xendit-integration-readiness mencakup konfirmasi invoice API dan jumlah, lock/dedupe/outbox, penolakan invoice untuk order kedaluwarsa, penutupan invoice terminal oleh Cron dengan retry, pemulihan invoice setelah respons hilang, secret Test Mode di Worker, dukungan host checkout frontend, OpenAPI callback/health dan koleksi Postman Xendit. Tes regresi terisolasi memeriksa kontrak event langsung dengan parsePaymentEvent Order. Ini belum bukti deployment atau hasil OP-01 sampai OP-09 online. Kredensial Xendit Test Mode operator perlu tersedia secara privat sebelum deploy.

### Hasil tinjauan awal, 16 November 2026 (historis; sebelum perbaikan)

Tinjauan baca-saja terhadap branch `feat/order-event-integration` (commit `847364e`, belum ada PR):

| Syarat | Temuan |
|---|---|
| K7 | `services/payment/wrangler.jsonc` menaruh placeholder `XENDIT_SECRET_KEY` dan `XENDIT_CALLBACK_TOKEN` di `vars`. Jika dideploy apa adanya, Worker memakai key palsu dan memilih client Xendit asli karena variabelnya terisi. Hapus kedua nilai dari `vars`, lalu pasang sebagai secret. |
| K3 | `/webhooks/xendit` memverifikasi token secara constant-time, tetapi status langsung diambil dari body callback tanpa konfirmasi ke API invoice, padahal `getInvoice` sudah tersedia. Jumlah yang dibayar juga tidak dibandingkan dengan `payment.amount`. Akibatnya pemeriksaan jumlah di Order (K2) tidak pernah melihat selisih, karena event memakai jumlah dari database Payment. |
| K4, K8 | `invoice_duration` minimal 60 detik walaupun `expiresAt` sudah lewat, dan consumer `order.created` tidak memeriksa `expiresAt`. Order lama dari antrean dapat memperoleh invoice yang masih bisa dibayar. |
| K5 | Pembatalan order mengubah status payment menjadi `CANCELLED`, tetapi invoice Xendit tidak di-expire. Pembeli masih dapat membayar, lalu kasusnya berakhir sebagai rekonsiliasi manual. |
| K1, K6 | Event dibangun oleh `buildPaymentEvent` yang sama dengan jalur Midtrans, dan webhook memakai kunci dedupe `xendit:<invoice>:<status>`. Setelah PR dibuka, periksa ulang dengan tes kontrak terhadap `parsePaymentEvent`. |
| Dokumentasi | `services/payment/openapi.yaml` belum memuat `/webhooks/xendit` dan masih menjelaskan Midtrans. Lab 11 meminta setiap anggota mendokumentasikan minimal tiga endpoint servicenya beserta skema dan kode error. |

## Persiapan

1. Payment dideploy dengan secret Test Mode. Binding `PAYMENT` terpasang di Gateway, dan consumer `order-events` aktif setelah K8 ditangani.
2. URL callback di dashboard Xendit Test Mode menunjuk ke `<gateway>/webhooks/xendit`.
3. Pastikan `node scripts/check-production.mjs` lulus. Skrip tersebut juga memeriksa health Payment dan penolakan webhook Xendit tanpa callback token.
4. Siapkan produk uji dengan stok yang diketahui, misalnya Produk Uji Order dengan stok 10. Catat `onHand`, `reserved` dan `available` sebelum setiap skenario.
5. Siapkan token Buyer A, Buyer B dan seller pemilik toko di `.local/`. Token tidak disimpan di Git.

## Skenario

| ID | Langkah | Hasil yang diharapkan |
|---|---|---|
| OP-01 | Buyer A checkout satu unit, membuka `GET /payments?orderId=`, lalu membayar di halaman Xendit Test Mode | Payment mengembalikan URL Xendit. Setelah dibayar, order menjadi `PAID` dalam beberapa detik dengan `paidAt` terisi. Stok berubah dari `onHand` N, `reserved` 1 menjadi `onHand` N-1, `reserved` 0 |
| OP-02 | Jalankan [koleksi setelah pembayaran](../../postman/order-paid-flow.postman_collection.json) dengan `paid_order_id` dari OP-01 | 15 request lulus: BOLA `404`, cancel `PAID` ditolak `409`, peran salah `403`, ship lalu complete `200`, pengulangan aksi `200` tanpa efek |
| OP-03 | Buyer B membuka `GET /payments?orderId=` milik Buyer A | `404`; tidak ada URL pembayaran |
| OP-04 | Kirim ulang callback sukses yang sama (fitur resend Xendit atau replay request dengan token valid) | Respons duplikat. Order tetap `PAID`, tidak ada event kedua yang berefek, dan stok tidak berkurang lagi |
| OP-05 | Kirim callback dengan token salah atau tanpa token | `401`; status payment dan order tidak berubah |
| OP-06 | Checkout lalu biarkan invoice kedaluwarsa tanpa membayar | Order menjadi `EXPIRED`, baik karena `payment.expired` maupun Cron pada `commitDeadline`. Reservasi lepas tepat satu kali dan URL pembayaran tidak dapat dipakai |
| OP-07 | Checkout lalu buyer membatalkan sebelum membayar, kemudian coba buka URL pembayaran | Order `CANCELLED` dan stok kembali. Invoice tidak dapat dibayar (K5). Jika tetap terbayar, payment ditandai rekonsiliasi dan order tidak menjadi `PAID` |
| OP-08 | Jika Test Mode menyediakan simulasi pembayaran gagal, gunakan simulasi tersebut | Order menjadi `CANCELLED` dengan alasan `PAYMENT_FAILED` dan stok kembali |
| OP-09 | Periksa log Worker Order selama OP-01 sampai OP-08 | Tidak ada pesan `unexpected type`, `invalid envelope` atau `invalid amount` dari consumer `order-service` (K1) |

Penyelesaian otomatis 3 hari setelah `SHIPPED` (FR-ORD-10) tidak praktis diuji online dalam satu sesi. Bagian ini diuji otomatis di `tests/order-events.test.ts`, dan Cron yang sama terbukti berjalan online lewat expiry.

## Setelah uji

- Catat waktu, ID order, stok sebelum dan sesudah, serta hasil setiap skenario di [panduan Order](session-12-order/README.md).
- Perbarui kolom implementasi SRS untuk FR-ORD-04/09/10, FR-PAY-01 sampai 04, NFR-SEC-05 dan NFR-REL-03 sampai 05, lalu laporan dan dokumen desain Order.
- Kembalikan stok produk uji ke nilai awal dan hapus token lokal.
