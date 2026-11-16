# Draf Bagian Metode Pengujian untuk Laporan Kelompok C

**Status:** Draf Kelompok D sebagai penguji, 16 November 2026, untuk bagian Metode Pengujian pada laporan jurnal sistem reservasi klinik yang ditulis bersama Kelompok C. Teks disusun dari [Test Plan versi 1.6](../minggu-11/Test_Plan_Reservasi_Klinik_Minggu_11.docx). Perbarui bila test plan naik ke versi 1.7 setelah jawaban K-01 sampai K-23, dan sesuaikan dengan format laporan yang disepakati kedua kelompok. Bagian Hasil Pengujian diisi dari [Test Summary Report](test-summary-report.md) setelah sesi 14.

## Metode Pengujian

### Dasar dan ruang lingkup

Rencana pengujian disusun hanya dari wawancara tertulis dengan Kelompok C, tanpa membaca kode atau dokumen pengembang, sesuai ketentuan mata kuliah. Struktur rencana mengikuti 13 komponen IEEE Std 829-2008. Jawaban wawancara menghasilkan 17 requirement (REQ-01 sampai REQ-17) yang diturunkan menjadi 17 test scenario dan 105 test case: 47 kasus utama dan 58 edge case. Hubungan requirement, skenario dan kasus dicatat dalam traceability matrix.

Objek uji adalah sistem versi code freeze sesi 12. Komponennya frontend web, API Gateway, Auth Service, Clinic Service (REST dan GraphQL), Notification Service, Registry Service dan RabbitMQ. Seluruh pengujian dilakukan melalui URL publik gateway dan frontend dengan akun sintetis. Fitur di luar sistem, seperti pembayaran atau notifikasi lewat kanal eksternal, tidak diuji karena tidak tersedia.

### Tingkat dan jenis pengujian

Pengujian dilakukan pada tingkat sistem (alur pengguna di frontend dan API melalui gateway) dan integrasi (Auth dengan gateway, Clinic dengan Notification melalui RabbitMQ, Registry dengan gateway). Jenis pengujian meliputi:

- fungsional untuk seluruh fitur yang tersedia;
- keamanan: token salah, rusak atau kedaluwarsa, akses lintas pengguna dan peran, serta validasi input;
- performa: load test dan stress test operasi baca utama dengan k6 dalam batas beban yang disepakati;
- reliability: kegagalan instance, pemrosesan event dan dead-letter queue, dijalankan bersama pengembang;
- kompatibilitas pada Chrome, Edge dan Firefox.

### Teknik desain test case

Test case dirancang dengan teknik black-box:

- equivalence partitioning untuk data akun, input reservasi, hari praktik dan token;
- boundary value analysis untuk panjang nama, email, password dan keluhan, rentang tanggal H sampai H+30, serta batas waktu pembatalan;
- decision table untuk keputusan pembatalan dan akses berdasarkan peran, kepemilikan, status dan sisa waktu;
- state transition untuk status reservasi dan status token.

Edge case dirancang dengan error guessing terhadap kondisi yang tidak tertulis eksplisit, seperti masukan tidak lazim, waktu batas, konkurensi dan gangguan infrastruktur. Edge case dinilai dengan lima aturan dasar (ADC-1 sampai ADC-5), dan 23 perilaku yang belum ditetapkan dikonfirmasi ke Kelompok C (K-01 sampai K-23). Untuk white-box, aturan pembatalan dimodelkan terpisah dan diuji dengan basis path, ditambah nilai batas, hingga cakupan baris dan cabang 100% pada model tersebut.

### Alat dan pelaksanaan

Postman dan Newman dipakai untuk REST dan autentikasi, Apollo Sandbox untuk GraphQL, Browser DevTools untuk frontend, k6 untuk performa, dan Node.js test runner untuk smoke test otomatis serta model white-box. Eksekusi dimulai dengan smoke test, lalu kasus prioritas Tinggi untuk fungsional dan keamanan, kemudian notifikasi dan antrean. Reliability, rate limit dan performa dijalankan terakhir pada jendela waktu khusus. Kasus berwaktu memakai WIB, dan uji konkurensi dijalankan tiga kali.

Pembagian penguji: Benedictus Erlangga untuk fungsional, Bambang Herlambang untuk keamanan, Benaya Nathanael Yeroham untuk performa dan reliability, serta Efraim Melvyn Rafelino Lahai sebagai koordinator test plan dan bug report.

### Kriteria dan pelaporan

Sebuah kasus dinyatakan Pass jika hasil aktual sama dengan hasil yang diharapkan, termasuk kode status, pesan dan perubahan data. Kasus dinyatakan Fail jika berbeda dan dapat direproduksi, Blocked jika prasyaratnya gagal, dan Not Run jika belum dijalankan. Sistem dinilai layak bila fitur utama lulus, tidak ada defect Critical atau High yang terbuka, tidak terjadi double booking, hak akses tiap peran sesuai ketentuan, notifikasi utama diproses, dan sistem stabil selama pengujian.

Setiap kasus Fail dilaporkan sebagai defect di issue tracker Kelompok C dengan severity (Critical, High, Medium, Low), prioritas (P1 sampai P3), langkah reproduksi dan bukti yang disamarkan. Defect yang dinyatakan diperbaiki diuji ulang pada sesi 14 bersama regresi pada kasus terkait.
