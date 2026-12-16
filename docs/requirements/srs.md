# Analisis Kebutuhan Perangkat Lunak (SRS)

**Sistem:** Marketplace UMKM Lokal
**Kelompok:** D
**Versi dokumen:** 0.20 (usulan penerimaan kelompok)
**Terakhir diperbarui:** 2026-11-14

> Dokumen ini hidup. Kebutuhan akan berubah selama sesi 08 sampai 14. Setiap kebutuhan memiliki ID tetap dan status, sehingga perubahan tidak merusak referensi dari dokumen lain, test case, atau laporan.

Dokumen ini dilengkapi [batas MVP dan kriteria penerimaan](acceptance-criteria.md), [kontrak integrasi](../architecture/contracts.md), serta [rencana kolaborasi](../project/collaboration-plan.md). Rincian baru berstatus usulan; tidak otomatis mengubah kebutuhan atau ADR menjadi `Accepted`.

Baseline stack dan ruang lingkup sesi 08 dipilih pada [ADR-0007](../architecture/adr/0007-stack-and-session-08-scope.md). Kolom **Implementasi** pada bagian 5 dan 6 menunjukkan kondisi kode, terpisah dari kolom **Status** yang menunjukkan kesepakatan kelompok.

Koreksi administratif rotasi mengikuti tabel pembangun/penguji materi sesi 08 dan konfirmasi anggota: **sistem D diuji E; kelompok D menguji sistem C**. Penyebutan terbalik pada versi 0.1 tidak berlaku.

Rincian gateway sesi 09 ada di [kebutuhan sesi 09](sesi-09-gateway.md): batas tugas rancangan, pemetaan `GW9-*` ke ID SRS, kebijakan akses dan skenario penerimaan.

## 1. Pendahuluan

### 1.1 Tujuan

Dokumen ini mendefinisikan kebutuhan sistem Marketplace UMKM Lokal yang dibangun Kelompok D untuk mata kuliah Web Service. Dokumen ini juga menjadi acuan bagi Kelompok E saat menyusun test plan dan test case.

### 1.2 Lingkup

Sistem memungkinkan seller UMKM membuka toko dan menjual produk, pembeli menelusuri katalog dan memesan produk, serta pembayaran diproses lewat Xendit Test Mode. Partner UMKM dapat menyinkronkan stok lewat API. Sistem dibangun sebagai proyek berkualitas produksi: frontend web, API publik melalui gateway, dan deployment yang dapat diuji kelompok lain.

Di luar lingkup: integrasi kurir/logistik, refund otomatis, dan aplikasi mobile native.

### 1.3 Model Proyek Lintas Mata Kuliah

| Peran | Kelompok |
|---|---|
| Kami membangun sistem ini | D |
| Sistem kami diuji oleh | E |
| Kami menguji sistem milik | C (sistem reservasi klinik/layanan kesehatan) |

Output akhir adalah satu laporan gabungan per sistem dalam format jurnal ilmiah, lihat [kerangka laporan](../report/outline.md). Pada UAS, setiap anggota bertanggung jawab atas satu komponen dan mendokumentasikannya secara individual ([praktikum](https://webservice.philipus.my.id/praktikum/index.html)). Pembagian komponen ada di [rencana kolaborasi](../project/collaboration-plan.md).

### 1.4 Konvensi Status

| Status | Arti |
|---|---|
| `Draft` | Usulan, belum disepakati kelompok |
| `Accepted` | Disepakati dan menjadi acuan implementasi |
| `Changed` | Pernah diubah; lihat riwayat perubahan |
| `Dropped` | Tidak lagi berlaku; ID tidak dipakai ulang |

| Implementasi | Arti |
|---|---|
| Ada | Kode tersedia di `main` dan memiliki test otomatis |
| Sebagian | Sebagian kebutuhan tersedia; sisa dicatat di kolom atau catatan implementasi |
| Prototipe | Kode tersedia untuk lingkungan lokal saja, belum di-deploy |
| Belum | Belum ada kode |

Kolom Implementasi diperiksa terhadap kode `main` pada 2026-11-08; baris FR-CAT-06, FR-ORD, FR-PAY dan NFR-REL-05 diperiksa ulang pada 2026-11-12. FR-ORD-01, FR-UI-03/04 dan penjelasan NFR-REL-04 diperbarui pada 2026-11-13. Prioritas memakai MoSCoW: **M** (Must), **S** (Should), **C** (Could), **W** (Won't untuk saat ini).

### 1.5 Fokus Sesi 09

Pengumpulan sebelum sesi 10 adalah rancangan gateway 1-2 halaman berisi diagram, pembagian tanggung jawab dan risiko single point of failure/mitigasinya. Requirements, arsitektur dan kontrak gateway dipersiapkan sebagai acuan integrasi berikutnya. Gateway Auth/Catalog sudah di-deploy; integrasi Order/Payment dan broker tetap berada pada tahap lanjut; praktikum mengikuti ketentuannya sendiri.

### 1.6 Gambaran Sistem

Sistem terdiri dari empat service, satu gateway, satu broker event, dan frontend web. Setiap service memiliki datanya sendiri dan tidak membaca tabel service lain. Detail ada di [arsitektur](../architecture/overview.md), [kontrak](../architecture/contracts.md), dan [katalog event](../architecture/events.md).

```mermaid
flowchart LR
    FE[Frontend web] --> G[API Gateway]
    PT[Partner UMKM] --> G
    MT[Xendit Test Mode] -->|callback| G
    G --> A[Auth - REST]
    G --> C[Catalog - GraphQL]
    G --> O[Order - REST]
    G --> P[Payment - REST]
    O -->|reserve / commit / release| C
    O <-->|event| Q[(Cloudflare Queues)]
    P <-->|event| Q
    P -->|transaksi, cek status| MT
    A --> AD[(Neon: auth)]
    C --> CD[(Neon: catalog)]
    O --> OD[(Neon: order)]
    P --> PD[(Neon: payment)]
```

| Komponen | Tanggung jawab | Data milik | Protokol |
|---|---|---|---|
| API Gateway | Satu pintu publik, routing, verifikasi JWT, rate limit, correlation ID | Tidak ada data bisnis | HTTP |
| Auth | Login Google, JWT, JWKS, Client Credentials, pengguna, role, pengajuan seller | Pengguna, role, pengajuan seller, client layanan | REST |
| Catalog | Toko, produk per kategori, stok, reservasi, API key partner | Toko, produk, reservasi, API key | GraphQL (publik), REST (partner dan internal) |
| Order | Checkout, snapshot harga, status order, orkestrasi reservasi | Order, item, idempotency key, outbox/inbox | REST + event |
| Payment | Invoice Xendit, URL pembayaran, callback | Transaksi, proyeksi order, outbox/inbox | REST + webhook + event |
| Frontend | Antarmuka pembeli, seller, dan admin | Tidak ada; token disimpan di memory browser | HTTP ke gateway |

### 1.7 Glosarium

| Istilah | Arti |
|---|---|
| `onHand` | Stok fisik produk di toko |
| `reserved` | Jumlah stok yang sedang ditahan reservasi aktif |
| `available` | `onHand - reserved`; stok yang dapat dipesan |
| Reservasi | Penahanan stok untuk satu order sampai dibayar (commit), dibatalkan, atau kedaluwarsa (release) |
| Snapshot harga | Salinan nama dan harga produk yang disimpan order saat checkout |
| Idempotency key | UUID dari klien agar request checkout yang diulang tidak membuat order kedua |
| Outbox | Tabel di producer yang menyimpan event dalam transaksi yang sama dengan perubahan data |
| Inbox | Tabel di consumer yang mencatat `eventId` yang sudah diproses, untuk mencegah efek ganda |
| Rekonsiliasi | Penanganan kasus konflik, misalnya pembayaran sukses setelah order kedaluwarsa |
| BOLA | Broken Object Level Authorization: pengguna mengakses objek milik pengguna lain |
| PKCE | Proof Key for Code Exchange; mengikat authorization code OAuth2 ke klien yang memulai login |
| JWKS | JSON Web Key Set; kunci publik untuk memverifikasi JWT |
| Service binding | Panggilan antar Worker Cloudflare tanpa melewati internet publik |

## 2. Aktor

| Aktor | Deskripsi |
|---|---|
| Pembeli | Menelusuri katalog, membuat order, membayar, mengonfirmasi pesanan diterima |
| Seller (UMKM) | Pembeli yang pengajuan seller-nya disetujui admin; mengelola toko, produk, stok, dan order masuk |
| Partner UMKM | Aplikasi pihak ketiga (misalnya sistem kasir) yang menyinkronkan stok lewat API key |
| Admin | Meninjau pengajuan seller, mengelola status pengguna, menerbitkan dan mencabut API key partner |
| Xendit Test Mode | Penyedia pembayaran eksternal; mengirim callback invoice ke gateway |
| Penyedia identitas | Google OpenID Connect |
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
| C-11 | Setiap anggota bertanggung jawab atas satu komponen dan mendokumentasikannya secara individual untuk UAS | Halaman praktikum (UAS) | Accepted |

## 4. Kebutuhan Arsitektur dari Topik (AR)

Kebutuhan ini diwajibkan topik Kelompok D dan tidak berubah. Yang masih dapat berubah adalah cara implementasinya.

### AR-01 Katalog Fleksibel dengan GraphQL

**Status:** Accepted · **Prioritas:** M · **Implementasi:** Ada · **Keputusan:** [ADR-0003](../architecture/adr/0003-katalog-graphql.md)

- Catalog Service menyediakan API GraphQL.
- Atribut produk berbeda per kategori (misalnya tanggal kedaluwarsa untuk makanan, ukuran untuk pakaian) dimodelkan dengan interface `Product` dan tipe konkret per kategori.
- Klien memilih field yang dibutuhkan dan dapat mengambil toko, produk, dan stok dalam satu request.
- Mutation memakai Input type (lab 05).
- Relasi diselesaikan dengan DataLoader untuk mencegah N+1 (sesi 05).
- Query dibatasi depth dan complexity-nya.
- Skema SDL disimpan di repository.
- Introspection aktif agar dosen dan penguji dapat memakai Apollo Sandbox (lab 04).
- Memenuhi batasan C-05.

Topik mewajibkan GraphQL sebagai protokol, bukan library tertentu. Implementasi memakai GraphQL Yoga ([ADR-0007](../architecture/adr/0007-stack-and-session-08-scope.md)); Apollo Sandbox tetap dipakai sebagai klien.

### AR-02 Order Terpisah dari Pembayaran (Event-Driven)

**Status:** Accepted · **Prioritas:** M · **Implementasi:** Belum · **Keputusan:** [ADR-0004](../architecture/adr/0004-order-payment-event-driven.md)

- Order Service tidak pernah memanggil Payment Service secara sinkron, dan sebaliknya.
- Keduanya berkomunikasi lewat event melalui message broker. Draf event ada di [katalog event](../architecture/events.md).
- Pengiriman event bersifat at-least-once, sehingga setiap consumer wajib idempoten.
- Status order berubah berdasarkan event pembayaran.
- Jika Payment Service mati, pembuatan order tetap berjalan; event diproses saat service pulih.
- Memenuhi batasan C-03.

## 5. Kebutuhan Fungsional (FR)

### 5.1 Autentikasi, Identitas, dan Administrasi Pengguna (AUTH)

| ID | Kebutuhan | Prioritas | Status | Implementasi |
|---|---|---|---|---|
| FR-AUTH-01 | Pengguna login lewat OAuth2 Authorization Code + PKCE dengan penyedia identitas eksternal; sistem tidak menyimpan password | M | Accepted | Ada |
| FR-AUTH-02 | Setelah login, Auth Service menerbitkan JWT access token berisi ID pengguna, role, dan scope | M | Accepted | Ada |
| FR-AUTH-03 | Sistem mendukung role `buyer`, `seller`, dan `admin` | M | Accepted | Ada (role dari konfigurasi server) |
| FR-AUTH-04 | Auth Service menyediakan endpoint JWKS agar service lain dapat memverifikasi token | S | Accepted | Ada |
| FR-AUTH-05 | Auth Service menerbitkan token OAuth2 Client Credentials untuk komunikasi antar service | S | Accepted | Ada (`read:catalog`; `reserve:stock`/`commit:stock`/`release:stock` hanya untuk client `order-service`) |
| FR-AUTH-06 | Auth menyimpan pengguna di database miliknya. Login Google pertama membuat pengguna dengan role `buyer` | M | Accepted | Ada (database Auth di Neon) |
| FR-AUTH-07 | Pembeli mengajukan diri menjadi seller dengan data toko. Satu pengguna memiliki paling banyak satu pengajuan aktif | M | Accepted | Ada |
| FR-AUTH-08 | Admin melihat, menyetujui, atau menolak pengajuan seller, serta menangguhkan pengguna. Perubahan role berlaku pada token berikutnya | M | Accepted | Ada (termasuk reactivate) |
| FR-AUTH-09 | Admin pertama ditetapkan lewat konfigurasi server (daftar Google subject), bukan lewat request | M | Accepted | Ada (`ADMIN_GOOGLE_SUBJECTS`) |

Alasan desain FR-AUTH-06 sampai 09 ada di [ADR-0009](../architecture/adr/0009-seller-onboarding-and-order-completion.md).

### 5.2 Katalog (CAT)

| ID | Kebutuhan | Prioritas | Status | Implementasi |
|---|---|---|---|---|
| FR-CAT-01 | Seller yang sudah disetujui membuat dan mengelola satu toko miliknya | M | Accepted | Ada (satu toko per pemilik; createShop, updateMyShop untuk nama, dan myShop tersedia) |
| FR-CAT-02 | Seller menambah, mengubah, dan menghapus produk hanya di tokonya sendiri | M | Accepted | Ada (create/update/soft delete dengan pemeriksaan kepemilikan) |
| FR-CAT-03 | Produk memiliki atribut khusus sesuai kategorinya (AR-01) | M | Accepted | Ada |
| FR-CAT-04 | Siapa pun dapat menelusuri produk dengan filter kategori, toko, dan rentang harga, serta paginasi | M | Accepted | Ada |
| FR-CAT-05 | Siapa pun dapat melihat detail produk beserta toko dan stoknya dalam satu query | M | Accepted | Ada |
| FR-CAT-06 | Catalog menyediakan operasi internal untuk mengecek harga, mereservasi stok, dan melepas reservasi; hanya dapat dipanggil service yang berwenang | M | Accepted | Ada (API reserve/commit/release terproteksi scope; Order memanggil reserve dan release, serta commit saat menerima `payment.succeeded`) |

### 5.3 Order (ORD)

| ID | Kebutuhan | Prioritas | Status | Implementasi |
|---|---|---|---|---|
| FR-ORD-01 | Pembeli mengelola keranjang belanja | S | Accepted | Ada (frontend: penyimpanan per akun pada browser yang sama, ubah/hapus jumlah, checkout per toko dengan idempotency key) |
| FR-ORD-02 | Pembeli membuat order; harga diambil dari Catalog, bukan dari input klien | M | Accepted | Ada (deploy production 2026-11-12; koleksi Postman Order lulus online dengan akun Google asli pada 2026-11-14) |
| FR-ORD-03 | Saat order dibuat, stok direservasi; order gagal jika stok tidak cukup | M | Accepted | Ada (reservasi di Catalog production; online 2026-11-14: dua buyer berebut unit terakhir tiga kali, selalu tepat satu order dan satu `409 STOCK_CONFLICT`; stok kembali setelah cancel) |
| FR-ORD-04 | Order memiliki siklus status: `PENDING_PAYMENT`, `PAID`, `SHIPPED`, `COMPLETED`, `CANCELLED`, `EXPIRED` | M | Changed | Sebagian (seluruh transisi teruji lokal. Di production terbukti `PENDING_PAYMENT`, `PAID`, `CANCELLED` dan `EXPIRED`; `PAID` terbukti 2026-11-16 setelah callback Xendit Test Mode. `SHIPPED` dan `COMPLETED` belum diuji online) |
| FR-ORD-05 | Pembeli melihat daftar dan detail ordernya sendiri; seller melihat order untuk tokonya | M | Accepted | Ada (`GET /orders` dan detail; diuji online) |
| FR-ORD-06 | Order yang dibatalkan atau kedaluwarsa melepas reservasi stok | M | Accepted | Ada (cancel buyer dan expiry oleh Cron di `commitDeadline` terbukti online pada 2026-11-14; payment.failed/expired teruji lokal) |
| FR-ORD-07 | Respons detail order menyertakan tautan aksi berikutnya (`_links`: `pay`, `cancel`, `ship`, `complete`) | C | Accepted | Ada (`self`, `pay`, `cancel`, `ship`, `complete` sesuai status dan peran; `pay` belum berfungsi sebelum Payment online) |
| FR-ORD-08 | Usulan batas checkout awal: satu order hanya berisi produk dari satu toko, mata uang IDR dengan nilai integer rupiah | M | Accepted | Ada (deploy production 2026-11-12) |
| FR-ORD-09 | Seller pemilik toko menandai order `PAID` menjadi `SHIPPED` | M | Accepted | Sebagian (teruji lokal dan sudah dideploy; di production menunggu order `PAID` dari Payment) |
| FR-ORD-10 | Pembeli mengonfirmasi order `SHIPPED` menjadi `COMPLETED`. Jika tidak ada konfirmasi, order menjadi `COMPLETED` otomatis 3 hari setelah `SHIPPED`. Seller tidak dapat menyelesaikan order | M | Accepted | Sebagian (konfirmasi buyer dan penyelesaian otomatis 3 hari teruji lokal dan sudah dideploy; di production menunggu Payment) |

### 5.4 Pembayaran (PAY)

| ID | Kebutuhan | Prioritas | Status | Implementasi |
|---|---|---|---|---|
| FR-PAY-01 | Payment Service membuat transaksi di provider pembayaran (Xendit Test Mode) saat menerima event `order.created` | M | Changed | Ada (terbukti online 2026-11-16: consumer `order.created` menyimpan payment dan job, lalu provider worker membuat invoice di Xendit Test Mode; invoice terbaca di `checkout-staging.xendit.co`) |
| FR-PAY-02 | Pembeli memperoleh token atau URL pembayaran untuk ordernya | M | Accepted | Ada (terbukti online 2026-11-16: `GET /payments?orderId=` mengembalikan `paymentUrl` ke halaman invoice Xendit milik buyer pemilik order; buyer lain mendapat `404`) |
| FR-PAY-03 | Payment Service menerima callback provider, memverifikasi keasliannya (token callback Xendit), lalu mengonfirmasi status dan jumlah ke API provider | M | Changed | Ada (terbukti online 2026-11-16: callback dengan token salah ditolak `401`; callback Xendit asli diterima `200` setelah status, jumlah dan identitas invoice dikonfirmasi ke API Xendit. Satu invoice uji; callback duplikat teruji lokal) |
| FR-PAY-04 | Payment Service menerbitkan event `payment.succeeded`, `payment.failed`, atau `payment.expired` | M | Accepted | Sebagian (`payment.succeeded` terbukti online: Order berubah menjadi `PAID`. `payment.failed` terbit di production saat pembuatan invoice gagal. `payment.expired` baru teruji lokal) |

### 5.5 Partner UMKM (PTR)

| ID | Kebutuhan | Prioritas | Status | Implementasi |
|---|---|---|---|---|
| FR-PTR-01 | Partner mengautentikasi diri dengan header `X-API-Key` | M | Accepted | Ada |
| FR-PTR-02 | Partner menyinkronkan stok produk hanya untuk toko yang terikat dengan API key-nya | M | Accepted | Ada |
| FR-PTR-03 | Admin menerbitkan, merotasi, dan mencabut API key partner | S | Accepted | Ada (Catalog GraphQL admin; key mentah hanya dikembalikan saat diterbitkan/dirotasi) |

### 5.6 Notifikasi (NOT)

| ID | Kebutuhan | Prioritas | Status | Implementasi |
|---|---|---|---|---|
| FR-NOT-01 | Pembeli dan seller menerima notifikasi di aplikasi saat status order berubah, dipicu oleh event. Pemilik: Order Service | C | Accepted | Belum |

### 5.7 Antarmuka Web (UI)

Frontend adalah klien API yang sama dengan klien lain. Frontend tidak memiliki aturan bisnis sendiri; semua izin tetap diperiksa service.

| ID | Kebutuhan | Prioritas | Status | Implementasi |
|---|---|---|---|---|
| FR-UI-01 | Pengunjung menelusuri katalog dan detail produk tanpa login | M | Accepted | Ada |
| FR-UI-02 | Pengguna login dengan Google; token disimpan di memory, bukan `localStorage` | M | Accepted | Ada |
| FR-UI-03 | Seller mengelola toko, produk, stok, dan order masuk | M | Accepted | Ada pada frontend (pemulihan toko kosong, buat/perbarui nama toko, tambah/ubah/hapus produk dan stok, order masuk dan tandai dikirim; diuji lokal) |
| FR-UI-04 | Pembeli melakukan checkout, membayar lewat halaman provider pembayaran, melihat status order, dan mengonfirmasi pesanan diterima | M | Changed | Ada pada frontend (keranjang per akun, checkout per toko, halaman invoice Xendit dengan tautan cadangan, pembaruan status, batal dan konfirmasi diterima). Pembayaran Xendit online belum terverifikasi; pengujian provider memakai simulasi |
| FR-UI-05 | Admin meninjau pengajuan seller dan mengelola API key partner | S | Accepted | Ada (pengajuan, administrasi pengguna, issue/rotate/revoke API key; key mentah hanya tampil sekali dan tidak disimpan di browser storage) |
| FR-UI-06 | Halaman dokumentasi API interaktif (Swagger UI dan Apollo Sandbox) | S | Accepted | Ada |

## 6. Kebutuhan Non-Fungsional (NFR)

### 6.1 Keamanan (SEC)

Dasar: [rancangan keamanan](../security/rancangan-keamanan-awal.md) dan sesi 08.

| ID | Kebutuhan | Prioritas | Status | Implementasi |
|---|---|---|---|---|
| NFR-SEC-01 | Hanya API Gateway yang dapat diakses publik; service lain hanya menerima trafik dari gateway atau jaringan internal | M | Accepted | Ada untuk Auth/Catalog (gateway online; ingress dan preview backend ditutup) |
| NFR-SEC-02 | JWT ditandatangani RS256, masa berlaku pendek (draf: 15 menit), divalidasi di gateway dan di tiap service | M | Accepted | Ada |
| NFR-SEC-03 | Setiap operasi mengecek kepemilikan sumber daya (seller hanya mengubah tokonya, pembeli hanya melihat ordernya) untuk mencegah BOLA | M | Accepted | Sebagian (Auth, Catalog, Order) |
| NFR-SEC-04 | API key disimpan sebagai hash, dikirim lewat header, terikat satu toko, memiliki scope dan masa berlaku, dapat dirotasi dan dicabut | M | Accepted | Ada untuk Catalog (hash SHA-256, header X-API-Key, scope write:stock, terikat toko, masa berlaku maksimal 90 hari, issue/rotate/revoke admin; PARTNER_KEYS_JSON tetap fallback) |
| NFR-SEC-05 | Callback pembayaran diproses hanya jika keasliannya terverifikasi (signature atau token callback provider) | M | Changed | Ada (terbukti online 2026-11-16: callback tanpa token atau dengan token salah ditolak `401` sebelum diproses; callback dengan token benar diproses setelah konfirmasi ke API Xendit. Insiden: key API dan webhook berasal dari akun Xendit berbeda sehingga token callback tidak cocok; diperbaiki dengan key dari akun yang sama) |
| NFR-SEC-06 | Koneksi ke Neon memakai TLS; setiap service memakai database atau role sendiri | S | Accepted | Sebagian (TLS ada; Order memakai database `umkm_order` dan role runtime dengan hak minimum. Catalog production `neondb` memakai `umkm_catalog_runtime`; live session `@neondatabase/serverless` teramati dengan role tersebut. Hak `CREATEDB`, `CREATEROLE`, `BYPASSRLS`, keanggotaan `neon_superuser`, dan DELETE produk tidak diberikan) |
| NFR-SEC-07 | GraphQL dibatasi depth dan complexity; introspection tetap aktif; mutation memerlukan scope `write:catalog` | M | Accepted | Ada |
| NFR-SEC-08 | Secret hanya disimpan di environment variable atau secret store platform | M | Accepted | Ada |
| NFR-SEC-09 | mTLS antar service didemonstrasikan di Docker Compose atau dibahas sebagai rancangan | C | Accepted | Ada sebagai rancangan ([infra/mtls-design.md](../../infra/mtls-design.md)); tidak didemonstrasikan |
| NFR-SEC-10 | Data pribadi minimal: sistem hanya menyimpan Google subject, email, dan nama tampilan. Email tidak muncul di log, respons publik, atau event | M | Accepted | Sebagian (Auth menyimpan subject, email dan nama tampilan; event Order tanpa email; audit log belum) |
| NFR-SEC-11 | Sebelum repository dibuat publik, seluruh riwayat Git lolos [pemeriksaan publikasi](../project/publication-checklist.md) | M | Accepted | Sebagian (pemeriksaan 2026-11-16: gitleaks seluruh riwayat bersih setelah dua contoh sintetis dikecualikan; keputusan email commit dan pengaturan setelah publik masih terbuka) |

### 6.2 Performa (PERF)

| ID | Kebutuhan | Prioritas | Status | Implementasi |
|---|---|---|---|---|
| NFR-PERF-01 | Gateway menerapkan rate limiting dan mengembalikan `429` saat batas terlampaui | M | Accepted | Ada; counter Durable Object diuji lokal, profil beban produksi belum diuji |
| NFR-PERF-02 | Resolver relasi GraphQL memakai batching (DataLoader), bukan satu query per item | M | Accepted | Ada |
| NFR-PERF-03 | Target awal: p95 waktu respons query katalog di bawah 500 ms pada beban normal (angka akan divalidasi saat pengujian) | S | Accepted | Sebagian (p95 lokal memory demo; profil 100 produk/10 VU/60 detik di staging belum diuji) |
| NFR-PERF-04 | Invoice pembayaran dibuat dan event `payment.*` diterbitkan segera setelah pemicunya (event `order.created`, callback provider yang sah), tanpa menunggu Cron. Cron tetap ada sebagai jaring pengaman untuk pekerjaan yang gagal, dengan frekuensi rendah agar compute database dapat tidur | S | Accepted | Sebagian (teruji otomatis, dengan mutation check; bukti online menunggu deploy dan order uji) |

### 6.3 Keandalan (REL)

Dasar: sesi 02 (konsistensi, latency, fault tolerance) dan sesi 10 (service discovery, load balancing).

| ID | Kebutuhan | Prioritas | Status | Implementasi |
|---|---|---|---|---|
| NFR-REL-01 | Setiap panggilan antar service memiliki timeout | M | Accepted | Ada (gateway: timeout upstream 5 detik; Order: 3 detik untuk Auth dan Catalog serta timeout koneksi, statement dan lock database; Payment: 3 detik untuk API Xendit) |
| NFR-REL-02 | Retry gangguan sementara memakai backoff terbatas hanya pada operasi aman/idempoten; mutation tidak diulang otomatis tanpa jaminan idempotensi | S | Accepted | Ada (tidak ada retry di dalam request. Order: redelivery Queue maksimal 5 kali dengan jeda 30 detik lalu DLQ, Cron setiap menit untuk outbox, dan klien mengulang `POST /orders` dengan `Idempotency-Key` yang sama setelah `503`. Payment: tugas provider maksimal 5 percobaan terjadwal. Gateway sengaja tidak me-retry agar mutation tidak terulang) |
| NFR-REL-03 | Consumer event idempoten; pembuatan order mendukung idempotency key | M | Accepted | Sebagian (idempotency key `POST /orders`, inbox consumer Order; Payment memiliki inbox sendiri) |
| NFR-REL-04 | Reservasi stok memakai konsistensi kuat (tidak boleh oversell); tampilan stok di katalog boleh eventual | M | Accepted | Sebagian (transaksi Catalog dan update bersyarat diuji untuk mencegah oversell; Order memiliki reserve/release dan commit saat menerima payment.succeeded. Cancel dan pemulihan stok terbukti online; commit setelah pembayaran serta alur end-to-end online masih menunggu Payment) |
| NFR-REL-05 | Perubahan data dan event keluar dicatat atomik melalui transactional outbox; consumer memproses event dengan inbox idempoten ([ADR-0006](../architecture/adr/0006-checkout-and-event-reliability.md)) | M | Accepted | Sebagian (Order: outbox, relay dan inbox berjalan di Cloudflare Queues production sejak 2026-11-12; Payment memiliki outbox dan inbox tetapi belum dideploy) |
| NFR-REL-06 | Service discovery memakai nama service binding yang tetap, bukan URL; load balancing dan replikasi instance ditangani platform Workers. Laporan menjelaskan pemetaan ini terhadap materi sesi 10 | S | Accepted | Prototipe |

### 6.4 Desain API (API)

| ID | Kebutuhan | Prioritas | Status | Implementasi |
|---|---|---|---|---|
| NFR-API-01 | API REST memenuhi Richardson Maturity Model Level 2: resource jamak, HTTP method sesuai makna, status code akurat | M | Accepted | Sebagian (Auth, Order) |
| NFR-API-02 | Error memakai format JSON yang konsisten di semua service, termasuk `404` untuk path tidak dikenal di gateway | M | Accepted | Sebagian (Auth, Catalog, Order, gateway) |
| NFR-API-03 | Kontrak API ditulis sebelum implementasi (contract-first) | S | Accepted | Sebagian |

### 6.5 Dokumentasi (DOC)

| ID | Kebutuhan | Prioritas | Status | Implementasi |
|---|---|---|---|---|
| NFR-DOC-01 | Spesifikasi OpenAPI 3.0.3 lengkap untuk semua endpoint REST, memakai `components/schemas` dan `$ref` | M | Accepted | Sebagian (Auth dan Order lengkap dengan contoh error dan tergabung pada Swagger online sejak PR #69; Catalog mendokumentasikan health, reservasi internal dan sinkronisasi partner di `internal-openapi.yaml`; kontrak Payment memuat `/health`, `/payments` dan `/webhooks/xendit`; Midtrans sudah dihapus) |
| NFR-DOC-02 | Skema GraphQL (SDL) beserta contoh query dan mutation | M | Accepted | Ada (Catalog SDL cocok dengan schema runtime; README berisi contoh query dan mutation) |
| NFR-DOC-03 | README berisi cara akses sistem, daftar endpoint, dan cara autentikasi | M | Accepted | Ada (README root memuat akses online, daftar endpoint melalui gateway dan cara autentikasi, dengan panduan sesi 12 per service; endpoint Payment diperbarui setelah kontrak Xendit) |
| NFR-DOC-04 | Daftar environment variable untuk penguji dengan nilai placeholder | M | Accepted | Sebagian (`.env.example` dan `.dev.vars.example` setiap service memakai placeholder; environment Postman kosong tersedia untuk penguji. Variabel Payment untuk Xendit menunggu kode Payment di `main`) |
| NFR-DOC-05 | Dokumentasi API dapat dibuka secara interaktif (Swagger UI / Apollo Sandbox) | S | Accepted | Ada |

### 6.6 Observabilitas (OBS)

| ID | Kebutuhan | Prioritas | Status | Implementasi |
|---|---|---|---|---|
| NFR-OBS-01 | Setiap service menyediakan endpoint health check | M | Accepted | Ada |
| NFR-OBS-02 | Log terstruktur dengan correlation ID yang diteruskan dari gateway ke service dan event | S | Accepted | Sebagian (gateway dan Order meneruskan correlation ID; kode Catalog dan konfigurasi Workers Logs 100% sudah dideploy; Workers Logs enabled pada deployment `a6d0ae32`. Contoh baris JSON belum dapat diamati karena halaman Logs Cloudflare gagal memuat modul pada pemeriksaan 2026-11-16) |
| NFR-OBS-03 | Pemantauan ketersediaan dan error API (lab 12) | S | Accepted | Sebagian (skrip `scripts/check-production.mjs` memeriksa health, JWKS, GraphQL, penolakan Order tanpa token dan frontend saat dijalankan manual, tanpa jadwal otomatis; metrik error rate belum ada) |

### 6.7 Testabilitas (TEST)

| ID | Kebutuhan | Prioritas | Status | Implementasi |
|---|---|---|---|---|
| NFR-TEST-01 | Setiap service memiliki test otomatis yang dijalankan di CI | S | Accepted | Sebagian (Auth, Catalog, Order, gateway, frontend) |
| NFR-TEST-02 | Tersedia akun uji dan data seed untuk setiap role agar Kelompok E dapat menguji tanpa bantuan langsung | M | Accepted | Sebagian (hasil seed migrasi `003_demo_catalog_assortment.sql` terverifikasi di production `neondb`: 9 produk FOOD dan 9 CLOTHING; shop/product ID demo bersama dicatat di handoff, tetapi bukan fixture khusus Kelompok E. Dua toko tanpa produk ditemukan, tetapi pemiliknya belum terverifikasi sebagai Kelompok E. Akun Google dibuat dan autentikasinya diuji oleh Kelompok E; seller membuat toko/produk setelah memperoleh role dari Auth. ID khusus Kelompok E belum dapat ditetapkan; koleksi Postman lokal tersedia) |
| NFR-TEST-03 | Deployment stabil sejak code freeze sesi 12 sampai UAS | M | Accepted | Sebagian (URL production tetap sejak 2026-11-12 dan diperiksa dengan skrip `scripts/check-production.mjs`; Payment online sejak 2026-11-16. Worker production dideploy dari commit tag `v1.0-freeze` (`afa26f1`) pada 2026-11-16. Setelah itu, Payment dan frontend diperbarui pada 2026-11-23 dengan perbaikan #111 dan #113 (lihat [handover](../project/handover-code-freeze.md), bagian Perubahan setelah freeze). Database Neon dipindah ke project baru pada 2026-11-23) |
| NFR-TEST-04 | Nama atau deskripsi test otomatis mencantumkan ID kebutuhan yang diuji, agar traceability dapat ditelusuri dari kebutuhan ke test | S | Accepted | Ada untuk Catalog (test resolver, PostgreSQL, OpenAPI, Postman, dan UI mencantumkan ID kebutuhan) |

## 7. Alur Utama (Use Case)

Setiap alur melewati gateway. Kontrak endpoint ada di [kontrak integrasi](../architecture/contracts.md).

| ID | Alur | Aktor | Langkah utama | Kebutuhan |
|---|---|---|---|---|
| UC-01 | Menelusuri katalog | Pengunjung | Query `products` dengan filter dan paginasi, lalu `product` untuk detail | FR-CAT-04/05, FR-UI-01 |
| UC-02 | Login | Pembeli | `/auth/login` ke Google, callback, Auth menerbitkan JWT; login pertama membuat akun `buyer` | FR-AUTH-01/02/06 |
| UC-03 | Menjadi seller | Pembeli, admin | Pembeli mengirim pengajuan; admin menyetujui; token berikutnya berisi role `seller`; seller membuat satu toko dan dapat memperbarui namanya di Catalog | FR-AUTH-07/08, FR-CAT-01 |
| UC-04 | Mengelola produk | Seller | Membuat, mengubah, dan menghapus produk tokonya lewat mutation GraphQL | FR-CAT-02/03 |
| UC-05 | Checkout | Pembeli | `POST /orders` dengan idempotency key; Order mereservasi stok di Catalog; order `PENDING_PAYMENT`; event `order.created` | FR-ORD-02/03/08 |
| UC-06 | Membayar | Pembeli, Xendit | Payment membuat invoice dari event; pembeli mengambil URL bayar; callback Xendit; event `payment.succeeded`; Order commit stok dan menjadi `PAID` | FR-PAY-01 sampai 04 |
| UC-07 | Batal atau kedaluwarsa | Pembeli, sistem | Pembeli membatalkan order `PENDING_PAYMENT`, atau batas waktu 15 menit habis; reservasi dilepas; event `order.cancelled` | FR-ORD-06 |
| UC-08 | Mengirim dan menyelesaikan | Seller, pembeli, sistem | Seller menandai `SHIPPED`; pembeli mengonfirmasi `COMPLETED`, atau sistem menyelesaikan otomatis setelah 3 hari | FR-ORD-09/10 |
| UC-09 | Sinkronisasi stok partner | Partner | `PATCH /partner/products/{id}/stock` dengan `X-API-Key` | FR-PTR-01/02 |
| UC-10 | Mengelola API key partner | Admin | Menerbitkan, merotasi, dan mencabut key untuk satu toko | FR-PTR-03 |

## 8. Model Data

Setiap service memiliki tabel sendiri di Neon. Relasi antar service memakai ID saja, tanpa foreign key lintas database. Entitas Catalog di bawah mengikuti migrasi yang tersedia; tabel service lain tetap usulan yang ditetapkan pemiliknya.

```mermaid
erDiagram
    AUTH_USER ||--o| SELLER_APPLICATION : mengajukan
    AUTH_USER {
        text id PK
        text google_sub UK
        text email
        text role
        text status
    }
    SELLER_APPLICATION {
        uuid id PK
        text user_id FK
        text shop_name
        text status
        text reviewed_by
    }
    SHOP ||--o{ PRODUCT : menjual
    SHOP ||--o{ PARTNER_KEY : memiliki
    PRODUCT ||--o{ RESERVATION_ITEM : ditahan
    RESERVATION ||--|{ RESERVATION_ITEM : berisi
    SHOP {
        text id PK
        text owner_user_id UK
        varchar(120) name
    }
    PRODUCT {
        text id PK
        text shop_id FK
        text category
        varchar(120) name
        int price
        int on_hand
        int reserved
        date expiry_date
        varchar(20) size
        timestamptz deleted_at
    }
    PARTNER_KEY {
        text id PK
        char(64) key_hash UK
        text shop_id FK
        text scope
        timestamptz expires_at
        timestamptz created_at
        timestamptz revoked_at
    }
    RESERVATION {
        text id PK
        text order_id UK
        text shop_id FK
        text shop_owner_id
        text status
        bigint total_amount
        timestamptz created_at
        timestamptz expires_at
        timestamptz commit_deadline
    }
    RESERVATION_ITEM {
        text reservation_id PK, FK
        text product_id PK, FK
        text name
        int unit_price
        int quantity
        bigint subtotal
    }
    ORDER ||--|{ ORDER_ITEM : berisi
    ORDER {
        uuid id PK
        text buyer_id
        text shop_id
        text reservation_id
        text status
        int total_amount
    }
    ORDER_ITEM {
        uuid order_id FK
        text product_id
        text name_snapshot
        int unit_price
        int quantity
    }
    PAYMENT {
        uuid id PK
        uuid order_id UK
        text buyer_id
        text status
        text provider_ref
    }
```

| Service | Tabel tambahan | Keterangan |
|---|---|---|
| Order | `idempotency_keys`, `outbox`, `inbox` | Kunci per pembeli; event keluar dan event yang sudah diproses |
| Payment | `outbox`, `inbox`, `provider_jobs` | Pekerjaan pemanggilan Xendit yang dapat diulang |

## 9. Antarmuka Eksternal

| Sistem | Dipakai oleh | Antarmuka | Catatan |
|---|---|---|---|
| Google OpenID Connect | Auth | Authorization Code + PKCE, discovery, ID token | Redirect URI harus didaftarkan persis per lingkungan |
| Xendit Test Mode | Payment | Invoice API (`POST /v2/invoices`, `GET`, expire) dan callback HTTP | Header `X-CALLBACK-TOKEN` dibandingkan dengan token terkonfigurasi; status dan jumlah dikonfirmasi ulang lewat Invoice API |
| Neon PostgreSQL | Auth, Catalog, Order, Payment | Serverless driver lewat TLS | Database atau role terpisah per service (NFR-SEC-06) |
| Cloudflare Queues | Order, Payment | Producer dan consumer binding | Paket gratis: 10.000 operasi per hari, retensi 24 jam |
| Cloudflare Workers | Semua komponen | Service bindings, Durable Objects, Cron Triggers | Cron dipakai untuk expiry order dan penyelesaian otomatis |

## 10. Matriks Traceability

| Kebutuhan | Materi | Rubrik Web Service | Deliverable | Bagian laporan |
|---|---|---|---|---|
| C-01, C-02, AR-02 | Sesi 01, lab 08, lab 09, lab 10 | Arsitektur & desain (20%) | Diagram arsitektur | 4.1 |
| C-05, C-06, AR-01 | Sesi 05, 07, lab 04, 05 | Justifikasi protokol (10%) | Skema GraphQL + contoh | 4.3 |
| FR-*, AR-01, AR-02 | Lab 04 sampai 10 | Implementasi teknis (25%) | URL deployment | 6.1 |
| C-04, NFR-SEC-* | Sesi 08, lab 07, lab 08 | Keamanan (15%) | Rancangan keamanan | 4.4 |
| NFR-DOC-*, C-09 | Lab 03, lab 11 | Dokumentasi API (15%) | OpenAPI, README, env var | 6.1 |
| NFR-TEST-*, NFR-OBS-* | Lab 12 | Respons terhadap bug report (15%) | Issue tracker | 6.1, 6.3 |
| C-07, C-08, NFR-REL-06 | Lab 01, 04, 06, 10, 13 | Implementasi teknis (25%) | URL deployment | 4.2 |
| C-11 | UAS praktikum | Laporan desain individual | Dokumen per anggota | Lampiran individual |

Traceability ke test otomatis mengikuti NFR-TEST-04.

## 11. Asumsi

- Pembayaran hanya memakai Xendit Test Mode, tanpa uang sungguhan.
- Satu seller memiliki tepat satu toko.
- Kelompok E mendapat akses sistem pada sesi 12 lewat URL gateway dan README.
- Paket gratis Cloudflare dan Neon dipakai untuk percobaan awal; kecukupan CPU, compute database dan kuota wajib diukur sebelum masa pengujian kelompok E.
- Workers dihitung sebagai deployment "Edge" pada lab 13. Demo Docker Compose hanya diperlukan jika mTLS (NFR-SEC-09) diimplementasikan.

## 12. Pertanyaan Terbuka

| No | Pertanyaan | Dibutuhkan sebelum |
|---|---|---|
| Q-01 | Terjawab untuk baseline: TypeScript, Hono, GraphQL Yoga dan Neon serverless driver ([ADR-0007](../architecture/adr/0007-stack-and-session-08-scope.md)). Perlu persetujuan seluruh anggota | Review PR SRS v0.5 |
| Q-02 | Usulan pembagian komponen per anggota ada di [rencana kolaborasi](../project/collaboration-plan.md); menunggu persetujuan anggota | Sebelum sesi 10 |
| Q-03 | Terjawab untuk baseline: Cloudflare Workers dan Cloudflare Queues ([ADR-0005](../architecture/adr/0005-platform-hosting.md)); gateway Auth/Catalog sudah di-deploy; queue belum dilaksanakan | Ukur limit sebelum code freeze |
| Q-04 | Terjawab untuk baseline: Google OIDC Authorization Code + PKCE | Integrasi asli sudah diuji lokal |
| Q-05 | mTLS dicatat sebagai rancangan opsional; tidak diimplementasikan pada sesi 08 | Ditinjau kembali bila diperlukan pada lab 13 |
| Q-06 | Terjawab untuk data awal: makanan dengan expiryDate dan pakaian dengan size | Baseline SDL sesi 08 |
| Q-07 | Terjawab: Midtrans memerlukan data usaha asli, sehingga kelompok memilih Xendit Test Mode pada 2026-11-15 ([status integrasi](../project/payment-gateway-integration.md)) | Implementasi Payment Service |
| Q-08 | Persetujuan batas MVP: satu toko/order, dua kategori awal makanan dan pakaian, IDR integer | Kontrak API disepakati |
| Q-09 | Terjawab: siklus reservasi, outbox/inbox dan rekonsiliasi pembayaran terlambat ditetapkan pada [ADR-0006](../architecture/adr/0006-checkout-and-event-reliability.md) (Accepted 2026-10-30) | Implementasi checkout/event |
| Q-10 | Finalisasi nilai rate limit, query budget, TTL reservasi dan profil uji performa dalam [kriteria penerimaan](acceptance-criteria.md) | Uji integrasi/performa |
| Q-11 | Review route/akses gateway, callback, counter kuota, timeout, cache JWKS dan penutupan ingress service internal pada [rincian sesi 09](sesi-09-gateway.md) | Sebelum deployment terpadu |
| Q-12 | Terjawab: onboarding seller dan penyelesaian order ditetapkan pada [ADR-0009](../architecture/adr/0009-seller-onboarding-and-order-completion.md) (Accepted 2026-11-14) | Implementasi Auth dan Order |
| Q-13 | Akun Cloudflare, client Google OAuth, dan secret production milik kelompok, bukan akun pribadi satu anggota; cara berbagi akses tanpa mengirim secret lewat chat | Sebelum code freeze sesi 12 |

## 13. Risiko

| Risiko | Dampak | Mitigasi |
|---|---|---|
| Free tier platform tidur saat idle (cold start) | Penguji mengira sistem mati; tes performa bias | Dokumentasikan di README; health check sebelum pengujian |
| Keterlambatan code freeze | Nilai respons bug report berkurang | Milestone sesi 12 di GitHub; scope MoSCoW |
| Pengiriman event ganda | Status order atau stok salah | NFR-REL-03 (idempotensi) |
| Oversell saat order bersamaan | Stok negatif | NFR-REL-04 (reservasi dengan konsistensi kuat) |
| Secret bocor ke repository | Akun pihak ketiga disalahgunakan | gitleaks di CI; NFR-SEC-08; NFR-SEC-11 sebelum publik |
| Query GraphQL mahal lewat introspection yang terbuka | Beban database tinggi | NFR-SEC-07 (depth/complexity limit), rate limit gateway |
| Pengetahuan dan akses terkumpul pada satu anggota | Pekerjaan berhenti jika anggota tersebut berhalangan; anggota lain sulit menulis laporan individual | Pembagian komponen (C-11), review PR lintas anggota, Q-13 |
| Kuota Queues gratis (10.000 operasi/hari) habis saat uji beban Kelompok E | Event tertunda | Ukur pemakaian per checkout; outbox menyimpan intent sampai kuota pulih |

## 14. Riwayat Perubahan

| Tanggal | Versi | Perubahan |
|---|---|---|
| 2026-10-21 | 0.1 | Draf awal dari kick-off sesi 08 dan review materi sesi 01 sampai 08 serta lab 01 sampai 08 |
| 2026-10-25 | 0.2 | Koreksi rotasi D/E/C sesuai materi dan konfirmasi anggota; tambah acceptance criteria, kontrak, rencana kolaborasi dan usulan FR-ORD-08/NFR-REL-05. Seluruh usulan baru menunggu review kelompok |
| 2026-10-25 | 0.3 | Catat pilihan baseline stack/provider/platform/kategori, batasi implementasi pada keamanan Auth/Catalog sesi 08, dan pisahkan kode yang disediakan dari integrasi asli serta fitur tahap berikutnya. Requirement fitur lengkap tetap draf |
| 2026-10-30 | 0.4 | Tambah kebutuhan gateway sesi 09 dan traceability tanpa mengganti ID SRS; bedakan tugas rancangan dari kandidat implementasi lokal; perjelas batas retry NFR-REL-02 dan pertanyaan integrasi Q-11. Semua rincian baru menunggu review kelompok |
| 2026-10-30 | 0.5 | Tambah gambaran sistem, glosarium, alur utama, model data, antarmuka eksternal, dan kolom Implementasi. Tambah C-11, FR-AUTH-06 sampai 09, FR-ORD-09/10, FR-UI-01 sampai 06, NFR-SEC-10/11, NFR-REL-06, NFR-TEST-04, Q-12/13. FR-ORD-04 `Changed`: tambah status `SHIPPED`. Frontend masuk lingkup. Semua usulan baru menunggu review kelompok |
| 2026-10-30 | 0.6 | ADR-0006 Accepted dengan detail implementasi Workers. NFR-REL-03/04/05 menjadi `Accepted`; Q-09 terjawab |
| 2026-11-02 | 0.7 | Kolom Implementasi diperiksa ulang terhadap `main`. Order: FR-ORD-02/03/05/07/08 `Prototipe`, NFR-REL-03/05 `Sebagian` (checkout dan pembacaan order lokal dengan mock Catalog). Auth: FR-AUTH-05 sampai 09 `Ada` (database pengguna, pengajuan seller, administrasi, scope reservasi). FR-UI-05, NFR-SEC-03/10, NFR-API-01/02, NFR-DOC-01, NFR-OBS-02 dan NFR-TEST-01/04 diperbarui. Status kesepakatan tidak berubah |
| 2026-11-08 | 0.7 | Kolom Implementasi Order: cancel, ship, complete, event payment, relay outbox dan Cron (FR-ORD-04/06/09/10, NFR-REL-03/05), diuji terhadap Auth dan Catalog asli. Status kesepakatan tidak berubah |
| 2026-11-08 | 0.9 | Catalog: FR-CAT-01 mencatat query `myShop` untuk pemulihan toko tanpa produk; FR-CAT-02 diperbarui setelah fitur produk masuk `main`; FR-CAT-06 membedakan API internal Catalog dari integrasi Order yang belum mengirim commit; FR-UI-03 mencatat pemulihan toko kosong. FR-UI-05 mencatat administrasi API key partner melalui frontend dengan tampilan key mentah satu kali. Status kebutuhan tetap tidak berubah |
| 2026-11-08 | 0.10 | Menambah perubahan nama toko milik sendiri untuk FR-CAT-01; melengkapi OpenAPI Catalog dengan health endpoint; memperbarui kriteria penerimaan, memeriksa tanggal basis Implementasi, memperjelas bukti NFR-REL-04 dan cakupan Catalog pada NFR-DOC-01/02, serta menyelaraskan model data Catalog dengan migrasi. Status kebutuhan tetap tidak berubah |
| 2026-11-12 | 0.11 | Kolom Implementasi setelah deploy Order production ([PR #54](https://github.com/MelvynFaith/umkm-marketplace/pull/54)): FR-ORD-02/03/05/06/07/08 `Ada`, FR-ORD-04/09/10 `Sebagian` (alur setelah `PAID` menunggu Payment), NFR-REL-05 `Sebagian`. FR-CAT-06 mencatat commit stok oleh Order. FR-PAY-01 sampai 04 `Prototipe` (teruji lokal, belum dideploy). Status kesepakatan tidak berubah |
| 2026-11-13 | 0.12 | FR-ORD-01 dan FR-UI-03/04 mencatat kelengkapan frontend keranjang dan checkout. Pengujian pembayaran memakai simulasi; transaksi Midtrans online belum terverifikasi. Status kesepakatan tidak berubah |
| 2026-11-14 | 0.13 | Menyelaraskan NFR-REL-04 dengan implementasi commit stok pada FR-CAT-06; membedakan kode/tes lokal dari bukti pembayaran online yang belum tersedia. Prioritas dan status kesepakatan tidak berubah |
| 2026-11-14 | 0.14 | Bukti implementasi FR-ORD-02/03/04/06 diperbarui dari pengujian online dengan akun asli: koleksi Postman Order, rebutan stok terakhir dan expiry oleh Cron. Prioritas dan status kesepakatan tidak berubah |
| 2026-11-16 | 0.15 | Q-12 terjawab setelah ADR-0009 diterima. Prioritas dan status kesepakatan kebutuhan tidak berubah |
| 2026-11-16 | 0.16 | Kolom implementasi NFR-DOC-01/03/04, NFR-REL-01, NFR-OBS-03, NFR-SEC-11 dan NFR-TEST-03 diperbarui sesuai README baru, workflow Uptime (kemudian dihapus) dan pemeriksaan publikasi. Prioritas dan status kesepakatan tidak berubah |
| 2026-11-16 | 0.17 | Usulan penerimaan: 66 kebutuhan berstatus Draft menjadi Accepted. FR-PAY-01, FR-PAY-03, FR-UI-04 dan NFR-SEC-05 menjadi Changed karena kalimatnya dibuat netral terhadap provider setelah Xendit Test Mode menggantikan Midtrans; Q-07 terjawab. Prioritas dan kolom implementasi lain tidak berubah. Berlaku setelah PR penerimaan disetujui seluruh anggota |
| 2026-11-16 | 0.18 | Kolom implementasi NFR-REL-01 dan NFR-REL-02 menjadi Ada berdasarkan kode timeout dan retry; NFR-SEC-09 menjadi Ada sebagai rancangan di `infra/mtls-design.md`. Prioritas dan status kesepakatan tidak berubah |
| 2026-11-16 | 0.19 | Kolom implementasi FR-PAY-01 sampai 04, NFR-SEC-05, FR-ORD-04 dan NFR-TEST-03 diperbarui dengan bukti online alur bayar Xendit Test Mode (order, invoice, pembayaran simulasi, callback `200`, status `PAID`). Prioritas dan status kesepakatan tidak berubah |
| 2026-11-23 | 0.20 | Kebutuhan baru NFR-PERF-04 (invoice dan event `payment.*` diproses segera tanpa menunggu Cron). Catatan NFR-TEST-03 diperbarui: Payment dan frontend diperbarui setelah tag, dan database Neon dipindah karena kuota gratis habis |
