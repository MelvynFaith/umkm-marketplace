# Infrastruktur

> **Status:** Placeholder. Isi ditambahkan setelah platform hosting dan broker ditetapkan ([ADR-0005](../docs/architecture/adr/0005-platform-hosting.md)).

Rencana isi folder ini:

| Item | Kegunaan | Materi terkait |
|---|---|---|
| `docker-compose.yml` | Menjalankan seluruh service secara lokal | Lab 01, lab 13 |
| Demo mTLS | Opsional; demonstrasi mTLS antar service di Docker Compose | Sesi 08, lab 13 |
| Konfigurasi deployment | Render, Vercel, atau Cloudflare sesuai ADR-0005 | Lab 04, 06, 08, 13 |
| Konfigurasi monitoring | Health check dan pemantauan API | Lab 12 |

Database selalu memakai Neon ([ADR-0002](../docs/architecture/adr/0002-database-neon.md)).
