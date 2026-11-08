# Aktivasi kembali akun ZENTA

**Status:** Auth, Gateway dan frontend sudah dirilis dari main `d204cb5` pada 8 November 2026. API aktivasi telah diuji online dengan akun sintetis; pengguna juga mengonfirmasi login Google ulang sebagai seller setelah aktivasi melalui admin. Pengajuan ulang akun nyata tersebut ditolak sesuai cooldown 24 jam. Lihat [bukti rilis](project/auth-reactivation-release.md).

1. Pengguna masuk melalui Google. Setelah identitas terverifikasi, Auth menolak login aplikasi dan menerbitkan ticket khusus pengajuan yang berlaku 10 menit.
2. Pada dialog **Akun ditangguhkan**, pilih **Ajukan Aktivasi**, isi alasan, lalu **Kirim permohonan**.
3. Admin aktif membuka **Administrasi → Permohonan aktivasi akun**, lalu menyetujui atau menolak dengan alasan.
4. Setelah disetujui, pengguna masuk ulang melalui Google. ID, peran, dan kepemilikan toko dipertahankan.

Pengajuan tidak mengaktifkan akun secara otomatis. Ticket bukan JWT akses aplikasi, tidak disimpan di URL/localStorage, dan hanya dapat membuat permohonan untuk identitas yang terverifikasi. Satu akun hanya memiliki satu permohonan PENDING; pengiriman ulang mengembalikan permohonan yang sama. Pengajuan baru tersedia 24 jam setelah peninjauan. Alasan dibatasi 500 karakter.

## Endpoint

- `POST /auth/reactivation-requests`: body `ticket` dan `reason`, tanpa token akses aplikasi.
- `GET /admin/reactivation-requests`: daftar PENDING, 20 per halaman; gunakan `cursor` dari `nextCursor`.
- `POST /admin/reactivation-requests/{requestId}/approve`: body `{}`.
- `POST /admin/reactivation-requests/{requestId}/reject`: body `reason`.

Endpoint admin memerlukan JWT `manage:accounts` serta pemeriksaan ulang admin ACTIVE di database. Admin tidak boleh meninjau dirinya sendiri. Aktivasi langsung melalui direktori pengguna juga menyelesaikan permohonan PENDING terkait.

## Pengujian manual API

Impor `postman/account-reactivation.postman_collection.json`. Isi variabel lokal `baseUrl`, `reactivationTicket`, `adminToken`, dan `requestId`. Ticket diperoleh hanya setelah login Google valid untuk akun ditangguhkan; untuk demonstrasi biasa gunakan formulir website. Collection ini terpisah dari regresi otomatis karena memerlukan identitas Google dan keputusan admin nyata. Jangan commit nilai ticket atau token.

Terapkan migrasi Auth `002_reactivation_requests.sql` sebelum memperbarui Worker. Database Catalog tidak berubah.

Sesudah migrasi, berikan izin `SELECT`, `INSERT`, dan `UPDATE` pada tabel `auth_reactivation_requests` kepada role runtime Auth. Migrasi menggunakan akun pemilik database sehingga izin tabel baru tidak otomatis dimiliki role runtime. Pemeriksaan deployment memverifikasi setiap izin tersebut sebelum rilis.

## Persiapan rilis Auth + Gateway

1. Jalankan `npm run db:auth:migrate` untuk memeriksa daftar migrasi tanpa menghubungi database.
2. Gunakan koneksi pemilik database Auth yang sesuai dan jalankan `npm run db:auth:migrate -- --apply`. Migrasi 001 yang sudah tercatat dilewati; perubahan SQL substantif ditolak. Perbedaan LF/CRLF dari checkout diterima tanpa mengganti checksum tersimpan.
3. Sebagai pemilik database, berikan `GRANT SELECT, INSERT, UPDATE ON TABLE auth_reactivation_requests TO <role_runtime_auth>;` dengan nama role runtime Auth yang sebenarnya. Jangan memberi role runtime hak pemilik database atau DELETE. Pastikan migrasi dicatat sebagai diterapkan sebelum melanjutkan.
4. Jalankan pemeriksaan konfigurasi privat/deployment. Verifikasi database pada proses persiapan/deploy Auth memeriksa setiap hak secara terpisah. `deploy:validate` memvalidasi paket saja dan tidak membuktikan migrasi/grant sudah diterapkan.
5. Setelah review dan CI lulus, rilis Auth dan Gateway dari revisi yang sama, kemudian frontend. Pertahankan issuer, signing key, origin, secret dan koneksi service yang sudah ada.
6. Lakukan smoke test dengan akun uji terpisah: login akun ditangguhkan, kirim permohonan, tolak dan periksa akun tetap ditangguhkan; setujui permohonan uji lain, lalu login ulang dan periksa ID/peran/toko tetap. Simpan bukti tanpa ticket, JWT, email akun nyata atau secret.

Koleksi Postman memakai base URL lokal sebagai default; jangan menjalankan keputusan admin terhadap akun nyata sebagai bagian regresi otomatis. Akun PENDING tetap SUSPENDED, ticket salah/kedaluwarsa ditolak 401, keputusan ulang ditolak 409, dan admin yang ditangguhkan tidak dapat meninjau permohonan. Jika fitur perlu dinonaktifkan, rollback aplikasi harus tetap kompatibel dengan tabel tambahan; jangan menghapus riwayat keputusan atau tabel dari database produksi.

## Verifikasi pengembang

Tes backend memakai PostgreSQL PGlite terisolasi. Tes callback memakai library OIDC asli dengan provider HTTP simulasi; tes browser mensimulasikan pengiriman pesan OAuth dan menjalankan handler Auth dengan database terisolasi. Ini tidak membuktikan login Google production atau migrasi Neon telah dijalankan.

Perintah pengulangan:

```powershell
npm test
npm run typecheck
npm run build:frontend
npm run test:frontend
npx wrangler deploy --dry-run --config services/auth/wrangler.jsonc
npx wrangler deploy --dry-run --config gateway/wrangler.jsonc
npm run db:auth:migrate
```

Bukti gambar lokal: `.local/reactivation-request-desktop.png`, `.local/reactivation-request-mobile.png`, `.local/reactivation-admin-desktop.png`, dan `.local/reactivation-admin-mobile.png`. Screenshot berisi data akun sintetis dari tes, bukan akun production.

Verifikasi 8 November 2026 setelah diselaraskan dengan main `96d5440`: 229 tes backend dan 31 tes browser lulus; typecheck, build frontend, lint seluruh dokumen, serta dry-run Worker Auth/Gateway lulus. Migrasi dry-run menemukan versi 001 dan 002 tanpa menghubungi database. Tes izin runtime membuktikan SELECT saja atau SELECT+INSERT belum cukup; SELECT+INSERT+UPDATE diterima, dan DELETE tetap ditolak. Gambar desktop/mobile telah diperiksa secara visual. Pada tahap verifikasi lokal tersebut, database dan deployment production belum diubah. Rilis berikutnya dicatat terpisah pada [bukti rilis](project/auth-reactivation-release.md).
