# Keselarasan dengan Materi Mata Kuliah

Dokumen ini memetakan materi [Web Service](https://webservice.philipus.my.id/) yang sudah diajarkan ke keputusan proyek. Tujuannya memastikan proyek tetap relevan dengan mata kuliah dan memudahkan penulisan laporan.

**Terakhir ditinjau:** 2026-11-08 (sesi 11 dan lab 10 sudah terbit; lab 11 sampai 14 belum terbit).

## Sesi Kuliah

| Sesi | Topik | Yang diterapkan di proyek | Lokasi |
|---|---|---|---|
| [01](https://webservice.philipus.my.id/kuliah/sesi-01) | Evolusi arsitektur: monolith, SOA, microservices | Satu service satu tanggung jawab, deploy independen, setiap service punya kontrak | [services/](../../services/README.md), C-01 |
| [02](https://webservice.philipus.my.id/kuliah/sesi-02) | Distributed system: CAP, konsistensi, fault tolerance | Konsistensi dipilih per jenis data (reservasi stok kuat, tampilan katalog eventual); timeout, retry dengan backoff | NFR-REL-01 sampai 04 |
| [03](https://webservice.philipus.my.id/kuliah/sesi-03) | SOA & SOAP, WSDL, contract-first | Kontrak ditulis sebelum implementasi | NFR-API-03 |
| [04](https://webservice.philipus.my.id/kuliah/sesi-04) | REST lanjutan: Richardson Maturity Model, HATEOAS | REST minimal Level 2; `_links` opsional pada order | NFR-API-01, FR-ORD-07 |
| [05](https://webservice.philipus.my.id/kuliah/sesi-05) | GraphQL: skema, query, mutation, resolver, N+1 | Catalog Service GraphQL dengan DataLoader | AR-01, NFR-PERF-02 |
| [06](https://webservice.philipus.my.id/kuliah/sesi-06) | gRPC & Protocol Buffers | Tidak dipakai; aturan praktis "gRPC hanya internal" menjadi dasar penolakan di justifikasi | [ADR-0003](../architecture/adr/0003-katalog-graphql.md) |
| [07](https://webservice.philipus.my.id/kuliah/sesi-07) | Perbandingan arsitektur, kerangka 4 pertanyaan | Kerangka wajib untuk justifikasi protokol di laporan 4.3 | C-06, [ADR-0003](../architecture/adr/0003-katalog-graphql.md) |
| [08](https://webservice.philipus.my.id/kuliah/sesi-08) | OAuth2, API key, mTLS, kick-off proyek | Authorization Code + PKCE, Client Credentials, API key partner, mTLS opsional | NFR-SEC-*, [rancangan keamanan](../security/rancangan-keamanan-awal.md) |
| [09](https://webservice.philipus.my.id/kuliah/sesi-09) | API gateway & reverse proxy: routing, rate limit, autentikasi di tepi, aggregation, BFF, risiko SPOF | Gateway tipis di depan semua service; service tetap memverifikasi token dan izin per data | [rancangan gateway](../architecture/gateway-design.md), [ADR-0008](../architecture/adr/0008-session-09-gateway.md) |
| [10](https://webservice.philipus.my.id/kuliah/sesi-10) | Arsitektur microservices: kapan memecah monolith, database per service, service discovery, load balancing dengan health check, circuit breaker (timeout, retry, fallback) | Database Neon terpisah per service; discovery lewat nama service binding dan load balancing oleh platform; health check tiap service. Saat Catalog tidak tersedia, Order memakai timeout 3 detik dan fallback `503 CATALOG_UNAVAILABLE` yang aman diulang dengan `Idempotency-Key`; circuit breaker belum ada. Jika order gagal disimpan setelah stok direservasi, Order melepas reservasi (kompensasi) | NFR-REL-01/03/06, NFR-OBS-01, [ADR-0006](../architecture/adr/0006-checkout-and-event-reliability.md), [Order](../../services/order/README.md) |
| [11](https://webservice.philipus.my.id/kuliah/sesi-11) | Komunikasi asinkron: message queue, pub/sub, event-driven, webhook; at-least-once, consumer idempoten, DLQ, eventual consistency | Order dan Payment hanya bertukar event lewat Cloudflare Queues dengan outbox di producer dan inbox di consumer; retry 5 kali lalu DLQ; webhook Midtrans diverifikasi lalu dikonfirmasi ke Status API. Materi meminta rancangan komunikasi asinkron 1 sampai 2 halaman sebelum sesi 12 (tabel sinkron/asinkron, katalog event, penanganan duplikat/retry/gagal permanen, satu skenario eventual consistency); isinya bersumber dari ADR-0006 dan katalog event | AR-02, NFR-REL-03/05, [ADR-0006](../architecture/adr/0006-checkout-and-event-reliability.md), [katalog event](../architecture/events.md) |

### Kerangka 4 Pertanyaan (Sesi 07)

Dipakai untuk setiap keputusan protokol:

1. **Siapa konsumen API?** Browser/mobile publik: REST atau GraphQL. Antar microservice internal: gRPC. Partner legacy: SOAP.
2. **Seberapa bervariasi kebutuhan data per klien?** Sangat bervariasi: GraphQL. Seragam: REST cukup.
3. **Seberapa kritis performa dan latency?** Volume tinggi, latency sangat rendah: gRPC. Sebagian besar API publik: REST/GraphQL cukup.
4. **Apakah harus mendukung sistem legacy?** Jika ya, migrasi paksa mungkin tidak sepadan.

## Praktikum

| Lab | Topik | Teknologi yang diajarkan | Yang diterapkan di proyek |
|---|---|---|---|
| [01](https://webservice.philipus.my.id/praktikum/lab-01.html) | Setup environment | Docker Desktop, Postman/Insomnia, akun Neon, Render, Cloudflare | Docker untuk menjalankan lokal; koleksi Postman untuk penguji |
| [02](https://webservice.philipus.my.id/praktikum/lab-02.html) | Demo SOAP | Postman, WSDL | Tidak dipakai (tidak ada sistem legacy) |
| [03](https://webservice.philipus.my.id/praktikum/lab-03.html) | Contract-first OpenAPI | OpenAPI **3.0.3** YAML, Swagger Editor, `components/schemas` + `$ref`, status code sebagai string | Format spesifikasi semua endpoint REST (NFR-DOC-01) |
| [04](https://webservice.philipus.my.id/praktikum/lab-04.html) | GraphQL API sederhana | Node.js, Apollo Server (`@apollo/server`), `pg`, `dotenv`, Neon; Render atau Vercel (`@as-integrations/next`, connection string `-pooler`) | Introspection aktif dan CORS untuk `studio.apollographql.com` (NFR-SEC-07) |
| [05](https://webservice.philipus.my.id/praktikum/lab-05.html) | Mutation lanjutan GraphQL | Input type, `COALESCE` untuk partial update, query berparameter, argumen filter | Konvensi mutation Catalog Service |
| [06](https://webservice.philipus.my.id/praktikum/lab-06.html) | gRPC & Protocol Buffers | `@grpc/grpc-js`, `@grpc/proto-loader`, Render, Postman gRPC | Tidak dipakai; dapat dipertimbangkan untuk Order ke Catalog jika volume tinggi |
| [07](https://webservice.philipus.my.id/praktikum/lab-07.html) | OAuth2 | GitHub OAuth App, Authorization Code, `jsonwebtoken`, proteksi di context Apollo | Dasar Auth Service (FR-AUTH-*) |
| [08](https://webservice.philipus.my.id/praktikum/lab-08.html) | API Gateway sederhana | Express, `http-proxy-middleware` 3.x, `express-rate-limit`, `X-API-Key`; alternatif Cloudflare Workers + Wrangler | Gateway wajib (C-02), rate limit `429` (NFR-PERF-01), struktur folder per service |
| [09](https://webservice.philipus.my.id/praktikum/lab-09.html) | Memecah aplikasi menjadi microservices | Express, database per service, `POST /products/:id/reserve` dengan timeout 2 detik, snapshot harga, `503` saat service mati | Kepemilikan data per service ([kontrak](../architecture/contracts.md#1-pemilik-data-dan-akses)), reservasi stok FR-CAT-06, snapshot harga FR-ORD-02 |
| [10](https://webservice.philipus.my.id/praktikum/lab-10.html) | Komunikasi antar service via message queue | RabbitMQ (`amqplib`, Docker), exchange fanout `orders`, `order.created` ke notification/audit service, `ack`/`nack` di setiap jalur, `prefetch(1)`, queue durable, consumer idempoten dengan ID tersimpan di database | Diterjemahkan ke Cloudflare Queues ([ADR-0005](../architecture/adr/0005-platform-hosting.md)): `ack()`/`retry()` eksplisit per pesan, `max_batch_size` sebagai batas konsumsi, `order_inbox`/inbox Payment sebagai penyimpanan ID event, ditambah DLQ. Queues tidak memiliki exchange fanout; satu queue memiliki satu consumer, sehingga pub/sub ke beberapa consumer memerlukan satu queue per consumer. Perbedaan ini perlu dijelaskan di laporan 4.2 |
| [11](https://webservice.philipus.my.id/praktikum/lab-11.html) | Dokumentasi API otomatis (OpenAPI/Swagger) | OpenAPI 3.0.3 code-first dengan `swagger-jsdoc` dan `swagger-ui-express`, Swagger gabungan di gateway, uji Try it out, deteksi drift. Ketentuan proyek: setiap anggota mendokumentasikan minimal tiga endpoint servicenya dengan skema request, respons dan kode error | Swagger gabungan Auth/Order/Payment dari berkas contract-first (PR #69); tes kontrak mencegah drift, misalnya `tests/order-openapi.test.ts`. Catalog memakai SDL GraphQL; kontrak Payment perlu diganti untuk Xendit (NFR-DOC-01, NFR-DOC-02, NFR-DOC-05) |
| 12 | Automated testing & monitoring API | Belum terbit | NFR-TEST-01 (CI), NFR-OBS-03 (skrip `scripts/check-production.mjs` terhadap production) |
| 13 | Deployment microservices (Docker Compose / Edge) | Belum terbit | [infra/](../../infra/README.md), demo mTLS opsional |
| 14 | Persiapan & integrasi proyek akhir | Belum terbit | Integrasi akhir |
| UAS | Demo sistem terintegrasi | Minimal 2 service, gateway, komunikasi asinkron | Demo kelompok |

## Stack yang Diajarkan

Tabel berikut mencatat teknologi yang diajarkan, bukan daftar dependensi kode saat ini. Baseline proyek dipilih pada [ADR-0007](../architecture/adr/0007-stack-and-session-08-scope.md): TypeScript, Hono, GraphQL Yoga, Google OIDC dan Neon serverless driver. Hosting/broker mengikuti ADR-0005. Perbedaan framework dijelaskan pada laporan, sementara konsep kontrak, GraphQL, otorisasi dan komunikasi antar-service tetap mengacu materi.

Hasil pemeriksaan kesesuaian stack (2026-10-30):

- Topik mewajibkan GraphQL sebagai protokol, bukan library tertentu. GraphQL Yoga memenuhi AR-01, dan Apollo Sandbox tetap dapat dipakai karena introspection aktif.
- Lab 04 mewajibkan Apollo Server dan Render untuk lab itu saja; halaman lab tidak mengaitkannya dengan proyek kelompok.
- Sesi 08 mengizinkan deployment di Render, Vercel, atau Cloudflare dan tidak mewajibkan protokol tertentu. Lab 08 menyediakan opsi Cloudflare Workers, dan lab 13 mencakup deployment Edge.
- Cloudflare Queues tersedia pada paket gratis sejak Februari 2026 (10.000 operasi per hari).
- Konsekuensi: lab 09 sampai 14 memakai Express, sehingga setiap materi lab perlu diterjemahkan ke Workers. Laporan bagian 4.2 menjelaskan alasan pemilihan stack.

| Lapisan | Teknologi dari lab |
|---|---|
| Runtime | Node.js (lab 08 mensyaratkan Node.js 18+ untuk `fetch` bawaan) |
| HTTP / gateway | Express, `http-proxy-middleware` 3.x, `express-rate-limit` |
| GraphQL | Apollo Server, DataLoader |
| Database | PostgreSQL di Neon dengan driver `pg` |
| Auth | OAuth2 Authorization Code, `jsonwebtoken` |
| Hosting | Render (utama di lab), Vercel (alternatif lab 04), Cloudflare Workers (lab 08, 10) |
| Tooling | Docker, Postman/Insomnia, Swagger Editor, Apollo Sandbox |

## UAS

- **Praktikum (kelompok):** demo sistem terintegrasi dengan minimal 2 service, gateway, dan komunikasi asinkron.
- **Pembagian komponen:** halaman praktikum menyatakan setiap anggota bertanggung jawab atas satu komponen dan mendokumentasikannya secara individual (C-11). Usulan pembagian ada di [rencana kolaborasi](../project/collaboration-plan.md#paket-kerja).
- **Kuliah (individual):** setiap mahasiswa memilih satu komponen atau service dari proyek kelompok dan menulis dokumen desain individual: pilihan protokol, strategi keamanan, dan trade-off arsitektur. ADR di repository ini menjadi bahan utamanya.
