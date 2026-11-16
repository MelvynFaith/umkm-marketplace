# Status Integrasi Payment

**Diperbarui:** 2026-11-16

## Status provider dan deployment

Payment menggunakan Xendit Test Mode, dipilih pada 15 November 2026. Service sudah di-deploy dan diuji online. Smoke test mengamati autentikasi HTTP 200 dan invoice uji Rp10.000 berstatus `PENDING`; tidak ada transaksi sukses, callback sukses, atau commit stok yang tercatat. Rujukan perubahan integrasi: PR [#77](https://github.com/MelvynFaith/umkm-marketplace/pull/77).

Order dan Payment berkomunikasi melalui event `order.*` dan `payment.*`. Order tidak memanggil provider secara sinkron; tanggung jawab invoice, callback, status pembayaran, dan event hasil ada di Payment.

## Batas kedaluwarsa

Order menetapkan `expiresAt` dari reservasi Catalog. Payment wajib membuat transaksi provider yang kedaluwarsa pada waktu yang sama dan tidak memperpanjang jendela pembayaran. Smoke test invoice berstatus `PENDING` tidak dengan sendirinya membuktikan perilaku expiry, callback pembayaran sukses, atau commit stok; skenario tersebut perlu diuji sebelum mengandalkan alur end-to-end.

`commitDeadline` Catalog hanya memberi tenggang untuk menerima dan memproses pembayaran yang terjadi sebelum `expiresAt`; nilai itu bukan waktu tambahan untuk memulai pembayaran.

## Referensi

- [Dokumen desain Order](../design/order-service.md)
- [Implementasi client Xendit](../../services/payment/src/lib/xendit-client.ts)
- [Kontrak event](../architecture/events.md)
- [PR #77: integrasi Xendit Test Mode](https://github.com/MelvynFaith/umkm-marketplace/pull/77)
