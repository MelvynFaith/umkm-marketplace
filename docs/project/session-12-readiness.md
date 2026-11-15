# Kesiapan Code Freeze dan Paket Akses Sesi 12

**Diperbarui:** 14 November 2026. **Baseline:** main `b576b68` (PR #69); hasil pemeriksaan 13 November tetap dicatat sesuai tanggalnya. **Keputusan:** code freeze seluruh marketplace belum selesai; komponen dasar tersedia, sedangkan bukti pembayaran online dan penyerahan akun/data uji masih terbuka.

Midtrans ditunda sesuai arahan operator. Pembaruan ini mencatat rilis dokumentasi dan pemeriksaan Cloudflare. Tidak membuat akun, mengirim undangan atau pesan, mengubah data bisnis, menjalankan Postman ber-token, maupun deploy Payment.

## Keputusan provider pembayaran, 15 November 2026

Keputusan terbaru 15 November 2026: provider yang dipilih adalah **Xendit Test Mode**, menggantikan rencana Midtrans/BayarLab. Operator melaporkan autentikasi HTTP 200 dan pembuatan invoice uji Rp10.000 berstatus PENDING; hasil ini belum dijalankan ulang dalam pembaruan dokumentasi dan belum membuktikan pembayaran, callback atau commit stok. Perubahan Payment Xendit dari Benaya belum dipush saat konfirmasi ini. Kode dan OpenAPI pada main masih memakai Midtrans; panduan lama tetap menjadi referensi implementasi historis, bukan instruksi deploy Xendit. Setelah kode terbaru tersedia, sesuaikan gateway, URL checkout frontend, verifikasi callback, Swagger/Postman dan konfigurasi privat sebelum deployment serta uji end-to-end.

## Bukti yang sudah tersedia

| Bagian | Hasil dan batas bukti |
|---|---|
| Frontend, halaman API docs, Swagger dan Apollo | Keempat URL menjawab HTTP 200 pada 14 November setelah deploy frontend dari PR #69 |
| Gateway, Auth, Catalog dan Order | `/health`, `/auth/health`, `/catalog/health`, `/orders/health` melalui Gateway menjawab HTTP 200 dengan `status: ok` |
| Order tanpa token | `GET /orders` menjawab HTTP 401 `UNAUTHENTICATED`, sesuai pembatasan akses |
| CI | [Run PR #69](https://github.com/MelvynFaith/umkm-marketplace/actions/runs/43579210820) lulus empat pemeriksaan sebelum merge. Sebelum PR, 257 tes backend dan tiga tes browser dokumentasi lulus; PR #63 sebelumnya mencatat 46 tes browser |
| Kontrak API | Swagger online menggabungkan Auth, Order dan Payment: 26 path, 248 referensi valid dan contoh sintetis Auth. Catalog memiliki SDL dan kontrak API reservasi internal |
| Cloudflare Queues | Pemeriksaan 14 November menemukan order-events, order-events-dlq, payment-events dan payment-events-dlq. order-events belum memiliki consumer; keberadaan queue belum membuktikan delivery Payment |
| Binding production | Gateway memiliki AUTH, CATALOG, ORDER dan ORDER_HEALTH; PAYMENT belum dipasang. Worker umkm-payment tersedia tetapi belum memiliki binding dan secret runtime |
| Panduan akses | Auth/Gateway dan Order memiliki panduan sesi 12, koleksi Postman serta environment template tanpa token |
| Order bisnis | Koleksi Order lulus terhadap Gateway production pada 14 November dengan akun Google asli: 22 request, 51 assertion, stok produk uji kembali setelah cancel ([hasil run](session-12-order/README.md#hasil-run-online-2026-11-14)) |

Health tidak membuktikan seluruh database, otorisasi per pemilik, Queue dan transaksi berjalan. Tes browser memakai hasil OAuth/provider simulasi; angka tes bukan bukti transaksi Midtrans online atau penerimaan akses oleh kelompok penguji.

## Mulai dari sini

| Kebutuhan | Link atau berkas |
|---|---|
| Website dan login | [ZENTA](https://umkm-frontend.bambangh31-umkm-d.workers.dev/), [halaman masuk](https://umkm-frontend.bambangh31-umkm-d.workers.dev/#/masuk) |
| Dokumentasi interaktif | [API docs](https://umkm-frontend.bambangh31-umkm-d.workers.dev/api-docs/); Swagger gabungan Auth/Order/Payment dan Apollo untuk Catalog |
| Auth/Gateway dan akun aplikasi | [Panduan sesi 12](session-12-auth-gateway/README.md), [template akun privat](session-12-auth-gateway/accounts.private.example.json) |
| Order, alur pengujian dan reset | [Panduan Order](session-12-order/README.md), [OpenAPI Order](../../services/order/openapi.yaml) |
| Catalog dan reservasi | [README Catalog](../../services/catalog/README.md), [SDL](../../services/catalog/schema.graphql), [kontrak internal](../../services/catalog/internal-openapi.yaml) |
| Payment dan prasyarat deployment | [README Payment](../../services/payment/README.md), [OpenAPI Payment](../../services/payment/openapi.yaml), [status integrasi](payment-gateway-integration.md) |
| Import Postman | [Petunjuk dan pilihan koleksi](../../postman/README.md), [koleksi Order](../../postman/order.postman_collection.json), [environment Order kosong](../../postman/order.online.postman_environment.json) |
| Frontend dan batas penyimpanan keranjang | [Kelengkapan frontend](frontend-completion.md) |

Swagger online sudah memuat kontrak Auth, Order dan Payment sejak PR #69; keberadaan kontrak Payment tidak membuktikan runtime dan pembayaran online sudah aktif. Kelompok penguji memakai akun Google yang mereka kuasai sendiri; tidak memerlukan password Google operator, database URL, private key JWT atau token Cloudflare.

## Checklist sebelum dinyatakan selesai

- [x] Ringkasan Auth/Gateway membedakan status terkini dari bukti 8 November.
- [x] NFR-REL-04 selaras dengan FR-CAT-06: kode commit stok tersedia; bukti pembayaran online masih terbuka.
- [x] Paket link frontend, kontrak, panduan akses dan Postman dihimpun di satu halaman.
- [x] Dokumentasi REST gabungan dan contoh Auth sudah di-merge, di-deploy dan diverifikasi online pada 14 November.
- [x] Pemilik Order/operator menjalankan koleksi Order terhadap Gateway online dan mencatat waktu, assertion serta bukti stok sebelum/sesudah cancel. Koleksi membuat lalu membatalkan order; gunakan produk khusus uji.
- [x] Pemilik Catalog/Order menyiapkan toko dan produk uji dengan ID, stok awal serta cara reset yang disepakati. Produk bersama tidak dianggap fixture yang bebas dihapus.
- [ ] Menjelang serah-terima, operator dan penguji menyepakati Buyer A/B, seller dan akses admin seperlunya; daftar disimpan privat. Undangan Cloudflare anggota kelompok berbeda dari akses akun aplikasi penguji.
- [ ] Kelompok E mengonfirmasi penerimaan link, panduan dan akun/data uji. Belum ada klaim penyerahan selesai.
- [x] Provider pembayaran dipilih: Xendit Test Mode (konfirmasi operator 15 November).
- [ ] Terima kode Xendit terbaru dari Benaya, periksa tes/kontrak dan konfigurasi privat Test Mode, deploy Payment lengkap lalu aktifkan binding PAYMENT. Implementasi pada main saat ini masih memakai Midtrans.
- [ ] Buktikan transaksi Sandbox, webhook, event Queue dua arah, commit stok dan transisi PAID → SHIPPED → COMPLETED online; sertakan skenario gagal/kedaluwarsa, duplikasi serta retry.

Penyusunan test plan dan pengujian independen sistem D tetap pekerjaan Kelompok E. Pekerjaan kelompok D menguji sistem C adalah lingkup Software Testing terpisah. Checklist ini tidak memindahkan tugas tersebut ke Bambang dan tidak menyatakan komponen yang menunggu Payment perlu dibuat ulang.
