# Arsitektur Sistem

> **Status:** Draf usulan dari sesi 08. Platform hosting dan broker belum ditetapkan ([ADR-0005](adr/0005-platform-hosting.md)). Komponen yang diwajibkan topik (Catalog GraphQL, Order dan Payment terpisah lewat event) tidak berubah.

![Diagram arsitektur usulan sesi 08](../assets/sesi-08/diagram-arsitektur-kelompok-d.png)

Diagram di atas dibuat untuk tugas sesi 08 dan masih menyebut Vercel Services dan Vercel Queues. Keduanya sekarang hanya salah satu opsi; lihat ADR-0005.

## Komponen

| Komponen | Protokol | Tanggung jawab | Data |
|---|---|---|---|
| API Gateway | HTTP | Pintu masuk publik tunggal, routing, validasi JWT dan API key, rate limit | Tidak ada |
| Auth Service | REST | Login OAuth2/OIDC, penerbitan JWT, JWKS, token Client Credentials | Pengguna, role, client |
| Catalog Service | GraphQL | Toko, produk dengan atribut per kategori, stok, reservasi stok | Toko, produk, stok, reservasi, API key partner |
| Order Service | REST | Keranjang, order, status order | Order, item order |
| Payment Service | REST + webhook | Transaksi Midtrans, verifikasi webhook | Transaksi pembayaran |
| Message broker | Event | Mengantarkan event antara Order dan Payment | Antrean event |
| Neon Postgres | SQL over TLS | Penyimpanan data; database atau role per service | |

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
    O->>O: simpan order PENDING_PAYMENT
    O-)Q: order.created
    O-->>B: 201 Created
    Q-)P: order.created
    P->>M: buat transaksi
    M-->>P: token pembayaran
    B->>M: bayar
    M->>G: webhook notifikasi
    G->>P: teruskan webhook
    P->>P: verifikasi signature + konfirmasi status
    P-)Q: payment.succeeded
    Q-)O: payment.succeeded
    O->>O: order PAID
```

Order Service tidak menunggu Payment Service. Jika Payment Service mati, order tetap tersimpan dan event diproses setelah service pulih (AR-02).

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
