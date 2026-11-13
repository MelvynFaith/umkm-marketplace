# Rencana Eksekusi Pengujian Reservasi Klinik

Rencana ini mengatur siapa menjalankan setiap test case, dengan urutan apa, dan pada jam berapa. Dasarnya adalah Test Plan TP-RK-W11 versi 1.6 (bagian 5, 10 dan 11) di [paket minggu 11](minggu-11/README.md): 47 test case utama dan 58 edge case, total 105. Tanggal eksekusi ditetapkan bersama Kelompok C setelah serah terima sesi 12; di sini hari ditulis sebagai Hari 1 sampai Hari 3 pada sesi 13. Semua jam memakai WIB.

Hasil dicatat pada [daftar kasus](minggu-11/Test_Cases_Reservasi_Klinik.csv) dan defect dilaporkan lewat [proses laporan defect](laporan-defect/README.md). Koordinator (Efraim) memantau jadwal, menerima draf defect dan menjaga log.

## Sebelum Hari 1

- Kelompok C menyerahkan URL frontend dan Gateway, versi code freeze, spesifikasi API, akun Pasien A, dokter dan admin lewat kanal pribadi, serta cara reset data.
- Kelompok C menjawab daftar konfirmasi K-01 sampai K-23 (Lampiran B Test Plan). Expected Result edge case yang terkait diperbarui sebelum eksekusi.
- Penguji menyiapkan Pasien B dan 20 pasien uji `qa.edge+<nomor>@example.test`. Registrasi dijalankan paling banyak 15 per menit agar tidak terkena batas autentikasi 20 per menit.
- Penguji menyiapkan akun data ekstrem untuk EC-UI-05: nama 80 karakter, satu reservasi dengan keluhan 500 karakter, akun tanpa reservasi, dan akun dengan minimal 20 reservasi.
- Smoke test GW-01 dan AU-03 lulus. Jika gagal, eksekusi ditunda sesuai kriteria penghentian di Test Plan.
- Semua penguji menyinkronkan jam laptop dengan NTP. Kasus berwaktu bergantung pada ketepatan sampai detik.

## Urutan eksekusi

| Fase | Isi | Alasan |
|---|---|---|
| 0 | Smoke test GW-01 dan AU-03 | Memastikan sistem dan login berjalan sebelum kasus lain |
| 1 | Test case utama prioritas Tinggi: autentikasi, reservasi, double booking, pembatalan, hak akses, data sensitif | Fitur paling kritis menurut Kelompok C |
| 2 | Test case utama lainnya: notifikasi, GraphQL, frontend, kompatibilitas | Bergantung pada fitur fase 1 |
| 3 | Edge case, setelah test case utama fitur yang sama lulus | Kegagalan edge case dapat dibedakan dari kegagalan fungsi dasar |
| 4 | Rate limit, reliability dan performa pada jadwal khusus | Dapat mengganggu penguji lain atau stabilitas sistem |

Kasus tanpa jam tertentu dikerjakan di sela kasus berwaktu mengikuti urutan fase. Jika slot atau jam sebuah kasus bersinggungan dengan kasus lain pada hari yang sama, Pasien A dapat diganti pasien uji lain dengan peran yang sama, karena satu pasien tidak boleh memiliki dua reservasi aktif pada tanggal dan jam yang sama.

## Kasus berwaktu

| Hari | Jam (WIB) | Test case | Penguji | Persiapan dan catatan |
|---|---|---|---|---|
| Hari 1 | 07.00 | EC-PF-01 | Benaya Nathanael Yeroham | Tidak ada lalu lintas ke sistem minimal 15 menit sebelumnya, jadi dijalankan paling awal. |
| Hari 1 | 07.30 lalu setelah 10.00 | EC-CL-17 | Benedictus Erlangga | Pukul 07.30 pesan slot 08.00 dan 09.00 hari itu dengan pasien uji tersendiri; uji setelah kedua jadwal lewat. |
| Hari 1 | 10.00 | EC-CL-06 | Benedictus Erlangga | Dokter yang praktik pada H+30. |
| Hari 1 | 10.30 | CL-05 | Benedictus Erlangga | Hari praktik dr. Sari; slot 09.00 dan 11.00 hari itu kosong. |
| Hari 1 | 10.30 dan 16.30 | EC-CL-03 | Benedictus Erlangga | Hari praktik dr. Budi. |
| Hari 1 | sebelum 15.00 | CL-04 | Benedictus Erlangga | Dokter yang praktik pada H dan H+30; slot 16.00 kosong. |
| Hari 1 | pagi, lalu 12.59, 14.00 dan 15.01 | CL-12 | Benedictus Erlangga | Pagi hari pesan slot 14.00, 15.00 dan 16.00 hari itu untuk satu pasien. |
| Hari 1 | 12.00, cek 14.05 | NT-03 | Benedictus Erlangga | Pesan slot sekitar 26 jam lagi lalu langsung batalkan; cek lima menit setelah waktu pengingat. |
| Hari 1 | 13.00, pantau 15.00 sampai 16.05 | NT-04 | Benedictus Erlangga | R1 sekitar 26 jam lagi dan R2 sekitar 3 jam lagi. |
| Hari 1 | 12.00, cek 14.05 | EC-NT-02 | Benedictus Erlangga | Pesan, batalkan, pesan ulang slot sekitar 26 jam lagi. |
| Hari 1 | bebas, durasi 16 menit | EC-AU-07 | Bambang Herlambang | Uji pada 14 menit dan 16 menit setelah login. |
| Hari 1 | bebas, durasi 16 menit | EC-UI-02 | Benedictus Erlangga | Biarkan form terisi selama 16 menit. |
| Hari 1 malam | 23.59 | EC-CL-05 | Benedictus Erlangga | Langkah 1. Jam penguji tersinkron sampai detik. |
| Hari 2 dini hari | 00.05 sampai 06.59 | EC-CL-05 | Benedictus Erlangga | Langkah 2 sampai 4, saat tanggal UTC masih hari sebelumnya. |
| Hari 2 dini hari | 00.05 sampai 06.59 | EC-UI-04 | Benedictus Erlangga | Langkah 3 (pukul 17.00 sampai 23.59 UTC). |
| Hari 2 | pagi, lalu 11.59.59, 13.00.01 dan 14.30 | EC-CL-16 | Benedictus Erlangga | Pagi hari pesan slot 13.00, 14.00 dan 15.00 hari itu untuk satu pasien. Uji batal 60 menit 1 detik sebelum 13.00, 59 menit 59 detik sebelum 14.00, dan 30 menit sebelum 15.00 dengan jam laptop dimajukan 2 jam. |
| Hari 2 | 12.00, cek setelah 14.00 | EC-NT-03 | Benedictus Erlangga | R1 dan R2 sekitar 26 jam lagi. |
| Hari 2 | 13.50, 15.10 dan 16.00.00 | EC-NT-01 | Benedictus Erlangga | R1 untuk besok 14.00 (24 jam 10 menit), R2 untuk besok 15.00 (23 jam 50 menit), R3 untuk besok 16.00 (tepat 24 jam); pantau 20 menit setelah setiap pemesanan. |
| Hari 2 | 15.59.00, 16.00.05 dan 16.01.00 | EC-CL-04 | Benedictus Erlangga | Tiga dokter praktik hari itu dengan slot 16.00 kosong; jangan ada kasus lain yang memesan slot 16.00 hari itu. |
| Hari 2 | setelah 16.30 | GW-04, AU-07, EC-GW-02, EC-GW-03, EC-GW-04 | Bambang Herlambang, Benaya Nathanael Yeroham | Memicu 429 untuk semua penguji pada IP yang sama; jalankan terakhir, sebaiknya dari jaringan terpisah, dan beri tahu penguji lain. |
| Hari 3 | jadwal bersama pengembang | GW-02, GW-03, EC-GW-05, MQ-01 sampai MQ-03, EC-MQ-01 sampai EC-MQ-03 | Benaya Nathanael Yeroham | Pengembang menghentikan instance atau RabbitMQ, memberi akses log, dan mengirim event buatan. |
| Hari 3 | jadwal performa yang disepakati | PF-01, PF-02, EC-PF-02 | Benaya Nathanael Yeroham | Lingkungan atau jadwal khusus; 20 akun pasien uji; jalankan setelah kasus fungsional selesai, lalu minta reset data. |

Hari 1 malam dan Hari 2 dini hari membutuhkan penguji yang bersedia menjalankan EC-CL-05 dan EC-UI-04 pada jam tersebut. Jika tidak ada, kasus ditandai Blocked dengan alasan jadwal, bukan Fail.

## Kasus yang didampingi pengembang

GW-02 dan GW-03 (log gateway dan penghentian instance), EC-GW-05 (instance mati saat permintaan tulis), MQ-01 sampai MQ-03 dan EC-MQ-01 sampai EC-MQ-03 (akses RabbitMQ, event buatan, broker dihentikan). EC-GW-01 membutuhkan alamat service internal dari dokumen serah terima. Kasus ini hanya dijalankan di lingkungan uji dan pada jadwal yang disepakati.

## Ketergantungan antarkasus

| Test case | Dijalankan setelah | Alasan |
|---|---|---|
| GQ-01 | CL-01 | Hasil REST menjadi pembanding. |
| NT-02, NT-06 | NT-01 | Memakai reservasi dan notifikasi NT-01. |
| NT-05 | CL-14 | Memakai reservasi yang diselesaikan di CL-14. |
| UI-03 | UI-01 | UI-01 harus lulus pada satu browser. |
| PF-02 | PF-01 | Stress test setelah load test. |
| EC-GW-03 | EC-GW-02 | Dijalankan saat IP penguji masih terkena 429. |
| EC-NT-05 | EC-AU-01 | Memakai akun dengan nama Unicode dan tag HTML. |
| EC-CL-11 | SC-03 | Akun dokter dan admin sudah dipakai untuk penolakan peran. |

## Pembagian penguji

| Penguji | Utama | Edge case | Total | Prioritas Tinggi |
|---|---|---|---|---|
| Benedictus Erlangga (fungsional) | 27 | 24 | 51 | 24 |
| Benaya Nathanael Yeroham (performa dan reliability) | 7 | 13 | 20 | 3 |
| Bambang Herlambang (keamanan) | 13 | 21 | 34 | 25 |
| Total | 47 | 58 | 105 | 52 |

Pembagian mengikuti bagian 10 Test Plan. Setiap test case dimiliki tepat satu penguji.

### Benedictus Erlangga

| Test case | Nama | Prioritas |
|---|---|---|
| GW-01 | Health check API Gateway | Tinggi |
| CL-01 | Melihat daftar dokter dan slot | Tinggi |
| CL-02 | Membuat reservasi pada slot tersedia | Tinggi |
| CL-03 | Input reservasi tidak valid | Tinggi |
| CL-04 | Batas rentang tanggal reservasi | Tinggi |
| CL-05 | Slot hari ini yang sudah terlewat | Sedang |
| CL-06 | Panjang keluhan | Sedang |
| CL-07 | Reservasi pada hari dokter tidak praktik | Sedang |
| CL-08 | Dua pasien memesan slot yang sama bersamaan | Tinggi |
| CL-09 | Reservasi kedua pada jam yang sama | Tinggi |
| CL-10 | Permintaan reservasi terkirim dua kali | Sedang |
| CL-11 | Pasien membatalkan reservasi | Tinggi |
| CL-12 | Batas waktu pembatalan pasien | Tinggi |
| CL-13 | Pembatalan oleh dokter dan admin | Tinggi |
| CL-14 | Dokter menyelesaikan pemeriksaan | Tinggi |
| CL-15 | Perpindahan status tidak sah | Tinggi |
| GQ-01 | Data dokter dan slot lewat GraphQL | Sedang |
| GQ-02 | Kepemilikan reservasi lewat GraphQL | Tinggi |
| NT-01 | Notifikasi konfirmasi reservasi | Tinggi |
| NT-02 | Notifikasi reservasi baru untuk dokter | Tinggi |
| NT-03 | Notifikasi pembatalan dan pengingat batal | Tinggi |
| NT-04 | Waktu pengingat 24 jam | Sedang |
| NT-05 | Notifikasi pemeriksaan selesai | Sedang |
| NT-06 | Isolasi notifikasi antarpasien | Sedang |
| UI-01 | Alur reservasi pasien di browser | Tinggi |
| UI-02 | Tampilan per peran | Tinggi |
| UI-03 | Kompatibilitas browser dan perangkat | Sedang |
| EC-CL-01 | Daftar slot pada tanggal batas dan masukan tidak lazim | Sedang |
| EC-CL-02 | Jadwal dokter penuh dalam satu hari | Sedang |
| EC-CL-03 | Konsistensi slot terlewat pada hari ini | Sedang |
| EC-CL-04 | Pemesanan tepat pada jam mulai slot | Tinggi |
| EC-CL-05 | Pergantian hari menurut WIB | Tinggi |
| EC-CL-06 | Batas 30 hari per tanggal atau per jam | Sedang |
| EC-CL-07 | Format tanggal dan jam tidak lazim | Tinggi |
| EC-CL-08 | ID dokter tidak lazim | Sedang |
| EC-CL-09 | Isi keluhan pada batas dan berisi kode | Tinggi |
| EC-CL-15 | Aturan reservasi aktif setelah batal atau selesai | Sedang |
| EC-CL-16 | Batas detik pembatalan dan jam perangkat yang salah | Tinggi |
| EC-CL-17 | Pembatalan setelah jadwal lewat tanpa diselesaikan | Sedang |
| EC-CL-20 | Penyelesaian pemeriksaan pada kondisi tidak lazim | Sedang |
| EC-NT-01 | Pengingat di sekitar batas 24 jam | Sedang |
| EC-NT-02 | Batal lalu pesan ulang slot yang sama | Sedang |
| EC-NT-03 | Notifikasi saat admin membatalkan dan saat selesai lebih awal | Sedang |
| EC-NT-04 | Notifikasi tidak ganda saat aksi diulang | Sedang |
| EC-NT-05 | Isi notifikasi dengan data tidak lazim dan zona waktu perangkat | Sedang |
| EC-UI-01 | Klik ganda, Enter berulang dan kirim ulang form | Tinggi |
| EC-UI-02 | Access token kedaluwarsa saat mengisi form | Sedang |
| EC-UI-03 | Dua tab dengan data yang sudah usang | Sedang |
| EC-UI-04 | Zona waktu dan tanggal perangkat berbeda | Sedang |
| EC-UI-05 | Tampilan pada ukuran dan isi ekstrem | Sedang |
| EC-UI-06 | Navigasi setelah logout dan koneksi terputus | Sedang |

### Benaya Nathanael Yeroham

| Test case | Nama | Prioritas |
|---|---|---|
| GW-02 | Routing dan load balancing | Sedang |
| GW-03 | Failover saat instance gagal | Sedang |
| MQ-01 | Event reservasi melalui RabbitMQ | Sedang |
| MQ-02 | Event ganda tidak menggandakan notifikasi | Sedang |
| MQ-03 | Pesan gagal masuk dead-letter queue | Sedang |
| PF-01 | Load test operasi utama | Sedang |
| PF-02 | Stress test singkat | Sedang |
| EC-GW-02 | Pergantian jendela rate limit umum | Sedang |
| EC-GW-05 | Instance gagal saat permintaan tulis sedang berjalan | Sedang |
| EC-CL-12 | Sepuluh permintaan serentak untuk satu slot | Tinggi |
| EC-CL-13 | Satu pasien memesan dua dokter pada jam yang sama secara serentak | Tinggi |
| EC-CL-14 | Pembatalan dan pemesanan slot yang sama secara bersamaan | Sedang |
| EC-CL-18 | Pembatalan ganda serentak dan ID reservasi tidak lazim | Sedang |
| EC-CL-19 | Pembatalan dan penyelesaian bersamaan | Sedang |
| EC-GQ-03 | REST dan GraphQL memesan slot yang sama bersamaan | Tinggi |
| EC-MQ-01 | Event tiba dengan urutan terbalik | Sedang |
| EC-MQ-02 | RabbitMQ mati sementara | Sedang |
| EC-MQ-03 | Event tidak lengkap, tidak dikenal atau tanda tangan salah | Sedang |
| EC-PF-01 | Permintaan pertama setelah layanan tidak dipakai | Sedang |
| EC-PF-02 | Lonjakan beban dalam batas yang diizinkan | Sedang |

### Bambang Herlambang

| Test case | Nama | Prioritas |
|---|---|---|
| GW-04 | Batas rate limit umum | Sedang |
| AU-01 | Registrasi dengan data valid pada batas | Tinggi |
| AU-02 | Registrasi dengan data tidak valid | Tinggi |
| AU-03 | Login dengan kredensial valid | Tinggi |
| AU-04 | Login dengan password salah | Tinggi |
| AU-05 | Akses dengan token tidak sah | Tinggi |
| AU-06 | Refresh token dan logout | Sedang |
| AU-07 | Batas rate limit autentikasi | Sedang |
| SC-01 | Pasien membuka reservasi pasien lain | Tinggi |
| SC-02 | Dokter membuka pasien dokter lain | Tinggi |
| SC-03 | Tindakan di luar peran | Tinggi |
| SC-04 | Admin memantau tanpa data medis | Tinggi |
| SC-05 | Data sensitif tidak bocor | Tinggi |
| EC-GW-01 | Service internal, route tidak dikenal dan method tidak didukung | Tinggi |
| EC-GW-03 | Upaya melewati rate limit lewat header | Tinggi |
| EC-GW-04 | Cakupan batas autentikasi | Sedang |
| EC-AU-01 | Nama berisi spasi, Unicode dan karakter khusus | Sedang |
| EC-AU-02 | Email ganda, huruf besar dan spasi | Tinggi |
| EC-AU-03 | Format email pada batas aturan | Sedang |
| EC-AU-04 | Password pada batas panjang hash | Sedang |
| EC-AU-05 | Isian hilang, null, tipe salah dan isian tambahan pada registrasi | Tinggi |
| EC-AU-06 | Login dengan isian tidak lazim | Tinggi |
| EC-AU-07 | Batas masa berlaku token | Tinggi |
| EC-AU-08 | Token dimanipulasi atau dipakai di tempat yang salah | Tinggi |
| EC-AU-09 | Pemakaian ulang refresh token dan logout berulang | Sedang |
| EC-CL-10 | Isian tambahan pada pembuatan reservasi | Tinggi |
| EC-CL-11 | Dokter dan admin mencoba membuat reservasi | Tinggi |
| EC-SC-01 | Permintaan rusak dan berukuran ekstrem | Tinggi |
| EC-SC-02 | Enumerasi ID reservasi | Tinggi |
| EC-SC-03 | Parameter filter untuk membaca data di luar hak | Tinggi |
| EC-SC-04 | Endpoint peran lain | Tinggi |
| EC-SC-05 | Data sensitif di URL, riwayat dan cache browser | Tinggi |
| EC-GQ-01 | Data sensitif dan kepemilikan lewat field GraphQL | Tinggi |
| EC-GQ-02 | Query GraphQL ekstrem dan batch | Sedang |

## Pencatatan harian

- Setiap akhir hari, penguji mengisi Status, Hasil aktual, Bukti dan ID defect pada daftar kasus untuk semua kasus yang dijalankan hari itu.
- Draf defect dikirim ke koordinator pada hari yang sama, dengan bukti yang sudah disamarkan.
- Koordinator merangkum jumlah Pass, Fail, Blocked dan Not Run per penguji, serta kasus berwaktu yang terlewat dan perlu dijadwalkan ulang.
- Token, password dan data pasien tidak pernah disimpan di repository, bukti, maupun log.
