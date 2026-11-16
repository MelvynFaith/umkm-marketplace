# Catalog Service - Fondasi Sesi 08

Stack: TypeScript, Hono, GraphQL Yoga, DataLoader, dan Neon serverless driver. SDL publik berada di [schema.graphql](schema.graphql); file itu diperiksa kesamaannya dengan SDL pada runtime melalui test. Kontrak REST reservasi internal dan sinkronisasi stok partner berada di [internal-openapi.yaml](internal-openapi.yaml). Skenario runnable tersedia pada [koleksi Postman Catalog Lifecycle](../../postman/catalog-lifecycle.postman_collection.json) dan dijalankan bersama koleksi sesi 08 lewat `npm run postman:test`. `npm test` juga menjalankan [tes integrasi Catalog langsung](../../tests/catalog-live-integration.test.ts): client Catalog milik Order memanggil Worker Catalog nyata dengan penyimpanan memory; hanya penerbit token Client Credentials yang disediakan fixture test.

## Perilaku yang Sudah Diimplementasikan

- `GET /health`: status proses dan mode penyimpanan, bukan pemeriksaan koneksi database.
- `POST /graphql`: query katalog dan introspection publik. Jika header Authorization dikirim, token harus valid; token invalid tidak diturunkan menjadi akses anonim.
- Interface `Product` memiliki tipe `FoodProduct` dengan expiryDate dan `ClothingProduct` dengan size. Toko, produk dan stok dapat dibaca dalam satu query; relasi toko memakai DataLoader per request.
- Query produk mendukung filter kategori, toko, rentang harga, serta cursor pagination; first default 20, maksimum 50.
- Query `myShop` memerlukan seller dengan scope `write:catalog` dan mengembalikan toko milik subject token, termasuk jika toko belum memiliki produk. Query mengembalikan `null` bila seller belum memiliki toko.
- Query `myProducts` memerlukan seller dengan scope `write:catalog` dan memfilter produk berdasarkan pemilik toko di penyimpanan sebelum pagination. Parameter pemilik tidak diterima dari klien.
- Mutation `createShop(input)` memerlukan seller dengan scope `write:catalog`, mengambil pemilik dari subject token, memangkas nama, dan menolak toko kedua untuk seller yang sama.
- Mutation `updateMyShop(input)` mengubah nama toko berdasarkan pemilik dari token; pemanggil tidak dapat memilih atau mengubah toko milik seller lain.
- Mutation `createProduct(input)` memerlukan pemilik toko dengan scope `write:catalog`; harga/stok berupa integer nonnegatif dan atribut produk mengikuti kategori FOOD atau CLOTHING.
- Mutation `deleteProduct(id)` melakukan soft delete, menyembunyikan produk dari query publik, dan menolak penghapusan selama ada reservasi `ACTIVE`.
- Mutation `updateProduct(input)` memerlukan seller, scope write:catalog, dan userId pemilik toko dari penyimpanan. Header shop/role dari klien tidak menjadi otoritas.
- `POST /internal/reservations`, `/commit`, dan `/release` memerlukan token Client Credentials dengan role `service`, audience `umkm-api`, dan scope per operasi. Route ini tidak diterbitkan gateway. Reserve menggabungkan productId duplikat, membatasi seluruh item pada satu toko, dan membandingkan replay secara kanonis.
- Reservasi mempertahankan stok selama 15 menit; commit diterima sampai `commitDeadline` (25 menit sejak dibuat). Commit mengurangi `onHand` dan `reserved`; release/expiry hanya mengurangi `reserved`. Cron tiap menit membersihkan reservasi yang melewati deadline.
- `PATCH /partner/products/:id/stock` hanya menerima body `{"onHand":10}`. API key harus valid, memiliki scope write:stock, belum expired/dicabut, dan terikat toko produk. Penulisan stok tidak boleh di bawah reserved.
- Admin mengelola key melalui mutation `issuePartnerKey`, `rotatePartnerKey`, dan `revokePartnerKey` pada `/graphql`. Mutation memerlukan JWT role `admin`; scope satu-satunya adalah `write:stock`, dan expiry harus berupa ISO 8601 UTC lebih dari sekarang serta maksimal 90 hari. Key mentah hanya dikembalikan pada respons issue/rotate; simpan saat itu karena Catalog hanya menyimpan hash SHA-256. Rotasi dan pencabutan langsung membatalkan key sebelumnya.
- Input body dibatasi 64 KiB. Query biasa dibatasi depth 8 dan cost 1.000; perkalian ukuran halaman, alias dan fragment dihitung. Introspection mempunyai budget terpisah yang menerima query standar Apollo Sandbox.

HTTP error memakai `error.code`, `message`, dan `correlationId`. Error resolver GraphQL berada di `errors[]` walaupun HTTP 200; periksa body respons.

## Contoh GraphQL

```graphql
query {
  myShop { id name }
}
```

```graphql
query {
  products(first: 20, filter: { category: FOOD }) {
    nodes {
      id name price currency available
      shop { id name }
      ... on FoodProduct { expiryDate }
    }
    pageInfo { hasNextPage endCursor }
  }
}
```

```graphql
mutation {
  createShop(input: { name: "Kedai Baru" }) {
    id name
  }
}
```

Seller dapat memperbarui nama toko yang terikat ke subject token:

```graphql
mutation {
  updateMyShop(input: { name: "Kedai Baru Diperbarui" }) {
    id name
  }
}
```

```graphql
mutation {
  createProduct(input: {
    shopId: "shop-d"
    category: FOOD
    name: "Roti Baru"
    price: 25000
    onHand: 4
    expiryDate: "2027-01-01"
  }) {
    id name category price onHand available
    ... on FoodProduct { expiryDate }
  }
}
```

```graphql
mutation {
  deleteProduct(id: "product-id")
}
```

Admin key management requires a JWT with role `admin`. Keep the returned key securely; it is displayed only once.

Admin can manage keys in the frontend at `/#/admin` after signing in. The page supports issuing a key for a shop, rotating by key ID, and revoking by key ID. The key ID is shown in the form after issue or rotation; Catalog has no key-list query, so keep the ID separately if it must be managed after the browser session ends. The raw key is held only in the page's memory, is not written to browser storage, and should be copied to a secure store before dismissing its one-time display. If a key is lost, rotate it.

```graphql
mutation IssuePartnerKey($input: IssuePartnerKeyInput!) {
  issuePartnerKey(input: $input) { id key shopId scope expiresAt }
}
```

Send variables with `scope: "write:stock"` and an ISO 8601 UTC expiry no more than 90 days ahead. Rotation returns a new key and immediately revokes the old one; revoke accepts the key ID:

```graphql
mutation RotatePartnerKey($id: ID!, $expiresAt: String!) {
  rotatePartnerKey(id: $id, expiresAt: $expiresAt) { id key shopId scope expiresAt }
}
```

```graphql
mutation RevokePartnerKey($id: ID!) {
  revokePartnerKey(id: $id)
}
```

Contoh pemanggilan internal dari Order (gunakan token service yang memiliki `reserve:stock`):

```http
POST /internal/reservations
Authorization: Bearer <service-token>
Content-Type: application/json

{"orderId":"7b0e8a52-2f4c-4c43-9a51-0e6f3c1d2a10","items":[{"productId":"p-1","quantity":2}]}
```

Commit dan release menggunakan `POST /internal/reservations/{reservationId}/commit` atau `/release` dan body `{"orderId":"..."}` dengan scope masing-masing. Jangan mengirim route ini melalui gateway publik.

```graphql
mutation {
  updateProduct(input: { id: "p-1", price: 40000, onHand: 12 }) {
    id price onHand reserved available
  }
}
```

## Konfigurasi dan Penyimpanan

Konfigurasi lokal dibuat root setup ke `.dev.vars` yang diabaikan Git. JWT_PUBLIC_JWK hanya public key; private signing key tidak tersedia pada Catalog. Pemanggilan langsung port lokal adalah pengecualian demo sesi 08; deployment akhir tetap melalui gateway.

`CATALOG_STORAGE=memory` hanya untuk development/test; data reset ketika isolate direstart. Root setup membuat demo seller `demo:seller-d` yang memiliki shop-d/p-1, dan seller lain yang memiliki shop-other/p-2.

Untuk Neon, gunakan `CATALOG_STORAGE=postgres` dan CATALOG_DATABASE_URL dengan sslmode=verify-full. Gunakan koneksi pooled untuk runtime dan CATALOG_DIRECT_DATABASE_URL tanpa pooler untuk menerapkan seluruh migrasi berurutan pada database khusus Catalog. Runtime membuat dan menutup Pool di dalam satu invocation Worker agar koneksi tidak dipakai lintas request. Query parameter dan kondisi owner saat UPDATE melindungi akses per toko.

Verifikasi Neon asli pada 2026-10-26: migrasi direct berhasil membuat `catalog_shops` dan `catalog_products` beserta data demo. Query publik GraphQL pada Wrangler lokal berhasil membaca `p-1`/`p-2`, relasi toko, serta atribut makanan/pakaian dari Neon. Update seller pada `p-1` berhasil; mutation anonim dan seller terhadap `p-2` ditolak. API key partner berhasil memperbarui stok `p-1` dan ditolak HTTP 403 untuk `p-2`. Uji tulis memakai nilai yang sama dengan data awal, lalu koneksi direct terpisah memastikan nama, harga dan stok tetap sesuai. Catalog dimulai ulang lagi dan kedua produk tetap terbaca dengan mode Postgres. Ini membuktikan alur baca/tulis serta pemeriksaan izin pada Neon, bukan pengujian nilai yang diubah bertahan setelah restart. Bukti koneksi adalah query database tersebut; `/health` sendiri hanya menunjukkan mode penyimpanan. Isolasi hak akses per role belum diuji dengan role terpisah dari owner.

`npm run demo` pada root hanya untuk memory development dan menolak mode Postgres. Pengujian Neon dilakukan terpisah terhadap data demo yang disiapkan migrasi.

PARTNER_KEYS_JSON berisi array `{hash,shopId,scope,expiresAt,revoked?}` sebagai fallback untuk key yang dikelola konfigurasi. Key registry admin disimpan di PostgreSQL pada tabel `catalog_partner_keys`; mode memory mempertahankan registry selama umur isolate. Terapkan migrasi Catalog sebelum menggunakan manajemen key admin di PostgreSQL.

### Role runtime dengan hak minimum

NFR-SEC-06 meminta setiap service memakai role database dengan hak minimum. Order memakai `umkm_order_runtime`; role Catalog `umkm_catalog_runtime` dibuat di Neon production `neondb` pada 2026-11-16 dengan `NOLOGIN`, `NOCREATEDB`, `NOCREATEROLE`, dan `NOBYPASSRLS`. Hak CONNECT, USAGE pada schema, serta hak tabel di bawah sudah diberikan dan diverifikasi. Role bukan anggota `neon_superuser` dan tidak memiliki hak DELETE produk. Ini menyiapkan hak minimum, tetapi belum menjadi role runtime aktif: belum ada password/login, `CATALOG_DATABASE_URL` belum diganti, dan Worker production belum dideploy ulang. Bambang menangani aktivasi login, secret, deploy, dan verifikasi layanan sebagai satu cutover terkoordinasi.

[runtime-grants.sql](runtime-grants.sql) berisi hak yang dibutuhkan query di `src/store.ts`: `SELECT`, `INSERT` dan `UPDATE` pada toko, produk, reservasi dan partner key, serta `SELECT` dan `INSERT` pada item reservasi. Tidak ada tabel yang mendapat `DELETE`, karena produk dihapus secara soft delete. `tests/catalog-runtime-role.test.ts` menjalankan setiap operasi store sebagai role ini di PGlite dan memastikan `DELETE`, `TRUNCATE` serta perubahan schema ditolak.

Hak database production yang telah diverifikasi:

| Pemeriksaan | Hasil |
|---|---|
| `LOGIN`, `CREATEDB`, `CREATEROLE`, `BYPASSRLS` | Tidak (role belum dapat login) |
| Keanggotaan `neon_superuser` | Tidak |
| CONNECT ke `neondb` dan USAGE schema `public` | Ada |
| SELECT/INSERT/UPDATE pada shops, products, reservations, partner keys | Ada |
| SELECT/INSERT pada reservation items | Ada |
| DELETE pada products | Tidak |

Cutover yang tersisa milik operator Cloudflare: aktifkan role dengan password acak yang disimpan hanya di secret store, ubah `CATALOG_DATABASE_URL` pooled (`sslmode=verify-full`) ke role tersebut, lalu deploy versi baru. Setelah itu jalankan `node scripts/check-production.mjs` dan checkout/cancel dengan fixture yang disepakati. Jangan mengirim password atau connection string lewat chat/repository. Migrasi tetap memakai koneksi direct pemilik database; tabel baru memerlukan grant tambahan.

### Log request

Setiap request Catalog menghasilkan satu baris JSON ke `console.log` dengan `event`, `service`, `correlationId`, `method`, path tanpa query string, status HTTP, dan `durationMs`. Header, body, token, serta query string tidak dicatat. Konfigurasi production Wrangler menyimpan log dengan sampling 100% dan menonaktifkan log invokasi bawaan agar tidak menggandakan baris aplikasi. Perubahan ini baru terlihat di Workers Logs setelah konfigurasi dideploy; belum ada deployment production untuk konfigurasi tersebut.

### Verifikasi database production (2026-11-16)

Melalui SQL Editor Neon project `marketplace-umkm-kelompok-d`, database `neondb` berisi tabel Catalog (`catalog_shops`, `catalog_products`, reservasi, dan partner key). Kesembilan ID `demo-food-01` sampai `demo-food-09` dan kesembilan ID `demo-clothing-01` sampai `demo-clothing-09` ada, sesuai 18 baris yang ditambahkan migrasi `003_demo_catalog_assortment.sql`. Migrasi tidak memiliki tabel pencatatan versi; karena itu keberadaan seluruh hasil seed terkonfirmasi, tetapi tanggal eksekusi file migrasi tidak dapat dibuktikan. Pemeriksaan inventory dan fixture hanya menjalankan `SELECT`; role runtime dan grant least-privilege dibuat terpisah setelahnya. Tidak ada baris data Catalog yang diubah.

ID yang tersedia merupakan data demo bersama, bukan fixture khusus Kelompok E: `shop-d` berisi `demo-food-01` dengan `onHand=11`, `reserved=0`; `shop-other` berisi `demo-clothing-01` dengan `onHand=9`, `reserved=0`. Toko `Toko Uji Order` (`36f93971-fd98-429d-83c5-dbc53d064495`) dan produk `dcd68d7b-f6de-480f-920f-ddec7eb64e44` adalah fixture regresi Order. Toko `Dapur Saji` (`shop-dapur-saji`) dan `Sandang Sora` (`shop-sandang-sora`) juga tampak tanpa produk saat pemeriksaan; pemilik dan afiliasinya dengan Kelompok E belum diverifikasi. Jangan menganggap toko-toko ini milik seller Kelompok E atau mengubah stoknya tanpa koordinasi. Shop/product ID khusus Kelompok E belum dapat ditetapkan tanpa Auth user ID seller yang benar dan persetujuan penggunaan data.

## Batas Tahap Ini

FR-CAT-01 mendukung pembuatan satu toko per seller, pencarian toko milik seller, dan perubahan nama toko; deskripsi toko belum disimpan Catalog. FR-CAT-02 mendukung pembuatan, update, dan soft delete produk; riwayat reservasi tetap utuh dan produk dengan reservasi aktif tidak dapat dihapus. Order memanggil Catalog lewat service binding untuk reserve/release dan commit setelah event pembayaran sukses. Worker Catalog menyediakan endpoint internal reserve/commit/release dan Cron expiry. Checkout production yang menyertakan pembayaran masih menunggu Payment; end-to-end tests di production belum terverifikasi. Koneksi dan query publik Neon asli telah diperiksa secara lokal; isolasi role, pengukuran CPU/batas Workers Free, serta pengujian pada deployment tetap perlu dilakukan. Bundle yang lolos bukan bukti layanan gratis sudah cukup.

Pada run Order production 2026-11-14, buyer membuat lalu membatalkan order pada produk uji; stok tercatat kembali ke `onHand` 10, `reserved` 0, `available` 10 ([hasil run](../../docs/project/session-12-order/README.md#hasil-run-online-2026-11-14)). Ini bukti release/reservasi lewat Order, bukan commit setelah pembayaran. Handoff terbaru memilih Xendit Test Mode, tetapi kode Payment, deployment, callback, dan commit stok production belum terverifikasi. Karena itu commit production masih menunggu alur pembayaran yang aktif.

Pemeriksaan dashboard Cloudflare production `umkm-catalog` pada 2026-11-15 menunjukkan deployment `d0924afe` berstatus `100% Ready`, `workers.dev`/custom URL/route nonaktif, dan nol worker binding. Nol binding sesuai Catalog yang memakai Neon eksternal, bukan D1 atau service binding ke worker lain. Pada Settings, `APP_ENV=production`, `CATALOG_STORAGE=postgres`, dan nama secret `CATALOG_DATABASE_URL`, `JWT_PUBLIC_JWK`, serta `PARTNER_KEYS_JSON` tercantum; nilai secret tidak dibuka. `JWT_AUDIENCE` dan `JWT_ISSUER` juga terkonfigurasi. Metrik 24 jam menunjukkan 92 invocation dan CPU 11 ms; Errors masih loading, Workers Logs dan Traces nonaktif. Akses SQL Editor Neon diberikan pada 2026-11-16 dan digunakan untuk pemeriksaan read-only yang dicatat di atas. Pemeriksaan Neon sebelumnya membuktikan koneksi serta data demo, bukan hak role runtime di production. Belum ada perubahan pada Cloudflare atau database.

Skenario edge Catalog yang diusulkan untuk pengujian Kelompok E—stok terakhir, idempotensi commit/release, race cancel/payment, expiry, serta perubahan/penghapusan saat reservasi aktif—ada di [serah-terima Order](../../docs/project/session-12-order/README.md#edge-case-catalog-untuk-test-plan-kelompok-e). Itu adalah rencana, bukan hasil uji Kelompok E atau bukti fixture production sudah dibuat.

## Data contoh tambahan

Migrasi `003_demo_catalog_assortment.sql` menambahkan 18 produk fiktif sehingga tersedia 10 Makanan dan 10 Pakaian pada database demo setelah migrasi diterapkan. Tes migrasi memastikan seed baru dapat diulang tanpa menimpa nama, harga, stok, atau reservasi yang sudah diubah seller; ini bukan bukti bahwa migration 003 saat ini sudah diterapkan pada production. Mode memory untuk tes tetap memakai dua fixture awal. Produk tambahan memiliki ilustrasi masing-masing di `frontend/public/products/`, dipetakan berdasarkan ID produk dan toko demo. Jumlah 10 adalah data demo, bukan batas jumlah produk dalam kontrak API.

Pengukuran p95 query lokal, metode, dan keterbatasan profil uji dicatat pada [laporan performa Catalog](../../docs/project/catalog-performance.md). Untuk mengulangnya, jalankan `npm run dev:catalog` lalu `npm run catalog:perf`; script hanya menerima Worker lokal dengan storage memory.

Langkah persiapan migrasi, Cron expiry, dan isolasi ingress (belum dieksekusi) dicatat pada [persiapan deployment Catalog](../../docs/project/catalog-deployment-prep.md).

## Akun dan Data Demo Lokal

Dari root repository, jalankan `npm run setup` sebelum menyalin atau mengedit konfigurasi lokal. Setup membuat identitas dan key sintetis untuk development; jangan gunakan konfigurasi ini pada deployment bersama. Jangan commit `.dev.vars`, `.local/development.json`, atau `.local/postman-sesi08.environment.json`.

### Panduan seller untuk penguji

Penguji mendaftar/login dengan akun Google mereka sendiri. Auth menetapkan role buyer saat pendaftaran; pengajuan dan persetujuan role seller mengikuti panduan Auth dan diuji oleh kelompok penguji. Catalog tidak membuat akun atau memverifikasi role. Setelah login sebagai seller, buka menu **Toko Saya** (`#/seller`); bila belum memiliki toko, buat satu toko lebih dulu, lalu tambahkan produk:

- FOOD memerlukan nama, harga rupiah integer, stok fisik nonnegatif, dan tanggal kedaluwarsa `YYYY-MM-DD`.
- CLOTHING memerlukan nama, harga rupiah integer, stok fisik nonnegatif, dan ukuran maksimal 20 karakter.
- Simpan ID toko dan produk untuk request berikutnya. Buat produk stok rendah secara terpisah dari produk untuk checkout normal; pesanan hanya boleh berisi produk dari satu toko.
- Untuk permintaan Catalog, panggil GraphQL melalui Gateway `POST /graphql`; koleksi [Catalog Lifecycle](../../postman/catalog-lifecycle.postman_collection.json) berisi alur contoh lokal dan bukan credential/akun production.

Contoh mutasi juga tersedia di bagian [Contoh GraphQL](#contoh-graphql). Langkah akun, autentikasi, dan persetujuan seller milik alur Auth; kelompok penguji menjalankannya sendiri.

| Peran | Identitas demo | Akses dan data |
|---|---|---|
| Buyer | `demo:buyer` | JWT dengan role `buyer` dan scope `read:catalog`; membaca katalog publik. |
| Seller | `demo:seller-d` | JWT dengan role `seller` dan scope `read:catalog write:catalog`; memiliki `shop-d` (Kedai Rumpun) dan produk `p-1`. |
| Admin | `demo:admin` | JWT dengan role `admin` dan scope `manage:accounts`; dapat menguji issue/rotate/revoke partner key. |
| Partner | Key acak lokal, bukan akun/JWT | Scope `write:stock`, terikat ke `shop-d`, dan berlaku 90 hari. Setup hanya menaruh hash di `PARTNER_KEYS_JSON`; nilai key mentah berada di file lokal yang diabaikan Git. |

Penyimpanan memory menyediakan `shop-d` dengan `p-1` (Kopi Rumpun Arabika 200 g) serta toko pembanding `shop-other` dengan `p-2` (Kaos Laras Katun). Untuk PostgreSQL, jalankan migrasi Catalog berurutan; migrasi `003_demo_catalog_assortment.sql` menambah katalog fiktif. Koleksi Postman menggunakan seller lifecycle dengan subject unik agar skenario pembuatan toko tidak mengubah fixture seller di atas. Gunakan `npm run postman:prepare` untuk membuat environment Postman lokal yang berisi token dan partner key demo; jangan bagikan atau commit hasilnya.

File [`.dev.vars.example`](.dev.vars.example) hanya memuat nilai lokal publik dan placeholder tanpa partner key. Untuk konfigurasi demo yang berfungsi, gunakan `npm run setup` agar secret acak dibuat secara lokal dan tidak perlu ditempelkan ke repository.
