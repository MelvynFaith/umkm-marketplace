# Serah-terima sesi 12: Order

Panduan ini untuk Kelompok E yang menguji Order Service lewat Gateway. Akses akun, Gateway dan Auth mengikuti [serah-terima Auth + Gateway](../session-12-auth-gateway/README.md). Pemilik Order: Efraim Melvyn Rafelino Lahai.

## Status kesiapan

| Bagian | Status |
|---|---|
| Route `/orders*` di Gateway production | Terpasang sejak 2026-11-12 setelah [PR #54](https://github.com/MelvynFaith/umkm-marketplace/pull/54) di-deploy (Worker `umkm-order` lengkap, termasuk antrean event dan Cron per menit) |
| Database Order | Neon `umkm_order` sudah dimigrasikan; Worker memakai role runtime dengan hak minimum |
| Checkout, baca, cancel | Siap diuji. Koleksi Order lulus terhadap Gateway production pada 2026-11-14 dengan akun Google asli (lihat [hasil run online](#hasil-run-online-2026-11-14)) |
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

### Toko dan produk uji

| Data | Nilai |
|---|---|
| Toko | Toko Uji Order, `36f93971-fd98-429d-83c5-dbc53d064495` |
| Produk | Produk Uji Order (Makanan), `dcd68d7b-f6de-480f-920f-ddec7eb64e44` |
| Harga dan stok awal | Rp10.000, `onHand` 10 |

Toko ini dimiliki akun seller pemilik Order dan dipakai untuk run regresi. Penguji dapat memakai produknya sebagai `other_shop_product_id`. Skenario seller (membaca order toko, `ship`) memerlukan akun seller penguji dengan toko sendiri, yang dibuat lewat pengajuan seller di website lalu disetujui admin.

Reset: batalkan order uji yang masih `PENDING_PAYMENT` agar reservasi lepas. Jika `onHand` berubah, pemilik toko mengembalikannya ke 10 lewat halaman seller.

### Panduan akun dan data Catalog untuk Kelompok E

Kelompok E mendaftar/login dengan akun Google mereka sendiri dan menguji alur autentikasi mereka; tugas Catalog adalah menyediakan panduan penggunaan. Catalog tidak membuat, memverifikasi, atau memprovisi akun. Alur pengguna:

1. Buka [website](https://umkm-frontend.bambangh31-umkm-d.workers.dev/) dan daftar/login dengan akun Google penguji. Akun baru mendapat role buyer dari Auth; uji registrasi dan login merupakan bagian pengujian Auth Kelompok E.
2. Untuk menguji seller, ajukan role seller lewat menu **Pengajuan Seller** dan lanjutkan sesuai alur/persetujuan Auth yang disiapkan untuk pengujian. Setelah login ulang dan profil menunjukkan role seller, buka menu **Toko Saya** (`#/seller`).
3. Jika akun belum memiliki toko, masukkan nama pada **Buat toko pertama** lalu pilih **Buat toko**. Catat ID toko yang ditampilkan.
4. Di halaman **Toko Saya**, pilih **Tambah produk**. Isi nama, harga dalam rupiah integer, stok fisik, dan kategori. Untuk FOOD isi tanggal kedaluwarsa; untuk CLOTHING isi ukuran. Simpan ID produk dari respons/halaman dan gunakan fixture itu untuk checkout.
5. Untuk stok terakhir, buat produk FOOD terpisah dengan stok 1. Untuk alur pembayaran, buat produk lain dengan stok cukup. Jangan gunakan produk bersama `Toko Uji Order` sebagai data milik seller sendiri.

Belum ada shop/product ID khusus Kelompok E yang tercatat; `Toko Uji Order` di atas tetap merupakan fixture regresi Order milik seller lain, bukan fixture seller Kelompok E.

Pemeriksaan read-only Neon production pada 2026-11-16 menemukan data demo bersama berikut. Data ini dapat dipakai untuk menelusuri katalog; stok dan kepemilikan bukan khusus Kelompok E. Jangan jalankan skenario yang mengubah stok tanpa koordinasi dan reset yang disepakati.

| Shop ID | Product ID | Kategori | Stok saat diperiksa | Catatan |
|---|---|---|---|---|
| `shop-d` | `demo-food-01` | FOOD | `onHand=11`, `reserved=0` | Seed demo bersama |
| `shop-other` | `demo-clothing-01` | CLOTHING | `onHand=9`, `reserved=0` | Seed demo bersama |
| `36f93971-fd98-429d-83c5-dbc53d064495` | `dcd68d7b-f6de-480f-920f-ddec7eb64e44` | FOOD | `onHand=10`, `reserved=0` | Toko uji Order; bukan milik seller Kelompok E |

Shop/product ID khusus Kelompok E belum dibuat. Toko khusus dan skenario seller memerlukan akun seller uji yang sudah berstatus seller; tidak ada shop/product yang dibuat atau baris data Catalog yang diubah saat pemeriksaan.

Neon juga mencatat toko `shop-dapur-saji` (Dapur Saji) dan `shop-sandang-sora` (Sandang Sora), masing-masing tanpa produk saat diperiksa. Belum terverifikasi apakah salah satunya milik seller Kelompok E; jangan gunakan sebagai fixture Kelompok E sebelum pemilik mengonfirmasi. Tidak ada product ID Kelompok E yang tersedia.

Pada 2026-11-16, `umkm_catalog_runtime` terverifikasi aktif (`LOGIN`) dengan hak least-privilege dan koneksi `@neondatabase/serverless` terlihat pada `pg_stat_activity` setelah health check Catalog. Deployment Catalog terbaru `a6d0ae32` berstatus 100% Ready; Workers Logs enabled. Production check lulus 8 pemeriksaan. Kode request log JSON dari PR #94 sudah terdeploy, tetapi contoh baris tidak dapat diambil karena halaman Logs Cloudflare gagal memuat modul (403). Migration 003 menghasilkan 9 seed FOOD dan 9 CLOTHING; tidak ada migration ledger untuk memverifikasi waktu eksekusi. Pemeriksaan tidak mengubah shop/product rows.

| Fixture yang disarankan | Data awal | Kegunaan |
|---|---|---|
| Toko `Kelompok E - Catalog Test Shop` | Dibuat oleh seller uji terverifikasi; catat shop ID setelah berhasil | Batas ownership untuk seller dan order |
| Produk `CAT-E-Low-Stock` | FOOD, harga Rp1.000, stok 1, expiry 2027-12-31 | Checkout bersamaan, stok terakhir, reservasi dan pelepasan |
| Produk `CAT-E-Paid-Flow` | CLOTHING, harga Rp15.000, stok 5, size M | Pembayaran Xendit Test Mode setelah implementasi/deploy siap, commit idempoten dan shipping |
| Produk toko `Toko Uji Order` | Produk Uji Order, `dcd68d7b-f6de-480f-920f-ddec7eb64e44`, stok awal 10 | Hanya sebagai `other_shop_product_id` untuk uji checkout lintas toko; jangan dipakai sebagai fixture produk milik seller Kelompok E |

Saat tahap pengujian dimulai, seller Kelompok E membuat fixture tersebut lewat alur di atas lalu menyimpan shop/product ID pada environment Postman privat Kelompok E. Jangan masukkan token atau credential ke Git, issue, laporan publik, atau chat. Catat stok awal dan perubahan yang memang diharapkan agar reset hanya dilakukan pada fixture tersebut. Catalog sudah menyediakan mutasi `createShop` dan `createProduct`; akun dan data khusus penguji disiapkan oleh Kelompok E saat fase uji, bukan diprovisi owner Catalog.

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
- Setelah provider pembayaran online disepakati dan siap: lakukan pembayaran uji, pastikan order menjadi `PAID`, cancel ditolak, seller mengirim, buyer menyelesaikan. Provider yang dipilih adalah Xendit Test Mode; kode terbaru dari Benaya, deployment Payment dan bukti pembayaran/callback/commit stok masih menunggu.

### Edge case Catalog untuk test plan Kelompok E

Ini adalah skenario usulan untuk dimasukkan ke test plan independen Kelompok E, bukan hasil eksekusi atau pengganti persetujuan mereka. Gunakan hanya fixture di atas; skenario yang menyebut pembayaran menunggu kode integrasi Xendit, deployment Payment, dan lingkungan Test Mode yang siap.

| ID | Skenario dan langkah utama | Hasil yang diharapkan |
|---|---|---|
| CAT-E-01 | Dua checkout serentak membeli stok terakhir `CAT-E-Low-Stock` | Tepat satu checkout berhasil; lainnya `409 STOCK_CONFLICT`. `onHand` tetap 1, `reserved` tidak melebihi 1, dan `available` menjadi 0. |
| CAT-E-02 | Setelah satu checkout kalah pada perebutan stok, buyer yang checkout-nya berhasil membatalkan order | Checkout yang kalah tidak menahan stok. Pembatalan melepas reservasi tepat satu kali; `onHand` tidak turun dan `available` kembali ke stok awal. Ulangi pembatalan untuk memastikan tidak ada perubahan stok kedua. |
| CAT-E-03 | Selesaikan pembayaran uji order `CAT-E-Paid-Flow`, lalu ulangi webhook/event pembayaran sukses | Setelah provider dan Payment tersedia, order menjadi `PAID`; Catalog mengurangi `onHand` sebesar jumlah yang dibayar dan mengembalikan `reserved` ke nilai sebelumnya. Delivery berulang tidak mengurangi stok lagi. |
| CAT-E-04 | Perlombaan pembatalan dengan pembayaran sukses untuk satu order | Hanya satu transisi stok yang berlaku. Jika release menang, commit terlambat tidak mengurangi stok dan order perlu rekonsiliasi; jika commit menang, cancel ditolak. Tidak ada stok negatif atau pengurangan/pengembalian ganda. |
| CAT-E-05 | Biarkan order tidak dibayar melewati `commitDeadline` (sekitar 25 menit), lalu coba pembayaran terlambat | Cron melepas reservasi setelah deadline. Pembayaran terlambat tidak mengambil stok yang sudah dilepas dan ditandai untuk rekonsiliasi; laporkan ke owner Order/Payment. |
| CAT-E-06 | Seller mencoba menghapus produk dengan reservasi aktif; jika operator menyediakan partner key khusus, partner juga mencoba menyetel stok di bawah `reserved` | Catalog menolak perubahan/penghapusan dan tidak mengubah stok atau produk. Setelah reservasi dilepas, hanya owner yang boleh mengelola produknya. |

Jangan menjalankan uji beban terhadap Gateway production tanpa koordinasi. Batas Gateway 20 request per 10 detik berlaku per IP dan identitas.

## Reset data

- Order yang dibuat dapat dibatalkan buyer selama masih `PENDING_PAYMENT`; stok kembali saat itu juga.
- Order yang dibiarkan menjadi `EXPIRED` sendiri.
- Order yang ditandai `requiresReconciliation` (pembayaran terlambat) ditangani pemilik Order dan Payment; laporkan ID order-nya.
- Order tidak dihapus dari database; riwayat tetap ada untuk penelusuran.

Script `scripts/tester-data.mjs` menyiapkan dan mengembalikan data uji lewat gateway production. Token adalah access token login Google milik penguji sendiri, diisi lewat environment dan tidak dicetak.

```bash
SELLER_TOKEN=... node scripts/tester-data.mjs seed
BUYER_TOKEN=... SELLER_TOKEN=... node scripts/tester-data.mjs reset
```

- `seed` membuat produk "Produk Uji Kelompok E" (CLOTHING, Rp15.000) di toko seller dengan `onHand` 10. Jika produk sudah ada, `onHand` dikembalikan ke 10. Nama dan stok dapat diubah dengan `TEST_PRODUCT_NAME` dan `TEST_PRODUCT_STOCK`.
- `reset` membatalkan semua order `PENDING_PAYMENT` milik buyer sehingga reservasinya lepas, lalu menjalankan `seed` jika `SELLER_TOKEN` diisi.
- Seller harus sudah disetujui admin dan memiliki toko. Order yang sudah `PAID` tidak dapat dibatalkan dan tidak diubah oleh script ini.
- Script memberi jeda 600 ms antar-request agar tidak terkena rate limit gateway.

## Hasil run online 2026-11-14

Koleksi Order dijalankan dengan Newman terhadap Gateway production pada 2026-11-14 pukul 22.41 sampai 22.42 WIB, dengan jeda 600 ms antar-request. Token berasal dari login Google asli: Buyer A dan Buyer B berbeda akun, ditambah seller pemilik toko uji. Token tidak disimpan.

| Bagian | Hasil |
|---|---|
| Ringkasan | 22 request dan 51 assertion lulus, 0 gagal; durasi 22,3 detik; rata-rata respons 310 ms (86 sampai 911 ms) |
| 01 Checkout | Health 200; tanpa token 401; tanpa `Idempotency-Key` 400; seller checkout 403; harga dari klien 400; dua toko 400 `MULTIPLE_SHOPS`; stok kurang 409; order dibuat 201 `PENDING_PAYMENT` dengan harga Catalog; replay 201 dengan `Idempotent-Replayed`; key sama body berbeda 409 |
| 02 Pembacaan dan kepemilikan | Detail buyer 200 dengan `Cache-Control: no-store`; Buyer B 404; seller toko 200 dengan tautan `self` saja; daftar Buyer A memuat order, daftar Buyer B tidak; `limit=51` ditolak 400 |
| 03 Transisi status | `ship` sebelum bayar 409; seller cancel 403; `complete` sebelum dikirim 409; Buyer B cancel 404; Buyer A cancel 200 `CANCELLED`; cancel ulang 200 tanpa efek |
| Stok | Order uji `ca5f2a78-01f0-4a76-b4ff-4af89357e096` dibatalkan. Setelah run, produk uji kembali `onHand` 10, `reserved` 0, `available` 10 |

Run ini tidak mencakup pembayaran, `ship` dari `PAID` dan `complete`, karena Payment belum online.

### Rebutan stok terakhir dan expiry

Pemeriksaan lanjutan pada 2026-11-14 pukul 23.00 sampai 23.26 WIB memakai skrip Node terhadap Gateway production dengan akun yang sama. Stok produk uji diubah menjadi 1 sebelum uji, lalu dikembalikan ke 10 sesudahnya.

| Pemeriksaan | Hasil |
|---|---|
| Rebutan unit terakhir, 3 putaran | Buyer A dan Buyer B mengirim `POST /orders` bersamaan dengan key berbeda. Setiap putaran: tepat satu `201` dan satu `409 STOCK_CONFLICT`; selama reservasi `reserved` 1 dan `available` 0, tidak ada oversell. Pemenang putaran 1 dan 2 membatalkan ordernya dan stok kembali `available` 1 |
| Kepemilikan order belum dibayar | Order putaran 3 (`44f46e87-0e5e-4469-99a1-36b0bdc7f8f1`, Buyer B): pemilik `200` dengan tautan `self`, `pay`, `cancel`; Buyer A `404`; seller toko `200` dengan `self` saja dan order ada di daftar seller |
| Expiry | Dibuat 16.00.17 UTC, `expiresAt` 16.15.16, `commitDeadline` 16.25.16. Cron mengubah status menjadi `EXPIRED` pada 16.25.24 dan reservasi lepas paling lambat 16.25.32 |
| Setelah expiry | Detail hanya memiliki tautan `self`; cancel ditolak `409 INVALID_TRANSITION`; order muncul pada `GET /orders?status=EXPIRED` |

## Checklist penyerahan

- [x] Kontrak OpenAPI dengan contoh error, koleksi Postman dan environment tanpa token tersedia.
- [x] Database Order production dibuat dan dimigrasikan.
- [x] Deploy Worker Order lengkap dan pasang binding `ORDER` di Gateway (#54).
- [x] Jalankan koleksi Order terhadap Gateway production dan catat hasilnya (2026-11-14).
- [x] Siapkan toko dan produk untuk regresi Order beserta cara reset; fixture khusus seller Kelompok E tetap perlu diverifikasi/dibuat.
- [ ] Sepakati slot akun Buyer A/B dan seller penguji bersama pemilik Auth.
- [ ] Perbarui status pembayaran setelah Payment online.

## Melaporkan masalah

Sertakan method dan path tanpa token, waktu, status HTTP, kode error, `correlationId`, `orderId`, peran akun, dan langkah reproduksi. Gunakan issue bug sesuai [CONTRIBUTING](../../../CONTRIBUTING.md) dengan komponen **Order Service**. Jangan menaruh token atau data akun pada issue.
