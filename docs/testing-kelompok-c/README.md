# Pengujian Sistem Kelompok C

> **Status:** Jawaban tertulis Kelompok C untuk pertanyaan 1 sampai 70 diterima pada 2026-11-09. Berkas jawaban disimpan di luar repository karena memuat kredensial demo. [Paket minggu 11](minggu-11/README.md) versi 1.6 disusun dari jawaban tersebut dan memuat 105 kasus, termasuk 58 edge case. Konfirmasi tertulis Kelompok C dan eksekusi menunggu serah terima sesi 12.

Untuk mata kuliah Software Testing, Kelompok D menguji sistem milik **Kelompok C**. Sistem marketplace Kelompok D sendiri diuji oleh **Kelompok E**, sesuai rotasi pada materi.

## Sistem yang Diuji

**Topik Kelompok C:** sistem reservasi klinik/layanan kesehatan. Kebutuhan topik yang perlu menjadi fokus pengujian:

- Keamanan data sensitif, termasuk autentikasi dan pembatasan akses sesuai mekanisme mTLS/OAuth2 yang diterapkan
- Ketepatan notifikasi jadwal asinkron dan perlindungan data penerimanya

Batasan arsitektur minimal yang juga berlaku untuk Kelompok C: minimal 2 service, 1 komunikasi asinkron, 1 keamanan lanjutan, 1 protokol selain REST. Jangan mengasumsikan endpoint atau teknologi tertentu sebelum dijelaskan oleh Kelompok C.

## Aturan Penyusunan Test Plan

- Dosen menetapkan bahwa rancangan test plan **sepenuhnya berasal dari wawancara** dengan Kelompok C. Kami tidak membaca kode atau dokumen Kelompok C sebelum rancangan selesai.
- Struktur test plan mengikuti 13 komponen IEEE Std 829-2008 pada [materi Software Testing sesi 7](https://testing.philipus.my.id/sesi7). Test scenario, test case dan traceability matrix juga mengikuti materi tersebut.
- Teknik desain test case mengikuti black-box testing [sesi 5](https://testing.philipus.my.id/sesi5.html); jenis pengujian mengikuti [sesi 3](https://testing.philipus.my.id/sesi3.html). Eksekusi mencakup pengujian fungsional, performa dan keamanan sesuai [ketentuan proyek](https://webservice.philipus.my.id/kuliah/sesi-08).

## Alur Kerja

1. Wawancara memakai [daftar pertanyaan](pertanyaan-wawancara.md). Jawaban dicatat pada [catatan wawancara](catatan-wawancara.md) dengan nomor yang sama.
2. Kebutuhan dari jawaban diberi REQ-ID pada catatan wawancara, lalu Kelompok C mengonfirmasinya secara tertulis.
3. Test plan disusun hanya dari catatan wawancara yang sudah dikonfirmasi. Pertanyaan yang belum terjawab masuk ke bagian Risks & Contingencies.
4. Test scenario, test case dan traceability matrix diturunkan dari REQ-ID tersebut.

## Dokumen

| Dokumen | Isi | Target | Rubrik |
|---|---|---|---|
| [pertanyaan-wawancara.md](pertanyaan-wawancara.md) | 70 pertanyaan per komponen test plan | Sebelum wawancara | - |
| [catatan-wawancara.md](catatan-wawancara.md) | Jawaban, daftar kebutuhan ber-ID, pertanyaan terbuka, riwayat konfirmasi | Setelah wawancara | - |
| Test plan | Rancangan dari catatan wawancara | Sesi 10 (rancangan), sesi 11 (final) | 20% |
| Test case design | Test scenario, test case, traceability matrix | Sesi 11 | 25% |
| Hasil eksekusi pengujian (fungsional, performa, keamanan) | [Rencana eksekusi: pembagian penguji, urutan dan kasus berwaktu](jadwal-eksekusi.md) | Sesi 13 | 25% |
| Bug report (di issue tracker Kelompok C) | [Alur, templat dan log defect](laporan-defect/README.md) | Sesi 13 sampai 14 | 20% |
| Retest dan verifikasi | | Sesi 14 | 10% |

## Paket Minggu 11

[Paket pengujian Reservasi Klinik](minggu-11/README.md) memuat test plan, 17 skenario, 105 kasus (47 utama dan 58 edge case), traceability matrix, dan otomasi lokal. Versi 1.6 disusun dari jawaban wawancara; daftar konfirmasi edge case dijawab Kelompok C saat serah terima. Kasus sistem masih Not Run.

## Serah Terima dari Kelompok C untuk Eksekusi

Butir berikut dibutuhkan saat eksekusi pengujian (sesi 12 dan sesudahnya), bukan untuk menyusun rancangan test plan:

- [ ] URL deployment dan README (paling lambat sesi 12)
- [ ] Spesifikasi OpenAPI dan skema GraphQL atau file `.proto`
- [ ] Daftar environment variable dan akun uji
- [ ] Lokasi pelaporan bug (repository atau issue tracker)
