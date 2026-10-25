# ADR-0005: Platform Hosting dan Message Broker

- **Status:** Proposed
- **Tanggal:** 2026-10-21
- **Kebutuhan terkait:** C-03, C-08, NFR-SEC-01, NFR-TEST-03

## Konteks

Sesi 08 menerima deployment di Render, Vercel, atau Cloudflare. Materi lab memakai ketiganya:

- Render: hosting utama lab 04, 06, dan 08.
- Vercel: alternatif di lab 04.
- Cloudflare: Workers di lab 08, dan disebut untuk message queue di lab 10.

Rancangan keamanan sesi 08 mengusulkan Vercel Services dan Vercel Queues. Keputusan final ditunda sampai lab 09 (microservices) dan lab 10 (message queue) terbit, agar implementasi selaras dengan praktikum.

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
- Free tier cukup untuk masa pengujian sesi 12 sampai UAS
- Dukungan connection string Neon pooled
- Kemudahan akses bagi Kelompok E sebagai penguji sistem D

## Keputusan

Belum diputuskan. Target keputusan: setelah lab 10, sebelum sesi 11.

## Konsekuensi

Akan diisi setelah keputusan diambil. Item rancangan keamanan yang khusus Vercel (Vercel WAF, autentikasi OIDC Vercel Queues, service binding) menunggu ADR ini.
