# Rencana Kolaborasi Kelompok D

**Status:** Draf untuk review kelompok · **Tanggal:** 2026-10-25

Dokumen ini membagi pekerjaan berdasarkan batas service. Nama owner dan reviewer ditentukan bersama, bukan dianggap sudah disepakati. Dasarnya adalah [SRS](../requirements/srs.md), [kriteria penerimaan](../requirements/acceptance-criteria.md), [arsitektur](../architecture/overview.md), dan [kontrak antar-service](../architecture/contracts.md).

Fondasi [sesi 08](sesi-08-implementation.md) sudah tersedia. Fokus sesi 09 adalah review [kebutuhan gateway](../requirements/sesi-09-gateway.md), [rancangan](../architecture/gateway-design.md) dan kontrak; gateway Auth/Catalog sudah tersedia lokal dan online; ini tidak menandakan seluruh rancangan disetujui. Stack/provider/platform mengikuti baseline [ADR-0007](../architecture/adr/0007-stack-and-session-08-scope.md); ini tidak menyelesaikan kontrak seluruh sistem atau penugasan anggota.

## Paket Kerja

**Usulan pembagian (2026-10-30, menunggu persetujuan anggota lewat review PR).** Setiap anggota memiliki satu komponen untuk UAS individual (C-11). Semua anggota lain dapat mereview komponen tersebut.

| Paket | Lingkup sisa pekerjaan | Ketergantungan kontrak | Owner |
|---|---|---|---|
| Auth + Gateway | Database pengguna, pengajuan seller dan endpoint admin ([ADR-0009](../architecture/adr/0009-seller-onboarding-and-order-completion.md)), scope Client Credentials `reserve:stock`/`commit:stock`/`release:stock`, route gateway Order/Payment/webhook, pemeliharaan deployment gateway dan ingress service internal (Auth/Catalog sudah ditutup) | Semua service menyepakati klaim token, route, serta format error | Bambang Herlambang |
| Catalog | `createShop`, create/delete produk, API reservasi internal dengan TTL dan transisi atomik (FR-CAT-06), endpoint admin API key partner (FR-PTR-03) | Order menyepakati harga, ID reservasi, pelepasan/konfirmasi stok dan idempotensi | Benedictus Erlangga |
| Order | API order, idempotency key, orkestrasi reserve/commit/release, snapshot harga, state machine termasuk `SHIPPED`/`COMPLETED`, outbox dan relay ke Queues, consumer event payment dengan inbox, Cron expiry dan penyelesaian otomatis | Catalog untuk reservasi; Payment untuk event | Efraim Melvyn Rafelino Lahai |
| Payment | Midtrans Sandbox (Snap, Status API), verifikasi webhook, consumer `order.created` dengan inbox, outbox event payment, pekerjaan provider yang dapat diulang, rekonsiliasi pembayaran terlambat | Order menyepakati payload dan transisi event; gateway menyepakati route webhook | Benaya Nathanael Yeroham |

Aturan review:

- Setiap anggota selain owner dapat mereview PR komponen mana pun. Owner tidak dapat menyetujui PR miliknya sendiri.
- Merge membutuhkan minimal satu persetujuan dari anggota lain dan CI lulus, sesuai [CONTRIBUTING](../../CONTRIBUTING.md).
- Jika PR mengubah kontrak yang dipakai service lain, owner service konsumen wajib ikut menyetujui. Contoh: perubahan API reservasi Catalog wajib disetujui owner Order.
- Minta review ke semua anggota lain saat membuka PR, agar setiap anggota memahami seluruh sistem untuk demo dan laporan.

Alasan pembagian:

- Bambang sudah membangun fondasi Auth, Catalog, gateway dan frontend. Ia tetap memegang Auth + Gateway yang paling ia kuasai. Sisa pekerjaannya (database pengguna, admin, deployment terpadu) setara dengan paket lain.
- Catalog diserahkan ke anggota lain agar pengetahuan tidak terkumpul pada satu orang. Bagian tersulitnya, reservasi stok atomik, belum dibuat.
- Saat pembagian (2026-10-30), Order dan Payment belum dimulai. Keduanya memuat bagian paling teknis: idempotensi, outbox/inbox, state machine, dan integrasi provider eksternal.

| Tugas lintas paket | Penanggung jawab | Cadangan |
|---|---|---|
| Halaman frontend | Owner fitur terkait membuat halamannya sendiri | Bambang (struktur frontend) |
| CI dan deployment | Bambang | Efraim Melvyn |
| Akun Cloudflare, Google OAuth dan secret kelompok (Q-13) | Bambang | Efraim Melvyn |
| Laporan gabungan bagian 4.x dan 6.1 | Setiap owner menulis bagian komponennya | Penyunting bergilir per sesi |
| Pengujian sistem Kelompok C (Software Testing) | Fungsional: Benedictus Erlangga · Performa: Benaya · Keamanan: Bambang · Test plan dan koordinasi bug report: Efraim Melvyn | — |

Owner bertanggung jawab atas kode, migrasi, kontrak API, dokumentasi, dan pengujian otomatis paketnya. Reviewer merupakan anggota lain dan memeriksa kontrak serta skenario penerimaan. Tugas lain yang belum tercantum dibuat sebagai issue dengan penanggung jawab.

## Urutan Sebelum Coding Bersama

1. Review kebutuhan: tulis fitur dan batas MVP menggunakan ID SRS yang sudah ada; keputusan yang masih terbuka tetap draf.
2. Setujui pembagian komponen di atas dan review baseline stack, Google OIDC serta kategori awal yang sudah dicatat pada ADR-0007. Hosting/broker dipilih melalui [ADR-0005](../architecture/adr/0005-platform-hosting.md), gateway Auth/Catalog sudah di-deploy, sedangkan broker belum. Batas checkout dan detail event tetap proposal [ADR-0006](../architecture/adr/0006-checkout-and-event-reliability.md) untuk tahap Order/Payment.
3. Buka **PR kebutuhan dan kontrak dahulu**: SDL/OpenAPI awal, contoh request/respons/event, scope, format error, timeout, serta aturan idempotensi. Gunakan mock sesuai kontrak untuk mengerjakan service secara paralel.
4. Setelah kontrak terkait direview, buat issue implementasi dengan ID kebutuhan, kriteria penerimaan, dependensi, owner, dan reviewer. Perubahan kontrak lintas service wajib direview pemilik service konsumen.
5. Implementasikan di branch fitur, jalankan pengujian, lalu ajukan PR dengan bukti skenario sukses dan penolakan. Minimal satu reviewer lain dan CI lulus sebelum merge, sesuai [CONTRIBUTING](../../CONTRIBUTING.md).

Kesepakatan kebutuhan tidak harus menunggu seluruh dokumen sempurna. Selesaikan kontrak untuk satu alur kerja dahulu, lalu integrasikan bertahap agar empat paket tidak hanya bekerja sendiri-sendiri sampai akhir.

## Milestone Integrasi

| Waktu | Hasil yang dituju | Bukti review/integrasi |
|---|---|---|
| Sebelum sesi 10 | Rancangan gateway sesi 09 sepanjang 1 sampai 2 halaman; pembagian komponen, kebutuhan inti, route dan kontrak awal disepakati | PR dokumen, diagram gateway, tabel tanggung jawab, risiko single point of failure dan mitigasi |
| Sesi 10 | Alur minimum login → katalog → reservasi → order melalui gateway, dengan penyimpanan terpisah per service | Contoh request yang dapat diulang; akses lintas pemilik dan oversell ditolak |
| Sesi 11 | Order dan Payment terhubung lewat event; payment URL tersedia; webhook, duplikasi event, cancel dan expiry ditangani | Uji integrasi dengan Midtrans Sandbox; service Payment yang sempat mati dapat melanjutkan event |
| Sesi 12 | Code freeze: deployment stabil, kontrak API lengkap, README, environment placeholder, akun/data uji; akses diserahkan ke Kelompok E | Kelompok E dapat menjalankan contoh dari dokumentasi; Kelompok D menerima akses sistem C untuk pengujian |

Rincian tenggat kuliah ada di [timeline](timeline.md). Praktikum individu mengikuti arahan dosen dan tidak menjadi penugasan ulang paket kelompok ini.

## Memakai Prototype Pribadi

Prototype pribadi adalah referensi, bukan implementasi kelompok yang otomatis diterima. Review per fitur melalui PR terhadap SRS dan kontrak kelompok sebelum memindahkan kode.

- Katalog kelompok mendukung pembacaan publik (`FR-CAT-04/05`); jangan mewajibkan JWT untuk semua query hanya karena prototype lama melakukannya. Fondasi sesi 08 mengadaptasi aturan ini, sementara mutation tetap memeriksa autentikasi, scope dan kepemilikan di Catalog.
- Introspection kelompok tetap aktif sesuai `AR-01` dan `NFR-SEC-07`, dengan batas query dan rate limiting. Konfigurasi prototype yang mematikannya perlu diadaptasi.
- Jangan menyalin `.env`, credential, token, private key, atau data lokal ke repo kelompok. Pisahkan demonstrasi lokal dan perilaku deployment.
- Kode atau test yang belum memenuhi kontrak tidak dinyatakan selesai hanya karena berjalan di satu laptop.

## Batas Peran Pengujian

Kelompok D membangun marketplace yang diuji Kelompok E. Pada mata kuliah Software Testing, Kelompok D menguji [sistem reservasi klinik Kelompok C](../testing-kelompok-c/README.md). Unit/integration test pengembang di repo ini adalah verifikasi sistem D; hasil pengujian independen sistem C dicatat terpisah agar objek pengujiannya jelas.
