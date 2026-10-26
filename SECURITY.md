# Kebijakan Keamanan

## Melaporkan Celah Keamanan

Sistem Kelompok D ini adalah proyek akademik yang diuji oleh Kelompok E. Secara terpisah, Kelompok D menguji sistem milik Kelompok C.

- **Kelompok penguji:** laporkan temuan keamanan sebagai issue dengan template **Bug Report**, label `severity:*` sesuai dampak. Jangan sertakan secret asli atau data pribadi di issue.
- **Pihak lain:** hubungi anggota Kelompok D secara langsung. Jangan membuka issue publik untuk celah yang belum diperbaiki.

Sertakan endpoint atau operasi yang terdampak, langkah reproduksi, dampak, dan bukti (request/response tanpa secret).

## Lingkup

| Termasuk | Tidak termasuk |
|---|---|
| API Gateway, Auth, Catalog, Order, Payment Service | Infrastruktur penyedia platform (Neon, hosting) |
| Alur OAuth2, JWT, API key, webhook pembayaran | Serangan DoS volumetrik ke URL deployment |
| Kebocoran data antar toko atau antar pengguna | Social engineering terhadap anggota kelompok |

## Prinsip yang Diterapkan

Rincian ada di [docs/security/rancangan-keamanan-awal.md](docs/security/rancangan-keamanan-awal.md).

- Tidak ada secret di repository. Semua secret lewat environment variable.
- Hanya API Gateway yang dapat diakses publik.
- Least privilege untuk scope token, role database, dan API key.
- Webhook pembayaran diverifikasi signature-nya sebelum diproses.
