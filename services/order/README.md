# Order Service

**Status:** Checkout, pembacaan, cancel, ship, complete, relay outbox ke Queues, consumer event payment dan pekerjaan terjadwal berjalan lokal dan teruji. Database Neon Order dan deployment production (selain health) belum. **Owner:** Efraim Melvyn Rafelino Lahai ([rencana kolaborasi](../../docs/project/collaboration-plan.md#paket-kerja)).

Order mengelola checkout, snapshot harga, dan siklus status order. Order meminta reservasi stok ke Catalog secara sinkron dan berkomunikasi dengan Payment hanya lewat event (AR-02).

## Kontrak

- REST: [openapi.yaml](openapi.yaml) (OpenAPI 3.0.3). Diperiksa oleh `tests/order-openapi.test.ts`.
- Event: [katalog event](../../docs/architecture/events.md). Order menerbitkan `order.created` dan `order.cancelled`, serta mengonsumsi `payment.succeeded`, `payment.failed`, dan `payment.expired`.
- Reservasi stok: operasi internal Catalog pada [kontrak integrasi](../../docs/architecture/contracts.md#6-kontrak-internal-catalog).

| Method dan path | Peran | Kebutuhan |
|---|---|---|
| `POST /orders` | buyer, wajib `Idempotency-Key` | FR-ORD-02/03/08, NFR-REL-03 |
| `GET /orders` | buyer (miliknya), seller (tokonya) | FR-ORD-05 |
| `GET /orders/{orderId}` | buyer pemilik, seller toko | FR-ORD-05/07 |
| `POST /orders/{orderId}/cancel` | buyer pemilik, dari `PENDING_PAYMENT` | FR-ORD-06 |
| `POST /orders/{orderId}/ship` | seller toko, dari `PAID` | FR-ORD-09 |
| `POST /orders/{orderId}/complete` | buyer pemilik, dari `SHIPPED` | FR-ORD-10 |

## Aturan Utama

- Klien hanya mengirim `productId` dan `quantity`. Harga, toko, dan pembeli berasal dari Catalog dan JWT.
- Satu order berisi produk dari satu toko, maksimal 20 item, nilai uang integer rupiah.
- Request ulang dengan key dan body yang sama mengembalikan order yang sama (`Idempotent-Replayed: true`). Key sama dengan body berbeda mendapat `409 IDEMPOTENCY_CONFLICT`.
- Order milik pengguna lain mendapat `404`, sama seperti order yang tidak ada.
- Aksi status yang diulang pada status tujuan mengembalikan `200`; aksi dari status lain mendapat `409 INVALID_TRANSITION`.
- Pembatalan melepas reservasi di Catalog lebih dulu. Jika stok sudah di-commit oleh pembayaran, pembatalan ditolak.
- Order `SHIPPED` selesai otomatis 3 hari setelah dikirim jika pembeli tidak mengonfirmasi ([ADR-0009](../../docs/architecture/adr/0009-seller-onboarding-and-order-completion.md)).

## Implementasi

| Bagian | Isi |
|---|---|
| JWT | Order memverifikasi JWT sendiri (`JWT_ISSUER`, `JWT_AUDIENCE`, `JWT_PUBLIC_JWK`), tidak hanya mengandalkan gateway |
| Checkout | Klaim `Idempotency-Key` per buyer dengan `orderId` tetap, reservasi ke Catalog, lalu order, item dan outbox `order.created` dalam satu transaksi |
| Kegagalan Catalog | Timeout atau error `503 CATALOG_UNAVAILABLE`; retry dengan key yang sama memakai `orderId` yang sama sehingga reservasi tidak ganda. `STOCK_CONFLICT`, `PRODUCT_NOT_FOUND` dan `MULTIPLE_SHOPS` diteruskan dan key dapat dipakai lagi |
| Kompensasi | Jika order gagal disimpan, Order melepas reservasi. Jika pelepasan juga gagal, Cron Catalog membersihkan reservasi setelah `commitDeadline` |
| Pembacaan | Buyer melihat order miliknya, seller melihat order tokonya (`shopOwnerId` dari reservasi). Order lain mendapat `404` |
| Cancel | Hanya buyer pemilik, dari `PENDING_PAYMENT`. Order melepas reservasi di Catalog lebih dulu, lalu menjadi `CANCELLED` dan menulis `order.cancelled` ke outbox. Jika Catalog menjawab `RESERVATION_COMMITTED` (pembayaran sudah mengambil stok), cancel ditolak `409` |
| Ship dan complete | Seller pemilik toko mengubah `PAID` menjadi `SHIPPED`; buyer pemilik mengubah `SHIPPED` menjadi `COMPLETED`. Aksi yang diulang pada status tujuan menjawab `200`; role salah `403`; status lain `409 INVALID_TRANSITION` |
| Konfigurasi | Tanpa JWT, database atau binding Catalog, route bisnis menjawab `503`, bukan terbuka tanpa pemeriksaan |

Client Catalog (`src/catalog.ts`) memanggil Auth `/auth/token` lewat binding `AUTH` dengan scope `reserve:stock commit:stock release:stock`, lalu Catalog lewat binding `CATALOG` dengan timeout 3 detik. Binding lokal menunjuk Worker `umkm-auth` dan `umkm-catalog`; `scripts/deploy-order-health.ts` membuang binding tersebut agar deployment health tetap seperti sebelumnya. `tests/order-lifecycle.test.ts` menjalankan checkout dan cancel terhadap endpoint token Auth dan reservasi Catalog asli.

## Event dan Pekerjaan Terjadwal

| Bagian | Isi |
|---|---|
| Producer | Setelah checkout atau cancel, Order mengirim baris outbox order tersebut ke queue `order-events` lewat `ctx.waitUntil`, lalu menandai `sent_at`. Jika queue gagal, baris tetap menunggu di outbox |
| Consumer | Queue `payment-events` (retry 5 kali, jeda 30 detik, DLQ `payment-events-dlq`). Setiap pesan mendapat `ack()` atau `retry()` eksplisit. Event yang sudah tercatat di `order_inbox` tidak diproses ulang |
| `payment.succeeded` | Commit stok di Catalog, lalu `PAID` dan inbox dalam satu transaksi. Jumlah bayar yang berbeda dari total order, atau stok yang sudah dilepas (pembayaran terlambat), membuat order ditandai `requiresReconciliation` |
| `payment.failed` / `payment.expired` | Lepas reservasi, lalu `CANCELLED` (`PAYMENT_FAILED`) atau `EXPIRED`, dan `order.cancelled` ke outbox. Order yang sudah dibayar tidak pernah diturunkan |
| Kegagalan sementara | Catalog atau database tidak tersedia, atau order belum dikenal: `retry()`. Event yang bentuknya salah dicatat di log tanpa isi lalu `ack()` |
| Cron per menit | Mengirim outbox yang tertunda lebih dari 30 detik; mengakhiri order `PENDING_PAYMENT` yang melewati `commitDeadline` (`EXPIRED`); menandai order yang stoknya sudah di-commit tetapi belum dibayar; menyelesaikan order `SHIPPED` setelah 3 hari; menghapus outbox terkirim yang lebih tua dari 7 hari |

Validasi event payment (`src/events.ts`) ditulis manual karena Ajv tidak dapat berjalan di Workers. `tests/order-events.test.ts` memastikan hasilnya sama dengan JSON Schema di `packages/events`.

## Menjalankan Lokal

1. Salin [.dev.vars.example](.dev.vars.example) menjadi `services/order/.dev.vars`. Isi `JWT_PUBLIC_JWK` dengan nilai yang sama seperti `services/catalog/.dev.vars`, dan `ORDER_DATABASE_URL` dengan database Order.
2. Jalankan `npm run dev:order` (port `3003`, Worker `umkm-order`).
3. Tes otomatis tidak memerlukan Neon: `tests/order-api.test.ts` memakai PGlite, mock Catalog dan gateway asli.

Gateway production baru memasang binding health Order. Route bisnis `/orders*` lewat gateway tetap `503 SERVICE_NOT_CONFIGURED` sampai binding `ORDER` dipasang.

## Database

Order memakai database Neon sendiri, terpisah dari Auth dan Catalog. Skema ada di [migrations/001_orders.sql](migrations/001_orders.sql) dan diperiksa oleh `tests/order-migration.test.ts` dengan PGlite.

| Tabel | Isi |
|---|---|
| `order_orders` | Order, status, `expiresAt`/`commitDeadline` dari reservasi, `seller_id` pemilik toko saat checkout, `version` untuk `aggregateVersion` event |
| `order_items` | Snapshot nama dan harga dari Catalog; `subtotal = unit_price * quantity` |
| `order_idempotency_keys` | Satu baris per buyer dan `Idempotency-Key`, beserta hash body dan `order_id` yang ditetapkan sebelum Catalog dipanggil |
| `order_outbox` | Event `order.created`/`order.cancelled` yang ditulis dalam transaksi yang sama dengan perubahan order |
| `order_inbox` | Event payment yang sudah diproses, unik per `(consumer_name, event_id)` |

Migrasi:

1. Salin [.dev.vars.example](.dev.vars.example) menjadi `services/order/.dev.vars`, lalu isi `ORDER_DIRECT_DATABASE_URL` (koneksi direct, bukan `-pooler`, dengan `sslmode=verify-full`) dan `ORDER_DATABASE_NAME`.
2. Jalankan `npm run db:order:migrate` untuk dry run tanpa menghubungi database.
3. Jalankan `npm run db:order:migrate -- --apply`. Migrasi yang sudah diterapkan dilewati; migrasi yang isinya berubah ditolak (`MIGRATION_CHECKSUM_CHANGED`).
