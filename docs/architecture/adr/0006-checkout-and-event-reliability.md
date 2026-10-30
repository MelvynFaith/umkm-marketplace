# ADR-0006: Siklus Reservasi dan Keandalan Event Checkout

- **Status:** Proposed
- **Tanggal:** 2026-10-25
- **Pengambil keputusan:** Menunggu review kelompok
- **Kebutuhan terkait:** FR-CAT-06, FR-ORD-02 sampai 06, FR-ORD-08, FR-PAY-01 sampai 04, NFR-REL-03 sampai 05

## Konteks

ADR-0004 menetapkan komunikasi Order-Payment lewat event. Detail reservasi, pembayaran terlambat dan kegagalan di antara penyimpanan data/penerbitan event perlu disepakati sebelum masing-masing anggota menulis implementasi. Baseline Cloudflare Workers/Queues dipilih pada ADR-0005, tetapi implementasi checkout/event menunggu tahap berikutnya; proposal ini tidak mengubah ADR-0002 sampai 0004.

## Opsi yang Dipertimbangkan

1. Simpan order lalu publish langsung, deduplikasi best-effort di memory.
2. Transactional outbox di producer dan inbox di consumer, dengan transisi status dan operasi stok idempoten.

## Keputusan yang Diusulkan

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

## Konsekuensi

- Memerlukan tabel outbox/inbox dan worker retry/rekonsiliasi selain handler HTTP.
- Order tetap dapat dibuat saat Payment/broker sementara tidak tersedia karena intent ada pada outbox; respons tidak menjanjikan payment URL sudah tersedia.
- Penyedia broker, runtime worker, strategi scheduling, expiry provider dan otorisasi service tetap perlu diverifikasi sebelum ADR diubah menjadi `Accepted`.
- Test wajib mencakup proses mati sebelum publish, redelivery, stock terakhir bersamaan, timeout provider, cancel/expiry dan late success.

Lihat [katalog event](../events.md), [kontrak integrasi](../contracts.md), dan [kriteria penerimaan](../../requirements/acceptance-criteria.md).
