# Rancangan mTLS antar service (NFR-SEC-09)

> **Status:** Rancangan. Tidak diimplementasikan dan tidak didemonstrasikan. NFR-SEC-09 berprioritas C dan mengizinkan mTLS "dibahas sebagai rancangan".

## Konteks

Di production, service internal tidak memiliki URL publik. Auth, Catalog, Order dan Payment dideploy dengan `workers_dev: false`. Gateway memanggil service lewat service binding Cloudflare, dan Order memanggil Auth serta Catalog dengan cara yang sama. Panggilan service binding berjalan di dalam akun Cloudflare yang sama dan tidak melewati internet publik, sehingga tidak ada koneksi TLS antar service yang bisa diberi sertifikat klien.

Identitas pemanggil saat ini dibuktikan di lapisan aplikasi:

- Order ke Catalog memakai OAuth2 Client Credentials dengan scope `reserve:stock`, `commit:stock` dan `release:stock` ([rancangan keamanan](../docs/security/rancangan-keamanan-awal.md)).
- Webhook Xendit diverifikasi dengan header `X-CALLBACK-TOKEN`, lalu status dan jumlahnya dikonfirmasi ke API Xendit.

## Kapan mTLS diperlukan

mTLS bernilai jika trafik antar service melewati jaringan yang dapat diakses pihak lain:

1. Service dijalankan sebagai container di jaringan bersama, misalnya Docker Compose atau server yang sama.
2. Service dipisah ke akun Cloudflare atau penyedia hosting lain, sehingga service binding tidak dapat dipakai dan panggilan harus lewat URL publik.

## Rancangan untuk Docker Compose

| Komponen | Keputusan |
|---|---|
| Certificate authority | CA privat kelompok, dibuat dengan `openssl` atau `step-ca`. Kunci CA disimpan di luar repository |
| Sertifikat | Satu sertifikat per service, misalnya `CN=order-service`, masa berlaku 90 hari |
| Terminasi TLS | Sidecar Nginx atau Envoy di depan setiap service. Kode service tidak berubah |
| Verifikasi server | `ssl_verify_client on` dan `ssl_client_certificate ca.crt`. Hanya sertifikat dari CA kelompok yang diterima |
| Otorisasi | Sidecar meneruskan CN sertifikat. Catalog hanya menerima endpoint reservasi dari `CN=order-service`. Token OAuth2 ber-scope tetap diwajibkan sebagai lapisan kedua |
| Jaringan | Hanya gateway yang membuka port ke host. Service lain berada di jaringan internal Compose |
| Rotasi | Sertifikat baru diterbitkan sebelum kedaluwarsa. CA lama dan baru diterima bersamaan selama masa peralihan |
| Kegagalan | Handshake gagal berarti panggilan gagal. Order memperlakukannya seperti Catalog tidak tersedia dan menjawab `503` |

## Rancangan untuk Cloudflare

Jika suatu saat service harus dipanggil lewat URL publik:

- Pemanggil memakai binding `mtls_certificates` pada Workers untuk mengirim sertifikat klien.
- Penerima memakai custom domain dengan aturan mTLS API Shield. Aturan ini tidak tersedia untuk subdomain `workers.dev`, sehingga perlu zona domain milik kelompok.

## Alasan tidak diimplementasikan

- Service binding sudah mencegah akses langsung ke service internal dari internet.
- Prioritas C, dan risiko perubahan infrastruktur menjelang code freeze lebih besar daripada manfaatnya.
- Varian Cloudflare memerlukan custom domain yang tidak dimiliki kelompok.

## Verifikasi jika didemonstrasikan

1. Panggil Catalog tanpa sertifikat klien. Hasil yang diharapkan: handshake ditolak.
2. Panggil dengan sertifikat dari CA lain. Hasil yang diharapkan: handshake ditolak.
3. Panggil dengan sertifikat `CN=order-service` yang sah dan token ber-scope. Hasil yang diharapkan: `200`.
4. Panggil dengan sertifikat sah tetapi CN service lain. Hasil yang diharapkan: `403`.
