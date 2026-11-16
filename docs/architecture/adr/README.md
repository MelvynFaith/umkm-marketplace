# Architecture Decision Records

Proses penulisan ADR ada di [CONTRIBUTING.md](../../../CONTRIBUTING.md#keputusan-arsitektur-adr).

| ADR | Judul | Status |
|---|---|---|
| [0001](0001-catat-keputusan-arsitektur.md) | Mencatat keputusan arsitektur dengan ADR | Accepted |
| [0002](0002-database-neon.md) | Neon sebagai database | Accepted |
| [0003](0003-katalog-graphql.md) | GraphQL untuk Catalog Service | Accepted |
| [0004](0004-order-payment-event-driven.md) | Order dan Payment terpisah lewat event | Accepted |
| [0005](0005-platform-hosting.md) | Platform hosting dan message broker | Accepted sebagai baseline; belum deploy |
| [0006](0006-checkout-and-event-reliability.md) | Batas checkout dan keandalan event | Accepted (revisi 2026-10-30) |
| [0007](0007-stack-and-session-08-scope.md) | Stack teknis dan batas implementasi sesi 08 | Accepted sebagai baseline teknis |
| [0008](0008-session-09-gateway.md) | Gateway lokal sesi 09 dan counter kuota terkoordinasi | Proposed; kode lokal tersedia |
| [0009](0009-seller-onboarding-and-order-completion.md) | Onboarding seller dan penyelesaian order | Accepted (2026-11-14) |

## Errata Rotasi Pengujian

Rotasi yang berlaku: **Kelompok E menguji sistem D**, dan **Kelompok D menguji sistem C** (reservasi klinik/layanan kesehatan). Referensi kepada Kelompok C sebagai penguji pada ADR-0003 historis dibaca sebagai Kelompok E. Isi ADR berstatus `Accepted` dipertahankan; koreksi ini hanya memperbaiki identitas kelompok penguji dan tidak mengubah keputusan desain.
