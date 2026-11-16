# Aktivasi kembali akun ZENTA

Pengguna yang ditangguhkan dapat mengajukan aktivasi langsung di ZENTA.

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
