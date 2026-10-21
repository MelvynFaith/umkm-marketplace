# Services

> **Status:** Direncanakan. Belum ada kode. Pembagian service masih dapat berubah (lab 09: memecah aplikasi menjadi microservices).

Setiap service punya satu tanggung jawab, di-deploy secara independen, dan menyediakan kontrak sendiri (sesi 01).

| Service | Folder | Protokol | Kontrak | Tanggung jawab |
|---|---|---|---|---|
| Auth | `services/auth/` | REST | OpenAPI 3.0.3 | Login OAuth2/OIDC, penerbitan JWT, JWKS, token Client Credentials |
| Catalog | `services/catalog/` | GraphQL | SDL | Toko, produk dengan atribut per kategori, stok, API partner |
| Order | `services/order/` | REST | OpenAPI 3.0.3 | Keranjang, pembuatan order, reservasi stok, status order |
| Payment | `services/payment/` | REST + webhook | OpenAPI 3.0.3 | Transaksi Midtrans, verifikasi webhook, event pembayaran |

Order dan Payment tidak saling memanggil secara sinkron. Keduanya berkomunikasi lewat event, lihat [katalog event](../docs/architecture/events.md) dan [ADR-0004](../docs/architecture/adr/0004-order-payment-event-driven.md).

## Konvensi per Service (Rencana)

Setiap folder service nantinya berisi:

- `README.md`: tanggung jawab, cara menjalankan, environment variable
- Kontrak API: `openapi.yaml` (REST) atau `schema.graphql` (GraphQL)
- Migrasi database untuk database milik service tersebut
- Test otomatis
