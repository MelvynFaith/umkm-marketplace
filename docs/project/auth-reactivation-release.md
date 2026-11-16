# Rilis Auth + Gateway: permohonan aktivasi akun

**Tanggal:** 8 November 2026. **Revisi aplikasi:** `d204cb5650be5e47b0d50fcb1c3e93f3a9e016d3` (main, sesudah PR #37 dan #42). Auth, Gateway, dan frontend berhasil dirilis dari checkout bersih revisi tersebut. Issuer, signing key, credential Google, origin, serta binding yang sudah ada dipertahankan. Catalog tidak dirilis ulang pada pekerjaan ini.

## Versi deployment

| Worker | Versi aktif setelah rilis |
|---|---|
| `umkm-d-auth-sesi08` | `d73823a2-9faf-4f52-863f-b80d2909a060` |
| `umkm-d-gateway-sesi09` | `c25129fe-b409-43b2-8d21-37d6c8005030` |
| `umkm-d-frontend-sesi08` | `fc76f415-24e7-4361-a28f-65d1967ec1cb` |

Website: [ZENTA](https://umkm-d-frontend-sesi08.bambangh31-umkm-d.workers.dev/). API: [Gateway health](https://umkm-d-gateway-sesi09.bambangh31-umkm-d.workers.dev/health).

## Database dan validasi

Database sudah memiliki migrasi Auth 001 dan 002 sebelum rilis ini. Runner migrasi --apply memeriksa checksum dan melewati migrasi yang sudah tercatat. Runtime mempunyai SELECT, INSERT dan UPDATE pada auth_reactivation_requests; DELETE tetap tidak diberikan. Tujuh akun dan satu admin aktif tetap ada setelah pengujian. Validasi paket production dan preflight database berhasil sebelum publikasi.

## Bukti online

- Readiness Auth/Gateway: 12 request, 14 assertion, nol kegagalan. Tidak mengubah data bisnis.
- Smoke test aktivasi: 12 skenario HTTP melalui Gateway production lulus. Memeriksa ticket palsu, pengajuan, deduplikasi, akses admin anonim/tanpa scope, antrean, penolakan dengan status tetap SUSPENDED, cooldown, persetujuan seller, keputusan ulang, serta profil seller sesudah aktivasi dengan ID/peran yang tetap.
- Dua akun sintetis dan dua permohonan uji dibuat sementara lalu dihapus secara terarah; akun nyata tidak ditangguhkan atau diubah dalam smoke test sintetis ini. Token admin untuk smoke test dibuat di memori dengan signer production bagi admin aktif yang sudah ada; token dan ticket tidak dicetak atau disimpan dalam laporan.
- Snapshot deployment sebelum/sesudah, laporan readiness dan smoke test disimpan privat pada `.local/auth-reactivation-before.json`, `.local/auth-reactivation-after.json`, `.local/auth-gateway-online-last-run.json`, dan `.local/reactivation-online-smoke.json` di checkout rilis.

## Batas verifikasi dan ketergantungan

Smoke test otomatis memakai ticket dan JWT yang dibuat oleh alat uji, sehingga bukti tersebut dipisahkan dari konfirmasi login Google oleh pengguna. Popup Google tidak tersedia sebagai tab yang dapat dijangkau alat browser; pengujian Google nyata selanjutnya dilakukan langsung oleh pengguna dan dicatat di bawah.

Gateway tetap memiliki AUTH, CATALOG dan ORDER_HEALTH; ORDER bisnis dan PAYMENT belum dipasang. Keberhasilan uji Auth tidak membuktikan checkout, pembayaran atau delivery Queue. Introspection Catalog production saat rilis masih menunjukkan Query myProducts/products/product/shop; fitur Catalog baru pada main seperti myShop memerlukan rilis dan verifikasi oleh pemilik Catalog. Jangan menganggap publikasi frontend otomatis mempublikasikan backend Catalog.

Panduan migrasi dan skenario pengujian ada di [alur aktivasi akun](../reactivation-flow.md).

## Konfirmasi Google dan pemulihan akun nyata

Pengguna memilih akun seller untuk pengujian. Akun tersebut sudah SUSPENDED sebelum pengujian manual dan tidak memiliki permohonan PENDING. Sesudah login Google, pengguna mengonfirmasi bahwa pengajuan ulang dari formulir ditolak dengan pesan jeda 24 jam, sesuai riwayat permohonan yang sudah ditinjau pada hari yang sama. Server tidak mencatat permohonan baru; aturan cooldown dan riwayat keputusan tidak diubah.

Akun kemudian diaktifkan kembali melalui endpoint admin yang sudah tersedia, bukan melalui persetujuan atas permohonan baru. API menjawab 200; database menunjukkan ACTIVE dengan ID dan peran seller yang sama. Pengguna mengonfirmasi login Google ulang berhasil dan menu akun menampilkan Seller. Ini adalah bukti manual yang dilaporkan pengguna, bukan perekaman otomatis callback Google oleh alat uji.

Pemeriksaan baca Catalog menggunakan token uji untuk identitas seller yang sama kemudian menjawab HTTP 200 dengan 10 produk dari satu toko. Tidak ada perubahan produk atau kepemilikan toko dalam pengujian. Bukti privat tambahan: `.local/real-google-reactivation.json`. Email, ID akun, token, ticket dan isi pengajuan pengguna tidak dicantumkan dalam dokumen publik ini.

Batas yang tetap berlaku: alur pembuatan permohonan baru dan approval/rejection lengkap dibuktikan online dengan akun sintetis; pengajuan baru akun nyata yang dipilih tidak berhasil dibuat karena cooldown, sehingga tidak diklaim sebagai persetujuan permohonan Google baru. Pemulihan melalui admin dan login Google setelahnya sudah dikonfirmasi.
