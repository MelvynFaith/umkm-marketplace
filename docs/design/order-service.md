# Dokumen Desain Individual: Order Service

- **Penulis:** Efraim Melvyn Rafelino Lahai (owner Order, [paket kerja](../project/collaboration-plan.md#paket-kerja))
- **Mata kuliah:** Web Service, UAS kuliah (dokumen desain individual, C-11)
- **Tanggal:** 2026-11-12, diperbarui 2026-11-16
- **Status implementasi:** checkout, pembacaan, cancel, ship, complete, event Payment dan Cron berjalan dan teruji lokal. Database Neon `umkm_order` sudah dibuat dan dimigrasikan. Worker lengkap `umkm-order` sudah dideploy pada 2026-11-12 setelah [PR #54](https://github.com/MelvynFaith/umkm-marketplace/pull/54) dan terpasang di gateway production. Pada 2026-11-14, koleksi Postman Order, rebutan stok terakhir dan expiry oleh Cron lulus online dengan akun Google asli ([hasil](../project/session-12-order/README.md#hasil-run-online-2026-11-14)).

Dokumen ini membahas tiga hal yang diminta UAS untuk satu komponen: pilihan protokol, strategi keamanan, dan trade-off arsitektur. Detail kontrak tidak disalin di sini; rujukannya ada di setiap bagian.

## 1. Peran dan Batas Komponen

Order Service mengelola checkout, snapshot harga, dan siklus status order pada marketplace UMKM Kelompok D. Order tidak memiliki data produk, stok, atau pembayaran.

| Data | Pemilik | Cara Order memakainya |
|---|---|---|
| Order, item, snapshot harga, idempotency key, outbox, inbox | Order (database `umkm_order`) | Ditulis dan dibaca langsung |
| Produk, harga, stok, reservasi | Catalog | Diminta lewat API internal `reserve`, `commit`, `release` |
| Pembayaran dan transaksi di provider pembayaran | Payment | Hanya diketahui lewat event `payment.*` |
| Identitas pengguna dan role | Auth | Dibaca dari JWT yang diverifikasi Order sendiri |

Batas ini mengikuti kepemilikan data per service ([ADR-0002](../architecture/adr/0002-database-neon.md)). Order tidak pernah membaca tabel service lain, dan service lain tidak membaca tabel Order.

```mermaid
flowchart LR
  Browser -->|REST + JWT| Gateway
  Gateway -->|service binding ORDER| Order
  Order -->|Client Credentials, service binding AUTH| Auth
  Order -->|reserve/commit/release, service binding CATALOG| Catalog
  Order -->|order.created, order.cancelled| Q1[(queue order-events)]
  Q1 --> Payment
  Payment -->|payment.succeeded/failed/expired| Q2[(queue payment-events)]
  Q2 --> Order
  Order --> DB[(Neon umkm_order)]
```

## 2. Pilihan Protokol

Order memakai tiga jalur komunikasi dengan protokol berbeda. Setiap jalur dinilai dengan kerangka 4 pertanyaan sesi 07 ([keselarasan mata kuliah](../course/course-alignment.md#kerangka-4-pertanyaan-sesi-07)).

### 2.1 API Publik: REST

| Pertanyaan | Jawaban untuk Order | Akibat |
|---|---|---|
| Siapa konsumen API? | Browser pembeli dan seller lewat gateway, serta penguji Kelompok E dengan Postman | Butuh HTTP/JSON yang dapat dipanggil dari browser; gRPC memerlukan proxy grpc-web |
| Seberapa bervariasi kebutuhan data per klien? | Rendah. Semua klien membutuhkan bentuk order yang sama: status, item, total, batas bayar | Variasi field tidak membenarkan GraphQL; GraphQL sudah dipakai Catalog yang atributnya bervariasi per kategori ([ADR-0003](../architecture/adr/0003-katalog-graphql.md)) |
| Seberapa kritis performa dan latency? | Sedang. Checkout dipanggil sekali per pembelian; waktu terbesar ada pada panggilan Catalog dan database, bukan serialisasi | Keuntungan biner gRPC tidak terasa |
| Apakah harus mendukung sistem legacy? | Tidak ada sistem legacy | SOAP tidak diperlukan |

Order adalah aksi pada sumber daya dengan siklus status, sehingga cocok dengan REST tingkat 2 Richardson Maturity Model:

- Sumber daya jamak `/orders` dan `/orders/{orderId}`. Perubahan status memakai sub-sumber daya aksi (`/cancel`, `/ship`, `/complete`) dengan `POST`, karena transisi bukan penggantian dokumen seperti `PUT`.
- Status code bermakna (NFR-API-01): `201` dengan header `Location` untuk order baru (replay idempoten menjawab `201` yang sama dengan `Idempotent-Replayed: true`), `404` untuk order milik orang lain, `409 INVALID_TRANSITION` untuk aksi dari status yang salah, `503 CATALOG_UNAVAILABLE` saat Catalog tidak dapat dihubungi.
- HATEOAS parsial (FR-ORD-07): respons memuat `_links` sesuai status dan peran, misalnya `pay` dan `cancel` hanya muncul untuk pembeli pada `PENDING_PAYMENT`, `ship` hanya untuk seller pada `PAID`.
- Kontrak OpenAPI 3.0.3 ditulis lebih dulu (contract-first, sesi 03) di [openapi.yaml](../../services/order/openapi.yaml), lengkap dengan contoh error untuk setiap respons 4xx/5xx (lab 11).

### 2.2 Order ke Catalog: HTTP Sinkron lewat Service Binding

Reservasi stok harus selesai sebelum Order menjawab pembeli. Jika stok habis, pembeli harus tahu saat itu juga, bukan beberapa detik kemudian. Karena itu jalur ini sinkron (konsistensi kuat pada reservasi, sesi 02).

gRPC adalah pilihan yang diajarkan untuk panggilan internal (sesi 06), tetapi tidak dipakai di sini:

- Catalog dan Order berjalan di Cloudflare Workers. Service binding meneruskan `fetch` HTTP antar Worker di akun yang sama tanpa melewati internet publik, dan tidak menyediakan server gRPC/HTTP2 yang dapat dipakai `@grpc/grpc-js`.
- Hanya ada satu panggilan internal sinkron (Order ke Catalog) dengan tiga operasi. Biaya menambah toolchain `.proto` tidak sebanding dengan manfaatnya.
- Kontrak tetap formal: [internal-openapi.yaml Catalog](../../services/catalog/internal-openapi.yaml), diperiksa oleh `tests/catalog-order-contract.test.ts`.

Setiap panggilan memiliki timeout 3 detik (NFR-REL-01). Kegagalan jaringan, timeout atau `5xx` dijawab `503 CATALOG_UNAVAILABLE`. Pembeli dapat mengulang dengan `Idempotency-Key` yang sama tanpa membuat reservasi ganda.

### 2.3 Order dan Payment: Event Asinkron

Topik Kelompok D mewajibkan order terpisah dari pembayaran ([ADR-0004](../architecture/adr/0004-order-payment-event-driven.md)). Order dan Payment hanya bertukar event lewat Cloudflare Queues, tanpa panggilan HTTP langsung:

- Order menerbitkan `order.created` dan `order.cancelled` ke `order-events`.
- Payment menerbitkan `payment.succeeded`, `payment.failed` dan `payment.expired` ke `payment-events`.
- Skema event ada di `packages/events` dan [katalog event](../architecture/events.md).

Alasannya: provider pembayaran adalah pihak eksternal yang lambat dan dapat gagal. Kelompok memilih Xendit Test Mode pada 15 November 2026 menggantikan Midtrans ([status integrasi](../project/payment-gateway-integration.md)); keputusan ini tidak mengubah Order. Dengan event, checkout tetap berhasil walaupun Payment atau provider sedang terganggu, karena intent pembayaran tersimpan di outbox dan dikirim saat jalur pulih.

## 3. Siklus Status

```mermaid
stateDiagram-v2
  [*] --> PENDING_PAYMENT: POST /orders (stok direservasi)
  PENDING_PAYMENT --> PAID: payment.succeeded + commit stok
  PENDING_PAYMENT --> CANCELLED: cancel pembeli / payment.failed
  PENDING_PAYMENT --> EXPIRED: payment.expired / Cron setelah commitDeadline
  PAID --> SHIPPED: seller pemilik toko
  SHIPPED --> COMPLETED: pembeli, atau otomatis 3 hari
  CANCELLED --> [*]
  EXPIRED --> [*]
  COMPLETED --> [*]
```

Aturan yang dijaga kode:

- Status tidak pernah mundur. `payment.failed` atau `payment.expired` tidak menurunkan order yang sudah `PAID`; `CANCELLED` dan `EXPIRED` tidak kembali menjadi `PAID`.
- Aksi yang diulang pada status tujuan menjawab `200` tanpa efek tambahan. Aksi dari status lain menjawab `409 INVALID_TRANSITION`.
- Status diubah dengan update bersyarat (`WHERE status = 'PENDING_PAYMENT'`), sehingga dua proses yang bersaing tidak dapat sama-sama menang.

## 4. Konsistensi dan Keandalan

Desain ini mengikuti [ADR-0006](../architecture/adr/0006-checkout-and-event-reliability.md).

| Masalah | Mekanisme | Kebutuhan |
|---|---|---|
| Oversell stok terakhir | Catalog mereservasi dengan update bersyarat `on_hand - reserved >= quantity` dalam satu transaksi | NFR-REL-04, FR-ORD-03 |
| Pembeli mengirim checkout dua kali | `Idempotency-Key` per pembeli; `orderId` ditetapkan sebelum Catalog dipanggil, sehingga retry memakai reservasi yang sama. Body berbeda untuk key sama mendapat `409 IDEMPOTENCY_CONFLICT`; request kedua saat yang pertama masih berjalan mendapat `409 REQUEST_IN_PROGRESS` | NFR-REL-03 |
| Proses mati di antara simpan order dan kirim event | Transactional outbox: order dan event ditulis dalam satu transaksi. Event dikirim setelah respons (`ctx.waitUntil`); Cron per menit mengirim ulang yang tertinggal | NFR-REL-05 |
| Event Payment terkirim dua kali | Inbox `(consumer_name, event_id)` unik dalam transaksi yang sama dengan perubahan order | NFR-REL-03 |
| Cancel bersamaan dengan pembayaran sukses | Catalog menjadi penentu: jalur bayar memanggil `commit` lebih dulu, jalur cancel memanggil `release` lebih dulu. Hanya satu yang berhasil karena status reservasi berubah atomik dari `ACTIVE` | FR-ORD-06 |
| Reservasi gagal disimpan sebagai order | Kompensasi `release`; jika ikut gagal, Cron Catalog membersihkan reservasi setelah `commitDeadline` | FR-ORD-06 |
| Pembayaran tiba setelah stok dilepas | Order ditandai `requiresReconciliation`, tidak dipenuhi diam-diam | ADR-0006 |
| Event gagal diproses | `retry()` untuk gangguan sementara (5 kali, jeda 30 detik), lalu DLQ `payment-events-dlq`. Event yang bentuknya salah dicatat tanpa isi lalu `ack()` | NFR-REL-02 |

Batas waktu: pembeli punya 15 menit (`expiresAt`). Catalog masih menerima `commit` sampai `commitDeadline` = `expiresAt` + 10 menit, karena webhook dan event dapat tiba setelah pembeli membayar di menit terakhir. Payment harus membuat transaksi provider yang kedaluwarsa pada `expiresAt`, sehingga masa tenggang tidak membuka pembayaran baru. Batas ini perlu diperiksa pada implementasi Xendit sebelum uji online.

## 5. Strategi Keamanan

| Ancaman | Kontrol di Order | Bukti |
|---|---|---|
| Pemanggil tanpa identitas atau token palsu | Order memverifikasi JWT sendiri, tidak hanya mengandalkan gateway: RS256 saja, `iss` dan `aud` tetap, klaim `sub`, `role`, `scope`, `iat`, `exp` wajib, umur token maksimal 15 menit, `typ` harus `JWT` | `packages/security`, `tests/order-api.test.ts` (NFR-SEC-02) |
| Membaca atau mengubah order orang lain (BOLA) | Pembeli hanya melihat ordernya, seller hanya order tokonya. Order milik orang lain dijawab `404`, sama dengan order yang tidak ada, agar keberadaannya tidak bocor | NFR-SEC-03 |
| Peran salah untuk aksi | Gateway membatasi role per route; Order memeriksa ulang (cancel/complete hanya pembeli pemilik, ship hanya seller pemilik toko) dan menjawab `403` | `tests/order-api.test.ts` |
| Manipulasi harga dari klien | Klien hanya mengirim `productId` dan `quantity`. Harga, nama, toko dan pemilik toko diambil dari Catalog saat reservasi lalu disimpan sebagai snapshot | FR-ORD-02 |
| Payload besar atau tidak sesuai | Body maksimal 64 KiB (`413`), hanya `application/json` (`415`), maksimal 20 item, quantity 1 sampai 100, satu toko per order | OpenAPI Order |
| Banjir request | Rate limit di gateway per pemanggil dengan counter Durable Object (`429 RATE_LIMITED`) | NFR-PERF-01 |
| Akses langsung ke Worker Order | `workers_dev` dan `preview_urls` dimatikan; Order hanya dapat dicapai lewat service binding gateway. Consumer queue tidak memiliki URL publik | NFR-SEC-01 |
| Penyalahgunaan API stok internal | Order meminta token Client Credentials ke Auth dengan scope `reserve:stock commit:stock release:stock`; Catalog memeriksa scope. Secret client disimpan sebagai secret Worker dan Auth hanya menyimpan hash SHA-256 | [kontrak internal](../architecture/contracts.md#6-kontrak-internal-catalog) |
| Kebocoran database | Database Order terpisah. Worker memakai role `umkm_order_runtime` dengan hak minimum: tidak dapat membuat tabel, membaca riwayat migrasi, menghapus order atau mengubah item. Koneksi memakai TLS `sslmode=verify-full` | NFR-SEC-06, [README Order](../../services/order/README.md#database) |
| Secret masuk repository | Secret hanya di `.dev.vars` (diabaikan Git) dan secret store Cloudflare. Script deploy menolak URL database yang tidak pooled, tanpa `verify-full`, atau dipakai bersama Auth/Catalog | NFR-SEC-08, `tests/order-deployment-config.test.ts` |
| Informasi sensitif di respons atau log | Error memakai bentuk tetap `{ code, message, correlationId }` tanpa stack trace. Log event hanya mencatat `eventId` dan kode error, bukan isi event. Order tidak menyimpan email pembeli | NFR-SEC-10 |
| Respons tersimpan di cache bersama | Semua respons memakai `Cache-Control: no-store` dan `X-Content-Type-Options: nosniff` | `src/index.ts` |

Temuan saat menyiapkan database: role yang dibuat lewat Console, CLI atau API Neon otomatis menjadi anggota `neon_superuser` dan dapat membaca serta menulis semua tabel. Role runtime Order karena itu dibuat dengan SQL, lalu hak minimumnya diverifikasi dengan percobaan query yang harus ditolak.

## 6. Trade-off Arsitektur

| Keputusan | Yang didapat | Yang dikorbankan | Alasan menerima |
|---|---|---|---|
| Event, bukan panggilan langsung ke Payment | Checkout tidak bergantung pada Payment dan provider pembayaran | Status order eventual consistent; ada jeda beberapa detik setelah bayar. Perlu outbox, inbox, DLQ dan penanganan urutan event | Diwajibkan topik; kegagalan pembayaran tidak boleh menghentikan penjualan |
| Reservasi sinkron ke Catalog | Tidak ada oversell; pembeli langsung tahu stok habis | Checkout ikut gagal (`503`) jika Catalog tidak tersedia | Oversell lebih merugikan UMKM daripada checkout yang harus diulang |
| HTTP lewat service binding, bukan gRPC | Satu toolchain HTTP/JSON, kontrak OpenAPI internal, tidak lewat internet publik | Tidak ada tipe biner dan streaming gRPC | Hanya satu panggilan internal; Workers tidak menjalankan server gRPC |
| Order memverifikasi JWT sendiri | Pertahanan berlapis jika gateway salah konfigurasi | Verifikasi dilakukan dua kali per request | Biaya verifikasi RS256 kecil dibanding risiko BOLA |
| Satu toko per order, tanpa keranjang | Satu reservasi, satu pembayaran, satu pengiriman per order; siklus status sederhana | Pembeli yang membeli dari beberapa toko menghasilkan beberapa order. Keranjang frontend (FR-ORD-01) membaginya menjadi satu checkout per toko | Menjaga MVP selesai sebelum code freeze |
| Cron per menit untuk relay, expiry dan penyelesaian otomatis | Tidak perlu worker latar belakang terpisah; menutup celah jika `waitUntil` gagal | Event dapat tertunda sampai sekitar satu menit; memakai satu dari lima slot Cron paket gratis | Dalam batas paket gratis Cloudflare (ADR-0006 butir 6) |
| Database dan role sendiri | Kebocoran satu service tidak membuka data service lain | Tidak ada join lintas service; laporan gabungan harus lewat API | Prinsip kepemilikan data microservices (sesi 01) |

## 7. Pengujian

| Lapisan | Berkas | Isi |
|---|---|---|
| Unit dan API | `tests/order.test.ts`, `tests/order-api.test.ts` | Validasi input, idempotensi, dua pembeli berebut stok terakhir, Catalog mati, kompensasi, BOLA, peran, konfigurasi hilang menjawab `503`, alur lewat gateway asli dengan PGlite dan mock Catalog |
| Integrasi | `tests/order-lifecycle.test.ts`, `tests/catalog-order-contract.test.ts` | Checkout dan cancel terhadap endpoint token Auth dan reservasi Catalog asli; kesesuaian kontrak internal |
| Event | `tests/order-events.test.ts` | Validasi event Payment sama dengan JSON Schema, inbox, redelivery, pembayaran terlambat |
| Database | `tests/order-migration.test.ts` | Skema dan constraint migrasi |
| Kontrak | `tests/order-openapi.test.ts` | OpenAPI valid, setiap error punya contoh dengan kode |
| Postman | `postman/order.postman_collection.json`, `tests/order-postman.test.ts` | 22 request lewat gateway; Newman menjalankannya di CI dan dapat diarahkan ke deployment online |
| Deployment | `tests/order-deployment-config.test.ts` | Konfigurasi production dan validasi secret |

Sistem kami diuji Kelompok E melalui URL deployment dan akun uji. Skenario yang perlu mereka jalankan untuk Order: stok terakhir dibeli bersamaan, retry checkout dengan key sama, cancel setelah bayar, order kedaluwarsa, serta akses order milik akun lain.

## 8. Batasan dan Pekerjaan Lanjutan

- Smoke test online memakai buyer simulasi. Bambang mengonfirmasi alur buyer asli berhasil, tetapi bukti screenshot belum dilampirkan. Koleksi Postman Order belum dijalankan terhadap deployment dengan akun uji.
- Alur bayar penuh (Xendit Test Mode sampai `PAID`) menunggu kode Xendit dan deployment Payment.
- Refund otomatis untuk pembayaran terlambat di luar lingkup; ditangani operator di dashboard provider (Test Mode).
- mTLS antar service tidak didemonstrasikan (NFR-SEC-09). Service binding sudah tidak melewati internet publik, dan Client Credentials memberi identitas service di lapisan aplikasi.

## Referensi

- [SRS](../requirements/srs.md): FR-ORD-02 sampai 10, NFR-SEC-01 sampai 10, NFR-REL-01 sampai 05
- [ADR-0004](../architecture/adr/0004-order-payment-event-driven.md), [ADR-0006](../architecture/adr/0006-checkout-and-event-reliability.md), [ADR-0009](../architecture/adr/0009-seller-onboarding-and-order-completion.md)
- [README Order](../../services/order/README.md), [OpenAPI Order](../../services/order/openapi.yaml), [katalog event](../architecture/events.md), [kontrak integrasi](../architecture/contracts.md)
- Sam Newman, *Building Microservices*, 2nd Ed., O'Reilly, 2021
- Leonard Richardson dan Sam Ruby, *RESTful Web APIs*, O'Reilly, 2013
- Cloudflare, [Service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/) dan [Queues](https://developers.cloudflare.com/queues/)
