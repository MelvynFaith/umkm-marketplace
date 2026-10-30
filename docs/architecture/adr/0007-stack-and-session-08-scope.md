# ADR-0007: Stack Teknis dan Batas Implementasi Sesi 08

- **Status:** Accepted sebagai baseline teknis atas permintaan pengguna
- **Tanggal:** 2026-10-25
- **Pengambil keputusan:** Arahan Bambang untuk memilih stack; tidak menyatakan seluruh anggota sudah memberikan persetujuan
- **Kebutuhan terkait:** FR-AUTH-01 sampai 05, AR-01, FR-CAT-03 sampai 05, NFR-SEC-02 sampai 04, NFR-SEC-07/08, NFR-DOC-01/02

## Konteks

Prototipe pribadi awal memakai Express dan memerlukan JWT pada seluruh query serta mematikan introspection. Requirement kelompok meminta katalog publik dan introspection aktif. Pengguna meminta pilihan teknis yang jelas, lalu membatasi pekerjaan saat ini sampai sesi 08. Kode pribadi tetap menjadi referensi, bukan disalin seluruhnya sebagai implementasi kelompok.

## Keputusan

| Bagian | Pilihan |
|---|---|
| Bahasa dan tooling | TypeScript ESM; Node.js untuk tooling dan pengujian lokal |
| HTTP service | Hono pada Cloudflare Workers |
| Catalog | GraphQL Yoga, SDL dengan interface `Product`, tipe makanan dan pakaian, DataLoader per request |
| Data persisten | Neon PostgreSQL; driver `@neondatabase/serverless`, data dan role dipisahkan per service |
| Identitas | Google OpenID Connect, Authorization Code + PKCE S256, state dan nonce |
| Token aplikasi | JWT RS256, 15 menit, issuer/audience dan tipe klaim diverifikasi; private signing key hanya pada Auth |
| Provider pembayaran tahap lanjut | Midtrans Sandbox |
| Hosting dan broker tahap lanjut | Cloudflare Workers dan Cloudflare Queues, sesuai ADR-0005 |
| Frontend tahap lanjut | React + Vite + TypeScript, Static Assets bersama gateway |

Hono dan Yoga dipilih karena memiliki integrasi Workers. Konsep HTTP routing, resolver GraphQL, otorisasi dan kontrak tetap sama dengan materi; framework berbeda dari Express/Apollo di lab dan alasannya harus dijelaskan pada laporan.

## Yang Dikerjakan pada Sesi 08

- Auth Worker: login Google, callback, public JWKS, token aplikasi dan fondasi Client Credentials dengan scope baca katalog yang terdaftar.
- State login singkat disimpan dalam cookie terenkripsi, HttpOnly dan SameSite=Lax. Cookie memakai Secure pada HTTPS; tidak memakai MemoryStore lokal sebagai session store produksi.
- Role berasal dari konfigurasi akun tepercaya di server; identitas request tidak dapat menaikkan role. Role admin dapat diprovisi untuk fondasi token, tanpa UI pengelolaan admin.
- Catalog Worker: query publik dengan introspection, kategori makanan/pakaian, filter dan paginasi, serta mutation update produk yang memeriksa token, scope dan kepemilikan toko.
- API key partner di-hash, terikat satu toko, memiliki scope dan expiry; operasi awal hanya memperbarui `onHand` sesuai invariant stok.
- Adapter/migrasi awal Catalog tersedia untuk Neon; demo memory hanya untuk lingkungan lokal/test. Credential Google dan Neon asli tidak dianggap sudah terhubung sebelum diuji.
- Kontrak terstruktur disediakan untuk endpoint/operasi yang sudah masuk ruang lingkup ini. Kontrak sistem lengkap tetap berkembang.

Daftar status per kebutuhan ada di [catatan implementasi sesi 08](../../project/sesi-08-implementation.md).

## Yang Tetap Menunggu Tahap Berikutnya

Gateway dan deployment publik terpadu (sesi 09), Order, Payment, reservasi stok, consumer queue, outbox/inbox, frontend, CRUD toko/produk lengkap, serta registry admin multi-partner belum menjadi implementasi sesi 08. Detail keandalan checkout pada ADR-0006 tetap `Proposed`. mTLS cukup dicatat sebagai rancangan opsional; tidak diimplementasikan sekarang.

Pemilihan kategori awal makanan/pakaian dan IDR integer adalah baseline data. Batas checkout satu toko per order tetap usulan kontrak tahap Order. Penanggung jawab/reviewer anggota ditentukan bersama; ADR ini tidak menugaskan orang secara sepihak.

## Konsekuensi dan Validasi

- Kode JWT dan pengujian yang cocok dari prototipe dapat diadaptasi setelah menyesuaikan API dan akses publik kelompok.
- Pengujian harus mencakup query anonim, introspection standar, token salah/expired, scope, kepemilikan lintas toko, input negatif dan API key. Pengujian provider simulasi bukan bukti login Google sungguhan.
- Paket gratis adalah titik awal percobaan. Batas CPU Workers dan pemakaian Neon/Queues harus diukur, bukan dianggap otomatis cukup sampai UAS.
- Keputusan baseline ini tidak mengubah semua status requirement menjadi `Accepted` dan tidak menyatakan sistem lengkap siap deploy.

## Referensi

- [Hono pada Workers](https://hono.dev/docs/getting-started/cloudflare-workers)
- [GraphQL Yoga pada Workers](https://the-guild.dev/graphql/yoga-server/docs/integrations/integration-with-cloudflare-workers)
- [Neon serverless driver](https://neon.com/docs/serverless/serverless-driver)
