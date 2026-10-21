# ADR-0004: Order dan Payment Terpisah lewat Event

- **Status:** Accepted (pola diwajibkan topik; pilihan broker di ADR-0005)
- **Tanggal:** 2026-10-21
- **Kebutuhan terkait:** AR-02, C-03, NFR-REL-03

## Konteks

Topik Kelompok D mewajibkan order terpisah dari pembayaran secara event-driven. Mata kuliah mewajibkan minimal satu mekanisme komunikasi asinkron. Pembayaran bergantung pada pihak eksternal (Midtrans) yang lambat dan dapat gagal; jika Order memanggil Payment secara sinkron, gangguan pembayaran menghentikan pembuatan order.

## Opsi yang Dipertimbangkan

1. Order memanggil Payment lewat REST secara sinkron
2. Order dan Payment bertukar event lewat message broker
3. Payment membaca tabel order langsung di database

## Keputusan

Order Service dan Payment Service hanya berkomunikasi lewat event melalui message broker. Daftar event ada di [katalog event](../events.md).

- Order menerbitkan `order.created` dan `order.cancelled`.
- Payment menerbitkan `payment.succeeded`, `payment.failed`, dan `payment.expired`.
- Consumer idempoten karena pengiriman at-least-once.
- Consumer tidak memiliki URL publik.

Opsi 1 ditolak karena membuat ketersediaan Order bergantung pada Payment. Opsi 3 ditolak karena melanggar kepemilikan data per service ([ADR-0002](0002-database-neon.md)).

## Konsekuensi

- Order tetap dapat dibuat saat Payment atau Midtrans terganggu.
- Status order bersifat eventual consistent; ada jeda singkat setelah pembayaran.
- Perlu penanganan event ganda, urutan event, dan event yang gagal diproses.
- Penguji perlu skenario untuk keterlambatan dan duplikasi event.
