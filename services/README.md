# Services

> **Status (2026-11-02):** Auth dan Catalog online. Order menjalankan checkout dan pembacaan order secara lokal dengan mock Catalog. Payment, reservasi Catalog dan queue belum diimplementasikan. Lihat kolom Implementasi di [SRS](../docs/requirements/srs.md).

Setiap service punya satu tanggung jawab, di-deploy secara independen, dan menyediakan kontrak sendiri (sesi 01).

| Service | Folder | Protokol | Kontrak | Tanggung jawab |
|---|---|---|---|---|
| Auth | [services/auth/](auth/README.md) | REST | OpenAPI 3.0.3 tersedia | Google OIDC/PKCE, JWT, JWKS, pengguna dan pengajuan seller, administrasi, Client Credentials |
| Catalog | [services/catalog/](catalog/README.md) | GraphQL + REST internal/partner | SDL dan [kontrak REST](catalog/internal-openapi.yaml) tersedia; integrasi reservasi Order masih pending | Toko/produk per kategori, query publik, update terproteksi, API partner, reservasi stok |
| Order | [services/order/](order/README.md) | REST | OpenAPI 3.0.3 tersedia; create, list dan detail diimplementasikan | Pembuatan order, orkestrasi reservasi stok, status order; keranjang tahap berikutnya |
| Payment | `services/payment/` (lihat README Payment) | REST + webhook | Dibuat Benaya; [schema event](../packages/events/README.md) tersedia | Invoice Xendit, verifikasi callback, event pembayaran |

Order dan Payment tidak saling memanggil secara sinkron. Keduanya berkomunikasi lewat event, lihat [katalog event](../docs/architecture/events.md) dan [ADR-0004](../docs/architecture/adr/0004-order-payment-event-driven.md).

## Konvensi per Service

Setiap folder service nantinya berisi:

- `README.md`: tanggung jawab, cara menjalankan, environment variable
- Kontrak API: `openapi.yaml` (REST) atau `schema.graphql` (GraphQL)
- Migrasi database untuk database milik service tersebut
- Test otomatis
