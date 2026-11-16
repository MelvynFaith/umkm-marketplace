# Status Integrasi Payment

**Diperbarui:** 2026-11-16

## Status provider dan deployment

Payment menggunakan Xendit Test Mode, dipilih pada 15 November 2026. Service sudah di-deploy dan diuji online. Smoke test mengamati autentikasi HTTP 200 dan invoice uji Rp10.000 berstatus `PENDING`; tidak ada transaksi sukses, callback sukses, atau commit stok yang tercatat. Rujukan perubahan integrasi: PR [#77](https://github.com/MelvynFaith/umkm-marketplace/pull/77).

Order dan Payment berkomunikasi melalui event `order.*` dan `payment.*`. Order tidak memanggil provider secara sinkron; tanggung jawab invoice, callback, status pembayaran, dan event hasil ada di Payment.

## Batas kedaluwarsa

Order menetapkan `expiresAt` dari reservasi Catalog. Payment wajib membuat transaksi provider yang kedaluwarsa pada waktu yang sama dan tidak memperpanjang jendela pembayaran. Smoke test invoice berstatus `PENDING` tidak dengan sendirinya membuktikan perilaku expiry, callback pembayaran sukses, atau commit stok; skenario tersebut perlu diuji sebelum mengandalkan alur end-to-end.

`commitDeadline` Catalog hanya memberi tenggang untuk menerima dan memproses pembayaran yang terjadi sebelum `expiresAt`; nilai itu bukan waktu tambahan untuk memulai pembayaran.

## Langkah hardening sebelum deploy berikutnya

Perubahan pada branch integrasi menambahkan konfirmasi callback Xendit, penolakan invoice yang
nominal/referensinya tidak cocok, expiry invoice saat order dibatalkan, serta guard untuk event
`order.created` yang sudah kedaluwarsa. Perubahan source tersebut belum tercakup dalam smoke test
online di atas dan harus dideploy sebelum dianggap terverifikasi.

1. Validasi konfigurasi lokal dengan `npm run deploy:payment:prepare`; perintah ini hanya
   memeriksa keberadaan secret dan tidak menampilkannya.
2. Terapkan migrasi Payment yang masih pending setelah meninjau database target.
3. Set `XENDIT_SECRET_KEY` dan `XENDIT_CALLBACK_TOKEN` sebagai Worker secrets pada Worker
   Payment yang benar; jangan menaruhnya di `vars`.
4. Di Xendit Dashboard Test Mode, daftarkan `https://<gateway>/webhooks/xendit`.
5. Deploy Payment dan Gateway bersama pemilik Gateway, lalu uji `/payments/health`, invoice
   dengan masa berlaku singkat, callback valid/duplikat, callback mismatch, dan pembatalan.
6. Untuk `requires_reconciliation`, operator memeriksa invoice lalu melakukan refund manual
   melalui Xendit Dashboard dan mencatat hasilnya di kanal operasional tim.

## Referensi

- [Dokumen desain Order](../design/order-service.md)
- [Implementasi client Xendit](../../services/payment/src/lib/xendit-client.ts)
- [Kontrak event](../architecture/events.md)
- [PR #77: integrasi Xendit Test Mode](https://github.com/MelvynFaith/umkm-marketplace/pull/77)
