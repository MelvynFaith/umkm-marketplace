# Analisis Kebutuhan Perangkat Lunak (SRS)

**Sistem:** Marketplace UMKM Lokal
**Kelompok:** D
**Versi dokumen:** 0.4 (kebutuhan sistem dan rincian gateway sesi 09 tetap draf untuk review)
**Terakhir diperbarui:** 2026-10-30

> Dokumen ini hidup. Kebutuhan akan berubah selama sesi 08 sampai 14. Setiap kebutuhan memiliki ID tetap dan status, sehingga perubahan tidak merusak referensi dari dokumen lain, test case, atau laporan.

Dokumen ini dilengkapi [batas MVP dan kriteria penerimaan](acceptance-criteria.md), [kontrak integrasi](../architecture/contracts.md), serta [rencana kolaborasi](../project/collaboration-plan.md). Rincian baru berstatus usulan; tidak otomatis mengubah kebutuhan atau ADR menjadi `Accepted`.

Baseline stack dan ruang lingkup sesi 08 dipilih pada [ADR-0007](../architecture/adr/0007-stack-and-session-08-scope.md). Pemetaan kode yang disediakan serta pekerjaan lanjutan ada di [catatan implementasi sesi 08](../project/sesi-08-implementation.md); status requirement di bawah tidak otomatis berarti seluruh fitur sudah selesai atau seluruh anggota telah menyetujuinya.

Koreksi administratif rotasi mengikuti tabel pembangun/penguji materi sesi 08 dan konfirmasi anggota: **sistem D diuji E; kelompok D menguji sistem C**. Penyebutan terbalik pada versi 0.1 tidak berlaku.

Rincian gateway sesi 09 ada di [kebutuhan sesi 09](sesi-09-gateway.md): batas tugas rancangan, pemetaan `GW9-*` ke ID SRS, kebijakan akses dan skenario penerimaan. Kode gateway lokal merupakan kandidat/prototipe untuk direview; keberadaannya tidak menetapkan persetujuan kelompok atau menambah kewajiban pengumpulan kode pada sesi 09.

## 1. Pendahuluan

### 1.1 Tujuan

Dokumen ini mendefinisikan kebutuhan sistem Marketplace UMKM Lokal yang dibangun Kelompok D untuk mata kuliah Web Service. Dokumen ini juga menjadi acuan bagi Kelompok E saat menyusun test plan dan test case.

### 1.2 Lingkup

Sistem memungkinkan seller UMKM membuka toko dan menjual produk, pembeli menelusuri katalog dan memesan produk, serta pembayaran diproses lewat Midtrans Sandbox. Partner UMKM dapat menyinkronkan stok lewat API.

Di luar lingkup: pengiriman barang (logistik), refund otomatis, dan aplikasi mobile native.

### 1.3 Model Proyek Lintas Mata Kuliah

| Peran | Kelompok |
|---|---|
| Kami membangun sistem ini | D |
| Sistem kami diuji oleh | E |
| Kami menguji sistem milik | C (sistem reservasi klinik/layanan kesehatan) |

Output akhir adalah satu laporan gabungan per sistem dalam format jurnal ilmiah, lihat [kerangka laporan](../report/outline.md).

### 1.4 Konvensi Status

| Status | Arti |
|---|---|
| `Draft` | Usulan, belum disepakati kelompok |
| `Accepted` | Disepakati dan menjadi acuan implementasi |
| `Changed` | Pernah diubah; lihat riwayat perubahan |
| `Dropped` | Tidak lagi berlaku; ID tidak dipakai ulang |

Prioritas memakai MoSCoW: **M** (Must), **S** (Should), **C** (Could), **W** (Won't untuk saat ini).

### 1.5 Fokus Sesi 09

Pengumpulan sebelum sesi 10 adalah rancangan gateway 1-2 halaman berisi diagram, pembagian tanggung jawab dan risiko single point of failure/mitigasinya. Requirements, arsitektur dan kontrak gateway dipersiapkan sebagai acuan integrasi berikutnya. Implementasi Order/Payment, broker dan migrasi deployment terpadu tetap berada pada tahap lanjut; praktikum individu mengikuti ketentuannya sendiri.

## 2. Aktor

| Aktor | Deskripsi |
|---|---|
| Pembeli | Menelusuri katalog, membuat order, membayar |
| Seller (UMKM) | Mengelola toko, produk, stok, dan melihat order masuk |
| Partner UMKM | Aplikasi pihak ketiga (misalnya sistem kasir) yang menyinkronkan stok lewat API key |
| Admin | Mengelola pengguna, menerbitkan dan mencabut API key partner |
| Midtrans Sandbox | Payment gateway eksternal; mengirim notifikasi pembayaran lewat webhook |
| Penyedia identitas | Google OpenID Connect untuk baseline login; credential dan login asli perlu dikonfigurasi/diperiksa |
| Kelompok E (penguji) | Menguji fungsional, performa, dan keamanan sistem mulai sesi 13 |
| Dosen | Mengakses sistem untuk penilaian, termasuk lewat Apollo Sandbox |

## 3. Batasan dari Mata Kuliah (C)

Sumber: [sesi 08](https://webservice.philipus.my.id/kuliah/sesi-08), [lab 08](https://webservice.philipus.my.id/praktikum/lab-08.html), dan halaman praktikum (UAS). Pemetaan lengkap ada di [keselarasan mata kuliah](../course/course-alignment.md).

| ID | Batasan | Sumber | Status |
|---|---|---|---|
| C-01 | Minimal 2 service terpisah | Sesi 08 | Accepted |
| C-02 | API Gateway sebagai satu-satunya pintu masuk publik | Lab 08, UAS praktikum | Accepted |
| C-03 | Minimal 1 mekanisme komunikasi asinkron (message queue/event) | Sesi 08 | Accepted |
| C-04 | Minimal 1 keamanan lanjutan (OAuth2, API key, atau mTLS) | Sesi 08 | Accepted |
| C-05 | Minimal 1 protokol selain REST (GraphQL atau gRPC) | Sesi 08 | Accepted |
| C-06 | Justifikasi protokol di laporan memakai kerangka 4 pertanyaan sesi 07 | Sesi 07, 08 | Accepted |
| C-07 | Database memakai Neon (PostgreSQL) | Keputusan kelompok, [ADR-0002](../architecture/adr/0002-database-neon.md) | Accepted |
| C-08 | URL deployment stabil di Render, Vercel, atau Cloudflare | Sesi 08 | Accepted |
| C-09 | Deliverable code freeze sesi 12: OpenAPI, skema GraphQL + contoh, README, daftar env var, URL deployment | Sesi 08 | Accepted |
| C-10 | Tidak ada secret asli di repository; daftar env var memakai placeholder | Sesi 08, lab 07, lab 08 | Accepted |

## 4. Kebutuhan Arsitektur dari Topik (AR)

Kebutuhan ini diwajibkan topik Kelompok D dan tidak berubah. Yang masih dapat berubah adalah cara implementasinya.

### AR-01 Katalog Fleksibel dengan GraphQL

**Status:** Accepted · **Prioritas:** M · **Keputusan:** [ADR-0003](../architecture/adr/0003-katalog-graphql.md)

- Catalog Service menyediakan API GraphQL.
- Atribut produk berbeda per kategori (misalnya tanggal kedaluwarsa untuk makanan, ukuran untuk pakaian) dimodelkan dengan interface `Product` dan tipe konkret per kategori.
- Klien memilih field yang dibutuhkan dan dapat mengambil toko, produk, dan stok dalam satu request.
- Mutation memakai Input type (lab 05).
- Relasi diselesaikan dengan DataLoader untuk mencegah N+1 (sesi 05).
- Query dibatasi depth dan complexity-nya.
- Skema SDL disimpan di repository.
- Introspection aktif agar dosen dan penguji dapat memakai Apollo Sandbox (lab 04).
- Memenuhi batasan C-05.

### AR-02 Order Terpisah dari Pembayaran (Event-Driven)

**Status:** Accepted · **Prioritas:** M · **Keputusan:** [ADR-0004](../architecture/adr/0004-order-payment-event-driven.md)

- Order Service tidak pernah memanggil Payment Service secara sinkron, dan sebaliknya.
- Keduanya berkomunikasi lewat event melalui message broker. Draf event ada di [katalog event](../architecture/events.md).
- Pengiriman event bersifat at-least-once, sehingga setiap consumer wajib idempoten.
- Status order berubah berdasarkan event pembayaran.
- Jika Payment Service mati, pembuatan order tetap berjalan; event diproses saat service pulih.
- Memenuhi batasan C-03.

## 5. Kebutuhan Fungsional (FR)

### 5.1 Autentikasi dan Identitas (AUTH)

| ID | Kebutuhan | Prioritas | Status |
|---|---|---|---|
| FR-AUTH-01 | Pengguna login lewat OAuth2 Authorization Code + PKCE dengan penyedia identitas eksternal; sistem tidak menyimpan password | M | Draft |
| FR-AUTH-02 | Setelah login, Auth Service menerbitkan JWT access token berisi ID pengguna, role, dan scope | M | Draft |
| FR-AUTH-03 | Sistem mendukung role `buyer`, `seller`, dan `admin` | M | Draft |
| FR-AUTH-04 | Auth Service menyediakan endpoint JWKS agar service lain dapat memverifikasi token | S | Draft |
| FR-AUTH-05 | Auth Service menerbitkan token OAuth2 Client Credentials untuk komunikasi antar service | S | Draft |

### 5.2 Katalog (CAT)

| ID | Kebutuhan | Prioritas | Status |
|---|---|---|---|
| FR-CAT-01 | Seller membuat dan mengelola satu toko miliknya | M | Draft |
| FR-CAT-02 | Seller menambah, mengubah, dan menghapus produk hanya di tokonya sendiri | M | Draft |
| FR-CAT-03 | Produk memiliki atribut khusus sesuai kategorinya (AR-01) | M | Draft |
| FR-CAT-04 | Siapa pun dapat menelusuri produk dengan filter kategori, toko, dan rentang harga, serta paginasi | M | Draft |
| FR-CAT-05 | Siapa pun dapat melihat detail produk beserta toko dan stoknya dalam satu query | M | Draft |
| FR-CAT-06 | Catalog menyediakan operasi internal untuk mengecek harga, mereservasi stok, dan melepas reservasi; hanya dapat dipanggil service yang berwenang | M | Draft |

### 5.3 Order (ORD)

| ID | Kebutuhan | Prioritas | Status |
|---|---|---|---|
| FR-ORD-01 | Pembeli mengelola keranjang belanja | S | Draft |
| FR-ORD-02 | Pembeli membuat order; harga diambil dari Catalog, bukan dari input klien | M | Draft |
| FR-ORD-03 | Saat order dibuat, stok direservasi; order gagal jika stok tidak cukup | M | Draft |
| FR-ORD-04 | Order memiliki siklus status: `PENDING_PAYMENT`, `PAID`, `CANCELLED`, `EXPIRED`, `COMPLETED` | M | Draft |
| FR-ORD-05 | Pembeli melihat daftar dan detail ordernya sendiri; seller melihat order untuk tokonya | M | Draft |
| FR-ORD-06 | Order yang dibatalkan atau kedaluwarsa melepas reservasi stok | M | Draft |
| FR-ORD-07 | Respons detail order menyertakan tautan aksi berikutnya (`_links`: `pay`, `cancel`) | C | Draft |
| FR-ORD-08 | Usulan batas checkout awal: satu order hanya berisi produk dari satu toko, mata uang IDR dengan nilai integer rupiah | M | Draft |

### 5.4 Pembayaran (PAY)

| ID | Kebutuhan | Prioritas | Status |
|---|---|---|---|
| FR-PAY-01 | Payment Service membuat transaksi Midtrans Sandbox saat menerima event `order.created` | M | Draft |
| FR-PAY-02 | Pembeli memperoleh token atau URL pembayaran untuk ordernya | M | Draft |
| FR-PAY-03 | Payment Service menerima webhook Midtrans, memverifikasi `signature_key`, lalu mengonfirmasi status ke API Midtrans | M | Draft |
| FR-PAY-04 | Payment Service menerbitkan event `payment.succeeded`, `payment.failed`, atau `payment.expired` | M | Draft |

### 5.5 Partner UMKM (PTR)

| ID | Kebutuhan | Prioritas | Status |
|---|---|---|---|
| FR-PTR-01 | Partner mengautentikasi diri dengan header `X-API-Key` | M | Draft |
| FR-PTR-02 | Partner menyinkronkan stok produk hanya untuk toko yang terikat dengan API key-nya | M | Draft |
| FR-PTR-03 | Admin menerbitkan, merotasi, dan mencabut API key partner | S | Draft |

### 5.6 Notifikasi (NOT)

| ID | Kebutuhan | Prioritas | Status |
|---|---|---|---|
| FR-NOT-01 | Pembeli dan seller menerima notifikasi saat status order berubah, dipicu oleh event | C | Draft |

## 6. Kebutuhan Non-Fungsional (NFR)

### 6.1 Keamanan (SEC)

Dasar: [rancangan keamanan](../security/rancangan-keamanan-awal.md) dan sesi 08.

| ID | Kebutuhan | Prioritas | Status |
|---|---|---|---|
| NFR-SEC-01 | Hanya API Gateway yang dapat diakses publik; service lain hanya menerima trafik dari gateway atau jaringan internal | M | Draft |
| NFR-SEC-02 | JWT ditandatangani RS256, masa berlaku pendek (draf: 15 menit), divalidasi di gateway dan di tiap service | M | Draft |
| NFR-SEC-03 | Setiap operasi mengecek kepemilikan sumber daya (seller hanya mengubah tokonya, pembeli hanya melihat ordernya) untuk mencegah BOLA | M | Draft |
| NFR-SEC-04 | API key disimpan sebagai hash, dikirim lewat header, terikat satu toko, memiliki scope dan masa berlaku, dapat dirotasi dan dicabut | M | Draft |
| NFR-SEC-05 | Webhook pembayaran diproses hanya jika signature valid | M | Draft |
| NFR-SEC-06 | Koneksi ke Neon memakai TLS; setiap service memakai database atau role sendiri | S | Draft |
| NFR-SEC-07 | GraphQL dibatasi depth dan complexity; introspection tetap aktif; mutation memerlukan scope `write:catalog` | M | Draft |
| NFR-SEC-08 | Secret hanya disimpan di environment variable atau secret store platform | M | Draft |
| NFR-SEC-09 | mTLS antar service didemonstrasikan di Docker Compose atau dibahas sebagai rancangan | C | Draft |

### 6.2 Performa (PERF)

| ID | Kebutuhan | Prioritas | Status |
|---|---|---|---|
| NFR-PERF-01 | Gateway menerapkan rate limiting dan mengembalikan `429` saat batas terlampaui | M | Draft |
| NFR-PERF-02 | Resolver relasi GraphQL memakai batching (DataLoader), bukan satu query per item | M | Draft |
| NFR-PERF-03 | Target awal: p95 waktu respons query katalog di bawah 500 ms pada beban normal (angka akan divalidasi saat pengujian) | S | Draft |

### 6.3 Keandalan (REL)

Dasar: sesi 02 (konsistensi, latency, fault tolerance).

| ID | Kebutuhan | Prioritas | Status |
|---|---|---|---|
| NFR-REL-01 | Setiap panggilan antar service memiliki timeout | M | Draft |
| NFR-REL-02 | Retry gangguan sementara memakai backoff terbatas hanya pada operasi aman/idempoten; mutation tidak diulang otomatis tanpa jaminan idempotensi | S | Draft |
| NFR-REL-03 | Consumer event idempoten; pembuatan order mendukung idempotency key | M | Draft |
| NFR-REL-04 | Reservasi stok memakai konsistensi kuat (tidak boleh oversell); tampilan stok di katalog boleh eventual | M | Draft |
| NFR-REL-05 | Usulan: perubahan data dan event keluar dicatat atomik melalui transactional outbox; consumer memproses event dengan inbox idempoten | M | Draft |

### 6.4 Desain API (API)

| ID | Kebutuhan | Prioritas | Status |
|---|---|---|---|
| NFR-API-01 | API REST memenuhi Richardson Maturity Model Level 2: resource jamak, HTTP method sesuai makna, status code akurat | M | Draft |
| NFR-API-02 | Error memakai format JSON yang konsisten di semua service, termasuk `404` untuk path tidak dikenal di gateway | M | Draft |
| NFR-API-03 | Kontrak API ditulis sebelum implementasi (contract-first) | S | Draft |

### 6.5 Dokumentasi (DOC)

| ID | Kebutuhan | Prioritas | Status |
|---|---|---|---|
| NFR-DOC-01 | Spesifikasi OpenAPI 3.0.3 lengkap untuk semua endpoint REST, memakai `components/schemas` dan `$ref` | M | Draft |
| NFR-DOC-02 | Skema GraphQL (SDL) beserta contoh query dan mutation | M | Draft |
| NFR-DOC-03 | README berisi cara akses sistem, daftar endpoint, dan cara autentikasi | M | Draft |
| NFR-DOC-04 | Daftar environment variable untuk penguji dengan nilai placeholder | M | Draft |
| NFR-DOC-05 | Dokumentasi API dapat dibuka secara interaktif (Swagger UI / Apollo Sandbox) | S | Draft |

### 6.6 Observabilitas (OBS)

| ID | Kebutuhan | Prioritas | Status |
|---|---|---|---|
| NFR-OBS-01 | Setiap service menyediakan endpoint health check | M | Draft |
| NFR-OBS-02 | Log terstruktur dengan correlation ID yang diteruskan dari gateway ke service dan event | S | Draft |
| NFR-OBS-03 | Pemantauan ketersediaan dan error API (lab 12) | S | Draft |

### 6.7 Testabilitas (TEST)

| ID | Kebutuhan | Prioritas | Status |
|---|---|---|---|
| NFR-TEST-01 | Setiap service memiliki test otomatis yang dijalankan di CI | S | Draft |
| NFR-TEST-02 | Tersedia akun uji dan data seed untuk setiap role agar Kelompok E dapat menguji tanpa bantuan langsung | M | Draft |
| NFR-TEST-03 | Deployment stabil sejak code freeze sesi 12 sampai UAS | M | Draft |

## 7. Matriks Traceability

| Kebutuhan | Materi | Rubrik Web Service | Deliverable | Bagian laporan |
|---|---|---|---|---|
| C-01, C-02, AR-02 | Sesi 01, lab 08, lab 09, lab 10 | Arsitektur & desain (20%) | Diagram arsitektur | 4.1 |
| C-05, C-06, AR-01 | Sesi 05, 07, lab 04, 05 | Justifikasi protokol (10%) | Skema GraphQL + contoh | 4.3 |
| FR-*, AR-01, AR-02 | Lab 04 sampai 10 | Implementasi teknis (25%) | URL deployment | 6.1 |
| C-04, NFR-SEC-* | Sesi 08, lab 07, lab 08 | Keamanan (15%) | Rancangan keamanan | 4.4 |
| NFR-DOC-*, C-09 | Lab 03, lab 11 | Dokumentasi API (15%) | OpenAPI, README, env var | 6.1 |
| NFR-TEST-*, NFR-OBS-* | Lab 12 | Respons terhadap bug report (15%) | Issue tracker | 6.1, 6.3 |
| C-07, C-08 | Lab 01, 04, 06, 13 | Implementasi teknis (25%) | URL deployment | 4.2 |

## 8. Asumsi

- Pembayaran hanya memakai Midtrans Sandbox, tanpa uang sungguhan.
- Satu seller memiliki tepat satu toko.
- Kelompok E mendapat akses sistem pada sesi 12 lewat URL gateway dan README.
- Paket gratis Cloudflare dan Neon dipakai untuk percobaan awal; kecukupan CPU, compute database dan kuota wajib diukur sebelum masa pengujian kelompok E.

## 9. Pertanyaan Terbuka

| No | Pertanyaan | Dibutuhkan sebelum |
|---|---|---|
| Q-01 | Terjawab untuk baseline: TypeScript, Hono, GraphQL Yoga dan Neon serverless driver ([ADR-0007](../architecture/adr/0007-stack-and-session-08-scope.md)) | Dipilih 2026-10-25 |
| Q-02 | Pembagian owner/reviewer anggota per service masih menunggu kesepakatan anggota | Sebelum pembagian pekerjaan paralel |
| Q-03 | Terjawab untuk baseline: Cloudflare Workers dan Cloudflare Queues ([ADR-0005](../architecture/adr/0005-platform-hosting.md)); deployment dan queue belum dilaksanakan | Dipilih 2026-10-25; ukur limit sebelum code freeze |
| Q-04 | Terjawab untuk baseline: Google OIDC Authorization Code + PKCE | Dipilih 2026-10-25; integrasi asli perlu diuji |
| Q-05 | mTLS dicatat sebagai rancangan opsional; tidak diimplementasikan pada sesi 08 | Ditinjau kembali bila diperlukan pada lab 13 |
| Q-06 | Terjawab untuk data awal: makanan dengan expiryDate dan pakaian dengan size | Baseline SDL sesi 08 |
| Q-07 | Pendaftaran akun Midtrans Sandbox | Implementasi Payment Service |
| Q-08 | Persetujuan batas MVP: satu toko/order, dua kategori awal makanan dan pakaian, IDR integer, akun uji diprovisi operator | Kontrak API disepakati |
| Q-09 | Persetujuan siklus reservasi, outbox/inbox dan rekonsiliasi pembayaran terlambat ([ADR-0006](../architecture/adr/0006-checkout-and-event-reliability.md)) | Implementasi checkout/event |
| Q-10 | Finalisasi nilai rate limit, query budget, TTL reservasi dan profil uji performa dalam [kriteria penerimaan](acceptance-criteria.md) | Uji integrasi/performa |
| Q-11 | Review route/akses gateway, callback, counter kuota, timeout, cache JWKS dan penutupan ingress service internal pada [rincian sesi 09](sesi-09-gateway.md) | Sebelum prototipe dipakai untuk integrasi/deployment terpadu |

## 10. Risiko

| Risiko | Dampak | Mitigasi |
|---|---|---|
| Free tier platform tidur saat idle (cold start) | Penguji mengira sistem mati; tes performa bias | Dokumentasikan di README; health check sebelum pengujian |
| Keterlambatan code freeze | Nilai respons bug report berkurang | Milestone sesi 12 di GitHub; scope MoSCoW |
| Pengiriman event ganda | Status order atau stok salah | NFR-REL-03 (idempotensi) |
| Oversell saat order bersamaan | Stok negatif | NFR-REL-04 (reservasi dengan konsistensi kuat) |
| Secret bocor ke repository | Akun pihak ketiga disalahgunakan | gitleaks di CI; NFR-SEC-08 |
| Query GraphQL mahal lewat introspection yang terbuka | Beban database tinggi | NFR-SEC-07 (depth/complexity limit), rate limit gateway |

## 11. Riwayat Perubahan

| Tanggal | Versi | Perubahan |
|---|---|---|
| 2026-10-21 | 0.1 | Draf awal dari kick-off sesi 08 dan review materi sesi 01 sampai 08 serta lab 01 sampai 08 |
| 2026-10-25 | 0.2 | Koreksi rotasi D/E/C sesuai materi dan konfirmasi anggota; tambah acceptance criteria, kontrak, rencana kolaborasi dan usulan FR-ORD-08/NFR-REL-05. Seluruh usulan baru menunggu review kelompok |
| 2026-10-25 | 0.3 | Catat pilihan baseline stack/provider/platform/kategori, batasi implementasi pada keamanan Auth/Catalog sesi 08, dan pisahkan kode yang disediakan dari integrasi asli serta fitur tahap berikutnya. Requirement fitur lengkap tetap draf |
| 2026-10-30 | 0.4 | Tambah kebutuhan gateway sesi 09 dan traceability tanpa mengganti ID SRS; bedakan tugas rancangan dari kandidat implementasi lokal; perjelas batas retry NFR-REL-02 dan pertanyaan integrasi Q-11. Semua rincian baru menunggu review kelompok |
