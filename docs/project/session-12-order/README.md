# Serah-terima sesi 12: Order

Panduan ini untuk Kelompok E yang menguji Order Service lewat Gateway. Akses akun, Gateway dan Auth mengikuti [serah-terima Auth + Gateway](../session-12-auth-gateway/README.md). Pemilik Order: Efraim Melvyn Rafelino Lahai.

## Status kesiapan

| Bagian | Status |
|---|---|
| Route `/orders*` di Gateway production | Terpasang sejak 2026-11-12 setelah [PR #54](https://github.com/MelvynFaith/umkm-marketplace/pull/54) di-deploy (Worker `umkm-order` lengkap, termasuk antrean event dan Cron per menit) |
| Database Order | Neon `umkm_order` sudah dimigrasikan; Worker memakai role runtime dengan hak minimum |
| Checkout, baca, cancel | Siap diuji. Smoke test online dengan buyer simulasi lulus untuk daftar, detail, checkout, replay idempotency, cancel dan pengembalian stok. Bambang mengonfirmasi alur buyer asli berhasil; bukti screenshot belum dilampirkan |
| Keranjang dan checkout di website | Tersedia sejak [PR #63](https://github.com/MelvynFaith/umkm-marketplace/pull/63): keranjang per akun pada browser yang sama, dengan tombol checkout terpisah untuk setiap toko. Lihat [kelengkapan frontend](../frontend-completion.md) |
| Pembayaran sampai `PAID`, lalu ship dan complete | Menunggu deployment Payment. Tanpa Payment, order berhenti di `PENDING_PAYMENT` lalu menjadi `EXPIRED` |

Perbarui tabel ini saat status berubah. Jangan menganggap health `200` sebagai bukti checkout berjalan.

## Mulai dari sini

1. Base URL: `https://umkm-gateway.bambangh31-umkm-d.workers.dev`. Semua path di bawah relatif ke Gateway.
2. Kontrak lengkap: [OpenAPI Order](../../../services/order/openapi.yaml). Setiap respons error memiliki contoh beserta kode error-nya.
3. Koleksi Postman: [order.postman_collection.json](../../../postman/order.postman_collection.json) dan [environment online](../../../postman/order.online.postman_environment.json), dengan petunjuk di [README Postman](../../../postman/README.md#koleksi-order). Satu run membuat satu order lalu membatalkannya.
4. Desain dan alasan keputusan: [dokumen desain Order](../../design/order-service.md).

## Akun dan data uji

Token diperoleh dari login Google online sesuai slot akun di panduan Auth + Gateway. Order memerlukan slot berikut:

| Kebutuhan | Kegunaan |
|---|---|
| Buyer A | Checkout, baca, cancel, complete |
| Buyer B (akun Google berbeda) | Memastikan order Buyer A tidak terlihat dan tidak dapat diubah (BOLA) |
| Seller pemilik toko uji | Membaca order tokonya dan menandai `SHIPPED` |
| Produk toko uji, stok 1 sampai 99 | `product_id` pada environment Postman; stok kecil membuat skenario stok habis mudah diuji |
| Produk dari toko lain | `other_shop_product_id`, untuk penolakan order lintas toko |

Gunakan hanya toko dan produk uji. Data Catalog production dipakai bersama, sehingga checkout pada produk toko lain mengurangi stok yang terlihat oleh pengguna sungguhan selama reservasi aktif.

## Peta endpoint

| Method dan path | Peran | Catatan |
|---|---|---|
| `POST /orders` | buyer | Wajib header `Idempotency-Key` berupa UUID dan `Content-Type: application/json`. Body hanya `items[]` berisi `productId` dan `quantity` |
| `GET /orders` | buyer, seller | Buyer melihat ordernya, seller melihat order tokonya. `limit` 1 sampai 50, `cursor` dari `pageInfo.nextCursor`, filter `status` opsional |
| `GET /orders/{orderId}` | buyer pemilik, seller toko | Order milik orang lain dijawab `404` |
| `POST /orders/{orderId}/cancel` | buyer pemilik | Hanya dari `PENDING_PAYMENT` |
| `POST /orders/{orderId}/ship` | seller toko | Hanya dari `PAID` |
| `POST /orders/{orderId}/complete` | buyer pemilik | Hanya dari `SHIPPED`; otomatis 3 hari setelah dikirim |

Respons order memuat `_links` sesuai status dan peran. Tautan `pay` menuju Payment dan belum berfungsi sebelum Payment online.

Checkout dari keranjang website memanggil endpoint yang sama. Keranjang dikelompokkan per toko, dan setiap tombol checkout toko mengirim satu `POST /orders` dengan `Idempotency-Key` sendiri. Jika respons hilang, website mengulang dengan key yang sama sehingga order tidak ganda. Harga dan stok tetap ditentukan Order dan Catalog, bukan keranjang.

## Aturan yang diharapkan

- Harga, nama produk dan toko diambil dari Catalog. Field lain di body, misalnya `unitPrice`, ditolak `400 BAD_REQUEST`.
- Satu order berisi produk dari satu toko, maksimal 20 item, `quantity` 1 sampai 100, body maksimal 64 KiB.
- Batas bayar 15 menit (`expiresAt`). Order yang tidak dibayar menjadi `EXPIRED` setelah `commitDeadline` (`expiresAt` + 10 menit) melalui Cron per menit, dan stoknya kembali.
- Mengulang `POST /orders` dengan key dan body yang sama mengembalikan order yang sama (`201`, header `Idempotent-Replayed: true`). Key sama dengan body berbeda: `409 IDEMPOTENCY_CONFLICT`.
- Aksi yang diulang pada status tujuan menjawab `200` tanpa efek tambahan.
- Status tidak pernah mundur: order `PAID` tidak dapat dibatalkan, dan order `CANCELLED` atau `EXPIRED` tidak menjadi `PAID`.

## Kode error

Semua error berbentuk `{ "error": { "code", "message", "correlationId" } }`.

| HTTP | Kode | Kapan |
|---|---|---|
| 400 | `BAD_REQUEST` | Body atau parameter tidak valid |
| 400 | `IDEMPOTENCY_KEY_REQUIRED` | Header `Idempotency-Key` tidak ada atau bukan UUID |
| 400 | `PRODUCT_NOT_FOUND`, `MULTIPLE_SHOPS` | Ditolak Catalog |
| 401 | `UNAUTHENTICATED` | Token tidak ada, rusak atau kedaluwarsa |
| 403 | `FORBIDDEN` | Peran tidak diizinkan untuk aksi |
| 404 | `NOT_FOUND` | Order tidak ada atau bukan milik pemanggil |
| 409 | `STOCK_CONFLICT` | Stok tidak cukup |
| 409 | `IDEMPOTENCY_CONFLICT`, `REQUEST_IN_PROGRESS` | Key dipakai untuk body lain, atau request pertama masih diproses |
| 409 | `INVALID_TRANSITION` | Aksi dari status yang salah |
| 413 | `BODY_TOO_LARGE` | Body lebih dari 64 KiB |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | Bukan `application/json` |
| 429 | `RATE_LIMITED` | Batas Gateway terlampaui; ikuti `Retry-After` |
| 503 | `CATALOG_UNAVAILABLE` | Catalog tidak dapat dihubungi; ulangi dengan `Idempotency-Key` yang sama |

## Skenario yang disarankan

- Dua buyer membeli unit terakhir bersamaan: tepat satu order dibuat, yang lain `409 STOCK_CONFLICT`.
- Keranjang berisi produk dari dua toko: checkout satu toko membuat satu order, dan produk toko lain tetap ada di keranjang.
- Checkout diulang dengan key yang sama setelah timeout: tidak ada order atau reservasi ganda.
- Buyer B membaca, membatalkan atau menyelesaikan order Buyer A: `404`.
- Seller membaca order toko lain: tidak terlihat.
- Order tidak dibayar menjadi `EXPIRED` dan stok kembali. Butuh sekitar 25 menit.
- Setelah Payment online: bayar di Midtrans Sandbox, order menjadi `PAID`, cancel ditolak, seller mengirim, buyer menyelesaikan.

Jangan menjalankan uji beban terhadap Gateway production tanpa koordinasi. Batas Gateway 20 request per 10 detik berlaku per IP dan identitas.

## Reset data

- Order yang dibuat dapat dibatalkan buyer selama masih `PENDING_PAYMENT`; stok kembali saat itu juga.
- Order yang dibiarkan menjadi `EXPIRED` sendiri.
- Order yang ditandai `requiresReconciliation` (pembayaran terlambat) ditangani pemilik Order dan Payment; laporkan ID order-nya.
- Order tidak dihapus dari database; riwayat tetap ada untuk penelusuran.

## Checklist penyerahan

- [x] Kontrak OpenAPI dengan contoh error, koleksi Postman dan environment tanpa token tersedia.
- [x] Database Order production dibuat dan dimigrasikan.
- [x] Deploy Worker Order lengkap dan pasang binding `ORDER` di Gateway (#54).
- [ ] Jalankan koleksi Order terhadap Gateway production dan catat hasilnya.
- [ ] Siapkan slot Buyer B serta toko dan produk uji bersama pemilik Auth dan Catalog.
- [ ] Perbarui status pembayaran setelah Payment online.

## Melaporkan masalah

Sertakan method dan path tanpa token, waktu, status HTTP, kode error, `correlationId`, `orderId`, peran akun, dan langkah reproduksi. Gunakan issue bug sesuai [CONTRIBUTING](../../../CONTRIBUTING.md) dengan komponen **Order Service**. Jangan menaruh token atau data akun pada issue.
