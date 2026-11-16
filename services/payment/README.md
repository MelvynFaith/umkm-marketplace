# Payment Service (ZENTA)

**Status:** Payment membuat invoice Xendit Test Mode dari event `order.created`, menyimpan
status pembayaran, memverifikasi callback dengan mengambil ulang invoice dari Xendit, dan
menerbitkan event hasil pembayaran lewat transactional outbox. **Owner:** Benaya Nathanael Yeroham.

Order dan Payment tidak saling memanggil secara sinkron (AR-02): komunikasi hanya melalui event.
Kode Midtrans dipertahankan hanya untuk verifikasi callback lama; kode itu tidak pernah dipilih
sebagai fallback pembuatan invoice.

## Kontrak

- REST: [openapi.yaml](openapi.yaml) (OpenAPI 3.0.3).
- Event masuk: `order.created`, `order.cancelled` (dari Order, lewat Cloudflare Queue).
- Event keluar: `payment.succeeded`, `payment.failed` (`DENIED`/`CANCELLED`), `payment.expired`.
- Skema database: [migrations/](migrations/).

| Method dan path | Auth | Kebutuhan |
|---|---|---|
| `GET /payments?orderId={uuid}` | Bearer JWT, role `buyer` | FR-PAY-02, NFR-SEC-03 |
| `GET /health` | Tanpa JWT | Liveness |
| `POST /webhooks/xendit` | Tanpa JWT; Xendit callback token dan invoice dikonfirmasi melalui API | FR-PAY-03, NFR-SEC-05 |
| `POST /webhooks/midtrans` | Tanpa JWT; legacy callback signature Midtrans | Kompatibilitas callback lama |

Endpoint internal lain: `POST /dev/run-provider-worker` dan
`POST /dev/run-outbox-relay` (hanya aktif saat `APP_ENV=development`).

## Alur Event-Driven

```text
Order --order.created--> Queue --> consumer Payment
                                     |  inbox dedupe (event_id)
                                     |  INSERT payment (PENDING), kecuali sudah expired
                                     |  INSERT provider_jobs (CREATE_SNAP) jika masih aktif
                                     v
                              provider worker / cron
                                     |  POST Xendit Invoice API
                                     v
                              payment READY + payment_url
                                     |
                  buyer  GET /payments  -> paymentUrl
                                     |
                  Xendit  POST /webhooks/xendit
                                     |  verifikasi x-callback-token
                                     |  konfirmasi GET /v2/invoices/{invoice_id}
                                     |  cocokkan external_id, invoice ID, amount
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
- Callback Xendit tidak dipercaya sebagai sumber status. Service mengambil invoice dari API
  Xendit, lalu mencocokkan invoice ID, `external_id`, dan amount dengan record Payment sebelum
  mengubah status.
- Event `order.created` yang sudah kedaluwarsa ditandai `EXPIRED` tanpa membuat invoice. Worker
  memeriksa `expires_at` lagi tepat sebelum panggilan provider. Saat order dibatalkan, job durabel
  men-expire invoice Xendit; jika callback pembayaran datang setelah pembatalan, status tetap
  `CANCELLED` dan `requires_reconciliation` menjadi `TRUE`.
- `2xx` hanya dikembalikan setelah COMMIT. Payment yang belum ada atau kegagalan konfirmasi
  dijawab `503` supaya Xendit mengirim ulang notifikasi.
- Pembayaran yang terdeteksi setelah pembatalan tidak mengubah status order/payment secara
  otomatis. Operator memeriksa invoice di Xendit Dashboard dan melakukan refund manual dari
  Dashboard; setelah itu operator mencatat hasil refund pada kanal operasional tim. Jangan
  menghapus flag `requires_reconciliation` sebelum hasilnya diverifikasi.
- Outbox ditulis dalam transaksi yang sama dengan perubahan status, lalu di-relay ke
  Cloudflare Queue oleh cron (`runOutboxRelay`).

## Environment Variables

Nilai asli hanya ada di `services/payment/.dev.vars` (gitignored). Jangan pernah menuliskan
nilai rahasia ke repository, issue, atau chat. Placeholder untuk C-10:

| Variabel | Isi |
|---|---|
| `PAYMENT_DIRECT_DATABASE_URL` | Koneksi **direct** Neon (bukan hostname `-pooler`) untuk migrasi, wajib `?sslmode=verify-full` |
| `PAYMENT_DATABASE_URL` | Koneksi runtime Neon (pooled) yang dipakai Worker |
| `XENDIT_SECRET_KEY` | Xendit Test Mode API key; di production disimpan sebagai Worker secret |
| `XENDIT_CALLBACK_TOKEN` | Token callback Xendit; di production disimpan sebagai Worker secret |
| `MIDTRANS_SERVER_KEY` | Legacy callback verification only; tidak membuat invoice baru |
| `JWT_PUBLIC_JWK` | Public JWK RS256 dari Auth Service (tanpa private key) |
| `JWT_ISSUER` | Issuer JWT, harus sama dengan Auth |
| `JWT_AUDIENCE` | Audience JWT, harus sama dengan Auth |
| `PAYMENT_QUEUE` | Binding Cloudflare Queue untuk consumer event dan outbox relay, diatur di `wrangler.jsonc` |
| `APP_ENV` | `development`, `test`, atau `production`; `test` memakai client mock |

Contoh isi (placeholder, bukan nilai asli):

```dotenv
PAYMENT_DIRECT_DATABASE_URL=postgresql://USER:PASSWORD@HOST/DB?sslmode=verify-full
PAYMENT_DATABASE_URL=postgresql://USER:PASSWORD@HOST-pooler/DB?sslmode=verify-full
XENDIT_SECRET_KEY=xnd_development_REPLACE_ME
XENDIT_CALLBACK_TOKEN=REPLACE_ME_CALLBACK_TOKEN
JWT_PUBLIC_JWK='{"kty":"RSA","n":"...","e":"AQAB","kid":"...","alg":"RS256","use":"sig"}'
JWT_ISSUER=http://127.0.0.1:3001
JWT_AUDIENCE=umkm-api
APP_ENV=development
```

## Menjalankan dan Menguji

1. Salin [.dev.vars.example](.dev.vars.example) menjadi `services/payment/.dev.vars`, lalu isi
   kredensial Neon dan Xendit Test Mode. JWT disalin dari `services/auth/.dev.vars`.
2. Jalankan `npm run dev:payment` (port `3004`, Worker `umkm-payment`).
3. Validasi nilai lokal tanpa menampilkan rahasia: `npm run deploy:payment:prepare`.
4. Di akun Cloudflare yang benar, atur secrets secara interaktif; jangan masukkan nilai sebagai
   argumen shell atau `vars`:
   `npx wrangler secret put XENDIT_SECRET_KEY --config services/payment/wrangler.jsonc`
   `npx wrangler secret put XENDIT_CALLBACK_TOKEN --config services/payment/wrangler.jsonc`
5. Di Xendit Dashboard Test Mode, daftarkan `https://<gateway>/webhooks/xendit` sebagai callback
   URL, lalu lakukan deployment dan uji callback melalui gateway.
6. Tes otomatis tidak memerlukan Neon maupun Xendit: `npm test`; typecheck: `npm run typecheck`.
   Decision table, state transitions, and coverage report are in
   [Payment state testing](../../docs/testing/payment-state-testing.md).

Perubahan source belum dianggap online sampai Payment dan Gateway dideploy ulang. Invoice Test
Mode berstatus `PENDING` hanya membuktikan invoice dapat dibuat; uji callback harus memakai
callback URL gateway dan memastikan status invoice dikonfirmasi dari API.

## Database dan Migrasi

Payment memakai database Neon terpisah (database-per-service, NFR-SEC-06).

```sh
npm run db:payment:status
npm run db:payment:migrate -- --apply
```

- Migrasi memakai `PAYMENT_DIRECT_DATABASE_URL`, bukan koneksi pooled.
- Runner menolak hostname `-pooler` dan `sslmode` selain `verify-full`.
- Migrasi yang sudah diterapkan dilewati; isi file yang berubah ditolak dengan
  `MIGRATION_CHECKSUM_CHANGED`.
- Migrasi `002_xendit_invoice_expiry.sql` menambahkan job provider untuk expire invoice.
- Tabel utama: `payment`, `outbox`, `inbox`, `provider_jobs`, `cancelled_orders`,
  `webhook_events`, `payment_schema_migrations`.

## Catatan Keamanan

- Jangan menampilkan atau meng-commit isi `.dev.vars`, server key, atau signature.
- Envelope error selalu `{ error: { code, message, correlationId } }`; pesan tidak memuat
  kredensial.
- Webhook tanpa JWT tetap aman karena callback token diverifikasi, lalu invoice dan amount
  dikonfirmasi ulang ke Xendit API.
- `requires_reconciliation` menandai payment yang perlu ditangani manual; jangan mengubah
  statusnya secara sepihak.
- `XENDIT_SECRET_KEY` dan `XENDIT_CALLBACK_TOKEN` tidak boleh dimasukkan ke `vars` atau commit.
  Atur keduanya sebagai Worker secrets dengan `wrangler secret put` untuk Worker yang benar.
- Di Xendit Dashboard Test Mode, daftarkan callback URL `https://<gateway>/webhooks/xendit`.
  Pengaturan Dashboard dan pengisian Worker secrets harus dilakukan oleh operator yang memiliki
  akses; jangan mengirim nilai rahasia melalui chat atau file repository.
