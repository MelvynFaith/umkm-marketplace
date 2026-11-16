# Catatan Wawancara Kelompok C

> **Status:** Templat, belum diisi. Jawaban tertulis Kelompok C diterima pada 2026-11-09 dan disimpan di luar repository karena memuat kredensial demo; jawaban belum disalin ke templat ini.

Dokumen ini menyimpan hasil wawancara dengan Kelompok C. Hasil wawancara adalah satu-satunya sumber rancangan test plan. Nomor jawaban mengikuti [daftar pertanyaan](pertanyaan-wawancara.md).

## Informasi Sesi

| Butir | Isi |
|---|---|
| Tanggal dan waktu | |
| Kanal (tatap muka, panggilan video) | |
| Pewawancara Kelompok D | |
| Narasumber Kelompok C (nama dan komponen) | |
| Rekaman atau notulen | Tempat penyimpanan rekaman; jangan simpan rekaman di repository |
| Versi sistem yang dibahas | |

## Cara Mengisi

- Tulis jawaban sesuai ucapan narasumber. Jangan menambah asumsi; asumsi dicatat di bagian Pertanyaan Terbuka.
- Kolom **Data konkret** berisi angka, contoh nilai dan batas yang disebut narasumber, misalnya "slot 30 menit" atau "NIK 16 digit".
- Kolom **REQ-ID** diisi jika jawaban menjadi kebutuhan yang akan diuji. Daftarkan setiap REQ-ID di bagian Daftar Kebutuhan.
- Jangan mencatat kredensial, token, password atau data pasien asli di dokumen ini.

## Jawaban

### 1. Test Plan Identifier

| No | Topik | Jawaban | Data konkret | REQ-ID |
|---|---|---|---|---|
| 1 | Nama dan versi sistem | | | |
| 2 | Pemberitahuan perubahan sistem | | | |

### 2. Introduction

| No | Topik | Jawaban | Data konkret | REQ-ID |
|---|---|---|---|---|
| 3 | Masalah dan sasaran sistem | | | |
| 4 | Pengguna dan tujuannya | | | |
| 5 | Definisi sistem berhasil | | | |
| 6 | Narahubung dan kanal | | | |

### 3. Test Items

| No | Topik | Jawaban | Data konkret | REQ-ID |
|---|---|---|---|---|
| 7 | Komponen atau service | | | |
| 8 | API gateway | | | |
| 9 | Protokol REST dan non-REST | | | |
| 10 | Komunikasi asinkron | | | |
| 11 | Frontend dalam lingkup | | | |
| 12 | Lokasi deploy dan stabilitas URL | | | |
| 13 | Layanan pihak ketiga | | | |

### 4. Features to be Tested / Not Tested

| No | Topik | Jawaban | Data konkret | REQ-ID |
|---|---|---|---|---|
| 14 | Fitur saat code freeze per peran | | | |
| 15 | Peran dan hak akses | | | |
| 16 | ID kebutuhan | | | |
| 17 | Fitur kritis | | | |
| 18 | Fitur di luar lingkup | | | |

### 4a. Reservasi

| No | Topik | Jawaban | Data konkret | REQ-ID |
|---|---|---|---|---|
| 19 | Alur reservasi | | | |
| 20 | Status dan transisi | | | |
| 21 | Slot dokter: durasi dan kapasitas | | | |
| 22 | Batas waktu reservasi | | | |
| 23 | Isian wajib dan validasi | | | |
| 24 | Aturan pembatalan dan perubahan | | | |
| 25 | Reservasi aktif ganda | | | |
| 26 | Slot terakhir bersamaan dan request ganda | | | |
| 27 | Libur, cuti, jadwal dihapus, check-in, tidak hadir | | | |
| 28 | Zona waktu | | | |

### 4b. Notifikasi Jadwal

| No | Topik | Jawaban | Data konkret | REQ-ID |
|---|---|---|---|---|
| 29 | Jenis dan waktu notifikasi | | | |
| 30 | Kanal dan cara melihat notifikasi | | | |
| 31 | Toleransi keterlambatan | | | |
| 32 | Kegagalan kirim dan retry | | | |
| 33 | Pembatalan pengingat dan duplikasi | | | |
| 34 | Data pribadi dalam notifikasi | | | |

### 4c. Keamanan dan Data Sensitif

| No | Topik | Jawaban | Data konkret | REQ-ID |
|---|---|---|---|---|
| 35 | Login, masa sesi, logout | | | |
| 36 | Penerapan mTLS atau OAuth2 | | | |
| 37 | Data sensitif dan hak lihat | | | |
| 38 | Akses lintas pasien atau dokter | | | |
| 39 | Rate limiting | | | |
| 40 | Data sensitif di error, URL, notifikasi | | | |

### 5. Approach / Test Strategy

| No | Topik | Jawaban | Data konkret | REQ-ID |
|---|---|---|---|---|
| 41 | Level pengujian dan akses langsung | | | |
| 42 | Jenis uji yang diizinkan | | | |
| 43 | Batas uji keamanan | | | |
| 44 | Batas uji performa | | | |
| 45 | Target performa | | | |
| 46 | Tools dan konfigurasi | | | |
| 47 | Browser dan perangkat | | | |
| 48 | Bagian yang kurang teruji | | | |

### 6. Pass / Fail Criteria

| No | Topik | Jawaban | Data konkret | REQ-ID |
|---|---|---|---|---|
| 49 | Hasil benar per fitur kritis | | | |
| 50 | Format error dan kode status | | | |
| 51 | Kriteria layak keseluruhan | | | |

### 7. Suspension & Resumption Criteria

| No | Topik | Jawaban | Data konkret | REQ-ID |
|---|---|---|---|---|
| 52 | Kondisi henti dan lanjut | | | |
| 53 | Waktu tanggap saat sistem mati | | | |

### 8. Test Deliverables

| No | Topik | Jawaban | Data konkret | REQ-ID |
|---|---|---|---|---|
| 54 | Lokasi pelaporan bug | | | |
| 55 | Format, label, severity | | | |
| 56 | Alur respons dan retest | | | |
| 57 | Bukti dalam bug report | | | |

### 9. Environmental Needs

| No | Topik | Jawaban | Data konkret | REQ-ID |
|---|---|---|---|---|
| 58 | Akun uji per peran | | | |
| 59 | Data awal dan reset | | | |
| 60 | Jaminan data dummy | | | |
| 61 | Lingkungan uji dan demo | | | |

### 10. Staffing & Responsibilities

| No | Topik | Jawaban | Data konkret | REQ-ID |
|---|---|---|---|---|
| 62 | Penanggung jawab komponen | | | |
| 63 | Narahubung teknis saat eksekusi | | | |

### 11. Schedule

| No | Topik | Jawaban | Data konkret | REQ-ID |
|---|---|---|---|---|
| 64 | Tanggal serah akses | | | |
| 65 | Waktu uji yang diizinkan | | | |
| 66 | Waktu perbaikan bug | | | |

### 12. Risks & Contingencies

| No | Topik | Jawaban | Data konkret | REQ-ID |
|---|---|---|---|---|
| 67 | Bagian berisiko | | | |
| 68 | Rencana jika molor atau kuota habis | | | |

### 13. Approvals

| No | Topik | Jawaban | Data konkret | REQ-ID |
|---|---|---|---|---|
| 69 | Pemberi persetujuan | | | |
| 70 | Konfirmasi tertulis ringkasan | | | |

## Daftar Kebutuhan

Kebutuhan yang disusun dari jawaban di atas. Daftar ini menjadi dasar test scenario, test case dan traceability matrix. Kelompok C mengonfirmasi setiap baris.

| REQ-ID | Kebutuhan | Sumber (nomor jawaban) | Prioritas | Konfirmasi Kelompok C |
|---|---|---|---|---|
| REQ-01 | | | | Belum |

## Pertanyaan Terbuka dan Asumsi

Pertanyaan yang belum terjawab, atau jawaban yang masih ragu. Butir yang belum selesai saat test plan disusun masuk ke bagian Risks & Contingencies.

| No pertanyaan | Hal yang belum jelas | Asumsi sementara | Target jawaban (tanggal) | Status |
|---|---|---|---|---|
| | | | | |

## Riwayat Konfirmasi

| Tanggal | Versi catatan | Dikonfirmasi oleh (Kelompok C) | Bukti (tautan pesan atau komentar) | Perubahan |
|---|---|---|---|---|
| | | | | |
