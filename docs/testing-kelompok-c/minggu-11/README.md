# Paket penguji Reservasi Klinik

**Status verifikasi:** Rancangan Minggu 11 dari Kelompok D. Cocokkan kebutuhan, angka batas, dan kontrak API dengan [catatan wawancara Kelompok C](../catatan-wawancara.md) sebelum dipakai sebagai rencana yang disepakati.

Finalisasi minggu 11 · 9 November 2026 · Versi 1.4. Rencana disusun berdasarkan wawancara dengan kelompok pembangun Reservasi Klinik.
Seluruh kasus berstatus **Not Run**. Gunakan minggu 12 untuk serah-terima dan minggu 13 untuk eksekusi.

## Isi paket

- Test_Plan_Reservasi_Klinik_Minggu_11.docx — strategi, risiko, kriteria, dan jadwal.
- Test_Scenario_dan_Traceability_Matrix_Reservasi_Klinik.docx — 15 skenario, pemetaan REQ → TS → kasus, serta contoh lengkap positif dan negatif.
- Test_Cases_Reservasi_Klinik.docx — 36 kasus lengkap dalam Word, dengan kolom hasil aktual, bukti, dan ID defect.
- Test_Cases_Reservasi_Klinik.csv — 36 kasus dengan ID requirement, ID skenario, data uji, dan kolom pencatatan hasil. Buka sebagai UTF-8 dengan pemisah koma.
- Reservasi_Klinik.postman_collection.json dan Reservasi_Klinik_Staging.postman_environment.json — REST dan GraphQL.
- k6_baseline.js — uji beban baca PF-01. Ambang merupakan usulan.
- README.md — petunjuk eksekusi dan format bukti.

## Serah terima minggu 12

Minta URL frontend/Gateway staging, versi sistem saat code freeze, kontrak API yang berlaku, akun sintetis A/B/dokter/admin, cara reset data, jendela pengujian, konfigurasi limit/TTL dan mode antrean. Untuk MQ-01/MQ-02, minta akses log atau bukti broker terisolasi. Tentukan jendela pengukuran notifikasi dan ambang performa. Cocokkan kontrak dan parameter staging dengan rancangan kasus sebelum eksekusi.

## Postman

1. Impor koleksi dan environment. Pilih environment dan isi baseUrl Gateway tanpa slash terakhir. Gunakan HTTPS, atau HTTP jika staging lokal di localhost/127.0.0.1. Isi kredensial akun uji di nilai lokal dan hindari sinkronisasi token atau password.
2. Setelah target dan jadwal disetujui, set runAuthorized=true. Jalankan folder **01 Smoke API dan kontrak** saja. Isi patientEmail dan patientPassword sebelum login. Login menerbitkan refresh token dan menulis state autentikasi, sehingga tetap gunakan akun staging.
3. Isi patientBEmail/Password dan doctorEmail/Password. A dan B harus berbeda. Pilih bookingDate dan bookingSlot yang kosong, sesuai hari praktik, dalam rentang 30 hari, serta lebih dari satu jam sebelum jadwal. Set allowWrites=true pada staging terisolasi dan jalankan **02 Lifecycle pada staging** saja. Biarkan koleksi menyimpan appointmentId dari respons 201. Folder ini membuat dan membatalkan reservasi, termasuk event notifikasi.
4. Jika notifikasi belum muncul pada request pertama, jalankan NT-01 secara manual sebelum membatalkan atau ulangi dengan fixture baru. Poll GET /notifications setiap detik hingga 15 detik dan catat waktu dari 201 booking. Jika runner meneruskan ke pembatalan, simpan hasil otomatis tersebut secara terpisah dan gunakan booking baru untuk pengukuran manual.
5. Jika alur berhenti sebelum pembatalan, gunakan ID yang tercatat untuk cleanup atau minta reset staging. Jika booking gagal atau slot terisi, pilih slot uji baru. Hapus token lokal dan set kembali kedua flag ke false setelah selesai.
6. Untuk **03 Login negatif terisolasi**, gunakan akun negatif khusus dan kata sandi yang sengaja salah. Jalankan satu kali untuk AU-02. Jalankan AU-05 terpisah sesuai izin karena kasus itu memicu penguncian.
7. Evaluasi respons GraphQL berdasarkan data dan errors, termasuk saat HTTP 200. Jika ada request yang dilewati atau assertion gagal, periksa runner sebelum menandai kasus.

## Demo automated testing minggu 11

Jalankan dari folder paket dengan Node.js 20 atau lebih baru.

    node --test-reporter=tap .\automation_smoke.mjs

Mode bawaan membuka mock HTTP pada loopback dengan port sementara. Enam pemeriksaan mencakup health, penolakan tanpa token, penolakan token rusak, profil pasien, daftar dokter REST, dan kecocokan daftar dokter GraphQL dengan REST. Bukti contoh ada di Bukti_Automasi_Mock.tap. Exit code 0 berarti pemeriksaan mock lulus. Exit code selain 0 berarti pemeriksaan atau persiapan gagal.

Setelah serah terima, siapkan BASE_URL dan CLINIC_ACCESS_TOKEN pasien uji di environment lokal, lalu set ALLOW_STAGING_SMOKE=yes. Jalankan:

    node --test-reporter=tap .\automation_smoke.mjs --staging

Mode staging menjalankan smoke API menggunakan token yang sudah tersedia, termasuk query baca GraphQL. Login dan pembuatan atau pembatalan reservasi ada pada Postman. Beban baca ada pada k6. Catat hasil staging secara terpisah dari hasil mock.

## White-box pada model pembatalan

Folder white_box berisi model terisolasi, tujuh unit test, dan hasil TAP. Enam tes mencakup jalur basis dan satu tes menambah nilai batas di atas 60 menit. Dari root paket, gunakan Node.js 24 untuk menjalankan quality gate:

    node --test --experimental-test-coverage --test-coverage-include=white_box/model_pembatalan.mjs --test-coverage-lines=100 --test-coverage-branches=100 white_box/white_box_pembatalan.test.mjs

Perintah gagal jika tes atau ambang coverage gagal. Nilai 100% hanya untuk file model. Pengukuran aplikasi klinik memerlukan akses dan persetujuan kelompok pembangun. Paket ini mengikuti timeline proyek lintas mata kuliah. Tugas praktik Sesi 11 memiliki bukti terpisah berupa tes aplikasi nyata dan pipeline berhasil serta sengaja digagalkan.

## k6 setelah handoff

Sediakan CLINIC_ACCESS_TOKEN dari login pasien uji melalui penyimpanan secret lokal. Jangan memasukkan token ke argumen CLI atau menyimpan nilainya ke berkas. Di PowerShell, set BASE_URL ke staging, set ALLOW_STAGING_LOAD ke yes, lalu jalankan:

    k6 run --summary-export=ringkasan-k6.json .\k6_baseline.js

Simpan ringkasan, konfigurasi replika, limit, dan waktu mulai. Catat p95, proporsi gagal, 429, dan dropped iterations. Hentikan jika target keliru atau staging tidak stabil. Baseline ini mengukur GET /api/doctors dengan JWT dan tidak membuat reservasi.

## Pencatatan hasil minggu 13

Untuk tiap ID, isi Pass, Fail, Blocked, atau Not Run, hasil aktual dan lokasi bukti. Laporan defect memuat ID, judul, severity, lingkungan dan versi sistem, role sintetis, langkah, hasil harapan, hasil aktual, request ID, dan lampiran yang disamarkan. Simpan bukti yang cukup untuk reproduksi tanpa menyimpan access token, refresh token, atau data pasien nyata.

Pada CL-06, pastikan slot kosong sebelum uji. Hasil yang diharapkan adalah tepat satu 201 dan lima 409. Status service discovery pada /status perlu dilengkapi log target untuk membuktikan round-robin. Notifikasi pada mode fallback HTTP tidak menjadi bukti RabbitMQ.
