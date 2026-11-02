# Draf Kontrak Integrasi Antar-Service

**Status:** Proposed, belum disetujui kelompok dan belum menjadi kontrak mesin.
**Tanggal:** 2026-10-30.

Dokumen ini menjadi bahan menyamakan implementasi sebelum anggota menulis kode terpisah. ID kebutuhan tetap merujuk [SRS](../requirements/srs.md). Baseline teknis kini mengikuti [ADR-0007](adr/0007-stack-and-session-08-scope.md) dan platform mengikuti [ADR-0005](adr/0005-platform-hosting.md). Rincian kontrak sistem lengkap tetap draf; pemilihan stack tidak berarti seluruh endpoint sudah diimplementasikan.

Kontrak terstruktur sesi 08 disediakan untuk operasi Auth/Catalog yang masuk lingkup saat ini. OpenAPI/SDL dan JSON Schema seluruh sistem masih perlu dilengkapi pada tahap masing-masing. Cakupan aktual dan callback lokal sesi 08 ada di [catatan implementasi](../project/sesi-08-implementation.md); diagram dan skema sistem lengkap di dokumen ini tidak berarti semua endpoint tersedia.

Kebijakan gateway sesi 09 merupakan rincian [kebutuhan GW9](../requirements/sesi-09-gateway.md), untuk review sebelum integrasi. Kandidat pertama hanya Auth/Catalog. Daftar Order/Payment/webhook di bawah merupakan **target tahap lanjut**, bukan route yang wajib aktif pada sesi 09. Callback dan kontrak payload Auth/Catalog yang sudah tersedia tetap menjadi acuan; perubahan lintas service perlu review konsumen.

## 1. Pemilik Data dan Akses

| Pemilik | Data yang dikelola | Dilarang |
|---|---|---|
| Auth | Identitas pengguna, role, pengajuan seller, client aplikasi, material penerbit token | Mengambil role atau shopId yang dikirim klien sebagai otoritas |
| Catalog | Toko, produk, stok, reservasi, API key partner | Membiarkan klien menentukan harga checkout atau toko pemilik sembarang |
| Order | Order, snapshot item/harga, status, idempotency key pembeli | Membaca tabel Payment atau memanggil Payment sinkron |
| Payment | Transaksi, buyerId dari event order, webhook, status pembayaran | Membaca tabel Order atau memanggil Order sinkron |
| Gateway | Routing dan kebijakan HTTP umum; tidak memiliki database bisnis | Memutuskan kepemilikan produk/order hanya berdasarkan path atau input klien |

Setiap service memverifikasi token dan izin operasinya sendiri. Header identitas dari klien tidak dipercaya; gateway menghapus atau mengganti header internal. Service menggunakan klaim token yang telah diverifikasi, bukan header role/shop buatan klien.

## 2. Konvensi Bersama

- ID bersifat opaque string. Bentuk UUID direkomendasikan untuk ID baru dan wajib untuk `Idempotency-Key` checkout.
- Nilai uang memakai integer **rupiah IDR**, bukan pecahan atau sen. Harga dan total tidak boleh negatif.
- Waktu memakai ISO 8601 UTC, misalnya `2026-10-25T10:00:00Z`.
- `quantity` adalah integer positif. Batas jumlah item per request ditetapkan di kontrak final.
- Satu order hanya berisi produk dari **satu toko** pada MVP; pesanan lintas toko dipecah oleh klien.
- Nama field JSON menggunakan camelCase. Respons tidak memuat secret, private key, atau token provider pembayaran yang tidak diperlukan klien.
- Gateway menghasilkan `X-Correlation-ID` UUID dan meneruskannya ke service serta envelope event. Nilai dari klien hanya digunakan setelah validasi format/panjang; nilai invalid diganti.
- Log memakai correlation ID dan tidak mencatat Authorization, API key, session cookie, secret, atau seluruh body webhook.
- Token Bearer memakai `Authorization: Bearer <token>`. Partner memakai `X-API-Key`; API key tidak dikirim melalui URL.
- Frontend memakai kontrak yang sama dengan klien lain (FR-UI-*); tidak ada endpoint khusus frontend. Refresh token belum ditetapkan.

## 3. Route Publik Melalui Gateway

Path berikut relatif terhadap URL gateway. Tidak ada route publik menuju `/internal/*` atau consumer broker.

### Tahap Integrasi Route

| Kelompok route | Tahap/ketersediaan yang dirancang |
|---|---|
| Gateway `/`, `/health` | Petunjuk/liveness gateway, bukan health Auth atau database |
| `/auth/health`, `/catalog/health` | Gateway memetakan ke `/health` service terkait |
| `/auth/*`, `/.well-known/jwks.json`, `/graphql`, `/partner/products/{id}/stock` | Kandidat integrasi awal; hanya pasangan method/path persis pada tabel yang diizinkan, bukan wildcard seluruh service |
| `/orders*`, `/payments`, `/webhooks/midtrans`, `/seller-applications`, `/admin/*` | Target berikutnya setelah service dan kontraknya tersedia/direview; pada kandidat awal route ini mendapat `404` |
| `/internal/*`, antrean/consumer | Tidak diterbitkan sebagai API publik gateway |

| Method dan path | Tujuan | Kebijakan akses | Hasil utama |
|---|---|---|---|
| `GET /` | Gateway | Publik | `200` petunjuk route, bukan health check |
| `GET /health` | Gateway | Publik | `200` liveness gateway |
| `GET /auth/health` | Auth `/health` | Publik | `200` liveness Auth; bukan bukti Google tersedia |
| `GET /catalog/health` | Catalog `/health` | Publik | `200` liveness Catalog; bukan bukti query Neon sukses |
| `GET /auth/login` | Auth | Publik; mulai Authorization Code + PKCE | `302` ke provider pilihan |
| `GET /auth/callback` | Auth | Validasi cookie, state, nonce/OIDC dan PKCE | JWT aplikasi sebagai JSON; mode UI melalui postMessage ke origin frontend yang dikonfigurasi Auth |
| `POST /auth/token` | Auth | Client ID/secret melalui body sesuai OpenAPI Auth; JWT pengguna tidak diwajibkan | `200` token layanan dengan scope terdaftar |
| `GET /.well-known/jwks.json` | Auth | Publik; hanya public signing keys | `200` JWKS |
| `GET /graphql` | Catalog | Publik | Panduan endpoint; query dijalankan dengan POST |
| `POST /graphql` | Catalog | Query katalog dan introspection publik; token opsional | Respons GraphQL |
| `POST /orders` | Order | Buyer JWT; `Idempotency-Key` wajib | `201` order baru atau replay hasil yang sama |
| `GET /orders` | Order | Buyer hanya order sendiri; seller hanya order tokonya | `200` daftar berpaginasi |
| `GET /orders/{id}` | Order | Pemilik buyer atau seller toko terkait | `200`; objek tidak terlihat menghasilkan `404` |
| `POST /orders/{id}/cancel` | Order | Buyer pemilik, status masih dapat dibatalkan | `200`; transisi tidak sah `409` |
| `POST /orders/{id}/ship` | Order | Seller pemilik toko order; hanya dari `PAID` | `200` status `SHIPPED`; transisi tidak sah `409` |
| `POST /orders/{id}/complete` | Order | Buyer pemilik order; hanya dari `SHIPPED` | `200` status `COMPLETED`; transisi tidak sah `409` |
| `POST /seller-applications` | Auth | Buyer JWT; satu pengajuan `PENDING` per pengguna | `201`; pengajuan aktif sudah ada `409` |
| `GET /admin/seller-applications` | Auth | Admin JWT | `200` daftar berpaginasi |
| `POST /admin/seller-applications/{id}/approve` atau `/reject` | Auth | Admin JWT; hanya dari `PENDING` | `200`; role berubah pada token berikutnya |
| `POST /admin/users/{id}/suspend` | Auth | Admin JWT | `200`; pengguna tidak mendapat token baru |
| `GET /payments?orderId=...` | Payment | Buyer JWT pemilik berdasarkan proyeksi buyerId | `200` status/aksi bayar atau `404` |
| `POST /webhooks/midtrans` | Payment | Tanpa JWT pengguna; verifikasi notifikasi dilakukan Payment | `2xx` setelah penyimpanan aman; payload invalid ditolak |
| `PATCH /partner/products/{id}/stock` | Catalog | API key valid, belum kedaluwarsa, scope write:stock, toko sesuai | `200` stok baru |

Gateway memvalidasi JWT yang disertakan, termasuk pada route GraphQL publik. Token yang disertakan tetapi invalid menghasilkan `401`; jangan menurunkannya menjadi akses anonim. Callback login dan webhook mengikuti mekanisme autentikasinya sendiri, bukan dipaksa memakai JWT pengguna.

Catalog memutuskan izin setiap resolver. Query publik tidak membuat mutation menjadi publik: mutation membutuhkan scope `write:catalog` dan kepemilikan toko. Gateway tidak mencoba menentukan seluruh izin hanya dengan membaca teks query. Mutation `createShop` hanya untuk seller yang belum memiliki toko ([ADR-0009](adr/0009-seller-onboarding-and-order-completion.md)).

Hash, expiry, scope, dan hubungan toko API key partner diverifikasi oleh Catalog sebagai pemilik registrinya. Gateway melakukan penyaringan awal dan rate limit tanpa membaca database Catalog langsung.

### 3.1 Daftar dan GraphQL

Usulan paginasi daftar: `limit` default 20, maksimum 50, dan cursor opaque. Detail nama argumen GraphQL serta bentuk cursor dikunci saat SDL dibuat. Daftar order menerapkan filter kepemilikan sebelum pagination.

Introspection tetap aktif sesuai rancangan repo kelompok. Usulan awal batas depth 8, budget complexity 1.000 unit, dan body 64 KiB mengikuti [kriteria penerimaan](../requirements/acceptance-criteria.md#3-nilai-awal-untuk-direview); angka ini belum disetujui. Perhitungan complexity harus mencakup alias, fragment, dan pengali jumlah item, bukan hanya jumlah field AST. Operasi introspection memiliki budget aman khusus dan diuji dengan Apollo Sandbox agar batas umum tidak membuat introspection tidak dapat dipakai.

Rate limit berlaku per IP untuk anonim serta per identitas/key setelah autentikasi. Kuota final dan perilaku penyimpanan bersama antarreplika ditentukan bersama deployment.

### 3.2 Kebijakan HTTP Gateway Sesi 09

| Bagian | Kontrak usulan |
|---|---|
| Proxy | Tujuan tetap dari konfigurasi/service binding, bukan URL/header Host yang dipilih klien. Method, path, query, content type dan byte body diteruskan sesuai allowlist route |
| Identitas/header | Bearer asli diverifikasi dan diteruskan; header user/role/shop dan forwarding buatan klien dibuang. Cookie hanya ke Auth; `X-API-Key` hanya ke route partner. Correlation ID diterima setelah validasi UUID atau dibuat baru |
| OAuth | Redirect tidak diikuti gateway; `Location`, `Set-Cookie` dan kebijakan popup Auth tetap diterima browser. Callback lokal kandidat: `http://127.0.0.1:3000/auth/callback`, perlu didaftarkan persis ke Google; URI online ditetapkan saat rencana deployment tersedia |
| CORS/preflight | Origin, method dan header dari allowlist. Preflight valid pada route dikenal mendapat `204`; preflight invalid ditolak. Tanpa header Origin, pemeriksaan token/kuota tetap berlaku. CORS bukan mekanisme autentikasi |
| Ukuran dan timeout | Usulan request 64 KiB, respons buffered 1 MiB dan deadline upstream 5 detik. Body aktual dibatasi, bukan hanya deklarasi `Content-Length`; kebijakan kompresi/upload/webhook ditinjau sebelum mengaktifkan route baru |
| Penolakan | Path tidak dikenal/internal `404`; method salah pada path dikenal `405` dengan `Allow`; bearer invalid `401`; body berlebih `413`; kuota `429` dengan `Retry-After` |
| Kegagalan | Koneksi/hasil upstream tak dapat dipakai `502`, kebijakan/dependensi gateway tidak tersedia `503`, deadline `504`. Error service yang sudah terbentuk tetap mengikuti kontraknya. Gateway tidak me-retry mutation otomatis |
| Cache/log | Respons API privat/mutation/payment tidak masuk cache bersama. Cache JWKS hanya metadata publik dengan TTL/rotasi. Log terstruktur tanpa token, cookie, query OAuth, body dan detail koneksi |
| Isolasi produksi | URL `workers.dev`, preview dan custom domain/route publik Auth/Catalog ditutup sebelum migrasi dinyatakan selesai. Service tetap memverifikasi token dan izin; port lokal bukan bukti isolasi produksi |

Kesalahan otorisasi resolver GraphQL dapat berisi `UNAUTHENTICATED`/`FORBIDDEN` dalam `errors[].extensions` dengan HTTP `200`; klien wajib memeriksa body. Ini berbeda dari bearer invalid yang ditolak gateway pada lapisan HTTP dengan `401`.

Angka dan pilihan penyimpanan counter masih kandidat pada [ADR-0008](adr/0008-session-09-gateway.md). Kontrak payload Auth tetap pada [OpenAPI Auth](../../services/auth/openapi.yaml), sedangkan operasi Catalog tetap pada [SDL Catalog](../../services/catalog/schema.graphql). Kontrak ini tidak membuat fitur Order/Payment pada bagian berikut otomatis tersedia.

## 4. Checkout dan Idempotensi

Kebutuhan terkait: FR-ORD-02 sampai FR-ORD-06, FR-CAT-06, NFR-REL-03 dan NFR-REL-04.

Contoh body `POST /orders`:

```json
{
  "items": [
    { "productId": "product-001", "quantity": 2 }
  ]
}
```

Klien tidak mengirim `buyerId`, `shopId`, harga, total, role, atau status sebagai nilai otoritatif. Order mengambil buyer dari JWT dan identitas toko/harga dari Catalog. Field tambahan tidak dikenal ditolak oleh kontrak final, bukan digunakan diam-diam.

1. Buyer mengirim UUID `Idempotency-Key`; Order mengklaim key secara atomik dengan unique constraint per buyer, hash body yang telah dinormalisasi, dan satu orderId stabil sebelum memanggil Catalog. Retry/proses yang pulih memakai orderId tersebut; tidak membuat identitas reservasi baru untuk key sama.
2. Order meminta Catalog melakukan cek harga dan reservasi secara atomik. Catalog mengembalikan reservationId, shopId, shopOwnerId (pemilik toko, untuk akses seller), snapshot harga, total IDR dan expiresAt.
3. Order menyimpan snapshot item, status `PENDING_PAYMENT`, reservationId dan event outbox dalam transaksi lokal.
4. Order menjawab `201` dengan ID, status dan expiresAt; respons tidak menunggu transaksi Midtrans tersedia.
5. Relay mengirim `order.created` dari outbox; Payment membuat atau melanjutkan transaksi secara idempoten.

Buyer yang mengulang key dan body sama mendapat order dan hasil checkout yang sama, tanpa reservasi/event/transaksi kedua. Key sama dengan body berbeda menghasilkan `409 IDEMPOTENCY_CONFLICT`. Key milik buyer berbeda tidak menjadi akses ke order buyer pertama. Request bersamaan yang masih diproses memberi `409 REQUEST_IN_PROGRESS` dan boleh diulang; kebijakan retensi key akan ditetapkan pada kontrak final.

Snapshot berisi productId, nama saat checkout, unitPrice, quantity, subtotal dan currency. Perubahan harga katalog berikutnya tidak mengubah total order yang sudah dibuat.

## 5. Pembayaran Asinkron

Kebutuhan terkait: AR-02, FR-PAY-01 sampai FR-PAY-04.

- Payment menyimpan `orderId`, `buyerId`, jumlah, currency dan expiresAt dari event tepercaya. Data ini dipakai untuk otorisasi endpoint pembayaran tanpa panggilan sinkron ke Order.
- Setelah membuat order, klien membaca status dengan `GET /payments?orderId=...` melalui gateway, memakai JWT buyer yang sama.
- Sebelum event membentuk proyeksi Payment, respons adalah `404`. Objek belum tersedia dan objek bukan milik pengguna memakai respons `404` yang sama agar keberadaan order tidak bocor.
- Klien dapat retry dengan backoff terbatas sambil mempertahankan orderId yang diterima dari checkout. `404` bukan alasan membuat order baru.
- Jika proyeksi sudah ada tetapi transaksi provider belum siap, respons `200` berisi status `PENDING`, tanpa paymentUrl. Ketika siap, status dan paymentUrl/token yang memang dibutuhkan buyer dikembalikan.
- Error permanen provider menghasilkan status aplikasi yang terdokumentasi; sistem tidak mengarang URL pembayaran. Skema status Payment dan bentuk respons final dibuat di OpenAPI berikutnya.
- Midtrans hanya mengakses webhook melalui gateway. Payment memverifikasi signature dan mengonfirmasi status ke API Midtrans sebelum menerbitkan hasil pembayaran.
- Webhook ganda menghasilkan efek bisnis satu kali. `2xx` diberikan setelah hasil atau pekerjaan lanjutan tersimpan secara tahan gagal, bukan sebelum ada penyimpanan.
- Payment dan Order tidak saling memanggil sinkron, termasuk untuk membaca status pembayaran, memvalidasi pemilik, atau mengambil token bayar.

## 6. Kontrak Internal Catalog

Route internal tidak dipublikasikan gateway. Jalur jaringan dan autentikasi broker bergantung platform; jangan mengandalkan nama path `/internal` sebagai kontrol keamanan.

Kontrak mesin: [services/catalog/internal-openapi.yaml](../../services/catalog/internal-openapi.yaml).

| Operasi | Pemanggil dan izin | Invariant / hasil |
|---|---|---|
| `POST /internal/reservations` | Order, Client Credentials, reserve:stock | orderId + items; reserve atomik seluruh item satu toko atau gagal seluruhnya. `201` baru, `200` replay, `409 STOCK_CONFLICT` atau `RESERVATION_CONFLICT` |
| `POST /internal/reservations/{id}/commit` | Order, Client Credentials, commit:stock | Diterima sampai `commitDeadline` (`expiresAt` + 10 menit); idempoten; `409 RESERVATION_RELEASED` atau `RESERVATION_EXPIRED` |
| `POST /internal/reservations/{id}/release` | Order, Client Credentials, release:stock | Idempoten; `409 RESERVATION_COMMITTED` jika pembayaran sudah menang |

Auth hanya memberi scope yang terdaftar bagi client; pemanggil tidak dapat meminta scope sembarang. Catalog memverifikasi issuer, audience, signature, expiry serta scope token layanan, lalu memeriksa hubungan reservationId dengan orderId. JWT buyer tidak menggantikan token layanan pada operasi ini.

Ketiga scope perlu ditambahkan ke registry client Auth untuk client `order-service`. Audience tetap `umkm-api`.

### 6.1 Invariant Stok dan Kompensasi

- Catalog memiliki `onHand` (stok fisik), `reserved` (jumlah reservasi aktif), dan `available = onHand - reserved`.
- Seluruh nilai integer nonnegatif dan `reserved <= onHand`. Reserve mengurangi available dengan menaikkan reserved, tanpa mengurangi onHand.
- Commit mengurangi onHand dan reserved sebesar quantity yang sama; release hanya mengurangi reserved. Operasi ulang tidak mengubah stok lagi.
- Replay reservasi yang sudah COMMITTED mengembalikan hasil sukses lama walaupun clock sudah melewati expiry; hanya commit baru untuk ACTIVE yang expired ditolak. Release tidak membalik stok COMMITTED. Order menyerialkan cancel dan sukses bayar agar commit yang sudah berhasil tidak diikuti pengakuan CANCELLED dari status lokal yang tertinggal.
- Partner memperbarui **onHand**, bukan available. Nilai baru di bawah reserved ditolak `409 STOCK_CONFLICT`.
- Reserve idempoten per orderId dan body; perbedaan item pada orderId sama menghasilkan `409`.
- Reservasi berlaku 15 menit. Cron Catalog mengubah reservasi `ACTIVE` yang melewati `commitDeadline` menjadi `EXPIRED` dan melepas stoknya, untuk reservasi yatim jika Order gagal menyimpan order.
- Proposal outbox/inbox, kompensasi, lifecycle reservasi dan resolusi balapan bayar/batal ada di [ADR-0006](adr/0006-checkout-and-event-reliability.md) (Accepted). Catalog menjadi penentu pemenang antara cancel dan pembayaran: hanya satu dari `commit` dan `release` yang berhasil untuk satu reservasi.

## 7. Error, Status dan Korelasi

Usulan bentuk error REST:

```json
{
  "error": {
    "code": "STOCK_CONFLICT",
    "message": "Stok tidak mencukupi untuk permintaan ini.",
    "correlationId": "00000000-0000-4000-8000-000000000001"
  }
}
```

| HTTP | Makna |
|---|---|
| `400` | Body, argumen, scope request atau format key tidak valid |
| `401` | Credential wajib tidak ada, invalid atau kedaluwarsa |
| `403` | Identitas valid tetapi operasi/scope tidak diizinkan |
| `404` | Route/objek tidak tersedia atau objek tidak terlihat oleh pengguna |
| `409` | Konflik stok, idempotensi atau transisi status |
| `429` | Rate limit terlampaui; sertakan Retry-After |
| `502` / `503` | Upstream gagal/tidak tersedia; jangan memuat detail koneksi internal |

Error GraphQL mengikuti envelope `errors[]`, dengan code dan correlationId pada `extensions`; hasil parsial harus diperiksa di body meskipun HTTP `200`. Kesalahan parse/validation dan autentikasi HTTP ditetapkan dalam kontrak GraphQL final. Stack trace dan query SQL tidak masuk respons.

## 8. Aturan Event dan Langkah Penyepakatan

Envelope dan daftar event dipelihara di [events.md](events.md). Setiap event memiliki eventId unik, version, correlationId, occurredAt dan payload yang tervalidasi. Inbox menduplikasi berdasarkan `(consumer, eventId)`; business key seperti orderId/paymentId dipakai untuk idempotensi operasi, bukan untuk membuang seluruh transisi berikutnya.

Outbox, ACK setelah transaksi consumer, retry, dead-letter dan transisi status monoton mengikuti ADR-0006. `payment.failed` yang tiba terlambat tidak boleh menurunkan order yang sudah PAID. Pembayaran setelah CANCELLED/EXPIRED ditandai `requiresReconciliation` dan ditangani operator.

Sebelum coding paralel: sepakati aturan MVP ini, tunjuk pemilik kontrak setiap service, buat OpenAPI/SDL beserta contoh sukses/gagal, lalu review bersama pengguna kontraknya. Setelah disepakati, perubahan breaking memerlukan review kedua pemilik service dan pembaruan versi kontrak; jangan hanya mengubah implementasi satu pihak.
