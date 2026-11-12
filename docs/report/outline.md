# Kerangka Laporan Gabungan

Draf sumber LaTeX dan PDF berada di [folder laporan](../../laporan/README.md). Draf mencatat pengembangan sampai sesi 08 dan menyediakan bagian untuk kontribusi penguji; hasil independen belum diisi.

Satu laporan per sistem dalam format jurnal ilmiah. Laporan untuk sistem D ditulis bersama Kelompok E sebagai penguji. Laporan untuk sistem reservasi klinik C ditulis bersama Kelompok C sebagai pembangun, dengan D sebagai penguji.

**Penanda untuk laporan sistem D:** [D] ditulis Kelompok D sebagai pembangun · [E] ditulis Kelompok E sebagai penguji · [D+E] ditulis bersama.

| Bagian | Penulis | Sumber di repository |
|---|---|---|
| 1. Abstrak | D+E | |
| 2. Pendahuluan | D+E | [SRS](../requirements/srs.md) bagian 1 |
| 3. Tinjauan Pustaka | D+E | Referensi sesi kuliah ([keselarasan mata kuliah](../course/course-alignment.md)) |
| 4. Metode Pengembangan | D | |
| 4.1 Arsitektur Sistem | D | [Arsitektur](../architecture/overview.md), [katalog event](../architecture/events.md) |
| 4.2 Teknologi | D | [ADR-0002](../architecture/adr/0002-database-neon.md), [ADR-0005](../architecture/adr/0005-platform-hosting.md), [ADR-0007](../architecture/adr/0007-stack-and-session-08-scope.md) |
| 4.3 Justifikasi Pilihan Protokol | D | [ADR-0003](../architecture/adr/0003-katalog-graphql.md), [ADR-0004](../architecture/adr/0004-order-payment-event-driven.md) |
| 4.4 Implementasi Keamanan | D | [Rancangan keamanan](../security/rancangan-keamanan-awal.md), NFR-SEC-* |
| 5. Metode Pengujian | E | Test plan Kelompok E |
| 6. Hasil & Pembahasan | | |
| 6.1 Hasil Implementasi | D | URL deployment, OpenAPI, SDL, README |
| 6.2 Hasil Pengujian | E | Issue bug report |
| 6.3 Pembahasan Bersama | D+E | Issue bug report dan perbaikannya |
| 7. Kesimpulan | D+E | |
| 8. Daftar Pustaka | D+E | |

## Dokumen Desain Individual (UAS)

Terpisah dari laporan gabungan. Setiap anggota menulis dokumen desain untuk komponen yang ia miliki ([pembagian komponen](../project/collaboration-plan.md#paket-kerja), C-11). Isi minimal: pilihan protokol, strategi keamanan, dan trade-off arsitektur komponen tersebut. Bahan utamanya adalah ADR, kontrak, dan SRS bagian komponen terkait.

| Komponen | Dokumen |
|---|---|
| Order Service | [design/order-service.md](../design/order-service.md) |

## Referensi Utama dari Mata Kuliah

- Sam Newman, *Building Microservices*, 2nd Ed.
- Roy T. Fielding, *Architectural Styles and the Design of Network-based Software Architectures*
- Leonard Richardson & Sam Ruby, *RESTful Web APIs*
- Thomas Erl, *SOA Principles of Service Design*
- Eric Brewer, "CAP Twelve Years Later", IEEE Computer, 2012
- IETF RFC 9700, *OAuth 2.0 Security Best Current Practice*
- IETF RFC 7636, *Proof Key for Code Exchange (PKCE)*
