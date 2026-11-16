# Daftar pengguna untuk admin

Ekstensi pengelolaan akun Auth yang diminta pengguna pada 6 November 2026. Implementasi sudah tercatat pada commit `4a69c54` melalui PR #36. Pemeriksaan 8 November 2026 tidak memverifikasi ulang deployment direktori memakai akun admin; hasil lokal tidak membuktikan fitur ini sudah online. Ini tidak mengubah status kebutuhan/ADR yang telah disetujui.

## Perilaku

Halaman `#/admin` menampilkan nama, email, role, status dan ID pengguna. Admin dapat mencari nama/email, memfilter role/status dan berpindah halaman (20 akun per halaman). Tombol pada kartu akun membuka konfirmasi berisi nama/email target sebelum mengirim tindakan suspend/reactivate yang sudah tersedia. Akun admin sendiri tidak dapat ditangguhkan melalui kartu; backend tetap memeriksa larangan self-suspend dan perlindungan admin terakhir. Form ID lama tersedia di bagian lipat untuk kebutuhan operator.

Persetujuan pengajuan memperbarui daftar pengguna. Setelah perubahan status lewat kartu, daftar dimuat dari halaman pertama dengan filter yang sama; pengguna dapat hilang dari hasil bila status barunya tidak cocok dengan filter. Tombol sebelumnya/berikutnya mengikuti cursor; pencarian baru mengulang dari halaman pertama. Error layanan ditampilkan sebagai error dengan tombol muat ulang, bukan sebagai daftar kosong yang dianggap berhasil.

## API

`GET /admin/users?q=&role=&status=&limit=20&cursor=...` melalui gateway → Auth. Kontrak lengkap tersedia di `services/auth/openapi.yaml` dan Swagger hasil generator dokumentasi.

| Parameter | Aturan |
|---|---|
| q | Maksimal 120 karakter; trim; pencarian substring literal pada nama/email, tidak membedakan huruf besar-kecil; `%` dan `_` bukan wildcard |
| role | Kosong untuk semua; buyer, seller, admin |
| status | Kosong untuk semua; ACTIVE atau SUSPENDED |
| limit | Default 20; 1 sampai 50 |
| cursor | Dari nextCursor respons; maksimal 2048 karakter; mengikat q/role/status |

Parameter berulang/tidak dikenal, nilai filter invalid, serta cursor rusak/tidak cocok ditolak 400. Query memakai parameter SQL. Respons hanya berisi `items` (id, displayName, email, role, status) dan `nextCursor`; tidak ada Google subject atau token. Urutan ID menaik menggunakan primary key yang sudah ada; tidak perlu migrasi. Pencarian substring belum dioptimalkan dengan indeks khusus dan ditujukan untuk skala proyek ini.

Gateway hanya menerima GET dari JWT admin. Auth memverifikasi ulang signature, role, scope `manage:accounts`, serta role/status admin dari database sebelum membaca daftar. Akun buyer/seller/service, JWT admin untuk akun yang sebenarnya buyer, admin ditangguhkan, serta admin tanpa scope ditolak. Respons mengikuti correlation ID dan `Cache-Control: no-store`. Runtime database Auth memakai SELECT yang sudah dimiliki; tidak perlu grant baru.

Pagination bukan snapshot lintas request. Perubahan nama, role atau status saat berpindah halaman dapat mengubah hasil; muat ulang untuk melihat keadaan terkini. Cursor adalah penanda halaman, bukan kredensial atau pengganti pemeriksaan izin. Fitur ini tidak menambah perubahan role, penghapusan akun, audit log atau pencabutan JWT lama; batas sesi lama hingga expiry masih mengikuti mekanisme yang ada.

## Verifikasi

```powershell
npm run typecheck
npm run build:frontend
npm test
npx playwright test --config frontend/playwright.config.ts
```

Tes backend directory menggunakan PGlite sementara dan JWT uji, termasuk akses lewat gateway, pencarian Unicode/literal, filter gabungan, batas input dan pagination tanpa duplikasi. Tes browser memakai Auth dengan database terisolasi dan simulasi pengiriman token OAuth: pencarian, pagination, konfirmasi/batal suspend, reactivate dengan identitas tetap, layout mobile dan pemulihan setelah 503. Tidak membaca atau mengubah akun Neon. Bukti gambar lokal: `.local/admin-directory-desktop.png` dan `.local/admin-directory-mobile.png`.

Verifikasi ulang lokal 7 November 2026: 210 tes backend dan 24 tes browser lulus; typecheck, build frontend, dry-run Worker Auth/Gateway dan lint dokumen lulus. Pada pemeriksaan awal, fixture OAuth tes seller menutup popup sebelum pesan diterima; fixture diperbaiki agar aplikasi menutup popup setelah memeriksa sumber pesan. Seluruh 24 tes browser kemudian dijalankan ulang dan lulus. Hasil ini bukan verifikasi login Google atau data production.
