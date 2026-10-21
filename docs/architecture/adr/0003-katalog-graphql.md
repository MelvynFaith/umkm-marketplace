# ADR-0003: GraphQL untuk Catalog Service

- **Status:** Accepted (diwajibkan topik; desain skema masih terbuka)
- **Tanggal:** 2026-10-21
- **Kebutuhan terkait:** AR-01, C-05, C-06, NFR-PERF-02, NFR-SEC-07

## Konteks

Topik Kelompok D mewajibkan katalog fleksibel dengan GraphQL. Mata kuliah juga mewajibkan minimal satu protokol selain REST beserta justifikasi dengan kerangka sesi 07.

## Opsi yang Dipertimbangkan

1. GraphQL untuk Catalog, REST untuk service lain
2. gRPC untuk Catalog
3. REST untuk semua service

## Keputusan

Catalog Service memakai GraphQL. Service lain memakai REST dengan OpenAPI.

Justifikasi dengan kerangka 4 pertanyaan sesi 07:

| Pertanyaan | Jawaban untuk katalog |
|---|---|
| Siapa konsumen API? | Browser pembeli dan seller, serta aplikasi partner UMKM. GraphQL cukup memakai HTTP/JSON, sedangkan gRPC tidak dapat dipanggil langsung dari browser dan butuh proxy grpc-web. |
| Seberapa bervariasi kebutuhan data? | Sangat bervariasi. Setiap kategori produk punya atribut berbeda (misalnya tanggal kedaluwarsa makanan, ukuran pakaian), dimodelkan dengan interface `Product`. Halaman daftar butuh sedikit field, halaman detail butuh banyak. |
| Seberapa kritis performa? | Sedang. Toko, produk, dan stok diambil dalam satu round-trip. Risiko N+1 ditangani DataLoader, query mahal dibatasi depth/complexity. |
| Ada sistem legacy? | Tidak. Sistem dibangun dari awal. |

gRPC tidak dipilih karena konsumen utama katalog adalah browser, dan panggilan internal sinkron hanya Order ke Catalog. REST penuh tidak dipilih karena variasi atribut per kategori menyebabkan over-fetching atau banyak endpoint khusus.

Introspection tetap aktif agar dosen dan Kelompok C dapat memakai Apollo Sandbox (lab 04). Risiko query mahal dimitigasi dengan depth/complexity limit dan rate limit di gateway.

## Konsekuensi

- Klien mengambil tepat field yang dibutuhkan; skema SDL menjadi kontrak yang self-describing.
- Caching HTTP lebih sulit dibanding REST karena satu endpoint `POST`.
- Penguji perlu tooling GraphQL (Apollo Sandbox, Postman GraphQL). Kelompok D boleh membantu konfigurasi tanpa mengurangi nilai penguji.
