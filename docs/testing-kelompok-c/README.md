# Pengujian Sistem Kelompok C

> **Status:** Placeholder. Detail sistem Kelompok C belum diterima.

Untuk mata kuliah Software Testing, Kelompok D menguji sistem milik **Kelompok C**. Sistem marketplace Kelompok D sendiri diuji oleh **Kelompok E**, sesuai rotasi pada materi.

## Sistem yang Diuji

**Topik Kelompok C:** sistem reservasi klinik/layanan kesehatan. Kebutuhan topik yang perlu menjadi fokus pengujian:

- Keamanan data sensitif, termasuk autentikasi dan pembatasan akses sesuai mekanisme mTLS/OAuth2 yang diterapkan
- Ketepatan notifikasi jadwal asinkron dan perlindungan data penerimanya

Batasan arsitektur minimal yang juga berlaku untuk Kelompok C: minimal 2 service, 1 komunikasi asinkron, 1 keamanan lanjutan, 1 protokol selain REST. Test plan final mengikuti kontrak dan dokumentasi sistem yang diberikan Kelompok C; jangan mengasumsikan endpoint atau teknologi tertentu sebelum diterima.

## Rencana Isi Folder

| Dokumen | Target | Rubrik |
|---|---|---|
| Test plan | Sesi 10 (rancangan), sesi 11 (final) | 20% |
| Test case design | Sesi 11 | 25% |
| Hasil eksekusi pengujian (fungsional, performa, keamanan) | Sesi 13 | 25% |
| Bug report (di issue tracker Kelompok C) | Sesi 13 sampai 14 | 20% |
| Retest dan verifikasi | Sesi 14 | 10% |

## Informasi yang Dibutuhkan dari Kelompok C

- [ ] Rancangan keamanan sesi 08 milik Kelompok C
- [ ] URL deployment dan README (paling lambat sesi 12)
- [ ] Spesifikasi OpenAPI dan skema GraphQL atau file `.proto`
- [ ] Daftar environment variable dan akun uji
- [ ] Lokasi pelaporan bug (repository atau issue tracker)
