# Catalog Service - Fondasi Sesi 08

Stack: TypeScript, Hono, GraphQL Yoga, DataLoader, dan Neon serverless driver. SDL publik berada di [schema.graphql](schema.graphql); file itu diperiksa kesamaannya dengan SDL pada runtime melalui test. Kontrak internal reservasi stok untuk Order berada di [internal-openapi.yaml](internal-openapi.yaml) (belum diimplementasikan; owner: Benedictus Erlangga).

## Perilaku yang Sudah Diimplementasikan

- `GET /health`: status proses dan mode penyimpanan, bukan pemeriksaan koneksi database.
- `POST /graphql`: query katalog dan introspection publik. Jika header Authorization dikirim, token harus valid; token invalid tidak diturunkan menjadi akses anonim.
- Interface `Product` memiliki tipe `FoodProduct` dengan expiryDate dan `ClothingProduct` dengan size. Toko, produk dan stok dapat dibaca dalam satu query; relasi toko memakai DataLoader per request.
- Query produk mendukung filter kategori, toko, rentang harga, serta cursor pagination; first default 20, maksimum 50.
- Query `myProducts` memerlukan seller dengan scope `write:catalog` dan memfilter produk berdasarkan pemilik toko di penyimpanan sebelum pagination. Parameter pemilik tidak diterima dari klien.
- Mutation `createShop(input)` memerlukan seller dengan scope `write:catalog`, mengambil pemilik dari subject token, memangkas nama, dan menolak toko kedua untuk seller yang sama.
- Mutation `updateProduct(input)` memerlukan seller, scope write:catalog, dan userId pemilik toko dari penyimpanan. Header shop/role dari klien tidak menjadi otoritas.
- `PATCH /partner/products/:id/stock` hanya menerima body `{"onHand":10}`. API key harus valid, memiliki scope write:stock, belum expired/dicabut, dan terikat toko produk. Penulisan stok tidak boleh di bawah reserved.
- Input body dibatasi 64 KiB. Query biasa dibatasi depth 8 dan cost 1.000; perkalian ukuran halaman, alias dan fragment dihitung. Introspection mempunyai budget terpisah yang menerima query standar Apollo Sandbox.

HTTP error memakai `error.code`, `message`, dan `correlationId`. Error resolver GraphQL berada di `errors[]` walaupun HTTP 200; periksa body respons.

## Contoh GraphQL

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

Untuk Neon, gunakan `CATALOG_STORAGE=postgres` dan CATALOG_DATABASE_URL dengan sslmode=verify-full. Gunakan koneksi pooled untuk runtime dan CATALOG_DIRECT_DATABASE_URL tanpa pooler untuk migrasi [001_catalog.sql](migrations/001_catalog.sql) pada database khusus Catalog. Runtime membuat dan menutup Pool di dalam satu invocation Worker agar koneksi tidak dipakai lintas request. Query parameter dan kondisi owner saat UPDATE melindungi akses per toko.

Verifikasi Neon asli pada 2026-10-26: migrasi direct berhasil membuat `catalog_shops` dan `catalog_products` beserta data demo. Query publik GraphQL pada Wrangler lokal berhasil membaca `p-1`/`p-2`, relasi toko, serta atribut makanan/pakaian dari Neon. Update seller pada `p-1` berhasil; mutation anonim dan seller terhadap `p-2` ditolak. API key partner berhasil memperbarui stok `p-1` dan ditolak HTTP 403 untuk `p-2`. Uji tulis memakai nilai yang sama dengan data awal, lalu koneksi direct terpisah memastikan nama, harga dan stok tetap sesuai. Catalog dimulai ulang lagi dan kedua produk tetap terbaca dengan mode Postgres. Ini membuktikan alur baca/tulis serta pemeriksaan izin pada Neon, bukan pengujian nilai yang diubah bertahan setelah restart. Bukti koneksi adalah query database tersebut; `/health` sendiri hanya menunjukkan mode penyimpanan. Isolasi hak akses per role belum diuji dengan role terpisah dari owner.

`npm run demo` pada root hanya untuk memory development dan menolak mode Postgres. Pengujian Neon dilakukan terpisah terhadap data demo yang disiapkan migrasi.

PARTNER_KEYS_JSON berisi array `{hash,shopId,scope,expiresAt,revoked?}`. Scope yang tersedia adalah write:stock. Setup menghasilkan key acak berumur 90 hari. Key dapat dicabut dengan revoked=true atau mengganti konfigurasi; tidak ada endpoint admin registry pada tahap ini.

## Batas Tahap Ini

FR-CAT-01 kini mendukung pembuatan satu toko per seller; pembaruan detail toko belum tersedia. FR-CAT-02 baru mencakup update, belum pembuatan/penghapusan produk. Operasi reserve/commit/release, checkout, worker event, gateway publik, dan frontend dikerjakan berikutnya. Field reserved disediakan untuk kontrak data, tetapi tahap ini tidak mengklaim proses reservasi sudah tersedia. Koneksi dan query publik Neon asli telah diperiksa secara lokal; isolasi role, pengukuran CPU/batas Workers Free, serta pengujian pada deployment tetap perlu dilakukan. Bundle yang lolos bukan bukti layanan gratis sudah cukup.

## Data contoh tambahan

Migrasi `003_demo_catalog_assortment.sql` menambahkan 18 produk fiktif sehingga tersedia 10 Makanan dan 10 Pakaian pada database demo awal. Jalankan `npm run db:migrate` untuk penyimpanan PostgreSQL. Migrasi dapat diulang tanpa menimpa nama, harga, stok, atau reservasi yang sudah diubah seller. Mode memory untuk tes tetap memakai dua fixture awal. Produk tambahan memiliki ilustrasi masing-masing di `frontend/public/products/`, dipetakan berdasarkan ID produk dan toko demo. Jumlah 10 adalah data demo, bukan batas jumlah produk dalam kontrak API.
