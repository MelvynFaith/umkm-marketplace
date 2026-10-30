# ADR-0005: Platform Hosting dan Message Broker

- **Status:** Accepted (pilihan baseline teknis; deployment belum dilakukan)
- **Tanggal:** 2026-10-21
- **Diputuskan:** 2026-10-25, atas arahan pengguna untuk memilih stack proyek
- **Kebutuhan terkait:** C-03, C-08, NFR-SEC-01, NFR-TEST-03

## Konteks

Sesi 08 menerima deployment di Render, Vercel, atau Cloudflare. Materi lab memakai ketiganya:

- Render: hosting utama lab 04, 06, dan 08.
- Vercel: alternatif di lab 04.
- Cloudflare: Workers di lab 08, dan disebut untuk message queue di lab 10.

Rancangan keamanan sesi 08 mengusulkan Vercel Services dan Vercel Queues. Pada 2026-10-25 pengguna meminta pilihan teknis yang dapat menjadi acuan implementasi. Pilihan platform dicatat sekarang, sementara pelaksanaan dibatasi pada fondasi keamanan sesi 08; gateway dan queue tetap tahap berikutnya.

## Opsi yang Dipertimbangkan

| Opsi | Hosting | Broker | Catatan |
|---|---|---|---|
| A | Vercel Services | Vercel Queues | Usulan awal sesi 08; perlu dicek batas free tier dan status ketersediaan fitur |
| B | Render | Cloudflare Queues atau broker terkelola lain | Paling dekat dengan lab 04, 06, 08 |
| C | Cloudflare Workers | Cloudflare Queues | Selaras dengan lab 08 opsi B dan kemungkinan lab 10 |
| D | Campuran | Sesuai kebutuhan | Gateway dan service di platform berbeda |

## Kriteria Keputusan

- Selaras dengan materi lab 09, 10, dan 13
- Mendukung minimal 2 service, gateway publik tunggal, dan consumer tanpa URL publik
- Pemakaian awal dapat dicoba pada paket gratis dan batasnya dapat diukur sebelum code freeze; tidak menganggap free tier pasti mencukupi sampai UAS
- Dukungan connection string Neon pooled
- Kemudahan akses bagi Kelompok E sebagai penguji sistem D

## Keputusan

Pilih **Cloudflare Workers** untuk gateway dan service terpisah, **Cloudflare Queues** untuk event Order-Payment pada tahap lanjut, serta **Neon PostgreSQL** untuk data persisten sesuai ADR-0002.

- Gateway menjadi pintu HTTP publik; Auth, Catalog, Order dan Payment memakai service bindings dengan akses publik dinonaktifkan saat deployment terpadu disiapkan.
- Setiap service tetap punya kode, kontrak, penyimpanan dan jadwal deploy sendiri. Service binding tidak menggantikan validasi token, scope dan kepemilikan data.
- Frontend React/Vite nantinya dapat disajikan sebagai Static Assets bersama gateway. Frontend belum menjadi pekerjaan sesi 08.
- Tahap awal memakai paket gratis untuk pengembangan dan pengukuran. Tidak ada deployment, pembelian paket atau persetujuan biaya melalui ADR ini.
- Detail runtime, keamanan dan batas sesi 08 dicatat di [ADR-0007](0007-stack-and-session-08-scope.md).

## Konsekuensi

- Workers Free membatasi CPU HTTP pada 10 ms per request. Ukur login/JWT, GraphQL dan operasi database sebelum menyimpulkan paket gratis mencukupi. Waktu menunggu jaringan dan waktu CPU berbeda.
- Queues Free mencakup 10.000 operasi per hari dan retensi pesan 24 jam. Operasi bukan jumlah pesan; retry dan ACK ikut memengaruhi pemakaian. Outbox/inbox dan rekonsiliasi tetap diperlukan.
- Koneksi Neon memakai driver yang sesuai Workers, tidak memakai koneksi TCP `pg` global tanpa pengelolaan lifetime. Transaksi interaktif dibuat dan ditutup dalam invocation yang sama.
- Item Vercel dalam rancangan lama (WAF, OIDC queue dan binding) menjadi catatan historis. Padanan yang dipakai adalah binding dan pengaturan keamanan Cloudflare yang diverifikasi saat tahap implementasinya tiba.
- Penilaian limit dan biaya dapat memerlukan peninjauan paket sebelum sesi 12. Perubahan keputusan berikutnya dicatat pada ADR baru; keputusan ini bukan janji biaya nol.

## Referensi

- [Service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/)
- [Batas Workers](https://developers.cloudflare.com/workers/platform/limits/)
- [Pemakaian Queues](https://developers.cloudflare.com/queues/platform/pricing/)
- [Neon serverless driver](https://neon.com/docs/serverless/serverless-driver)
