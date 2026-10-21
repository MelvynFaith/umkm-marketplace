# Rancangan Keamanan Awal

**Tugas sesi 08** · Kelompok D · Web Service × Software Testing
**Dokumen asli:** [PDF](../assets/sesi-08/rancangan-keamanan-kelompok-d.pdf)

Dokumen ini adalah versi markdown dari tugas sesi 08, ditambah catatan revisi. Isi asli dipertahankan agar riwayatnya jelas; perubahan dicatat di bagian revisi.

## Revisi

| Tanggal | Perubahan | Alasan |
|---|---|---|
| 2026-10-21 | Introspection GraphQL **diaktifkan**, bukan dinonaktifkan. Skema SDL tetap disimpan di repository. | Lab 04 mensyaratkan introspection aktif agar dosen dan penguji dapat memakai Apollo Sandbox. Risiko dimitigasi dengan depth/complexity limit dan rate limit gateway. |
| 2026-10-21 | Item khusus Vercel (Vercel Services, Vercel Queues, Vercel WAF, autentikasi OIDC proyek, service binding) menjadi **tertunda**. | Platform hosting dan broker belum ditetapkan ([ADR-0005](../architecture/adr/0005-platform-hosting.md)). Mekanisme pengganti dipilih saat ADR diputuskan. |
| 2026-10-21 | Penyedia identitas (Google atau GitHub) menjadi pertanyaan terbuka. | Lab 07 memakai GitHub; rancangan awal memakai Google. |

## 1. Asumsi Rancangan (Asli)

Service final belum ditetapkan, jadi rancangan ini memakai arsitektur usulan: semua service berjalan sebagai Vercel Services dalam satu proyek dengan API Gateway sebagai satu-satunya service publik, ditambah Auth Service (login Google), Vercel Queues, Neon Postgres, dan Midtrans Sandbox. Catalog (GraphQL), Order, dan Payment Service diwajibkan topik.

![Diagram arsitektur sesi 08](../assets/sesi-08/diagram-arsitektur-kelompok-d.png)

## 2. Komponen, Mekanisme Keamanan, dan Alasan

Kolom **Status** ditambahkan setelah revisi.

| Komponen | Mekanisme keamanan | Alasan | Status |
|---|---|---|---|
| Pengguna ke Auth Service (login) | OAuth2 Authorization Code + PKCE, Google sebagai penyedia identitas (OpenID Connect) | Sistem tidak memegang password pengguna; PKCE mencegah pencurian authorization code | Berlaku; penyedia identitas terbuka |
| Klien ke API Gateway ke service internal | JWT RS256 dari Auth Service (15 menit, berisi role dan scope), divalidasi di gateway dan tiap service; rate limit per user, API key, atau IP | Hanya gateway yang publik; rate limit menahan brute force dan lonjakan trafik | Berlaku; implementasi rate limit menunggu ADR-0005 (rancangan awal: Vercel WAF) |
| Catalog Service (GraphQL) | Mutation wajib scope `write:catalog` + cek kepemilikan toko; depth/complexity limit; ~~introspection nonaktif~~ **introspection aktif**; skema SDL di repository | Seller hanya bisa mengubah produk tokonya (mencegah BOLA); limit mencegah query mahal | Direvisi |
| Order ke Catalog (cek harga, reservasi stok) | OAuth2 Client Credentials, scope `reserve:stock`; mTLS didemonstrasikan di Docker Compose | Antar service tanpa pengguna; harga diambil dari Catalog agar tidak dimanipulasi | Berlaku; mTLS opsional; service binding menunggu ADR-0005 |
| Order dan Payment lewat broker | Autentikasi broker; consumer tanpa URL publik; handler idempoten | Consumer tidak bisa dipanggil dari internet; pengiriman at-least-once menuntut idempotensi | Berlaku; mekanisme autentikasi menunggu ADR-0005 (rancangan awal: OIDC Vercel Queues) |
| Midtrans ke webhook Payment Service | Verifikasi `signature_key` (SHA-512), lalu konfirmasi status ke API Midtrans | Mencegah notifikasi pembayaran palsu mengubah status order | Berlaku |
| Partner UMKM ke Catalog (sinkronisasi stok) | API key di header `X-API-Key`, disimpan sebagai hash, terikat satu toko, scope `write:stock`, berlaku 90 hari | Mengidentifikasi aplikasi partner; key bocor hanya berdampak pada satu toko dan bisa dicabut | Berlaku |
| Data dan secret | Neon: koneksi TLS (`verify-full`), database dan role per service. Secret di environment variable platform; `.env.example` berisi placeholder | Kebocoran satu service tidak membuka data service lain; secret tidak masuk repository | Berlaku |

## 3. Justifikasi Protokol Non-REST: GraphQL (Asli)

Kami memilih GraphQL untuk Catalog Service; service lain memakai REST dengan OpenAPI.

- **Konsumen API:** katalog dipanggil dari browser dan aplikasi partner. GraphQL cukup memakai HTTP/JSON, sedangkan gRPC butuh proxy gRPC-Web.
- **Variasi data:** tiap kategori produk punya atribut berbeda (misalnya tanggal kedaluwarsa makanan, ukuran pakaian) yang dimodelkan dengan interface `Product`, dan klien hanya meminta field yang dibutuhkan.
- **Performa:** toko, produk, dan stok diambil dalam satu round-trip. Risiko query mahal dan N+1 ditangani dengan depth/complexity limit dan DataLoader.
- **Legacy:** tidak ada, karena sistem dibangun dari awal.

gRPC tidak dipilih karena panggilan internal sinkron hanya Order ke Catalog.

Versi terbaru justifikasi ini dipelihara di [ADR-0003](../architecture/adr/0003-katalog-graphql.md).

## Pemetaan ke Kebutuhan

Setiap baris tabel di atas diturunkan menjadi kebutuhan `NFR-SEC-*` di [SRS](../requirements/srs.md#61-keamanan-sec).
