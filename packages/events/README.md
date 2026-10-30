# Event Contracts

Kontrak mesin untuk event Order dan Payment (AR-02). Aturan pengiriman, outbox/inbox, dan retry ada di [ADR-0006](../../docs/architecture/adr/0006-checkout-and-event-reliability.md); daftar event dan alur status ada di [katalog event](../../docs/architecture/events.md).

| Event | Producer | Consumer | Schema | Contoh |
|---|---|---|---|---|
| `order.created` | Order | Payment | [schema](schemas/order.created.schema.json) | [contoh](examples/order.created.json) |
| `order.cancelled` | Order | Payment | [schema](schemas/order.cancelled.schema.json) | [contoh](examples/order.cancelled.json) |
| `payment.succeeded` | Payment | Order | [schema](schemas/payment.succeeded.schema.json) | [contoh](examples/payment.succeeded.json) |
| `payment.failed` | Payment | Order | [schema](schemas/payment.failed.schema.json) | [contoh](examples/payment.failed.json) |
| `payment.expired` | Payment | Order | [schema](schemas/payment.expired.schema.json) | [contoh](examples/payment.expired.json) |

Setiap schema memakai [envelope](schemas/envelope.schema.json) yang sama dan definisi bersama di [definitions](schemas/definitions.schema.json). Format: JSON Schema 2020-12. Field yang tidak dikenal ditolak, baik di envelope maupun di `data`.

## Aturan

- `aggregateId` sama dengan `data.orderId` untuk `order.*` dan `data.paymentId` untuk `payment.*`.
- Uang selalu integer rupiah dengan `currency` `IDR`.
- Event tidak memuat email, token, credential, atau data kartu.
- Perubahan yang tidak kompatibel menambah file schema dengan `version` baru. Versi lama tetap diterima consumer sampai semua producer berpindah.
- Perubahan schema memerlukan persetujuan owner producer dan owner consumer.

## Pengujian

`tests/event-schemas.test.ts` memvalidasi setiap contoh terhadap schema-nya, serta memeriksa penolakan field wajib yang hilang, field tidak dikenal, tipe event yang salah, dan nilai uang yang tidak valid.

Validasi saat runtime di Workers tidak boleh memakai `new Function`, yang dipakai Ajv saat compile. Owner Order dan Payment memakai validator yang dibuat saat build (Ajv standalone code) ketika consumer diimplementasikan.
