# Dokumen Desain: Order Service

**Tanggal:** 2026-11-16

**Status:** Implementasi Order dideploy dan diuji online; Payment dideploy dan diuji online dengan Xendit Test Mode.

## Batas tanggung jawab

Order mengelola checkout, snapshot harga, status order, serta reservasi stok melalui Catalog. Order dan Payment berkomunikasi lewat event `order.*` dan `payment.*`; Order tidak memanggil provider pembayaran secara sinkron.

Peralihan provider Payment ke Xendit Test Mode tidak mengubah rancangan atau kode Order. Status deployment dan pengujian provider dicatat pada [status integrasi Payment](../project/payment-gateway-integration.md).

## Batas pembayaran

Order mengambil `expiresAt` dari reservasi Catalog dan menyimpan nilai yang sama. Payment wajib membuat transaksi provider yang kedaluwarsa pada `expiresAt`; `commitDeadline` hanya tenggang bagi event pembayaran yang sah untuk tiba dan di-commit, bukan tambahan waktu untuk memulai pembayaran.

Payment sudah diuji online setelah deployment. Sebelum menyimpulkan perilaku expiry telah terverifikasi, cocokkan waktu kedaluwarsa transaksi Xendit dengan `expiresAt` pada skenario uji yang memang menguji expiry. Pemeriksaan ini milik Payment dan tidak memerlukan perubahan Order.

## Status implementasi

Checkout, pembacaan order, pembatalan, rebutan stok terakhir, dan expiry oleh Cron diuji online pada 14 November 2026 menggunakan akun Google asli. Koleksi Order lulus 22 request dan 51 assertion; tiga putaran rebutan unit terakhir menghasilkan satu checkout berhasil dan satu `STOCK_CONFLICT` setiap putaran. Order yang tidak dibayar berubah menjadi `EXPIRED` setelah `commitDeadline` dan reservasinya dilepas. Rincian tercatat pada [PR #73](https://github.com/MelvynFaith/umkm-marketplace/pull/73).

Payment dideploy dan diuji online dengan Xendit Test Mode; rincian integrasi ada pada [PR #77](https://github.com/MelvynFaith/umkm-marketplace/pull/77). Pengujian Payment tidak mengubah rancangan atau kode Order.
