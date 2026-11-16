# Katalog Event

> **Status:** Draf v0.3, 2026-10-30. Aturan keandalan mengikuti [ADR-0006](adr/0006-checkout-and-event-reliability.md) (Accepted). Kontrak mesin setiap event ada di [packages/events](../../packages/events/README.md) (JSON Schema 2020-12, diperiksa CI). Broker Cloudflare Queues dipilih pada ADR-0005. Order menerbitkan `order.created`/`order.cancelled` ke queue `order-events` dan mengonsumsi `payment-events`; Payment melakukan sebaliknya. Di production, queue `order-events`, `payment-events` dan DLQ tersedia dan dipakai Order sejak 12 November 2026; consumer `order-events` di Payment aktif setelah Payment dideploy. Kebutuhan dasarnya (AR-02) tetap.

Event menghubungkan Order Service dan Payment Service tanpa panggilan sinkron ([ADR-0004](adr/0004-order-payment-event-driven.md)).

## Aturan Umum

- Pengiriman at-least-once. Inbox memiliki unique key `(consumerName, eventId)` dan disimpan atomik dengan perubahan bisnis; ACK setelah commit.
- Producer menyimpan perubahan bisnis dan outbox atomik; relay dapat mengirim ulang event dengan `eventId` yang sama. Detail di [ADR-0006](adr/0006-checkout-and-event-reliability.md).
- Event autentik melalui broker dan principal yang berizin, bukan diterima dari body request pengguna. Consumer memvalidasi envelope, version, producer dan payload sebelum efek bisnis.
- Setiap event memakai envelope yang sama.
- Nama event memakai format `<domain>.<kejadian-lampau>`.
- Perubahan payload yang tidak kompatibel menaikkan `version`.

## Envelope

```json
{
  "eventId": "uuid",
  "type": "order.created",
  "version": 1,
  "occurredAt": "2026-10-25T10:00:00Z",
  "correlationId": "uuid dari request awal di gateway",
  "producer": "order-service",
  "aggregateId": "uuid: orderId untuk order.*, paymentId untuk payment.*",
  "aggregateVersion": 1,
  "data": {}
}
```

## Daftar Event

| Event | Producer | Consumer | Isi `data` | Identitas bisnis |
|---|---|---|---|---|
| `order.created` | Order | Payment | `orderId`, `buyerId`, `shopId`, `reservationId`, `items[]`, `totalAmount`, `currency`, `expiresAt` | `orderId` untuk satu transaksi payment MVP |
| `order.cancelled` | Order | Payment | `orderId`, `reason` (`BUYER_CANCELLED` / `EXPIRED` / `PAYMENT_FAILED`), `reservationId` | `orderId` dan transisi status, bukan dedupe seluruh event order |
| `payment.succeeded` | Payment | Order | `orderId`, `paymentId`, `paidAt`, `amount`, `currency` | `paymentId` dan transisi status |
| `payment.failed` | Payment | Order | `orderId`, `paymentId`, `reason` (`DENIED` / `CANCELLED` / `FAILED`), `amount`, `currency` | `paymentId` dan transisi status |
| `payment.expired` | Payment | Order | `orderId`, `paymentId`, `amount`, `currency` | `paymentId` dan transisi status |

`version` adalah versi schema event; `aggregateVersion` meningkat untuk perubahan pada satu aggregate dari producer yang sama. Identitas bisnis di tabel tidak menggantikan inbox `eventId`: bila semua event payment dengan `paymentId` sama dibuang setelah event pertama, perubahan status sah berikutnya bisa hilang. Event lama dapat diabaikan untuk proyeksi hanya jika versi yang lebih baru sudah membawa state lengkap, bukan hanya karena datang terlambat. Catat gap versi untuk retry/rekonsiliasi.

## Contoh Payload

Contoh untuk setiap event ada di [packages/events/examples](../../packages/events/examples/). Semua ID berformat UUID, kecuali `buyerId`, `shopId` dan `productId` yang mengikuti ID Auth dan Catalog.

Contoh tersebut sintetis. `buyerId`, `shopId`, harga dan reservasi berasal dari data server, bukan request klien. Semua uang integer rupiah; `items` harus satu toko, jumlah/subtotal konsisten. Event tidak memuat credential atau data kartu. Payment memakai buyerId dari event ini untuk mengotorisasi endpoint lookup URL pembayaran; tidak memanggil Order secara sinkron.

## Pekerjaan Consumer dan Efek Eksternal

Pada `order.created`, Payment menyimpan inbox dan pekerjaan transaksi/proyeksi secara durable sebelum ACK. Worker memanggil provider di luar transaksi SQL; gunakan orderId stabil dan cek status transaksi bila hasil request timeout tidak pasti. Jangan menandai pekerjaan selesai sebelum hasil tersimpan. Redelivery inbox yang sudah selesai cukup di-ACK; pekerjaan provider yang tertunda tetap dijalankan worker.

Jika `order.cancelled` datang lebih dulu dari `order.created`, simpan tombstone status terminal; event create yang terlambat tidak membuka payment baru. Jika payment sudah berhasil, pembatalan diperlakukan sebagai konflik rekonsiliasi, bukan membalikkan transaksi secara diam-diam. Retry event gagal sementara memakai backoff; kegagalan permanen tersimpan pada DLQ/tabel gagal untuk review dan replay terkontrol.

## Transisi Status Order

```mermaid
stateDiagram-v2
    [*] --> PENDING_PAYMENT: order dibuat, stok direservasi
    PENDING_PAYMENT --> PAID: payment.succeeded dan stok COMMITTED
    PENDING_PAYMENT --> CANCELLED: dibatalkan pembeli / payment.failed
    PENDING_PAYMENT --> EXPIRED: payment.expired
    PAID --> SHIPPED: seller menandai dikirim
    SHIPPED --> COMPLETED: pembeli mengonfirmasi / otomatis 3 hari
    CANCELLED --> [*]: reservasi stok dilepas
    EXPIRED --> [*]: reservasi stok dilepas
    COMPLETED --> [*]
```

Transisi `SHIPPED` dan `COMPLETED` tidak menerbitkan event untuk Payment, sesuai [ADR-0009](adr/0009-seller-onboarding-and-order-completion.md).

State diagram menggambarkan jalur normal. Order memverifikasi orderId, amount dan currency terhadap snapshot, lalu melakukan commit stok idempoten sebelum mengonfirmasi PAID. Jika commit gagal akibat expiry/pelepasan atau status terminal, tandai `requiresReconciliation`; jangan menghidupkan order secara otomatis. `payment.failed` atau `payment.expired` tidak boleh menurunkan PAID/COMPLETED. Pembayaran sukses setelah CANCELLED/EXPIRED disimpan untuk tindak lanjut operator, refund otomatis tetap di luar scope. Lihat aturan race/kompensasi [ADR-0006](adr/0006-checkout-and-event-reliability.md).

## Pertanyaan Terbuka

- Broker baseline: Cloudflare Queues, sesuai [ADR-0005](adr/0005-platform-hosting.md). Queue/consumer belum diimplementasikan pada sesi 08.
- [ADR-0006](adr/0006-checkout-and-event-reliability.md) sudah Accepted: outbox/inbox, relay dengan `ctx.waitUntil` dan Cron setiap menit, `max_retries = 5` dengan DLQ, serta Catalog sebagai penentu pemenang cancel dan pembayaran.
- Retensi inbox (`(consumerName, eventId)`) ditetapkan pemilik consumer; minimal lebih lama dari retensi queue 24 jam.
- Producer dan consumer memvalidasi event terhadap schema di [packages/events](../../packages/events/README.md). Perubahan yang tidak kompatibel menaikkan `version` dan memerlukan persetujuan owner consumer.
