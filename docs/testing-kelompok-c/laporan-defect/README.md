# Laporan Defect Pengujian Kelompok C

**Koordinator:** Efraim Melvyn Rafelino Lahai ([pembagian peran](../../project/collaboration-plan.md)). **Penguji:** fungsional Benedictus Erlangga, performa Benaya Nathanael Yeroham, keamanan Bambang Herlambang.

Dokumen ini menetapkan cara Kelompok D mencatat, memeriksa, mengirim dan memverifikasi defect pada sistem Reservasi Klinik Kelompok C. Bug report dikirim ke issue tracker Kelompok C (rubrik 20%), lalu diuji ulang pada sesi 14 (rubrik 10%). Laporan Defect juga menjadi komponen UAS Software Testing.

Formatnya mengikuti Anomaly Report IEEE Std 829-2008, yang menjadi acuan test plan ([materi sesi 7](https://testing.philipus.my.id/sesi7)), dan kolom yang sudah disiapkan di [paket minggu 11](../minggu-11/README.md).

## Alur Kerja

1. **Temukan.** Penguji menjalankan test case dari [daftar kasus](../minggu-11/Test_Cases_Reservasi_Klinik.csv). Jika hasil aktual berbeda dari hasil yang diharapkan, status kasus menjadi `Fail` dan penguji mengisi draf laporan dengan [templat](#templat-laporan).
2. **Serahkan ke koordinator.** Draf dikirim ke koordinator pada hari yang sama, beserta bukti yang sudah disamarkan.
3. **Periksa.** Koordinator memastikan defect dapat direproduksi, bukan duplikat, dan sesuai kebutuhan yang dikonfirmasi Kelompok C. Hasil yang berbeda karena kebutuhan belum jelas dicatat sebagai pertanyaan, bukan defect.
4. **Beri ID dan catat.** Koordinator memberi ID `DEF-NNN`, mencatatnya di [log defect](defect-log.csv), dan mengisi kolom `ID defect` pada test case.
5. **Kirim.** Koordinator membuat issue di tracker Kelompok C dengan isi templat, lalu mencatat tautan issue di log.
6. **Pantau.** Koordinator memperbarui status di log mengikuti jawaban Kelompok C.
7. **Uji ulang.** Setelah Kelompok C menyatakan perbaikan, penguji asal mengulang test case pada versi yang diperbaiki (sesi 14). Hasilnya menentukan `Closed` atau `Reopened`.

Satu laporan berisi satu defect. Gejala berbeda dengan penyebab yang sama tetap dilaporkan terpisah dan saling ditautkan.

## Severity dan Prioritas

Severity menilai dampak teknis dan ditetapkan penguji. Prioritas menilai urutan perbaikan dan diusulkan koordinator; keputusan akhirnya ada pada Kelompok C.

| Severity | Kriteria | Contoh pada Reservasi Klinik |
|---|---|---|
| Critical | Data sensitif terbuka, autentikasi atau otorisasi dapat dilewati, kehilangan data, atau sistem tidak dapat dipakai | Pasien A dapat membaca reservasi pasien B; endpoint admin dapat diakses tanpa token |
| High | Fungsi utama gagal tanpa jalan lain | Reservasi tidak dapat dibuat; slot yang sama dapat dipesan dua kali |
| Medium | Fungsi gagal sebagian atau ada jalan lain | Notifikasi terlambat dari batas yang disepakati; filter daftar dokter salah |
| Low | Kosmetik, pesan error kurang jelas, atau dokumentasi tidak sesuai | Kode status benar tetapi pesan salah; contoh OpenAPI berbeda dari respons |

| Prioritas | Arti |
|---|---|
| P1 | Diperbaiki sebelum retest sesi 14 |
| P2 | Diperbaiki jika waktu cukup sebelum UAS |
| P3 | Dicatat untuk perbaikan setelah UAS |

Default yang diusulkan: Critical menjadi P1, High menjadi P1 atau P2, Medium menjadi P2, Low menjadi P3.

## Status Defect

| Status | Arti | Siapa yang mengubah |
|---|---|---|
| `New` | Dicatat dan dikirim ke Kelompok C | Koordinator |
| `Confirmed` | Kelompok C menerima defect | Kelompok C |
| `Rejected` | Kelompok C menolak dengan alasan; koordinator menilai ulang bersama penguji | Kelompok C |
| `Duplicate` | Sama dengan defect lain; tautkan ID aslinya | Koordinator atau Kelompok C |
| `Deferred` | Diterima, tetapi tidak diperbaiki sebelum UAS | Kelompok C |
| `Fixed` | Kelompok C menyatakan sudah diperbaiki, dengan versi atau commit | Kelompok C |
| `Closed` | Retest lulus pada versi yang diperbaiki | Penguji asal |
| `Reopened` | Retest gagal; kembali ke Kelompok C dengan bukti baru | Penguji asal |

## Templat Laporan

Isi ini dipakai untuk draf dan untuk isi issue di tracker Kelompok C.

```markdown
## DEF-NNN: <ringkasan satu kalimat>

| Butir | Isi |
|---|---|
| Test case | <ID, misalnya CL-03> (REQ-xx, TS-xx) |
| Jenis pengujian | Fungsional / Performa / Keamanan |
| Severity / prioritas usulan | <Critical, High, Medium, Low> / <P1, P2, P3> |
| Lingkungan | <URL staging, versi atau commit sistem, waktu uji dengan zona waktu> |
| Akun | <peran sintetis, misalnya pasien A>; jangan menulis email atau password |
| Endpoint atau operasi | <method dan path, atau operasi GraphQL> |
| Request ID | <x-request-id atau correlation ID dari respons> |
| Penguji | <nama> |

### Langkah reproduksi

1. ...

### Hasil yang diharapkan

<sesuai test case dan kebutuhan yang dikonfirmasi>

### Hasil aktual

<status HTTP, isi respons yang relevan, pesan error>

### Dampak

<siapa yang terdampak dan seberapa serius>

### Bukti

<tangkapan layar atau log yang sudah disamarkan; tanpa token, password, atau data pasien nyata>

### Frekuensi

<selalu / kadang-kadang (n dari m percobaan)>
```

## Log Defect

[defect-log.csv](defect-log.csv) mencatat semua defect. Kolomnya:

| Kolom | Isi |
|---|---|
| `id` | `DEF-NNN`, berurutan |
| `judul` | Ringkasan satu kalimat |
| `test_case`, `requirement` | ID dari daftar kasus dan traceability matrix |
| `jenis` | Fungsional, Performa, atau Keamanan |
| `severity`, `prioritas` | Sesuai tabel di atas |
| `penguji` | Penguji asal |
| `tanggal_ditemukan` | `YYYY-MM-DD` |
| `versi_sistem` | Versi atau commit Kelompok C saat ditemukan |
| `issue_url` | Tautan issue di tracker Kelompok C |
| `status` | Sesuai tabel status |
| `tanggal_status` | `YYYY-MM-DD` perubahan status terakhir |
| `versi_perbaikan` | Versi atau commit yang diklaim memperbaiki |
| `hasil_retest` | `Pass`, `Fail`, atau kosong |
| `catatan` | Alasan penolakan, ID duplikat, atau keterangan lain |

## Metrik untuk Laporan

Dihitung dari log saat menyusun laporan akhir:

- Jumlah defect per severity dan per jenis pengujian.
- Jumlah defect per status pada akhir sesi 14.
- Persentase defect `Closed` dari defect yang `Fixed` (keberhasilan retest).
- Persentase test case `Fail` yang memiliki defect, dan defect yang ditolak beserta alasannya.

## Aturan Bukti dan Kerahasiaan

- Jangan menyimpan access token, refresh token, password, atau data pasien nyata di log, issue, atau repository. Samarkan sebelum mengirim.
- Gunakan akun sintetis dari serah terima Kelompok C.
- Tangkapan layar dan rekaman disimpan di folder bersama kelompok, bukan di repository. Log hanya memuat tautannya.
- Uji keamanan dan performa hanya dijalankan pada target dan jendela waktu yang disetujui Kelompok C.
