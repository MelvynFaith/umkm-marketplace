# ADR-0002: Neon sebagai Database

- **Status:** Accepted
- **Tanggal:** 2026-10-21
- **Kebutuhan terkait:** C-07, NFR-SEC-06

## Konteks

Neon (PostgreSQL serverless) dipakai di seluruh lab sejak lab 03 dan menjadi batasan wajib kelompok. Sistem memiliki beberapa service yang masing-masing perlu memiliki datanya sendiri (sesi 01: deploy dan perubahan independen).

## Keputusan

- Semua data persisten disimpan di Neon PostgreSQL.
- Setiap service memakai database atau role sendiri; tidak ada service yang membaca tabel milik service lain secara langsung.
- Koneksi memakai TLS. Untuk platform serverless, gunakan connection string pooled (hostname berisi `-pooler`) sesuai lab 04.
- Connection string hanya disimpan di environment variable.

## Konsekuensi

- Data antar service terisolasi; kebocoran kredensial satu service tidak membuka data service lain.
- Query lintas service tidak dapat memakai JOIN; data diambil lewat API atau event.
- Free tier Neon dapat mengalami cold start setelah idle; perlu dicatat di README untuk penguji.
