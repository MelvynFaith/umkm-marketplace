# Arsitektur Sistem

> **Status:** Draf usulan dari sesi 08. Platform hosting dan broker belum ditetapkan ([ADR-0005](adr/0005-platform-hosting.md)). Komponen yang diwajibkan topik (Catalog GraphQL, Order dan Payment terpisah lewat event) tidak berubah.

**Diperbarui:** 2026-10-25. Rincian integrasi baru adalah proposal untuk review, belum implementasi. Acuan: [SRS](../requirements/srs.md), [kriteria penerimaan](../requirements/acceptance-criteria.md), [kontrak](contracts.md), [rancangan gateway sesi 09](gateway-design.md).

## Diagram Acuan Kerja Bersama

```mermaid
flowchart TB
    U[Browser / Postman / partner] --> G[API Gateway - pintu HTTP publik]
    IDP[Penyedia OAuth2 / OIDC] <-->|login dan callback| G
    M[Midtrans Sandbox] -->|webhook| G
    subgraph INTERNAL[Service dan penyimpanan internal]
        A[Auth Service]
        C[Catalog GraphQL]
        O[Order Service]
        P[Payment Service]
        Q[Message broker - pilihan belum final]
        AD[(Neon - data Auth)]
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
    P -->|buat transaksi / cek status| M
```

Garis login provider menggambarkan alur redirect browser; token exchange dilakukan Auth ke provider secara server-to-server. Gateway meneruskan endpoint login/callback. Tidak ada path publik langsung menuju consumer atau operasi reservasi. Masing-masing service menyimpan data pada database/schema yang diisolasi role di Neon dan dilarang membaca tabel service lain. Pemisahan akses harus diuji; role berbeda dengan izin luas saja tidak cukup.

Public JWKS Auth dipakai gateway dan service untuk memverifikasi JWT; private signing key hanya tersedia pada Auth. Platform yang tidak mendukung service privat perlu kontrol ingress terautentikasi yang setara, diputuskan sebelum deploy. Menamai route `internal` tidak otomatis mengisolasi jaringan.

[Gambar sesi 08](../assets/sesi-08/diagram-arsitektur-kelompok-d.png) tetap disimpan sebagai artefak historis. Penyebutan Vercel Services/Queues di gambar itu bukan keputusan hosting final.

## Komponen

| Komponen | Protokol | Tanggung jawab | Data |
|---|---|---|---|
| API Gateway | HTTP | Pintu masuk publik tunggal, routing, pemeriksaan JWT yang disertakan, penyaringan credential partner, rate limit | Tidak ada data bisnis |
| Auth Service | REST | Login OAuth2/OIDC, penerbitan JWT, JWKS, token Client Credentials | Pengguna, role, client |
| Catalog Service | GraphQL | Toko, produk dengan atribut per kategori, stok, reservasi stok | Toko, produk, stok, reservasi, API key partner |
| Order Service | REST | Order, snapshot harga, status dan orkestrasi stok; keranjang tahap berikutnya | Order, item order, idempotency key, outbox/inbox |
| Payment Service | REST + webhook | Transaksi Midtrans, payment URL, verifikasi webhook | Transaksi pembayaran, proyeksi buyerId, pekerjaan provider, outbox/inbox |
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

Order Service tidak menunggu Payment Service. Jika Payment Service/broker mati sementara, order dan outbox tetap tersimpan; relay/consumer melanjutkan ketika pulih. Lookup Payment sebelum proyeksi ada memberi `404`, dan klien retry dengan backoff tanpa membuat order baru. Pembeli yang bukan pemilik juga mendapat `404`, bukan bocoran keberadaan order. Detail kondisi gagal/konflik ada di [ADR-0006](adr/0006-checkout-and-event-reliability.md), status Proposed.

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

## Keputusan yang Masih Dibutuhkan

Runtime/framework, provider login, hosting/broker, kategori awal, owner anggota dan proposal MVP belum ditetapkan. Isi keputusan tersebut lewat review SRS/ADR dan [rencana kolaborasi](../project/collaboration-plan.md). Kontrak OpenAPI/SDL final menjadi tugas sebelum implementasi masing-masing service; markdown ini belum menggantikannya.
