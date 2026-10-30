# Rancangan Gateway Marketplace UMKM Lokal

**Kelompok D - Tugas Sesi 09 - Draf untuk review**

Rancangan sesi 09 ini memperluas keamanan sesi 08 untuk bahan bagian 4.1 laporan. Target naskah pengumpulan: **1-2 halaman sebelum sesi 10**; jumlah halaman diperiksa saat ekspor. Acuan: [kebutuhan gateway](../requirements/sesi-09-gateway.md), [kontrak route](contracts.md#3-route-publik-melalui-gateway), dan baseline Cloudflare Workers/Queues [ADR-0005](adr/0005-platform-hosting.md). Prototipe lokal belum berarti rancangan telah disetujui kelompok atau deployment terpadu sudah tersedia.

## 1. Diagram Arsitektur

Diagram menunjukkan **target sistem lengkap**. Auth/Catalog adalah baseline integrasi awal; Order, Payment dan broker adalah tahap lanjut. Detail kandidat gateway dicatat pada [ADR-0008](adr/0008-session-09-gateway.md), terpisah dari bukti implementasi.

```mermaid
flowchart TB
    U[Browser / Postman / partner / webhook] --> G[API Gateway - URL API publik]
    subgraph INTERNAL[Internal - service bindings dan akses dibatasi]
        A[Auth - baseline]
        C[Catalog GraphQL - baseline]
        O[Order - lanjutan]
        P[Payment - lanjutan]
        Q[Queues - lanjutan]
        R[Counter kuota bersama]
        N[(Neon - isolasi per service)]
        O <-->|event order/payment| Q
        P <-->|event order/payment| Q
        C --> N
        O --> N
        P --> N
    end
    G -->|kuota| R
    G -->|identitas| A
    G -->|GraphQL / partner| C
    G -->|orders| O
    G -->|payments / webhook| P
```

Pada target deployment, URL publik/preview dan domain/route langsung service internal ditutup; gateway mengaksesnya melalui binding. Binding tidak menggantikan verifikasi token. Auth menangani Google OIDC dan registry identitas/role; Catalog memiliki produk/stok/key partner; Order meminta reservasi ke Catalog memakai JWT layanan. Order-Payment hanya berkomunikasi melalui event dan memiliki data/role database masing-masing. Webhook Midtrans masuk melalui gateway; Payment memverifikasi notifikasi dan menghubungi provider. Gateway tidak menghitung harga, reservasi, pembayaran, atau menyimpan data bisnis. Counter kuota bersama memakai kandidat Durable Object, terpisah dari data Neon.

## 2. Pembagian Tanggung Jawab

| Tanggung jawab | Gateway / service / keduanya | Alasan |
|---|---|---|
| Routing, TLS dan timeout | Gateway/platform | Satu URL API; TLS ditangani platform. Allowlist method/path menolak route internal/tidak dikenal; upstream memiliki deadline |
| Pemeriksaan token | Keduanya | Gateway memverifikasi RS256, issuer, audience dan expiry melalui JWKS; service memverifikasi ulang serta memeriksa scope |
| Otorisasi per data | Service | Owner produk/order ditentukan dari identitas terverifikasi dan data service, bukan header role atau shopId klien |
| Rate limiting | Gateway | Kuota IP/pengguna/partner ditahan sebelum upstream; counter dikoordinasikan. Budget query/operasi mahal tetap dibatasi service |
| Validasi input | Keduanya | Gateway membatasi byte, method dan header tanpa mengubah JSON; service memvalidasi schema, harga, stok dan aturan bisnis |
| Logging | Keduanya | Gateway membuat/mengecek correlation ID; service/event meneruskannya. Token, key, cookie, query OAuth dan body tidak dicatat |
| Caching | Keduanya | Gateway dapat cache JWKS dengan TTL/rotasi; Catalog melakukan DataLoader/cache per request. Respons privat/mutation/pembayaran tidak di-cache bersama |
| API key partner | Keduanya | Gateway menyaring header/kuota; Catalog memverifikasi hash, expiry/revocation, scope dan toko, tanpa berbagi registry ke gateway |
| Webhook pembayaran | Service, melalui gateway | Route khusus tidak mewajibkan JWT pengguna; Payment memverifikasi signature, mengonfirmasi status provider dan memproses secara idempoten |

Query katalog/introspection publik; token yang disertakan tetapi invalid ditolak `401`. Mutation membutuhkan seller, scope dan owner valid di Catalog. Login/callback/JWKS serta webhook mempunyai aturan eksplisit pada kontrak; akses publik pada satu route tidak membebaskan seluruh service. CORS memakai allowlist origin dan tidak menggantikan autentikasi.

## 3. Risiko Single Point of Failure dan Mitigasi

Gateway merupakan ketergantungan logis bersama: kesalahan kode/route, kuota habis atau gangguan platform dapat menghentikan login, katalog dan webhook meskipun service sehat. Pada Cloudflare Workers, distribusi eksekusi dikelola platform; ini tidak menghilangkan kegagalan logis atau ketergantungan penyedia. Mitigasinya adalah gateway tipis/stateless, counter kuota bersama, deadline dan batas body, health/error/latency monitoring, smoke test, rilis bertahap serta rollback. State OAuth tetap dikelola Auth melalui cookie terenkripsi dengan konfigurasi key konsisten, bukan memory gateway. Pada tahap checkout, retry memakai idempotency key; webhook dipulihkan melalui retry provider/rekonsiliasi, sementara event yang tersimpan dapat diproses selama broker/consumer sehat. Service tetap memverifikasi token dan tidak dibuka langsung ke internet saat gateway gagal. Pemakaian kuota, biaya, ketahanan dan rollback produksi masih perlu diuji; redundansi/failover tidak diklaim sudah terbukti.
