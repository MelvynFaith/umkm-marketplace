# Marketplace UMKM Lokal

Proyek kelompok **Kelompok D** untuk mata kuliah **Web Service** (pembangun sistem) dan **Software Testing** (penguji sistem Kelompok C: reservasi klinik/layanan kesehatan). Sistem marketplace Kelompok D diuji oleh **Kelompok E**, sesuai rotasi pada materi.

> **Status:** Sesi 08 - inisialisasi proyek. Belum ada kode aplikasi. Arsitektur dan stack masih dapat berubah; setiap keputusan dicatat sebagai [ADR](docs/architecture/adr/).

## Ringkasan Sistem

Marketplace untuk UMKM lokal dengan dua kebutuhan arsitektur yang diwajibkan topik:

1. **Katalog fleksibel dengan GraphQL**: atribut produk berbeda per kategori, klien memilih field yang dibutuhkan.
2. **Order terpisah dari pembayaran (event-driven)**: Order Service dan Payment Service hanya berkomunikasi lewat event asinkron.

Arsitektur usulan (draf) ada di [docs/architecture/overview.md](docs/architecture/overview.md).

| Komponen | Protokol | Status |
|---|---|---|
| API Gateway | HTTP (proxy) | Direncanakan |
| Auth Service | REST + OAuth2 | Direncanakan |
| Catalog Service | GraphQL | Direncanakan |
| Order Service | REST | Direncanakan |
| Payment Service | REST + webhook | Direncanakan |
| Message broker | Event asinkron | Belum dipilih ([ADR-0005](docs/architecture/adr/0005-platform-hosting.md)) |
| Database | PostgreSQL (Neon) | Ditetapkan ([ADR-0002](docs/architecture/adr/0002-database-neon.md)) |

## Struktur Repository

```text
.
├─ gateway/        # API Gateway sistem kelompok
├─ services/       # Auth, Catalog, Order, Payment
├─ infra/          # Docker Compose dan konfigurasi deployment
├─ docs/           # Requirements, arsitektur, ADR, keamanan, timeline, laporan
└─ .github/        # CI, template issue dan pull request
```

## Dokumentasi

| Dokumen | Isi |
|---|---|
| [Analisis Kebutuhan (SRS)](docs/requirements/srs.md) | Kebutuhan fungsional, non-fungsional, batasan, dan traceability |
| [Kriteria Penerimaan](docs/requirements/acceptance-criteria.md) | Skenario keberhasilan dan penolakan yang dapat diuji |
| [Keselarasan Mata Kuliah](docs/course/course-alignment.md) | Pemetaan materi sesi dan lab ke proyek |
| [Arsitektur](docs/architecture/overview.md) | Arsitektur usulan dan katalog event |
| [Kontrak Antar-Service](docs/architecture/contracts.md) | Batas service, endpoint, autentikasi, dan data yang dipertukarkan |
| [Rancangan Gateway](docs/architecture/gateway-design.md) | Diagram, pembagian tanggung jawab, dan mitigasi single point of failure sesi 09 |
| [ADR](docs/architecture/adr/README.md) | Catatan keputusan arsitektur |
| [Rancangan Keamanan](docs/security/rancangan-keamanan-awal.md) | Tugas sesi 08 beserta revisinya |
| [Timeline](docs/project/timeline.md) | Jadwal sesi 08 sampai UAS dan deliverable |
| [Rencana Kolaborasi](docs/project/collaboration-plan.md) | Paket kerja, owner/reviewer, urutan review kontrak, dan milestone integrasi |
| [Kerangka Laporan](docs/report/outline.md) | Struktur laporan gabungan format jurnal |
| [Pengujian Kelompok C](docs/testing-kelompok-c/README.md) | Peran kami sebagai penguji sistem reservasi klinik |

## Menjalankan Sistem

Belum tersedia. Bagian ini akan berisi cara akses sistem, daftar endpoint, dan cara autentikasi paling lambat saat **code freeze sesi 12**.

## Kontribusi

Baca [CONTRIBUTING.md](CONTRIBUTING.md) untuk alur branch, format commit, dan proses review. Laporan celah keamanan mengikuti [SECURITY.md](SECURITY.md).

## Anggota Kelompok D

| Nama | NIM |
|---|---|
| Benaya Nathanael Yeroham | 5803024008 |
| Efraim Melvyn Rafelino Lahai | 5803024009 |
| Benedictus Erlangga | 5803024011 |
| Bambang Herlambang | 5803024019 |
