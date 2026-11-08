# Daftar Pertanyaan Wawancara Kelompok C

<!-- markdownlint-disable MD029 -- Nomor pertanyaan sengaja berlanjut antar bagian agar sama dengan catatan wawancara. -->

**Tujuan:** mengumpulkan seluruh informasi untuk rancangan test plan sistem reservasi klinik Kelompok C.
**Aturan dosen:** rancangan test plan **sepenuhnya berasal dari wawancara**. Kami tidak membaca kode atau dokumen Kelompok C sebelum rancangan selesai.
**Acuan:** struktur test plan 13 komponen pada [materi Software Testing sesi 7](https://testing.philipus.my.id/sesi7) (IEEE Std 829-2008), teknik black-box [sesi 5](https://testing.philipus.my.id/sesi5.html), jenis pengujian [sesi 3](https://testing.philipus.my.id/sesi3.html), serta ketentuan proyek gabungan pada [Web Service sesi 08](https://webservice.philipus.my.id/kuliah/sesi-08).

Jawaban dicatat pada [catatan-wawancara.md](catatan-wawancara.md) dengan nomor yang sama.

| Tanda | Arti |
|---|---|
| **[P1]** | Wajib terjawab; tanpa jawaban ini test plan tidak dapat disusun |
| **[P2]** | Sebaiknya terjawab; jika belum, dicatat sebagai asumsi atau risiko |
| **[T]** | Bahan test case dengan teknik black-box (equivalence partitioning, boundary value, decision table, state transition) |

Untuk aturan bisnis, minta contoh angka atau data konkret, misalnya "slot 30 menit, paling jauh 7 hari ke depan". Test case wajib memakai data spesifik.

## 1. Test Plan Identifier

1. **[P1]** Apa nama resmi sistem dan versi yang akan kami uji? Apakah ada penomoran versi atau rilis?
2. **[P2]** Jika sistem berubah setelah wawancara, bagaimana kalian memberi tahu kami agar versi test plan ikut diperbarui?

## 2. Introduction

3. **[P1]** Dalam 2 sampai 3 kalimat, masalah apa yang diselesaikan sistem ini dan untuk siapa?
4. **[P1]** Siapa saja penggunanya, dan apa tujuan tiap pengguna saat memakai sistem?
5. **[P1]** Menurut kalian, apa definisi "sistem berhasil" dari sudut pandang klinik dan pasien?
6. **[P2]** Siapa narahubung utama untuk pertanyaan pengujian, dan lewat kanal apa?

## 3. Test Items

7. **[P1]** Sistem terdiri dari komponen atau service apa saja, dan apa tugas masing-masing?
8. **[P1]** Apakah ada API gateway? Apakah semua akses dari luar wajib lewat gateway?
9. **[P1]** Protokol apa yang dipakai (REST dan protokol non-REST seperti GraphQL, gRPC, SOAP atau WebSocket), dan untuk fitur apa?
10. **[P1]** Komunikasi asinkron apa yang dipakai (queue, broker, cron, webhook), dan kejadian apa yang memicunya?
11. **[P1]** Apakah frontend (web atau mobile) masuk lingkup uji, atau hanya API?
12. **[P1]** Di mana sistem di-deploy? Apakah alamatnya tetap stabil dari sesi 12 sampai UAS?
13. **[P2]** Layanan pihak ketiga apa yang dipakai (email, WhatsApp, SMS, kalender, payment)? Apakah memakai mode sandbox?

## 4. Features to be Tested / Not Tested

14. **[P1]** Sebutkan semua fitur yang tersedia saat code freeze (sesi 12), per peran pengguna.
15. **[P1]** Peran apa saja yang ada (pasien, dokter, admin, resepsionis)? Untuk tiap peran, apa yang boleh dan tidak boleh dilakukan?
16. **[P1]** Apakah kebutuhan kalian sudah memiliki ID (misalnya REQ-01)? Jika belum, apakah kalian setuju kami memberi ID berdasarkan hasil wawancara, lalu kalian mengonfirmasinya? *(Dasar traceability matrix.)*
17. **[P1]** Fitur mana yang paling kritis atau berisiko tinggi sehingga perlu diuji lebih dulu?
18. **[P1]** Fitur mana yang tidak selesai saat code freeze atau tidak boleh diuji, dan apa alasannya?

### 4a. Reservasi

19. **[P1, T]** Ceritakan alur reservasi dari awal sampai selesai.
20. **[P1, T]** Status apa saja yang dimiliki sebuah reservasi? Perpindahan status mana yang sah dan mana yang tidak? *(State transition)*
21. **[P1, T]** Bagaimana jadwal atau slot dokter dibuat? Berapa durasi dan kapasitas satu slot?
22. **[P1, T]** Berapa batas waktu reservasi, paling cepat sebelum jadwal dan paling jauh ke depan? *(Boundary value)*
23. **[P1, T]** Data apa yang wajib diisi? Untuk setiap isian, apa format, panjang minimum dan maksimum, serta nilai yang ditolak (misalnya NIK, nomor HP, tanggal lahir, keluhan)? *(Equivalence partitioning dan boundary value)*
24. **[P1, T]** Bagaimana aturan pembatalan dan perubahan jadwal: siapa yang boleh, sampai kapan, dan apa akibatnya pada slot? Kombinasi kondisi apa yang menghasilkan keputusan berbeda? *(Decision table)*
25. **[P1, T]** Apakah satu pasien boleh memiliki lebih dari satu reservasi aktif, termasuk pada dokter atau jam yang sama?
26. **[P1]** Apa yang terjadi jika dua pasien memesan slot terakhir bersamaan, atau jika satu request terkirim dua kali?
27. **[P2, T]** Bagaimana penanganan hari libur, dokter cuti, jadwal yang dihapus padahal sudah ada reservasi, check-in, dan pasien tidak hadir?
28. **[P2]** Zona waktu apa yang dipakai untuk menyimpan dan menampilkan jam?

### 4b. Notifikasi Jadwal (Asinkron)

29. **[P1]** Notifikasi apa saja yang dikirim (konfirmasi, pengingat, pembatalan, perubahan jadwal), dan kapan tepatnya?
30. **[P1]** Lewat kanal apa? Bagaimana kami dapat melihat notifikasi yang terkirim saat pengujian (inbox uji, nomor uji, log)?
31. **[P1]** Berapa toleransi keterlambatan notifikasi yang masih dianggap benar?
32. **[P1]** Apa yang terjadi jika pengiriman gagal: apakah ada retry, berapa kali, dan apakah ada antrean pesan gagal?
33. **[P2]** Jika reservasi dibatalkan, apakah pengingat yang sudah dijadwalkan ikut batal? Apakah notifikasi dapat terkirim dua kali?
34. **[P2]** Data pribadi apa yang dimuat dalam isi notifikasi?

### 4c. Keamanan dan Data Sensitif

35. **[P1]** Bagaimana pengguna login? Berapa lama sesi atau token berlaku? Bagaimana logout dan pencabutan akses?
36. **[P1]** Di mana mTLS atau OAuth2 dipakai (antar service, ke klien, atau hanya rancangan)? Bagaimana perilakunya dapat diamati dari luar?
37. **[P1]** Data apa yang dianggap sensitif, dan siapa yang boleh melihat masing-masing data?
38. **[P1, T]** Jika pasien A mencoba membuka atau mengubah reservasi pasien B, respons apa yang diharapkan? Bagaimana jika dokter membuka pasien dokter lain?
39. **[P1]** Apakah ada rate limiting? Berapa batasnya, dan apa respons saat batas terlampaui?
40. **[P2]** Apakah data sensitif dapat muncul di pesan error, URL atau notifikasi? Bagaimana aturannya?

## 5. Approach / Test Strategy

41. **[P1]** Pada level apa kami menguji: system testing lewat antarmuka publik saja, atau juga integrasi antar service? Apakah service boleh diakses langsung?
42. **[P1]** Jenis uji apa yang diizinkan, dan apa batas masing-masing: fungsional, performa (load, stress, scalability), keamanan, reliability, compatibility (browser dan perangkat), usability?
43. **[P1]** Untuk uji keamanan, apa yang boleh dicoba (input berbahaya, token rusak atau kedaluwarsa, akses lintas peran) dan apa yang dilarang?
44. **[P1]** Untuk uji performa, berapa pengguna bersamaan atau request per detik yang boleh dijalankan, berapa lama, di lingkungan mana dan kapan, agar kuota layanan gratis tidak habis dan demo tidak terganggu?
45. **[P1]** Apakah ada target performa (waktu respons, jumlah pengguna bersamaan)? Jika belum, angka apa yang realistis menurut kalian?
46. **[P2]** Tools apa yang disarankan untuk mengakses sistem (Postman, Apollo Sandbox, grpcurl, JMeter, k6), dan konfigurasi khusus apa yang perlu disiapkan bersama? *(Penguji boleh meminta bantuan konfigurasi tooling ke pembangun.)*
47. **[P2]** Browser dan perangkat apa yang didukung secara resmi?
48. **[P2]** Bagian mana yang menurut kalian belum atau kurang teruji di pihak kalian?

## 6. Pass / Fail Criteria

49. **[P1]** Untuk setiap fitur kritis, hasil apa yang dianggap benar dan dapat diverifikasi secara objektif (status, pesan, perubahan data yang terlihat)?
50. **[P1]** Seperti apa bentuk pesan error yang benar, dan apa kode statusnya?
51. **[P1]** Kapan sistem secara keseluruhan dianggap layak, misalnya tidak ada bug severity tinggi yang terbuka dan semua fitur kritis lulus?

## 7. Suspension & Resumption Criteria

52. **[P1]** Kondisi apa yang membuat pengujian harus dihentikan sementara (sistem mati, deploy ulang, data rusak), dan bagaimana kalian memberi tahu bahwa pengujian boleh dilanjutkan?
53. **[P2]** Berapa lama waktu tanggap kalian jika sistem tidak dapat diakses saat jadwal uji?

## 8. Test Deliverables

54. **[P1]** Di mana bug harus dilaporkan (GitHub Issues atau tracker lain), dan apakah kami diberi akses?
55. **[P1]** Apakah ada format, label, atau definisi severity dan prioritas yang kalian pakai? Jika tidak ada, apakah kalian setuju memakai definisi dari kami?
56. **[P1]** Bagaimana alur setelah bug dilaporkan: berapa target waktu respons dan perbaikan, dan bagaimana kalian menandai bug siap di-retest?
57. **[P2]** Bukti apa yang dibutuhkan dalam bug report (langkah, data, screenshot, waktu kejadian, ID request)?

## 9. Environmental Needs

58. **[P1]** Akun uji apa yang diberikan untuk setiap peran, dan bagaimana kredensialnya diberikan dengan aman tanpa chat terbuka?
59. **[P1]** Data awal apa yang tersedia (dokter, jadwal, pasien dummy), dan apakah dapat di-reset jika rusak karena pengujian?
60. **[P1]** Apakah semua data uji dijamin dummy, bukan data pasien sungguhan?
61. **[P2]** Apakah lingkungan uji sama dengan lingkungan demo UAS? Apakah ada lingkungan terpisah untuk uji performa?

## 10. Staffing & Responsibilities

62. **[P2]** Siapa penanggung jawab tiap komponen di pihak kalian, agar bug dapat langsung diarahkan?
63. **[P2]** Siapa yang menjawab pertanyaan teknis saat eksekusi uji (sesi 13 sampai 14)?

Pembagian di pihak Kelompok D: fungsional Benedictus Erlangga, performa Benaya Nathanael Yeroham, keamanan Bambang Herlambang, test plan dan koordinasi bug report Efraim Melvyn Rafelino Lahai ([rencana kolaborasi](../project/collaboration-plan.md)).

## 11. Schedule

64. **[P1]** Kapan tepatnya akses sistem diserahkan? Menurut ketentuan Web Service, paling lambat sesi 12.
65. **[P1]** Hari dan jam berapa kami boleh menguji? Apakah ada jadwal deploy yang perlu dihindari?
66. **[P2]** Kapan kalian dapat memperbaiki bug agar retest selesai di sesi 14?

## 12. Risks & Contingencies

67. **[P1]** Bagian apa yang paling mungkin bermasalah atau terlambat?
68. **[P2]** Apa rencana kalian jika code freeze molor, atau kuota layanan gratis habis saat pengujian?

## 13. Approvals

69. **[P1]** Siapa yang menyetujui test plan dari pihak kalian? Apakah persetujuan dapat diberikan secara tertulis (pesan atau komentar yang dapat dilampirkan)?
70. **[P1]** Apakah kalian bersedia mengonfirmasi ringkasan hasil wawancara secara tertulis sebagai dasar test plan?

## Peta Kelengkapan

| Komponen test plan (sesi 7, IEEE 829-2008) | Pertanyaan |
|---|---|
| 1 Test Plan Identifier | 1-2 |
| 2 Introduction | 3-6 |
| 3 Test Items | 7-13 |
| 4 Features to be Tested / Not Tested | 14-40 |
| 5 Approach / Test Strategy | 41-48 |
| 6 Pass / Fail Criteria | 49-51 |
| 7 Suspension & Resumption Criteria | 52-53 |
| 8 Test Deliverables | 54-57 |
| 9 Environmental Needs | 58-61 |
| 10 Staffing & Responsibilities | 62-63 |
| 11 Schedule | 64-66 |
| 12 Risks & Contingencies | 67-68 |
| 13 Approvals | 69-70 |
| Traceability matrix | 16 dan semua pertanyaan [T] |
| Test scenario dan test case | 19-40 |
