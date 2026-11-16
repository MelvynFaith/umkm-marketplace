# Payment Service (ZENTA)

> **Keputusan provider 15 November 2026:** Xendit Test Mode dipilih untuk menggantikan Midtrans. Kode Xendit terbaru dari Benaya belum dipush saat konfirmasi; isi README dan implementasi Midtrans di bawah masih menjadi referensi kode yang ada. Laporan invoice Xendit PENDING dari operator belum membuktikan pembayaran/callback atau integrasi deployment. Jangan memakai instruksi deployment Midtrans sebagai konfigurasi Xendit.

**Status:** 205 test PASS (`npm test`). `GET /payments` dan `POST /webhooks/midtrans` berjalan
lokal dengan PGlite untuk tes; migrasi `001_payment_tables.sql` sudah diterapkan ke database
Payment di Neon. **Owner:** Benaya Nathanael Yeroham.

Payment bertanggung jawab membuat transaksi Midtrans Snap dari event `order.created`, menyimpan
status pembayaran, memverifikasi webhook Midtrans, dan menerbitkan event hasil pembayaran lewat
transactional outbox. Order dan Payment tidak saling memanggil secara sinkron (AR-02): komunikasi
hanya melalui event.

## Kontrak

Integrasi route `/payments` dan `/webhooks/midtrans` melalui service binding gateway dijelaskan di [panduan integrasi Payment/Gateway](../../docs/project/payment-gateway-integration.md), termasuk mode lokal dan batas signature manual dengan dummy key.

- REST: [openapi.yaml](openapi.yaml) (OpenAPI 3.0.3).
- Event masuk: `order.created`, `order.cancelled` (dari Order, lewat Cloudflare Queue).
- Event keluar: `payment.succeeded`, `payment.failed` (`DENIED`/`CANCELLED`), `payment.expired`.
- Skema database: [migrations/001_payment_tables.sql](migrations/001_payment_tables.sql).

| Method dan path | Auth | Kebutuhan |
|---|---|---|
| `GET /payments?orderId={uuid}` | Bearer JWT, role `buyer` | FR-PAY-02, NFR-SEC-03 |
| `POST /webhooks/midtrans` | Tanpa JWT; signature Midtrans | FR-PAY-03, NFR-SEC-05 |

Endpoint internal lain: `GET /health`, `POST /dev/run-provider-worker` dan
`POST /dev/run-outbox-relay` (hanya aktif saat `APP_ENV=development`).

## Alur Event-Driven

```text
Order --order.created--> Queue --> consumer Payment
                                     |  inbox dedupe (event_id)
                                     |  INSERT payment (PENDING)
                                     |  INSERT provider_jobs (CREATE_SNAP)
                                     v
                              provider worker / cron
                                     |  POST Snap Midtrans
                                     v
                              payment READY + payment_url
                                     |
                  buyer  GET /payments  -> paymentUrl
                                     |
                  Midtrans  POST /webhooks/midtrans
                                     |  verifikasi signature SHA-512
                                     |  konfirmasi GET /v2/{order_id}/status
                                     |  satu transaksi SQL:
                                     |    webhook_events (dedupe)
                                     |    update payment
                                     |    INSERT outbox
                                     v
                              outbox relay --> Queue
                                     |
        payment.succeeded / payment.failed / payment.expired --> consumer Order
```

Detail penting:

- `order.cancelled` yang tiba lebih dulu disimpan sebagai tombstone di `cancelled_orders`;
  `order.created` berikutnya untuk order yang sama dilewati (ADR-0006).
- Status webhook tidak dipercaya. Service memakai `transaction_status` dari Midtrans Status API
  sebagai sumber kebenaran, lalu memakai `transaction_id` + status itu sebagai kunci deduplikasi.
- `2xx` hanya dikembalikan setelah COMMIT. Payment yang belum ada atau kegagalan konfirmasi
  dijawab `503` supaya Midtrans mengirim ulang notifikasi.
- Settlement yang datang setelah payment `CANCELLED` tidak mengubah status; payment ditandai
  `requires_reconciliation = TRUE`.
- Outbox ditulis dalam transaksi yang sama dengan perubahan status, lalu di-relay ke
  Cloudflare Queue oleh cron (`runOutboxRelay`).

## Environment Variables

Nilai asli hanya ada di `services/payment/.dev.vars` (gitignored). Jangan pernah menuliskan
nilai rahasia ke repository, issue, atau chat. Placeholder untuk C-10:

| Variabel | Isi |
|---|---|
| `PAYMENT_DIRECT_DATABASE_URL` | Koneksi **direct** Neon (bukan hostname `-pooler`) untuk migrasi, wajib `?sslmode=verify-full` |
| `PAYMENT_DATABASE_URL` | Koneksi runtime Neon (pooled) yang dipakai Worker |
| `MIDTRANS_SERVER_KEY` | Server key Midtrans Sandbox; dipakai untuk signature dan Basic Auth Status API |
| `MIDTRANS_CLIENT_KEY` | Client key Midtrans Sandbox untuk Snap di frontend; tidak dibaca worker |
| `MIDTRANS_IS_PRODUCTION` | `true` hanya untuk endpoint produksi Midtrans; default sandbox |
| `JWT_PUBLIC_JWK` | Public JWK RS256 dari Auth Service (tanpa private key) |
| `JWT_ISSUER` | Issuer JWT, harus sama dengan Auth |
| `JWT_AUDIENCE` | Audience JWT, harus sama dengan Auth |
| `PAYMENT_QUEUE` | Binding Cloudflare Queue untuk consumer event dan outbox relay, diatur di `wrangler.jsonc` |
| `APP_ENV` | `development` atau `test`; `test` membuat client Midtrans memakai mock |

Contoh isi (placeholder, bukan nilai asli):

```dotenv
PAYMENT_DIRECT_DATABASE_URL=postgresql://USER:PASSWORD@HOST/DB?sslmode=verify-full
PAYMENT_DATABASE_URL=postgresql://USER:PASSWORD@HOST-pooler/DB?sslmode=verify-full
MIDTRANS_SERVER_KEY=REPLACE_ME_SERVER_KEY
MIDTRANS_CLIENT_KEY=REPLACE_ME_CLIENT_KEY
MIDTRANS_IS_PRODUCTION=false
JWT_PUBLIC_JWK='{"kty":"RSA","n":"...","e":"AQAB","kid":"...","alg":"RS256","use":"sig"}'
JWT_ISSUER=http://127.0.0.1:3001
JWT_AUDIENCE=umkm-api
APP_ENV=development
```

## Menjalankan dan Menguji

1. Salin [.dev.vars.example](.dev.vars.example) menjadi `services/payment/.dev.vars`, lalu isi
   kredensial Neon dan Midtrans Sandbox. JWT disalin dari `services/auth/.dev.vars`.
2. Jalankan `npm run dev:payment` (port `3004`, Worker `umkm-payment`).
3. Tes otomatis tidak memerlukan Neon maupun Midtrans:
   `npm test` menjalankan seluruh suite (205 tes), termasuk 17 tes webhook dengan PGlite dan
   mock Status API.
4. Typecheck: `npx tsc --noEmit`.

## Database dan Migrasi

Payment memakai database Neon terpisah (database-per-service, NFR-SEC-06).

```powershell
npm run db:payment:status
npm run db:payment:migrate -- --apply
```

- Migrasi memakai `PAYMENT_DIRECT_DATABASE_URL`, bukan koneksi pooled.
- Runner menolak hostname `-pooler` dan `sslmode` selain `verify-full`.
- Migrasi yang sudah diterapkan dilewati; isi file yang berubah ditolak dengan
  `MIGRATION_CHECKSUM_CHANGED`.
- Tabel utama: `payment`, `outbox`, `inbox`, `provider_jobs`, `cancelled_orders`,
  `webhook_events`, `payment_schema_migrations`.

## Deployment Sandbox di Cloudflare

Benaya menyiapkan kode Payment dan konfigurasi Midtrans; Bambang menjalankan deployment serta integrasi Gateway sesuai [pembagian tugas](../../docs/project/collaboration-plan.md).

1. Gunakan mesin operator dengan `.local/cloudflare-production/` yang berisi `state.json`, `auth.secrets.json`, `catalog.secrets.json` dan `order.secrets.json` dari deployment yang berlaku.
2. Isi `PAYMENT_DATABASE_URL` pooled, `PAYMENT_DATABASE_NAME`, `MIDTRANS_SERVER_KEY` Sandbox asli dan `MIDTRANS_IS_PRODUCTION=false` di `services/payment/.dev.vars`. Simpan konfigurasi ini secara privat.
3. Pastikan queue `order-events`, `order-events-dlq`, `payment-events` dan `payment-events-dlq` tersedia pada akun Cloudflare yang sama.
4. Jalankan `npm run deploy:payment:prepare`, `npm run deploy:payment:validate`, kemudian `npm run deploy:payment`.
5. Ikuti [pemasangan binding PAYMENT](../../docs/project/payment-gateway-integration.md#pemasangan-production), lalu uji transaksi Sandbox, webhook dan perubahan Order menjadi PAID.

Setiap perintah membaca ulang konfigurasi dan memeriksa koneksi database secara read-only sebelum menulis berkas deployment. Pemeriksaan menolak key kosong/placeholder/production, koneksi non-pooled atau TLS yang salah, database bersama Auth/Catalog/Order, role administratif dan grant tabel yang kurang. Konfigurasi memakai public key serta issuer Auth production, `APP_ENV=production`, endpoint Midtrans Sandbox, Queue/Cron dan ingress internal. Perintah tidak mengirim transaksi Midtrans saat validasi; bentuk key yang lolos tetap memerlukan pengujian provider Sandbox.

## Catatan Keamanan

- Jangan menampilkan atau meng-commit isi `.dev.vars`, server key, atau signature.
- Envelope error selalu `{ error: { code, message, correlationId } }`; pesan tidak memuat
  kredensial.
- Webhook tanpa JWT tetap aman karena signature diverifikasi dengan server key dan status
  dikonfirmasi ulang ke Midtrans.
- `requires_reconciliation` menandai payment yang perlu ditangani manual; jangan mengubah
  statusnya secara sepihak.
