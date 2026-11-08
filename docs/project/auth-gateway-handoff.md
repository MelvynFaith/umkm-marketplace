# Status dan Serah-Terima Auth/Gateway

Pembaruan lokal 7 November 2026: [daftar dan pencarian pengguna admin](admin-user-directory.md) sudah diimplementasikan pada branch fitur untuk verifikasi; belum dinyatakan online. Catatan bertanggal 31 Oktober di bawah tetap merupakan status pada tanggal tersebut.

**Tanggal:** 31 Oktober 2026. **Owner:** Bambang Herlambang. Catatan ini melaporkan implementasi; tidak mengubah status SRS/ADR atau persetujuan anggota.

## Hasil Bagian Auth/Gateway

| Lingkup | Hasil |
|---|---|
| Google OIDC dan JWT | Code + PKCE/state/nonce; issuer dan signing key production dipertahankan |
| Database identitas | Database Auth terpisah di Neon, migrasi versi 001, runtime role terbatas; ID dua seller lama tetap |
| Onboarding | Pengajuan buyer, baca pengajuan sendiri, daftar admin, approval/rejection atomik dan login ulang |
| Administrasi | Suspend/reactivate lewat halaman admin; JWT, scope dan status aktor di database diperiksa; role/ID target tidak diganti |
| Token Order | Client `order-service` dapat meminta `read:catalog reserve:stock commit:stock release:stock`; tanpa scope eksplisit default tetap baca katalog |
| Gateway | Auth/Catalog melalui bindings; route Order/Payment/webhook sesuai kontrak, JWT/role, CORS idempotency key, timeout/body limit dan correlation ID |
| Deployment | Workers pada alamat yang sama; Auth/Catalog tidak dapat diakses langsung dari internet; private config dan secret tidak masuk Git |
| Dokumen dan alat | OpenAPI Auth, Swagger, Apollo Catalog, Postman sesi 08 serta koleksi readiness Auth/Gateway; laporan LaTeX/PDF |

Binding Order/Payment belum dipasang karena service asli belum tersedia di repo. Route yang dikenal memberi `503 SERVICE_NOT_CONFIGURED` sesudah pemeriksaan izin; tanpa JWT pada route bisnis tetap `401`, role salah `403`. `/internal/*` tetap `404`. Health hanya liveness. Kesiapan route tidak berarti checkout atau pembayaran sudah berjalan.

## Pemeriksaan yang Dapat Diulang

```powershell
npm run typecheck
npm test
npm run check:workers
npm run lint:docs
npm run test:frontend
npm run deploy:validate
npm run postman:online:public
npm run verify:auth-gateway:online
```

Perintah deployment/online memakai konfigurasi privat lokal yang sudah disiapkan operator. `verify:auth-gateway:online` menjalankan koleksi JSON tanpa mengubah data bisnis: penerbitan token layanan, penolakan akses admin/order/Payment, preflight serta status binding. Token hanya berada di memori Newman; ringkasan tersimpan pada `.local/auth-gateway-online-last-run.json`. Token layanan tidak membuktikan login Google buyer/seller atau validasi notifikasi Midtrans.

Tes gateway menggunakan service simulasi; tes Auth memakai SQL PGlite terisolasi. Pengguna telah mengonfirmasi uji manual online: login, edit harga/stok dua seller, persetujuan seller, suspend, reactivate, login ulang, serta buyer ditolak dari halaman admin. Uji manual dipisahkan dari bukti otomatis. Lokal dan online masih memakai database Auth yang sama; uji status memengaruhi keduanya.

## Integrasi yang Masih Memerlukan Anggota Lain

| Ketergantungan | Owner | Langkah sesudah tersedia |
|---|---|---|
| Catalog `createShop` dan create/delete produk | Benedictus Erlangga | Owner fitur menghubungkan UI toko; data pengajuan Auth tersedia melalui `/seller-applications/me` |
| Reservasi Catalog | Benedictus Erlangga | Order memakai token layanan dan API internal; tidak dibuka lewat gateway publik |
| Runtime Order | Efraim Melvyn | Pasang binding `ORDER`, uji lifecycle/ownership/idempotensi dan kegagalan Catalog |
| Runtime Payment dan Midtrans | Benaya | Pasang binding `PAYMENT`; uji signature/status provider, webhook duplikat, inbox/outbox dan rekonsiliasi |
| Review anggota dan pengujian independen | Kelompok D / E | Review tidak dinyatakan selesai otomatis; hasil Kelompok E tetap bagian terpisah |

Generator deployment mempertahankan binding Order/Payment yang sudah terpasang; pemilihan nama Worker baru harus eksplisit lewat `ORDER_WORKER_NAME`/`PAYMENT_WORKER_NAME`. Nama contoh dalam README bukan service aktif. Tidak ada fallback URL publik, handler pembayaran palsu, atau simulasi yang dipublikasikan sebagai service bisnis.

## Batas Pencapaian

Bagian Auth/Gateway yang dapat diselesaikan mandiri telah diimplementasikan, diuji dan dipublikasikan; integrasi penuh menunggu runtime milik anggota lain. Ini bukan klaim seluruh proyek atau pengujian Kelompok E selesai. JWT lama tetap berlaku hingga maksimal 15 menit setelah suspend, audit log admin dan daftar/pencarian pengguna belum tersedia, pemisahan staging/produksi dan benchmark/failover/rollback tetap pekerjaan evaluasi lanjutan.

## Bukti Akhir 31 Oktober 2026

Revisi runtime `d2e63fe` lulus [CI 4/4](https://github.com/MelvynFaith/umkm-marketplace/actions/runs/41174601473): 104 tes backend/kontrak dan 15 tes browser frontend. Keempat Worker berhasil dipublikasikan. Postman publik/layanan online lulus 8 request/15 assertion; readiness Auth/Gateway lulus 12 request/14 assertion dengan nol kegagalan. Penerbitan token empat scope berhasil, scope asing ditolak dan token layanan ditolak dari administrasi serta checkout pengguna. Perbaikan runner berikutnya hanya mengganti nama variabel skrip Postman yang berbenturan dengan variabel bawaan Newman dan memperjelas status kegagalan skrip.
