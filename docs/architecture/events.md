# Katalog Event

> **Status:** Draf. Nama, payload, dan broker dapat berubah. Kebutuhan dasarnya (AR-02) tetap.

Event menghubungkan Order Service dan Payment Service tanpa panggilan sinkron ([ADR-0004](adr/0004-order-payment-event-driven.md)).

## Aturan Umum

- Pengiriman at-least-once. Setiap consumer wajib idempoten dengan menyimpan `eventId` yang sudah diproses.
- Setiap event memakai envelope yang sama.
- Nama event memakai format `<domain>.<kejadian-lampau>`.
- Perubahan payload yang tidak kompatibel menaikkan `version`.

## Envelope

```json
{
  "eventId": "uuid",
  "type": "order.created",
  "version": 1,
  "occurredAt": "2026-10-21T10:00:00Z",
  "correlationId": "uuid dari request awal di gateway",
  "data": {}
}
```

## Daftar Event

| Event | Producer | Consumer | Isi `data` (draf) | Kunci idempotensi |
|---|---|---|---|---|
| `order.created` | Order | Payment | `orderId`, `buyerId`, `items[]`, `totalAmount`, `currency`, `expiresAt` | `orderId` |
| `order.cancelled` | Order | Payment | `orderId`, `reason` | `orderId` |
| `payment.succeeded` | Payment | Order | `orderId`, `paymentId`, `paidAt`, `amount` | `paymentId` |
| `payment.failed` | Payment | Order | `orderId`, `paymentId`, `reason` | `paymentId` |
| `payment.expired` | Payment | Order | `orderId`, `paymentId` | `paymentId` |

## Transisi Status Order

```mermaid
stateDiagram-v2
    [*] --> PENDING_PAYMENT: order dibuat, stok direservasi
    PENDING_PAYMENT --> PAID: payment.succeeded
    PENDING_PAYMENT --> CANCELLED: dibatalkan pembeli / payment.failed
    PENDING_PAYMENT --> EXPIRED: payment.expired
    PAID --> COMPLETED: pesanan selesai
    CANCELLED --> [*]: reservasi stok dilepas
    EXPIRED --> [*]: reservasi stok dilepas
    COMPLETED --> [*]
```

## Pertanyaan Terbuka

- Broker mana yang dipakai (Vercel Queues, Cloudflare Queues, atau lainnya)? Ditentukan di [ADR-0005](adr/0005-platform-hosting.md) setelah lab 10.
- Apakah diperlukan pola outbox agar penyimpanan order dan publikasi event atomik?
- Apakah Catalog perlu mengonsumsi `order.cancelled` untuk melepas reservasi, atau Order memanggil Catalog langsung?
