# Verifikasi penerimaan Auth + Gateway

Skenario ini membantu pembangun dan penguji memahami perilaku API saat serah-terima. Ini bukan test plan independen Kelompok E dan bukan klaim bahwa mereka sudah mengeksekusinya. Catat hasil baru pada log privat/pelaporan yang disepakati, dengan versi sistem dan data uji.

| ID | Langkah dengan data uji | Hasil yang diharapkan | Bukti yang tersedia |
|---|---|---|---|
| AG-01 | Jalankan folder 00 Public dari koleksi handoff | Health Gateway/Auth dan public JWKS 200; Order health 200; profil/admin anonim 401; internal 404; query katalog publik berhasil | Koleksi baca-saja dapat diulang; health bukan bukti bisnis |
| AG-02 | Login Google buyer; baca /auth/me; coba halaman admin | Profil buyer sendiri; akses admin ditolak. Jangan menyamakan menu UI yang tersembunyi dengan penolakan API | Tes pengembang; hasil Google buyer penguji belum dicatat |
| AG-03 | Pakai token rusak/kedaluwarsa pada profil atau route terproteksi | 401; tidak mengembalikan profil pengguna lain | Tes backend dan readiness, token lokal bukan token production |
| AG-04 | Buyer mengajukan seller; admin setujui; login ulang | Token baru memiliki role seller, ID tetap; token lama tidak otomatis berubah role | Tes backend/browser terisolasi |
| AG-05 | Buyer/seller membaca GET /admin/users | 403 dengan token valid; anonim 401 | Tes backend; readiness menolak token service pada administrasi |
| AG-06 | Admin khusus menangguhkan seller uji lalu seller login Google | JWT aplikasi tidak diterbitkan; dialog akun ditangguhkan, tersedia ticket pengajuan | Google/manual dilakukan pada rilis; jangan memakai akun admin terakhir |
| AG-07 | Akun ditangguhkan tanpa cooldown mengajukan aktivasi; kirim ulang saat PENDING | Satu permohonan PENDING; pengiriman ulang mengembalikan permohonan yang sama; status tetap SUSPENDED | Smoke test HTTP online dengan akun sintetis; fixture sudah dibersihkan |
| AG-08 | Admin menolak dengan alasan; pengguna mengajukan lagi sebelum 24 jam | Akun tetap SUSPENDED; alasan wajib; 409 REQUEST_REVIEWED; tombol kirim dinonaktifkan setelah respons | API sintetis online; pesan cooldown akun nyata dikonfirmasi pengguna; UI PR #49 |
| AG-09 | Admin menyetujui PENDING akun uji; pengguna login ulang | Akun ACTIVE; ID/peran tetap. Keputusan ulang 409 | API sintetis online; pemulihan akun nyata memakai endpoint aktivasi langsung, kemudian Google login dikonfirmasi pengguna |
| AG-10 | Ulangi kirim setelah 503 sementara, lalu setelah pesan cooldown | Sesudah 503 boleh retry; sesudah cooldown tidak mengirim ulang, termasuk lewat submit formulir | Tes browser PR #49; tidak perlu membuat kegagalan production untuk mengulang |
| AG-11 | Uji Google callback/ticket tidak valid di lingkungan terisolasi | State/nonce/signature/ticket salah atau expired ditolak | Tests auth/security/activation; jangan memalsukan identitas pada provider asli |
| AG-12 | Buyer membuat pesanan, mengulang Idempotency-Key yang sama, membaca detail lalu membatalkan | Satu order PENDING_PAYMENT; pembatalan menghasilkan CANCELLED dan stok kembali | Run pengembang 14 November memakai akun Google asli: 22 request/51 assertion lulus, disertai race stok terakhir tiga putaran dan expiry online. Rincian pada panduan Order; belum menjadi hasil Kelompok E |
| AG-13 | Penguji baru membuka website dan login Google tanpa provisioning akun sebelumnya | Identitas baru tanpa provisioning admin menjadi buyer ACTIVE; dapat membuka Pesanan Saya | Perilaku default buyer dan persistensi callback dicakup tes Auth terisolasi; login pertama Kelompok E belum dikonfirmasi |
| AG-14 | Setelah Payment Xendit siap, jalankan pembayaran Test Mode, callback, duplikasi dan retry event | Status pembayaran dan order konsisten; transaksi/event memakai service nyata | Menunggu kode Xendit terbaru dari Benaya, konfigurasi privat Test Mode, deployment Payment dan binding PAYMENT. Invoice PENDING yang dilaporkan operator belum membuktikan alur ini |

Sebelum AG-12/AG-14, verifikasi pemilik toko dan produk khusus uji. Ikuti [panduan akun/fixture](README.md#menyiapkan-akun-seller-dan-fixture) dan [bukti Order online](../session-12-order/README.md#hasil-run-online-2026-11-14). Skenario pembayaran hanya dijalankan setelah integrasi Xendit siap; panduan ini tidak mengubah runtime atau konfigurasi privat.

## Urutan uji perubahan status

1. Operator memastikan target benar-benar akun uji non-admin, menyimpan ID/peran/status awal secara privat dan memastikan admin lain tetap aktif.
2. Bila skenario memerlukan pengajuan baru, periksa riwayat keputusan sebelum memulai. Akun dengan keputusan kurang dari 24 jam memang tidak bisa membuat permohonan baru; jangan menghapus riwayat atau mengubah waktu keputusan untuk memaksa lolos di production.
3. Pengguna login Google dan mengirim dari UI. Admin meninjau tepat permohonan milik target. Rekam status, bukan ticket/JWT atau email pengguna pada laporan publik.
4. Setelah selesai, pulihkan kondisi yang disepakati dan pastikan login/role/akses toko sesuai hasil. Penghapusan hanya untuk fixture sintetis yang dibuat oleh run tersebut; jangan menghapus akun nyata.

## Membedakan hasil

Gunakan PASS hanya untuk langkah yang benar-benar dijalankan dan sesuai hasil, FAIL bila berbeda, BLOCKED bila prasyarat akun/service belum tersedia, dan NOT RUN bila belum dieksekusi. Hasil pengembang di kolom bukti tidak otomatis menjadi PASS milik Kelompok E. Skenario manual Google harus dibedakan dari provider simulasi, JWT uji, dan data PGlite.

[Daftar utama](README.md) · [Alur aktivasi](../../reactivation-flow.md) · [Bukti rilis](../auth-reactivation-release.md)
