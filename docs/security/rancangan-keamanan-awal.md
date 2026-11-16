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
| 2026-10-25 | Baseline dipilih: Google OIDC, Hono/GraphQL Yoga pada Workers, Neon, serta Queues untuk tahap berikutnya. Implementasi saat ini hanya fondasi keamanan Auth/Catalog sesi 08. | [ADR-0007](../architecture/adr/0007-stack-and-session-08-scope.md) dan [catatan implementasi](../project/sesi-08-implementation.md) memisahkan pilihan stack dari status kode dan integrasi asli. |
| 2026-10-30 | Usulan [ADR-0009](../architecture/adr/0009-seller-onboarding-and-order-completion.md): role seller diberikan lewat pengajuan dan persetujuan admin, bukan registry konfigurasi. Endpoint admin dan transisi order `ship`/`complete` menambah permukaan otorisasi yang harus diuji (NFR-SEC-03). | Registry konfigurasi tidak dapat dipakai di produksi tanpa deploy ulang; pengajuan memberi jejak audit. |
| 2026-10-26 | Status keamanan diperbarui berdasarkan pengujian Google asli, JWT buyer/seller pada Catalog, dan Neon. Gateway, reservasi, queue, webhook Payment, mTLS dan isolasi role database tetap ditandai sebagai pekerjaan lanjutan. | Menyamakan status Markdown dengan bukti implementasi; PDF dan diagram asli tetap dipertahankan. |

## 1. Asumsi Rancangan (Asli)

Service final belum ditetapkan, jadi rancangan ini memakai arsitektur usulan: semua service berjalan sebagai Vercel Services dalam satu proyek dengan API Gateway sebagai satu-satunya service publik, ditambah Auth Service (login Google), Vercel Queues, Neon Postgres, dan Midtrans Sandbox. Catalog (GraphQL), Order, dan Payment Service diwajibkan topik.

![Diagram arsitektur sesi 08](../assets/sesi-08/diagram-arsitektur-kelompok-d.png)

Paragraf dan diagram di atas adalah arsip rancangan awal. Baseline aktif memakai Cloudflare Workers dan Cloudflare Queues sesuai [ADR-0005](../architecture/adr/0005-platform-hosting.md). Saat ini Auth dan Catalog berjalan lokal; Google dan Neon telah diuji, sedangkan gateway, queue, Payment dan deployment publik belum diimplementasikan. Status terbaru ditunjukkan pada tabel berikut.

## 2. Komponen, Mekanisme Keamanan, dan Alasan

Kolom **Status** ditambahkan setelah revisi.

| Komponen | Mekanisme keamanan | Alasan | Status |
|---|---|---|---|
| Pengguna ke Auth Service (login) | OAuth2 Authorization Code + PKCE, Google sebagai penyedia identitas (OpenID Connect) | Sistem tidak memegang password pengguna; PKCE mengikat authorization code ke alur login peminta | Login Google asli, penerbitan JWT, serta akses buyer/seller pada Catalog Neon teruji lokal pada 2026-10-26. Provisioning seller uji telah dipulihkan |
| Klien ke API Gateway ke service internal | JWT RS256 dari Auth Service (15 menit, berisi role dan scope), divalidasi di gateway dan tiap service; rate limit per user, API key, atau IP | Hanya gateway yang publik; rate limit menahan brute force dan lonjakan trafik | JWT pada fondasi sesi 08; gateway/rate limit terpadu tahap sesi 09. Vercel WAF bukan implementasi yang dipilih |
| Catalog Service (GraphQL) | Query publik dan introspection aktif; mutation memerlukan role seller, scope `write:catalog` dan kepemilikan toko; depth/complexity limit; SDL di repository | Seller hanya bisa mengubah produk tokonya (mencegah BOLA); limit mencegah query mahal | Pembacaan publik, penolakan token invalid serta batas akses mutation teruji lokal pada memory dan Neon |
| Order ke Catalog (cek harga, reservasi stok) | OAuth2 Client Credentials; Auth menerbitkan `read:catalog` serta `reserve:stock`/`commit:stock`/`release:stock` khusus client `order-service`. mTLS opsional merupakan rancangan lanjutan | Antar service tanpa pengguna; harga diambil dari Catalog agar tidak dimanipulasi | Token baca Catalog dan penerbitan scope reservasi teruji. Client Order meminta token ber-scope; endpoint reservasi Catalog dan demonstrasi mTLS belum diimplementasikan |
| Order dan Payment lewat broker | Autentikasi broker; consumer tanpa URL publik; handler idempoten | Consumer tidak bisa dipanggil dari internet; pengiriman at-least-once menuntut idempotensi | Cloudflare Queues dipilih, tetapi producer/consumer dan binding queue belum diimplementasikan |
| Xendit ke webhook Payment Service | Header `X-CALLBACK-TOKEN` dibandingkan dengan token terkonfigurasi, lalu status dan jumlah dikonfirmasi ke API Xendit (menggantikan rancangan awal berbasis `signature_key` Midtrans) | Mencegah notifikasi pembayaran palsu mengubah status order | Diimplementasikan dan teruji lokal; callback tanpa token ditolak `401` di production; callback asli belum teruji |
| Partner UMKM ke Catalog (sinkronisasi stok) | API key di header `X-API-Key`, disimpan sebagai hash, terikat satu toko, scope `write:stock`, default berlaku 90 hari | Mengidentifikasi aplikasi partner; key bocor hanya berdampak pada satu toko dan bisa dicabut | Update stok toko terkait dan penolakan akses lintas toko teruji pada Neon. Pencabutan lewat registry; endpoint administrasi belum tersedia |
| Data dan secret | Koneksi Neon terenkripsi melalui TLS/WSS; URL memakai `sslmode=verify-full`. Isolasi database/role per service direncanakan. Secret lokal di `.dev.vars`/`.local` yang diabaikan Git; berkas contoh memakai placeholder | Isolasi membatasi dampak kebocoran; secret tidak masuk repository | Migrasi dan baca/tulis Catalog Neon teruji dengan role awal owner. Isolasi role belum diuji; penyimpanan secret platform disiapkan saat deployment |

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
