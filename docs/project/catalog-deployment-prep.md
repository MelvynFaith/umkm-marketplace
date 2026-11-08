# Persiapan Deployment Catalog

**Status:** Catatan persiapan saja. Tidak ada migrasi Neon, perubahan konfigurasi produksi, atau deployment Cloudflare yang dijalankan untuk dokumen ini.

## Migrasi Database

Migrasi Catalog terbaru pada branch ini adalah:

1. `004_stock_reservations.sql` — tabel reservasi dan item reservasi serta indeks expiry.
2. `005_product_soft_delete.sql` — kolom `deleted_at` dan indeks produk aktif.
3. `006_partner_key_registry.sql` — registry key partner yang menyimpan hash, toko, scope, expiry, dan waktu pencabutan.

`npm run db:migrate` membaca seluruh file numerik dari `services/catalog/migrations/` dalam urutan nama dan menjalankannya dalam satu transaksi. Runner tidak menyimpan versi migrasi yang telah diterapkan; perintah tersebut tidak berarti hanya migrasi `004` ke atas yang akan dijalankan. Sebelum operator menjalankannya, periksa keadaan dan backup database Catalog tujuan, pastikan migrasi yang lebih lama sudah sesuai, lalu tinjau dampak replay `001`–`003`.

Runner membaca `services/catalog/.dev.vars`, lalu memilih koneksi dari environment proses `CATALOG_DIRECT_DATABASE_URL`, `.dev.vars` `CATALOG_DIRECT_DATABASE_URL`, atau fallback `.dev.vars` `CATALOG_DATABASE_URL`. Koneksi terpilih wajib memakai `sslmode=verify-full`; hostname Neon `-pooler` ditolak. Gunakan database khusus Catalog dan koneksi direct yang sudah diverifikasi. Jangan menaruh koneksi produksi di `.dev.vars.example`, dokumen, atau Git.

**Belum dijalankan:** `npm run db:migrate`. Menjalankannya memerlukan persetujuan operator dan verifikasi database target terlebih dahulu.

## Cron Expiry Reservasi

`services/catalog/wrangler.production.jsonc` mencantumkan Cron `* * * * *` (setiap menit). Handler `scheduled` memanggil `expireReservations`; reservasi `ACTIVE` dilepas setelah `commitDeadline` terlewati, bukan tepat pada `expiresAt`. Sebelum dan sesudah operator melakukan deployment:

- Pastikan konfigurasi produksi yang benar masih memuat Cron tersebut.
- Verifikasi trigger terpasang dan expiry berjalan pada observabilitas/log yang tersedia.
- Catat bahwa Wrangler lokal tidak otomatis menjalankan scheduled event; tes lokal harus memicunya secara eksplisit.

## Isolasi Ingress

Route internal Catalog tidak boleh dapat diakses melalui URL publik Worker; gateway tetap satu-satunya ingress API. Pemeriksaan konfigurasi repository saat catatan ini dibuat:

- Catalog production template menetapkan `workers_dev: false` dan `preview_urls: false`, serta tidak mencantumkan route/domain langsung.
- Gateway menetapkan `workers_dev: false` dan memakai service bindings untuk Auth/Catalog.
- Auth production template saat ini menetapkan `workers_dev: true`, meskipun [panduan deployment Cloudflare](./deployment-cloudflare.md) mencatat bahwa ingress Auth/Catalog production telah ditutup pada pemeriksaan 2026-10-30. Jangan deploy template Auth ini langsung. Bambang perlu memastikan konfigurasi privat hasil `npm run deploy:gateway:prepare` tetap menonaktifkan ingress dan preview Auth sebelum deployment berikutnya.

Sebelum rilis, operator perlu memastikan konfigurasi privat untuk Auth dan Catalog sama-sama menutup `workers.dev`, preview URL, serta custom domain/route langsung; uji URL backend langsung harus ditolak sementara Gateway tetap dapat mengakses service binding. Jangan membuka `/internal/*` pada route publik Gateway. Status deployment nyata harus diverifikasi ulang oleh operator; dokumen ini hanya memeriksa konfigurasi repository dan tidak menguji Cloudflare.

## Urutan Eksekusi Setelah Disetujui

1. Konfirmasi akun/proyek dan database Catalog tujuan, backup, serta state migrasi aktual.
2. Siapkan credential hanya melalui mekanisme lokal/privat yang disetujui; jangan menyalin `.dev.vars` ke repository.
3. Setelah target diverifikasi dan disetujui operator, jalankan migrasi melalui `npm run db:migrate`; periksa skema, data demo, reservasi, dan registry key setelah transaksi.
4. Ikuti [panduan deployment Cloudflare](./deployment-cloudflare.md) untuk menghasilkan konfigurasi privat, memeriksa ingress dan menjalankan validasi sebelum deploy.
5. Setelah persetujuan eksplisit, deploy dengan prosedur Cloudflare yang disetujui; verifikasi gateway, penolakan ingress langsung, GraphQL, client credentials internal, scheduled expiry, dan operasi partner.

Langkah 3–5 belum dijalankan. Dry-run atau perintah deployment ke Neon/Cloudflare produksi tidak dijalankan sebagai bagian paket ini.
