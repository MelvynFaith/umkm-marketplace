# Pengukuran Performa Query Catalog

## Hasil Pengukuran Lokal

Diukur pada `2026-11-02T10:36:31.294Z` melalui HTTP loopback ke Wrangler Catalog lokal (`http://127.0.0.1:3002/graphql`), dengan `CATALOG_STORAGE=memory`. Query katalog mengembalikan 2 produk fixture demo; query detail memakai `p-1`.

| Query | Warm-up | Sampel terukur | p95 |
|---|---:|---:|---:|
| `products(first: 50) { nodes { id } pageInfo { hasNextPage } }` | 10 | 100 | 17.078 ms |
| `product(id: "p-1") { id }` | 10 | 100 | 19.479 ms |

Setiap sampel berjalan berurutan. Waktu diukur dengan `performance.now()` dari sebelum request `fetch` sampai seluruh response body diterima; p95 memakai nearest-rank. Angka ini adalah latensi yang diamati klien lokal, termasuk loopback dan waktu Worker, bukan waktu resolver murni. Script memeriksa endpoint health dan menolak pengukuran jika storage bukan `memory`.

Runtime yang tercatat adalah Node `v22.14.0`, sedangkan `package.json` meminta Node `>=22.18.0`. Karena itu hasil ini bersifat eksploratif; ukur ulang pada runtime yang didukung sebelum membandingkan hasil lintas lingkungan.

Pengukuran ini **belum membuktikan NFR-PERF-03 tercapai**. Profil penerimaan di [kriteria penerimaan](../requirements/acceptance-criteria.md#4-profil-uji-performa-usulan) memakai 100 produk, 10 virtual user selama 60 detik, dan staging yang sudah dipanaskan. Hasil lokal dua produk, satu pengguna, dan penyimpanan memory tidak sebanding dengan profil tersebut. Tidak ada database atau layanan produksi yang digunakan.

## Pengulangan

Pada checkout lokal tanpa konfigurasi development, jalankan `npm run setup` terlebih dahulu. Biarkan `npm run dev:catalog` berjalan pada terminal pertama, lalu jalankan `npm run catalog:perf` dari root repository pada terminal kedua. Script hanya menggunakan `127.0.0.1:3002`; jangan mengarahkan pengujian ini ke deployment.
