# Arsitektur Sistem

> **Status:** Rancangan target sistem lengkap, diimplementasikan bertahap. Baseline Cloudflare Workers/Queues mengikuti [ADR-0005](adr/0005-platform-hosting.md) dan stack mengikuti [ADR-0007](adr/0007-stack-and-session-08-scope.md). Kebutuhan/parameter tetap draf untuk review kelompok. Gateway Auth/Catalog tersedia lokal dan [online](../project/deployment-cloudflare.md). Order menjalankan checkout dan pembacaan order secara lokal dengan mock Catalog (online baru health). Reservasi Catalog, Payment, queue dan integrasi sistem lengkap mengikuti tahap berikutnya.

**Diperbarui:** 2026-10-30. Diagram menunjukkan target, bukan bukti semua komponen telah tersedia. Acuan: [SRS](../requirements/srs.md), [kriteria penerimaan](../requirements/acceptance-criteria.md), [kontrak](contracts.md), [rancangan gateway sesi 09](gateway-design.md).

## Fondasi Sesi 08

Auth dan Catalog disiapkan sebagai Worker terpisah dengan Hono dan GraphQL Yoga. Google OIDC/PKCE, JWT RS256, query katalog publik, introspection, update produk berdasarkan owner dan API key partner menjadi ruang lingkup awal. Koneksi Google/Neon asli memerlukan konfigurasi dan pengujian terpisah. Dua port lokal belum merupakan gateway publik terpadu. Cara menjalankan serta batas setiap requirement dicatat pada [implementasi sesi 08](../project/sesi-08-implementation.md).

## Diagram Acuan Kerja Bersama

```mermaid
flowchart TB
    U[Browser / Postman / partner] --> G[API Gateway - pintu HTTP publik]
    IDP[Google OIDC] <-->|redirect melalui browser| U
    M[Midtrans Sandbox] -->|webhook| G
    subgraph INTERNAL[Service dan penyimpanan internal]
        A[Auth Service]
        C[Catalog GraphQL]
        O[Order Service]
        P[Payment Service]
        Q[Cloudflare Queues - tahap berikutnya]
        AD[Registry dan key Auth - konfigurasi tepercaya]
        CD[(Neon - data Catalog)]
        OD[(Neon - data Order)]
        PD[(Neon - data Payment)]
        A --> AD
        C --> CD
        O --> OD
        P --> PD
        O -->|reserve / commit / release| C
        O -->|outbox order events| Q
        Q -->|order events| P
        P -->|outbox payment events| Q
        Q -->|payment events| O
    end
    G -->|login / callback / token / JWKS| A
    G -->|GraphQL / API partner| C
    G -->|orders| O
    G -->|payment status / webhook| P
    A <-->|token exchange| IDP
    P -->|buat transaksi / cek status| M
```

Garis login provider menggambarkan alur redirect browser; token exchange dilakukan Auth ke provider secara server-to-server. Gateway meneruskan endpoint login/callback. Tidak ada path publik langsung menuju consumer atau operasi reservasi. Data persisten Catalog/Order/Payment memakai database/schema yang diisolasi role di Neon dan tidak dibaca silang. Registry role/client Auth pada baseline masih berupa konfigurasi server; kebutuhan penyimpanan identitas persisten berikutnya dirancang terpisah. Pemisahan akses database harus diuji; role berbeda dengan izin luas saja tidak cukup.

Pada arsitektur akhir, public JWKS Auth tersedia untuk verifikasi JWT gateway dan service; private signing key hanya tersedia pada Auth. Baseline memakai Cloudflare service bindings dan menonaktifkan akses publik Worker internal saat deployment terpadu. Verifikasi token dan kontrol ingress tetap diuji; menamai route `internal` tidak otomatis mengisolasi jaringan.

[Gambar sesi 08](../assets/sesi-08/diagram-arsitektur-kelompok-d.png) tetap disimpan sebagai artefak historis. Penyebutan Vercel Services/Queues di gambar itu bukan keputusan hosting final.

## Komponen

| Komponen | Protokol | Tanggung jawab | Data |
|---|---|---|---|
| API Gateway | HTTP | Pintu masuk publik tunggal, routing, pemeriksaan JWT yang disertakan, penyaringan credential partner, rate limit | Tidak ada data bisnis |
| Auth Service | REST | Login OAuth2/OIDC, penerbitan JWT, JWKS, token Client Credentials, pengajuan seller dan administrasi pengguna ([ADR-0009](adr/0009-seller-onboarding-and-order-completion.md)) | Pengguna, role, pengajuan seller, client |
| Catalog Service | GraphQL | Toko, produk dengan atribut per kategori, stok, reservasi stok | Toko, produk, stok, reservasi, API key partner |
| Order Service | REST | Order, snapshot harga, status dan orkestrasi stok, pengiriman dan penyelesaian order ([ADR-0009](adr/0009-seller-onboarding-and-order-completion.md)); keranjang tahap berikutnya | Order, item order, idempotency key, outbox/inbox |
| Payment Service | REST + webhook | Transaksi Midtrans, payment URL, verifikasi webhook | Transaksi pembayaran, proyeksi buyerId, pekerjaan provider, outbox/inbox |
| Frontend | HTTP | Antarmuka pembeli, seller dan admin; klien API yang sama dengan klien lain (FR-UI-*) | Tidak ada data bisnis |
| Message broker | Event | Mengantarkan event antara Order dan Payment | Antrean event |
| Neon Postgres | SQL over TLS | Penyimpanan data; isolasi akses per service | Tabel milik service masing-masing |

## Alur Utama: Checkout

```mermaid
sequenceDiagram
    autonumber
    actor B as Pembeli
    participant G as API Gateway
    participant O as Order Service
    participant C as Catalog Service
    participant Q as Message Broker
    participant P as Payment Service
    participant M as Midtrans Sandbox

    B->>G: POST /orders (JWT)
    G->>O: teruskan request
    O->>C: cek harga + reservasi stok (Client Credentials)
    C-->>O: harga final, ID reservasi
    O->>O: transaksi order PENDING_PAYMENT + outbox
    O-->>G: 201 Created tanpa menunggu payment URL
    G-->>B: orderId dan expiresAt
    O-)Q: relay outbox order.created
    Q-)P: order.created
    P->>P: inbox + proyeksi payment / pekerjaan provider
    P->>M: buat transaksi
    M-->>P: token pembayaran
    P->>P: simpan payment URL
    B->>G: GET /payments?orderId=... (JWT)
    G->>P: lookup dengan buyerId terverifikasi
    P-->>G: PENDING atau URL bila sudah siap
    G-->>B: status dan aksi pembayaran
    B->>M: bayar
    M->>G: webhook notifikasi
    G->>P: teruskan webhook
    P->>P: verifikasi signature + konfirmasi status
    P->>P: transaksi payment + outbox
    P-)Q: relay outbox payment.succeeded
    Q-)O: payment.succeeded
    O->>C: commit reservasi idempoten
    C-->>O: COMMITTED atau konflik expiry
    O->>O: PAID atau tandai rekonsiliasi
```

Order Service tidak menunggu Payment Service. Jika Payment Service/broker mati sementara, order dan outbox tetap tersimpan; relay/consumer melanjutkan ketika pulih. Lookup Payment sebelum proyeksi ada memberi `404`, dan klien retry dengan backoff tanpa membuat order baru. Pembeli yang bukan pemilik juga mendapat `404`, bukan bocoran keberadaan order. Detail kondisi gagal/konflik ada di [ADR-0006](adr/0006-checkout-and-event-reliability.md) (Accepted).

## Pemilihan Protokol

| Komponen | Protokol | Alasan singkat |
|---|---|---|
| Catalog | GraphQL | Data produk sangat bervariasi per kategori; konsumen browser dan partner ([ADR-0003](adr/0003-katalog-graphql.md)) |
| Auth, Order, Payment | REST | Resource jelas dan seragam; webhook Midtrans berbasis HTTP; OpenAPI untuk penguji |
| Order ke Payment | Event asinkron | Diwajibkan topik; memisahkan ketersediaan kedua service ([ADR-0004](adr/0004-order-payment-event-driven.md)) |

## Konsistensi Data (Sesi 02)

| Data | Model | Alasan |
|---|---|---|
| Reservasi stok saat checkout | Kuat | Mencegah oversell |
| Status pembayaran | Kuat setelah konfirmasi Midtrans | Tidak boleh salah menandai order lunas |
| Status order setelah pembayaran | Eventual | Diperbarui lewat event; jeda singkat dapat diterima |
| Tampilan stok di katalog | Eventual | Angka sedikit tertinggal tidak merugikan; reservasi tetap divalidasi |

Catalog menyelesaikan race stok/expiry dalam transaksi lokal. Tidak ada klaim transaksi atomik lintas database atau exactly-once delivery. Order-Payment memakai eventual consistency, idempotensi, kompensasi dan rekonsiliasi.

## Keputusan yang Sudah Dipilih dan yang Masih Dibutuhkan

TypeScript, Hono, GraphQL Yoga, Google OIDC, Neon, Cloudflare Workers/Queues serta kategori awal makanan/pakaian sudah dipilih sebagai baseline teknis. Frontend React/Vite sudah tersedia dan masuk lingkup (FR-UI-*). Pembagian komponen anggota diusulkan di rencana kolaborasi; detail checkout pada ADR-0006 dan kontrak seluruh fitur masih perlu review. Kontrak terstruktur sesi 08 mencakup operasi yang disediakan saat ini; kontrak sistem lengkap tetap mengikuti [rencana kolaborasi](../project/collaboration-plan.md).
