# UMKM Marketplace

A marketplace for local small businesses (UMKM), built as a four-person university course project on web services and software testing. Buyers browse a product catalog and check out per shop, sellers manage their shops and products after an admin approves their application, and payments go through a payment provider; the system is split into independent services behind a single API gateway.

**Architecture:** microservices on Cloudflare Workers behind an API gateway (Auth, Catalog over GraphQL, Order and Payment over REST), asynchronous Order and Payment events over Cloudflare Queues, PostgreSQL on Neon with one database per service, and a React + Vite frontend. See [docs/architecture/overview.md](docs/architecture/overview.md).

> The live demo runs on a teammate's Cloudflare account and may be offline. Payments use Xendit test mode only.

## Team

| Name | Component |
|---|---|
| Benaya Nathanael Yeroham | Payment Service |
| Efraim Melvyn Rafelino Lahai | Order Service |
| Benedictus Erlangga | Catalog Service |
| Bambang Herlambang | Auth Service + API Gateway |

## My component (Efraim Melvyn Rafelino Lahai)

- **Order Service** ([services/order](services/order)): idempotent checkout, cancel / ship / complete transitions, events published through Cloudflare Queues, and scheduled order expiry. Design notes: [docs/design/order-service.md](docs/design/order-service.md).
- **Event contracts** ([packages/events](packages/events)): JSON Schemas and examples for the events exchanged between Order and Payment.
- **Black-box tests** ([tests-py](tests-py)): pytest suite that exercises the Order API through the gateway.

The rest of this file is the original project README, written in Indonesian.

---

## Marketplace UMKM Lokal

Proyek kelompok **Kelompok D** untuk mata kuliah **Web Service** (pembangun sistem) dan **Software Testing** (penguji sistem Kelompok C: reservasi klinik/layanan kesehatan). Sistem marketplace Kelompok D diuji oleh **Kelompok E**, sesuai rotasi pada materi.

> **Status code freeze sesi 12 (16 November 2026):** Gateway, Auth, Catalog, Order dan frontend online di Cloudflare Workers. Payment memakai Xendit Test Mode (dipilih 15 November) dan belum dideploy, sehingga alur pembayaran online belum tersedia. Paket akses dan checklist ada di [kesiapan sesi 12](docs/project/session-12-readiness.md).

## Ringkasan Sistem

Marketplace untuk UMKM lokal dengan dua kebutuhan arsitektur yang diwajibkan topik:

1. **Katalog fleksibel dengan GraphQL**: atribut produk berbeda per kategori, klien memilih field yang dibutuhkan.
2. **Order terpisah dari pembayaran (event-driven)**: Order Service dan Payment Service hanya berkomunikasi lewat event asinkron.

Arsitektur ada di [docs/architecture/overview.md](docs/architecture/overview.md).

| Komponen | Protokol | Status |
|---|---|---|
| API Gateway | HTTP (proxy), service bindings | Online: routing, validasi JWT/JWKS dan role, rate limit `429`, correlation ID; binding AUTH, CATALOG dan ORDER aktif, PAYMENT belum |
| Auth Service | REST + Google OIDC/PKCE | Online: login Google, JWT RS256, database pengguna, pengajuan seller, approve/reject/suspend/reactivate oleh admin, Client Credentials |
| Catalog Service | GraphQL Yoga | Online: query publik dan introspection, toko dan produk seller, API stok partner, reservasi stok internal untuk Order |
| Order Service | REST | Online sejak 12 November: checkout idempoten, baca, cancel, ship, complete, event lewat Cloudflare Queues dan Cron expiry |
| Payment Service | REST + callback provider | Xendit Test Mode; online, alur order, invoice, bayar simulasi dan callback terbukti 2026-11-16 |
| Frontend | React + Vite | Online: katalog, login, akun, toko dan produk seller, keranjang, checkout per toko, pesanan, admin, halaman dokumentasi API |
| Message broker | Cloudflare Queues | Queue `order-events`, `payment-events` dan DLQ tersedia; dipakai Order sejak 12 November |
| Database | PostgreSQL (Neon) | Database terpisah untuk Auth, Catalog dan Order; database Payment disiapkan |

## Akses Sistem Online

| Keperluan | Alamat |
|---|---|
| Website | <https://umkm-frontend.bambangh31-umkm-d.workers.dev/> |
| API Gateway (satu-satunya pintu API publik) | <https://umkm-gateway.bambangh31-umkm-d.workers.dev> |
| Swagger REST Auth, Order dan Payment | <https://umkm-frontend.bambangh31-umkm-d.workers.dev/api-docs/swagger/> |
| Apollo Sandbox untuk GraphQL Catalog | <https://umkm-frontend.bambangh31-umkm-d.workers.dev/api-docs/apollo/> |
| Panduan penguji per service | [Auth + Gateway](docs/project/session-12-auth-gateway/README.md), [Order](docs/project/session-12-order/README.md), [Catalog](services/catalog/README.md), [Payment](docs/project/payment-gateway-integration.md) |
| Koleksi Postman | [postman/README.md](postman/README.md) |

### Daftar endpoint melalui gateway

Semua path relatif terhadap URL gateway. Kontrak lengkap: [OpenAPI Auth](services/auth/openapi.yaml), [OpenAPI Order](services/order/openapi.yaml), [OpenAPI Payment](services/payment/openapi.yaml), [SDL Catalog](services/catalog/schema.graphql) dan [kontrak internal Catalog](services/catalog/internal-openapi.yaml).

| Method dan path | Akses | Kegunaan |
|---|---|---|
| `GET /health`, `/auth/health`, `/catalog/health`, `/orders/health` | Publik | Health gateway dan service |
| `GET /.well-known/jwks.json` | Publik | Public key untuk memverifikasi JWT |
| `GET /auth/login` lalu `GET /auth/callback` | Publik | Login Google (Authorization Code + PKCE), menerbitkan JWT aplikasi |
| `POST /auth/refresh`, `POST /auth/logout` | Frontend (cookie sesi HttpOnly) | Memperbarui access token setelah reload atau mendekati kedaluwarsa, dan menghapus sesi |
| `POST /auth/token` | Client layanan terdaftar | Client Credentials untuk panggilan antar service |
| `GET /auth/me` | Login | Profil akun sendiri |
| `POST /seller-applications`, `GET /seller-applications/me` | Buyer | Mengajukan diri menjadi seller dan melihat status pengajuan |
| `GET /admin/seller-applications`, `POST /admin/seller-applications/{id}/approve` atau `/reject` | Admin | Meninjau pengajuan seller |
| `GET /admin/users`, `POST /admin/users/{id}/suspend` atau `/reactivate` | Admin | Mengelola status pengguna |
| `POST /auth/reactivation-requests`, `GET /admin/reactivation-requests`, `POST /admin/reactivation-requests/{id}/approve` atau `/reject` | Pengguna ditangguhkan; admin | Permohonan aktivasi kembali akun |
| `GET` atau `POST /graphql` | Publik untuk query; mutation memerlukan JWT seller dan kepemilikan toko | Catalog: produk, toko, pengelolaan toko dan produk |
| `PATCH /partner/products/{id}/stock` | Header `X-API-Key` partner | Sinkronisasi stok oleh UMKM mitra |
| `GET /orders`, `GET /orders/{id}` | Buyer atau seller pemilik | Daftar dan detail order |
| `POST /orders` | Buyer, wajib `Idempotency-Key` | Checkout satu toko |
| `POST /orders/{id}/cancel`, `/ship`, `/complete` | Buyer pemilik, seller toko, buyer pemilik | Transisi status order |
| `GET /payments?orderId=` | Buyer pemilik | Status dan URL pembayaran; aktif setelah Payment dideploy |

### Autentikasi

- Pengguna masuk dengan akun Google lewat website atau `GET /auth/login`. Auth menerbitkan JWT RS256 berumur 15 menit; kirim sebagai `Authorization: Bearer <token>`.
- Login pertama membuat role `buyer`. Role `seller` diberikan admin lewat pengajuan seller ([ADR-0009](docs/architecture/adr/0009-seller-onboarding-and-order-completion.md)); role tidak dapat dipilih lewat request.
- Gateway memverifikasi JWT dan role untuk route terlindungi, sedangkan service memeriksa kepemilikan data. Order milik pengguna lain dijawab `404`.
- Service memakai Client Credentials dengan scope minimum, dan mitra UMKM memakai header `X-API-Key`. Rincian ada di [rancangan keamanan](docs/security/rancangan-keamanan-awal.md).
- Gateway membatasi request per IP dan identitas dan menjawab `429` dengan `Retry-After` saat batas terlampaui.

### Pemantauan

Skrip `node scripts/check-production.mjs` memeriksa production tanpa secret dan dijalankan manual: health gateway dan service, JWKS, query GraphQL, penolakan Order tanpa token, penolakan webhook Xendit tanpa callback token, dan halaman frontend. Exit code 1 berarti ada pemeriksaan yang gagal.

## Struktur Repository

```text
.
├─ gateway/        # API Gateway sistem kelompok
├─ services/       # Auth, Catalog, Order, Payment
├─ frontend/       # Katalog publik, Google login dan pengelolaan seller
├─ packages/       # Validasi JWT bersama dan JSON Schema event
├─ scripts/        # Setup lokal, dev, demo, migrasi
├─ tests/          # Test service, kontrak, migrasi dan gateway
├─ infra/          # Catatan Docker Compose (opsional)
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
| [Dokumentasi API Online](docs/project/api-documentation.md) | Swagger gabungan Auth/Order/Payment, Apollo Sandbox Catalog, serta unduhan OpenAPI/SDL |
| [Kesiapan Sesi 12](docs/project/session-12-readiness.md) | Paket akses penguji dan checklist code freeze |
| [Dokumen Desain Order](docs/design/order-service.md) | Dokumen desain individual UAS untuk Order Service |
| [Kerangka Laporan](docs/report/outline.md) | Struktur laporan gabungan format jurnal |
| [Pengujian Kelompok C](docs/testing-kelompok-c/README.md) | Peran kami sebagai penguji sistem reservasi klinik |

## Menjalankan Sistem Lokal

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

Untuk menguji Auth/Catalog tanpa menyalin token, jalankan `npm run postman:test` setelah kedua service aktif. Perintah ini membuat JWT demo buyer/seller baru dan menjalankan [koleksi Postman sesi 08](postman/README.md) dengan kredensial lokal. Untuk aplikasi Postman, `npm run postman:prepare` menghasilkan environment terisi di `.local/` yang diabaikan Git; import bersama koleksi. Mode otomatis menguji identitas demo, sedangkan pengujian login Google asli dicatat terpisah.

Login Google memakai `GET /auth/login`, dengan callback lokal sesi 08 **`http://127.0.0.1:3001/auth/callback`**; mode gateway sesi 09 memakai port 3000. Daftarkan callback yang dipakai persis pada OAuth client, lalu isi `GOOGLE_CLIENT_ID` dan `GOOGLE_CLIENT_SECRET` pada `services/auth/.dev.vars`. Login langsung memberi JSON JWT aplikasi; mode popup frontend menerima token melalui postMessage ke origin yang dikonfigurasi Auth dan menyimpannya di memory. Token CLI adalah alat demonstrasi lokal dan tidak membuktikan login Google asli.

Untuk Neon, isi koneksi runtime dan migrasi pada `services/catalog/.dev.vars`, jalankan `npm run db:migrate`, ubah `CATALOG_STORAGE=postgres`, lalu restart Catalog. Jangan menggunakan database kelompok untuk percobaan tanpa memilih database/role yang tepat. Detail: [Auth](services/auth/README.md), [Catalog](services/catalog/README.md), [status sesi 08](docs/project/sesi-08-implementation.md).

Bukti historis sesi 08 (migrasi Neon dan login Google asli pada 26 Oktober) ada di [implementasi sesi 08](docs/project/sesi-08-implementation.md). Order dan Payment memiliki panduan lokal masing-masing di [services/order](services/order/README.md) dan [services/payment](services/payment/README.md).

## Kontribusi

Baca [CONTRIBUTING.md](CONTRIBUTING.md) untuk alur branch, format commit, dan proses review. Laporan celah keamanan mengikuti [SECURITY.md](SECURITY.md).

## Anggota Kelompok D

| Nama | NIM | Komponen |
|---|---|---|
| Benaya Nathanael Yeroham | 5803024008 | Payment Service |
| Efraim Melvyn Rafelino Lahai | 5803024009 | Order Service |
| Benedictus Erlangga | 5803024011 | Catalog Service |
| Bambang Herlambang | 5803024019 | Auth Service + API Gateway |

Setiap anggota memiliki satu komponen dan menulis dokumen desain individualnya (C-11); lihat [rencana kolaborasi](docs/project/collaboration-plan.md).
