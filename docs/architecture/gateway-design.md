# Rancangan Gateway Marketplace UMKM Lokal

**Kelompok D - Tugas Sesi 09 - Draf untuk review**

Rancangan ini memperluas keamanan sesi 08 menjadi bahan bagian 4.1 laporan. Target dokumen pengumpulan: 1-2 halaman sebelum sesi 10; saat diekspor, ukuran diagram dan tabel perlu disesuaikan. Detail kontrak ada di [contracts.md](contracts.md). Baseline hosting/broker dipilih pada [ADR-0005](adr/0005-platform-hosting.md); gateway dan broker belum diimplementasikan pada sesi 08.

## 1. Diagram Arsitektur

```mermaid
flowchart TB
    U[Browser / Postman / partner] --> G[API Gateway - satu alamat publik]
    M[Midtrans Sandbox] -->|webhook| G
    subgraph INTERNAL[Service internal - akses dibatasi]
        A[Auth - OAuth2 / OIDC / JWT / JWKS]
        C[Catalog - GraphQL / stok / API partner]
        O[Order - checkout / status order]
        P[Payment - Midtrans / webhook]
        Q[Cloudflare Queues - tahap berikutnya]
        N[(Neon - data dan role terisolasi per service)]
        O -->|Client Credentials - reservasi| C
        O <-->|event order dan pembayaran| Q
        P <-->|event order dan pembayaran| Q
        A --> N
        C --> N
        O --> N
        P --> N
    end
    G -->|login / callback / JWKS| A
    G -->|GraphQL / partner| C
    G -->|orders| O
    G -->|payments / webhook| P
    P -->|transaksi / konfirmasi status| M
```

Gateway merupakan satu pintu HTTP publik secara logis. Service internal tidak menerima akses langsung dari internet; cara isolasi jaringan atau autentikasi ingress dipilih bersama platform. Auth menangani redirect dan token exchange dengan provider login. Order dan Payment berkomunikasi lewat event; klien mengambil payment URL dari Payment melalui gateway. Gateway tidak menyimpan data bisnis dan tidak mengerjakan logika order/pembayaran.

## 2. Pembagian Tanggung Jawab

| Tanggung jawab | Gateway / service / keduanya | Alasan |
|---|---|---|
| Routing dan batas waktu upstream | Gateway | Klien memakai satu alamat; path tidak dikenal mendapat `404` JSON dan upstream gagal ditangani terkendali |
| Pemeriksaan token | Keduanya | Gateway memeriksa JWT yang disertakan; service kembali memverifikasi signature, issuer, audience, expiry dan scope sebelum operasi |
| Otorisasi per data | Service | Catalog memeriksa toko pemilik produk; Order/Payment memeriksa buyer atau seller terkait berdasarkan data miliknya |
| Rate limiting | Keduanya | Gateway membatasi trafik anonim/pengguna/partner; service membatasi operasi mahal. Webhook memakai kebijakan terpisah agar retry provider tidak hilang |
| Validasi input | Keduanya | Gateway membatasi ukuran/header/metode; service memvalidasi tipe, harga, stok, schema GraphQL dan aturan bisnis. Stream body proxy tetap utuh |
| Logging | Keduanya | Gateway membuat correlation ID; service/event meneruskannya untuk pelacakan. Token, API key, cookie dan secret tidak dicatat |
| Caching | Keduanya | Gateway dapat cache public JWKS dengan TTL/rotasi terkontrol; Catalog melakukan batching/cache per request. Respons privat, mutation dan status pembayaran tidak di-cache bersama |
| API key partner | Service, dengan penyaringan gateway | Catalog memverifikasi hash, expiry, scope dan toko. Gateway memeriksa header/rate limit tanpa membaca database Catalog langsung |
| Webhook pembayaran | Service, diteruskan gateway | Payment memverifikasi signature dan mengonfirmasi status provider; JWT pengguna tidak diwajibkan pada callback provider |

Query katalog dan introspection tetap publik sesuai rancangan kelompok; mutation memerlukan identitas, scope dan owner valid. Login/callback/JWKS juga memiliki aturan akses khusus. Semua pengecualian ditulis eksplisit pada route, bukan membebaskan seluruh service. Konfigurasi proxy harus menolak header identitas palsu serta hanya mempercayai hop proxy platform yang ditentukan.

## 3. Risiko Single Point of Failure dan Mitigasi

Jika satu instance gateway mati, kehabisan resource atau salah konfigurasi, seluruh akses HTTP ke katalog, order, login dan webhook dapat terhenti meskipun service sehat. Rancangan mitigasinya adalah gateway stateless yang tipis, sedikitnya dua replika di belakang ingress/load balancer dengan health check, timeout dan batas request, serta penyimpanan rate limit bersama agar kuota konsisten antarreplika. Session OAuth disimpan oleh Auth pada shared store, bukan memory gateway. Deployment dilakukan bertahap dengan opsi rollback dan monitoring error/latensi; retry klien untuk checkout memakai idempotency key. Event dan outbox tetap dapat diproses selama jalur broker/service sehat, sedangkan webhook yang gagal harus dapat dipulihkan melalui retry provider atau rekonsiliasi Payment. Bila anggaran/platform hanya memungkinkan satu replika, risiko downtime tetap ada dan harus dicatat sebagai keterbatasan; rancangan redundansi tidak boleh diklaim sudah diterapkan sebelum diuji.
