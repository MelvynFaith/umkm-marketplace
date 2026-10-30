# Services

> **Status:** Auth dan fondasi Catalog tersedia untuk sesi 08. Order, Payment dan komunikasi event merupakan tahap lanjutan. Lihat [cakupan sesi 08](../docs/project/sesi-08-implementation.md).

Setiap service punya satu tanggung jawab, di-deploy secara independen, dan menyediakan kontrak sendiri (sesi 01).

| Service | Folder | Protokol | Kontrak | Tanggung jawab |
|---|---|---|---|---|
| Auth | [services/auth/](auth/README.md) | REST | OpenAPI 3.0.3 tersedia | Google OIDC/PKCE, JWT, JWKS, Client Credentials dasar |
| Catalog | [services/catalog/](catalog/README.md) | GraphQL | SDL tersedia | Fondasi toko/produk kategori, query publik, update terproteksi dan API partner |
| Order | [services/order/](order/README.md) | REST | OpenAPI 3.0.3 tersedia, implementasi belum | Pembuatan order, reservasi stok, status order; keranjang tahap berikutnya |
| Payment | `services/payment/` | REST + webhook | OpenAPI 3.0.3 | Transaksi Midtrans, verifikasi webhook, event pembayaran |

Order dan Payment tidak saling memanggil secara sinkron. Keduanya berkomunikasi lewat event, lihat [katalog event](../docs/architecture/events.md) dan [ADR-0004](../docs/architecture/adr/0004-order-payment-event-driven.md).

## Konvensi per Service

Setiap folder service nantinya berisi:

- `README.md`: tanggung jawab, cara menjalankan, environment variable
- Kontrak API: `openapi.yaml` (REST) atau `schema.graphql` (GraphQL)
- Migrasi database untuk database milik service tersebut
- Test otomatis
