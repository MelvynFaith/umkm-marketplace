# ADR-0009: Onboarding Seller dan Penyelesaian Order

- **Status:** Accepted (berlaku saat PR penerimaan ini disetujui kelompok)
- **Tanggal:** diusulkan 2026-10-30, diterima 2026-11-14
- **Pengambil keputusan:** Owner Order (Efraim Melvyn Rafelino Lahai) dan owner Auth + Gateway (Bambang Herlambang); owner Catalog (Benedictus Erlangga) untuk `createShop` dan kepemilikan toko; owner Payment (Benaya Nathanael Yeroham) untuk batas event
- **Kebutuhan terkait:** FR-AUTH-03, FR-AUTH-06 sampai 09, FR-CAT-01, FR-ORD-04, FR-ORD-09, FR-ORD-10, NFR-SEC-03, NFR-TEST-02

## Konteks

SRS v0.4 belum menjelaskan dua hal:

1. Bagaimana pengguna menjadi seller. Saat ini role seller berasal dari daftar JSON di konfigurasi Auth (`ACCOUNTS_JSON`, `GOOGLE_SELLERS_JSON`). Menambah seller berarti mengubah konfigurasi dan deploy ulang.
2. Siapa yang mengubah order `PAID` menjadi `COMPLETED`.

Sistem ditargetkan berkualitas produksi dan akan diuji Kelompok E, termasuk pengujian eskalasi hak akses.

## Opsi yang Dipertimbangkan

### Onboarding seller

1. Seller hanya dari data seed atau konfigurasi server.
2. Pengguna langsung menjadi seller saat membuat toko, tanpa persetujuan.
3. Pembeli mengajukan diri menjadi seller; admin menyetujui atau menolak.

### Penyelesaian order

1. Seller menandai `COMPLETED`.
2. Pembeli menandai `COMPLETED`.
3. Seller menandai `SHIPPED`; pembeli mengonfirmasi `COMPLETED`, atau sistem menyelesaikan otomatis setelah batas waktu.

## Keputusan

### Onboarding: opsi 3

- Auth menyimpan pengguna di database Neon miliknya (`auth_users`). Login Google pertama membuat pengguna `buyer`.
- Pembeli mengirim `POST /seller-applications` berisi nama dan deskripsi toko. Satu pengguna memiliki paling banyak satu pengajuan berstatus `PENDING`.
- Admin memakai `GET /admin/seller-applications`, lalu `POST /admin/seller-applications/{id}/approve` atau `/reject`. Persetujuan mengubah role pengguna menjadi `seller`.
- Admin dapat menangguhkan pengguna (`POST /admin/users/{id}/suspend`). Pengguna yang ditangguhkan tidak mendapat token baru.
- Perubahan role berlaku pada token berikutnya. Token lama tetap berlaku sampai kedaluwarsa, paling lama 15 menit. Jeda ini diterima dan didokumentasikan.
- Setelah disetujui, seller membuat toko lewat mutation Catalog `createShop`. Catalog memeriksa role `seller` dan scope `write:catalog` dari token, lalu constraint `owner_user_id UNIQUE` menjamin satu toko per seller. Auth dan Catalog tetap memiliki data masing-masing; tidak ada sinkronisasi data lintas service.
- Admin pertama ditetapkan lewat daftar Google subject di konfigurasi server (`ADMIN_GOOGLE_SUBJECTS`). Role tidak pernah dapat dipilih lewat request.
- Akun uji Kelompok E dibuat lewat alur yang sama oleh admin, sehingga data seed mengikuti jalur produksi.

Alasan: opsi 1 tidak dapat dipakai di produksi tanpa deploy ulang. Opsi 2 membuka eskalasi hak akses tanpa kontrol. Opsi 3 memberi alur yang dapat diaudit dan diuji, serta memisahkan identitas (Auth) dari data toko (Catalog).

### Penyelesaian order: opsi 3

```mermaid
stateDiagram-v2
    [*] --> PENDING_PAYMENT
    PENDING_PAYMENT --> PAID: payment.succeeded dan stok COMMITTED
    PENDING_PAYMENT --> CANCELLED: dibatalkan pembeli / payment.failed
    PENDING_PAYMENT --> EXPIRED: batas waktu / payment.expired
    PAID --> SHIPPED: seller pemilik toko
    SHIPPED --> COMPLETED: pembeli mengonfirmasi / otomatis 3 hari
```

- `POST /orders/{id}/ship`: hanya seller pemilik toko order, hanya dari `PAID`.
- `POST /orders/{id}/complete`: hanya pembeli pemilik order, hanya dari `SHIPPED`.
- Cron Trigger Order mengubah order `SHIPPED` yang berumur lebih dari 3 hari menjadi `COMPLETED`. Transisi memakai update bersyarat pada status agar konfirmasi pembeli dan cron tidak bentrok.
- Pembatalan hanya diizinkan pada `PENDING_PAYMENT`. Pembatalan setelah `PAID` memerlukan refund, yang berada di luar lingkup.

Alasan: setiap transisi dilakukan pihak yang memiliki informasinya. Seller tahu barang sudah dikirim; pembeli tahu barang sudah diterima. Batas waktu mencegah order tertahan selamanya. Seller tidak dapat menyelesaikan ordernya sendiri. Pola ini mengikuti praktik marketplace di Indonesia.

## Konsekuensi

- Positif: role seller dapat dikelola tanpa deploy ulang. Permukaan uji BOLA dan eskalasi hak akses jelas untuk Kelompok E. Semua status order memiliki pemicu.
- Negatif: Auth membutuhkan database, migrasi, dan endpoint admin. Order membutuhkan Cron Trigger. Frontend membutuhkan halaman pengajuan seller dan halaman admin.
- FR-ORD-04 berubah (`Changed`): status `SHIPPED` ditambahkan. Event `order.created`/`order.cancelled` tidak berubah; Payment tidak perlu mengetahui `SHIPPED`/`COMPLETED`.
- Dampak ke pengujian (Kelompok E sebagai penguji sistem D): pengujian mencakup buyer yang mencoba endpoint admin, seller yang mencoba `complete`, buyer lain yang mencoba `ship`/`complete`, dan token lama setelah penangguhan.

## Catatan Implementasi

Keputusan ini sudah berjalan di production sebelum diterima:

- Auth: database pengguna, pengajuan seller, persetujuan dan penolakan admin, serta penangguhan dideploy sejak 31 Oktober 2026 ([rancangan onboarding](../../../services/auth/design/onboarding.md)). Implementasi menambah reaktivasi pengguna (`POST /admin/users/{id}/reactivate` dan permintaan reaktivasi). Tambahan ini melengkapi penangguhan dan tidak mengubah keputusan di atas.
- Catalog: `createShop` memeriksa role dan scope, dan `owner_user_id` bersifat `UNIQUE`.
- Order: `ship`, `complete` dan penyelesaian otomatis 3 hari oleh Cron dideploy pada 12 November 2026 ([desain Order](../../design/order-service.md)).
- Transisi `PAID`, `SHIPPED` dan `COMPLETED` baru teruji lokal karena Payment belum online. Penerimaan ADR tidak menyatakan alur tersebut sudah terbukti online.
