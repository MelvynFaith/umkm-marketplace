# Test Summary Report Reservasi Klinik

**Status:** Templat. Isi pada sesi 14 setelah retest selesai. Test plan menetapkan Test Summary Report sebagai deliverable sesi 14 ([Test Plan](../minggu-11/Test_Plan_Reservasi_Klinik_Minggu_11.docx), bagian 8 dan 11). Struktur mengikuti Test Summary Report IEEE 829, sama dengan rujukan test plan. Materi Software Testing sesi 14 (defect management dan test metrics) belum terbit; sesuaikan templat ini bila materi tersebut menetapkan format lain.

Angka pada bagian 4 dihasilkan oleh [hitung-metrik.mjs](hitung-metrik.mjs) dari `Test_Cases_Reservasi_Klinik.csv` dan `laporan-defect/defect-log.csv`. Jangan menyalin token, password atau data pasien ke laporan ini.

## 1. Identitas laporan

| Butir | Isi |
|---|---|
| ID laporan | TSR-RK-01 |
| Sistem yang diuji | Sistem reservasi klinik Kelompok C, versi `<versi code freeze>` dan versi retest `<versi>` |
| Rencana acuan | Test Plan Reservasi Klinik versi `<1.6 atau 1.7>` |
| Periode eksekusi | `<tanggal mulai>` sampai `<tanggal selesai>` (WIB) |
| Penguji | Benedictus Erlangga (fungsional), Bambang Herlambang (keamanan), Benaya Nathanael Yeroham (performa dan reliability), Efraim Melvyn Rafelino Lahai (koordinator) |

## 2. Ringkasan

`<Tiga sampai lima kalimat: apa yang diuji, berapa kasus dijalankan, hasil utama, defect Critical/High yang tersisa, dan rekomendasi kelayakan.>`

## 3. Penyimpangan dari rencana

| Butir rencana | Yang terjadi | Alasan dan dampak |
|---|---|---|
| `<misalnya EC-MQ-02>` | `<Blocked: akses log broker tidak diberikan>` | `<kasus tidak dapat dinilai>` |

Catat juga perubahan Expected Result dari jawaban K-01 sampai K-23, perubahan jadwal, dan perbedaan lingkungan staging dari test plan.

## 4. Hasil

### 4.1 Eksekusi test case

| Status | Utama | Edge case | Total |
|---|---|---|---|
| Pass | | | |
| Fail | | | |
| Blocked | | | |
| Not Run | | | |
| **Total** | 47 | 58 | 105 |

| Metrik | Rumus | Nilai |
|---|---|---|
| Persentase eksekusi | (Pass + Fail) / total kasus | |
| Pass rate | Pass / (Pass + Fail) | |
| Kasus Fail yang memiliki defect | kasus Fail dengan ID defect / kasus Fail | |

### 4.2 Hasil per requirement

Salin tabel per requirement dari keluaran skrip: jumlah kasus, Pass, Fail, Blocked dan Not Run untuk REQ-01 sampai REQ-17. Requirement dengan Fail atau Blocked dibahas di bagian 5.

### 4.3 Defect

| Severity | Ditemukan | Fixed | Closed | Reopened | Rejected/Duplicate | Deferred | Masih terbuka |
|---|---|---|---|---|---|---|---|
| Critical | | | | | | | |
| High | | | | | | | |
| Medium | | | | | | | |
| Low | | | | | | | |

"Masih terbuka" berarti status `New`, `Confirmed` atau `Reopened`, sesuai tabel status di [laporan defect](../laporan-defect/README.md).

| Metrik | Rumus | Nilai |
|---|---|---|
| Defect per jenis pengujian | jumlah defect Fungsional, Keamanan dan Performa | |
| Keberhasilan retest | Closed / (Closed + Reopened) dari defect yang pernah Fixed | |
| Defect valid per requirement | defect selain Rejected/Duplicate / 17 requirement | |

Daftar defect lengkap ada di [log defect](../laporan-defect/defect-log.csv) dan issue tracker Kelompok C.

### 4.4 Performa

| Skenario | Beban | p95 | Proporsi gagal | `429` | Target | Hasil |
|---|---|---|---|---|---|---|
| PF-01 baca daftar dokter | `<VU, durasi>` | | | | `<ambang yang disepakati>` | |

Sertakan konfigurasi replika, limit dan waktu mulai dari ringkasan k6.

## 5. Evaluasi

Nilai sistem terhadap kriteria kelayakan di Test Plan bagian 6:

| Kriteria | Terpenuhi | Bukti |
|---|---|---|
| Semua fitur utama lulus pengujian fungsional | | |
| Tidak ada bug Critical atau High yang masih terbuka | | |
| Tidak terjadi double booking (CL-08, EC-CL-12) | | |
| Hak akses setiap peran sesuai ketentuan, keluhan dan catatan medis terlindungi | | |
| Notifikasi utama dapat diproses | | |
| Sistem stabil selama periode pengujian | | |

Tuliskan risiko yang tersisa, kasus yang tidak dapat dinilai, dan perilaku yang dicatat sebagai temuan atau keterbatasan, bukan bug.

## 6. Ringkasan kegiatan

| Kegiatan | Tanggal | Penanggung jawab | Keterangan |
|---|---|---|---|
| Serah terima dan smoke test | | | |
| Eksekusi Hari 1 sampai 3 | | | |
| Pelaporan defect | | | |
| Retest dan regresi | | | |

## 7. Rekomendasi

`<Perbaikan yang disarankan sebelum demo UAS, diurutkan dari severity tertinggi.>`

## 8. Persetujuan

| Peran | Nama | Tanggal |
|---|---|---|
| Koordinator penguji Kelompok D | Efraim Melvyn Rafelino Lahai | |
| Perwakilan Kelompok C | | |
