# Marketplace UMKM Lokal

Proyek kelompok **Kelompok D** untuk mata kuliah **Web Service** (pembangun sistem) dan **Software Testing** (penguji sistem Kelompok C: reservasi klinik/layanan kesehatan). Sistem marketplace Kelompok D diuji oleh **Kelompok E**, sesuai rotasi pada materi.

> **Status:** Gateway sesi 09 tersedia lokal dan online di depan Auth/Catalog, dengan [kebutuhan](docs/requirements/sesi-09-gateway.md), [rancangan](docs/architecture/gateway-design.md), kontrak serta [panduan deployment](docs/project/deployment-cloudflare.md). Requirements/parameter tetap draf untuk review kelompok. Reservasi, Order/Payment dan queue mengikuti tahap berikutnya.

## Ringkasan Sistem

Marketplace untuk UMKM lokal dengan dua kebutuhan arsitektur yang diwajibkan topik:

1. **Katalog fleksibel dengan GraphQL**: atribut produk berbeda per kategori, klien memilih field yang dibutuhkan.
2. **Order terpisah dari pembayaran (event-driven)**: Order Service dan Payment Service hanya berkomunikasi lewat event asinkron.

Arsitektur usulan (draf) ada di [docs/architecture/overview.md](docs/architecture/overview.md).

| Komponen | Protokol | Status |
|---|---|---|
| API Gateway | HTTP (proxy), service bindings | Online: routing, JWT/JWKS dan role, rate limit, correlation ID; route Order/Payment disiapkan |
| Auth Service | REST + Google OIDC/PKCE | Online: login Google, JWT, database pengguna, pengajuan seller, approve/reject/suspend/reactivate oleh admin, Client Credentials |
| Catalog Service | GraphQL Yoga | Online: query publik, introspection, update produk seller, API stok partner; reservasi stok belum (kontrak tersedia) |
| Order Service | REST | Checkout idempoten dan pembacaan order berjalan lokal dengan mock Catalog; online baru health |
| Payment Service | REST + webhook | Belum dimulai; schema event tersedia |
| Frontend | React + Vite | Online (ZENTA): katalog, detail produk, login, akun, pengelolaan produk seller, halaman admin; checkout belum |
| Message broker | Cloudflare Queues | Dipilih untuk tahap berikutnya; belum diimplementasikan |
| Database | PostgreSQL (Neon) | Auth dan Catalog memakai Neon; migrasi Order tersedia, database Order belum dibuat |

## Struktur Repository

```text
.
├─ gateway/        # API Gateway sistem kelompok
├─ services/       # Auth, Catalog, Order, Payment
├─ frontend/       # Katalog publik, Google login dan pengelolaan seller
├─ packages/       # Validasi JWT bersama dan JSON Schema event
├─ scripts/        # Setup lokal, dev, demo, migrasi
├─ tests/          # Test service, kontrak, migrasi dan gateway
├─ infra/          # Docker Compose dan konfigurasi deployment
├─ docs/           # Requirements, arsitektur, ADR, keamanan, timeline, laporan
└─ .github/        # CI, template issue dan pull request
```

## Dokumentasi

| Dokumen | Isi |
|---|---|
| [Analisis Kebutuhan (SRS)](docs/requirements/srs.md) | Kebutuhan fungsional, non-fungsional, batasan, dan traceability |
| [Kebutuhan Gateway Sesi 09](docs/requirements/sesi-09-gateway.md) | Batas rancangan week 9, rincian kebutuhan gateway dan kriteria penerimaan |
| [Kriteria Penerimaan](docs/requirements/acceptance-criteria.md) | Skenario keberhasilan dan penolakan yang dapat diuji |
| [Keselarasan Mata Kuliah](docs/course/course-alignment.md) | Pemetaan materi sesi dan lab ke proyek |
| [Arsitektur](docs/architecture/overview.md) | Arsitektur usulan dan katalog event |
| [Kontrak Antar-Service](docs/architecture/contracts.md) | Batas service, endpoint, autentikasi, dan data yang dipertukarkan |
| [Rancangan Gateway](docs/architecture/gateway-design.md) | Diagram, pembagian tanggung jawab, dan mitigasi single point of failure sesi 09 |
| [ADR](docs/architecture/adr/README.md) | Catatan keputusan arsitektur |
| [Rancangan Keamanan](docs/security/rancangan-keamanan-awal.md) | Tugas sesi 08 beserta revisinya |
| [Timeline](docs/project/timeline.md) | Jadwal sesi 08 sampai UAS dan deliverable |
| [Rencana Kolaborasi](docs/project/collaboration-plan.md) | Paket kerja, owner/reviewer, urutan review kontrak, dan milestone integrasi |
| [Implementasi Sesi 08](docs/project/sesi-08-implementation.md) | Menjalankan dua service, demo keamanan dan status requirement |
| [Implementasi Sesi 09](docs/project/sesi-09-implementation.md) | Gateway lokal serta Auth/Catalog dan frontend melalui satu pintu API |
| [Dokumentasi API Online](docs/project/api-documentation.md) | Swagger UI Auth, Apollo Sandbox Catalog, serta unduhan OpenAPI/SDL |
| [Kerangka Laporan](docs/report/outline.md) | Struktur laporan gabungan format jurnal |
| [Pengujian Kelompok C](docs/testing-kelompok-c/README.md) | Peran kami sebagai penguji sistem reservasi klinik |

## Menjalankan Sistem

Frontend Pasar UMKM tersedia di folder [frontend](frontend/README.md). Untuk sesi 09 jalankan `npm run dev:session09`, lalu `npm run dev:frontend:gateway` di terminal kedua dan buka `http://127.0.0.1:5173/`. Login/GraphQL mode ini melalui gateway port 3000. Google memerlukan tambahan authorized redirect URI `http://127.0.0.1:3000/auth/callback`. Langkah di bawah mempertahankan mode akses langsung sesi 08.

Saat backend sesi 09 aktif, jalankan `npm run verify:gateway` di terminal lain untuk pemeriksaan API read-only. CI juga menyiapkan environment memory terisolasi dan menjalankan pemeriksaan gateway melalui service bindings; Google/Neon asli tidak digunakan oleh CI.

Gunakan **Node.js 24 LTS** (minimum 22.18) dan npm. Node 22.16 belum memenuhi engine dependency GraphQL yang dipakai. Dari folder repo:

```powershell
npm ci
npm run setup
npm run dev
```

Pada mode sesi 08 ini, Auth berjalan di `http://127.0.0.1:3001` dan Catalog di `http://127.0.0.1:3002` dengan akses langsung. Mode sesi 09 menambahkan gateway port 3000. Worker memakai runtime lokal Wrangler tanpa deployment atau akun Cloudflare untuk demo memory.

Buka terminal kedua:

```powershell
npm run demo
npm test
npm run typecheck
npm run check:workers
```

`check:workers` memeriksa bundle dengan `--dry-run`, tidak melakukan deployment. Setup membuat key RSA dan credential demo acak di `.local/` serta `.dev.vars` tiap service; file itu diabaikan Git dan tidak ditimpa ketika setup diulang.

`npm run demo` khusus penyimpanan memory development dan sengaja menolak mode Postgres. Pada konfigurasi Neon, uji API secara terpisah terhadap data demo Catalog.

Catalog dapat dibaca tanpa login, termasuk introspection. Contoh request ke `POST http://127.0.0.1:3002/graphql` dengan `Content-Type: application/json`:

```json
{"query":"{ products(first: 20) { nodes { id name price currency available shop { id name } ... on FoodProduct { expiryDate } ... on ClothingProduct { size } } } }"}
```

Untuk menguji Auth/Catalog tanpa menyalin token, jalankan `npm run postman:test` setelah kedua service aktif. Perintah ini membuat JWT demo buyer/seller baru dan menjalankan [koleksi Postman sesi 08](postman/README.md) dengan kredensial lokal. Untuk aplikasi Postman, `npm run postman:prepare` menghasilkan environment terisi di `.local/` yang diabaikan Git; import bersama koleksi. Mode otomatis menguji identitas demo, sedangkan pengujian login Google asli dicatat terpisah. Pengelolaan toko dan create/delete produk belum dibuat; tahap ini menyediakan update produk yang dibatasi owner/scope.

Login Google memakai `GET /auth/login`, dengan callback lokal sesi 08 **`http://127.0.0.1:3001/auth/callback`**; mode gateway sesi 09 memakai port 3000. Daftarkan callback yang dipakai persis pada OAuth client, lalu isi `GOOGLE_CLIENT_ID` dan `GOOGLE_CLIENT_SECRET` pada `services/auth/.dev.vars`. Login langsung memberi JSON JWT aplikasi; mode popup frontend menerima token melalui postMessage ke origin yang dikonfigurasi Auth dan menyimpannya di memory. Token CLI adalah alat demonstrasi lokal dan tidak membuktikan login Google asli.

Untuk Neon, isi koneksi runtime dan migrasi pada `services/catalog/.dev.vars`, jalankan `npm run db:migrate`, ubah `CATALOG_STORAGE=postgres`, lalu restart Catalog. Jangan menggunakan database kelompok untuk percobaan tanpa memilih database/role yang tepat. Detail: [Auth](services/auth/README.md), [Catalog](services/catalog/README.md), [status sesi 08](docs/project/sesi-08-implementation.md).

Pada 2026-10-26, migrasi melalui koneksi direct Neon berhasil membuat `catalog_shops` dan `catalog_products`. Catalog pada runtime Wrangler lokal dengan penyimpanan Postgres berhasil membaca dua produk demo, relasi toko, dan atribut kategori melalui query GraphQL tanpa Authorization. Update seller dan stok partner pada produk tokonya berhasil; akses tulis anonim dan lintas toko ditolak. Uji tulis memakai nilai awal agar data demo tetap sama, dan kedua produk tetap terbaca setelah Catalog dimulai ulang.

Login Google asli melalui browser juga berhasil: Auth menerima callback HTTP 200 setelah validasi OAuth/PKCE dan menerbitkan JWT aplikasi. `npm run verify:google -- buyer` dan `npm run verify:google -- seller` memvalidasi JWT hasil login asli lalu memeriksa akses pada Catalog Neon. Buyer dapat membaca tetapi mutation ditolak; seller dapat memperbarui harga produk miliknya ke nilai semula, sedangkan produk toko lain ditolak. Mutation anonim ditolak `UNAUTHENTICATED`, akses tulis tanpa izin ditolak `FORBIDDEN`, dan token rusak ditolak HTTP 401. Harga kedua produk tetap sama dan query publik tetap tersedia. Pemetaan seller sementara sudah dipulihkan ke registry awal dan Auth dimulai ulang; token yang terbit tetap mengikuti expiry maksimal 15 menit. Isolasi akses database per role belum diuji.

Gateway sesi 09 tersedia lokal dan online untuk Auth/Catalog. Order/Payment, reserve/commit/release dan queue belum dibuat. Sistem lengkap ditargetkan siap saat **code freeze sesi 12**.

## Kontribusi

Baca [CONTRIBUTING.md](CONTRIBUTING.md) untuk alur branch, format commit, dan proses review. Laporan celah keamanan mengikuti [SECURITY.md](SECURITY.md).

## Anggota Kelompok D

| Nama | NIM | Komponen (usulan) |
|---|---|---|
| Benaya Nathanael Yeroham | 5803024008 | Payment Service |
| Efraim Melvyn Rafelino Lahai | 5803024009 | Order Service |
| Benedictus Erlangga | 5803024011 | Catalog Service |
| Bambang Herlambang | 5803024019 | Auth Service + API Gateway |

Pembagian komponen menunggu persetujuan anggota; lihat [rencana kolaborasi](docs/project/collaboration-plan.md).
