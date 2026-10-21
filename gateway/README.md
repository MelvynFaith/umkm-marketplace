# API Gateway

> **Status:** Direncanakan. Belum ada kode. Stack ditetapkan lewat ADR.

API Gateway adalah komponen wajib arsitektur proyek (lab 08) dan satu-satunya pintu masuk publik ke sistem.

## Tanggung Jawab (Rencana)

| Tanggung jawab | Kebutuhan terkait |
|---|---|
| Routing berdasarkan path ke Auth, Catalog, Order, Payment Service | C-02, NFR-SEC-01 |
| Validasi JWT sebelum meneruskan request | NFR-SEC-02 |
| Validasi `X-API-Key` untuk partner UMKM | FR-PTR-01 |
| Rate limiting per pengguna, API key, atau IP (respons `429`) | NFR-PERF-01 |
| Respons `404` JSON untuk path yang tidak dikenal | NFR-API-02 |
| Meneruskan webhook Midtrans ke Payment Service | FR-PAY-03 |

Rincian kebutuhan ada di [SRS](../docs/requirements/srs.md).

## Catatan dari Lab 08

- Parsing body dilakukan di masing-masing service, bukan di gateway, agar request `POST`/`PUT` tidak menggantung.
- Saat di-deploy di balik proxy platform, aktifkan `trust proxy` agar rate limit membaca IP klien yang benar.
- URL service tujuan dibaca dari environment variable, lihat [.env.example](../.env.example).
