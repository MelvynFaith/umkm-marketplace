# Rencana Kolaborasi Kelompok D

**Status:** Draf untuk review kelompok · **Tanggal:** 2026-10-25

Dokumen ini membagi pekerjaan berdasarkan batas service. Nama owner dan reviewer ditentukan bersama, bukan dianggap sudah disepakati. Dasarnya adalah [SRS](../requirements/srs.md), [kriteria penerimaan](../requirements/acceptance-criteria.md), [arsitektur](../architecture/overview.md), dan [kontrak antar-service](../architecture/contracts.md).

Fondasi [sesi 08](sesi-08-implementation.md) sudah tersedia. Fokus sesi 09 adalah review [kebutuhan gateway](../requirements/sesi-09-gateway.md), [rancangan](../architecture/gateway-design.md) dan kontrak; gateway lokal tetap kandidat/prototipe. Stack/provider/platform mengikuti baseline [ADR-0007](../architecture/adr/0007-stack-and-session-08-scope.md); ini tidak menyelesaikan kontrak seluruh sistem atau penugasan anggota.

## Paket Kerja

| Paket | Lingkup dan keluaran utama | Ketergantungan kontrak | Owner | Reviewer |
|---|---|---|---|---|
| Auth + Gateway | OAuth2/PKCE, JWT/JWKS, role/scope, route publik dan protected, rate limit, correlation ID, rancangan gateway sesi 09 | Semua service menyepakati klaim token, route, serta format error | Belum ditetapkan | Belum ditetapkan |
| Catalog | Toko, kategori dan SDL GraphQL, produk, ownership, reservasi stok atomik, API partner, migrasi data Catalog | Order menyepakati harga, ID reservasi, pelepasan/konfirmasi stok dan idempotensi | Belum ditetapkan | Belum ditetapkan |
| Order | API order, snapshot harga, idempotency key, state machine, expiry, penerbit dan consumer event | Catalog untuk reservasi; Payment untuk event dan informasi pembayaran | Belum ditetapkan | Belum ditetapkan |
| Payment | Integrasi Midtrans Sandbox, pengambilan payment URL, verifikasi webhook, penerbit dan consumer event idempoten | Order menyepakati payload dan transisi event; gateway menyepakati route webhook | Belum ditetapkan | Belum ditetapkan |

Owner bertanggung jawab atas kode, migrasi, kontrak API, dokumentasi, dan pengujian otomatis paketnya. Reviewer merupakan anggota lain dan memeriksa kontrak serta skenario penerimaan. Integrasi, CI, pengelolaan environment, deployment, monitoring, dan laporan dikerjakan bersama; tentukan penanggung jawab per tugas melalui issue agar tidak menjadi pekerjaan yang terlewat.

## Urutan Sebelum Coding Bersama

1. Review kebutuhan: tulis fitur dan batas MVP menggunakan ID SRS yang sudah ada; keputusan yang masih terbuka tetap draf.
2. Pilih owner/reviewer dan review baseline stack, Google OIDC serta kategori awal yang sudah dicatat pada ADR-0007. Hosting/broker dipilih melalui [ADR-0005](../architecture/adr/0005-platform-hosting.md), tetapi belum di-deploy. Batas checkout dan detail event tetap proposal [ADR-0006](../architecture/adr/0006-checkout-and-event-reliability.md) untuk tahap Order/Payment.
3. Buka **PR kebutuhan dan kontrak dahulu**: SDL/OpenAPI awal, contoh request/respons/event, scope, format error, timeout, serta aturan idempotensi. Gunakan mock sesuai kontrak untuk mengerjakan service secara paralel.
4. Setelah kontrak terkait direview, buat issue implementasi dengan ID kebutuhan, kriteria penerimaan, dependensi, owner, dan reviewer. Perubahan kontrak lintas service wajib direview pemilik service konsumen.
5. Implementasikan di branch fitur, jalankan pengujian, lalu ajukan PR dengan bukti skenario sukses dan penolakan. Minimal satu reviewer lain dan CI lulus sebelum merge, sesuai [CONTRIBUTING](../../CONTRIBUTING.md).

Kesepakatan kebutuhan tidak harus menunggu seluruh dokumen sempurna. Selesaikan kontrak untuk satu alur kerja dahulu, lalu integrasikan bertahap agar empat paket tidak hanya bekerja sendiri-sendiri sampai akhir.

## Milestone Integrasi

| Waktu | Hasil yang dituju | Bukti review/integrasi |
|---|---|---|
| Sebelum sesi 10 | Rancangan gateway sesi 09 sepanjang 1 sampai 2 halaman; owner/reviewer, kebutuhan inti, route dan kontrak awal disepakati | PR dokumen, diagram gateway, tabel tanggung jawab, risiko single point of failure dan mitigasi |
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
