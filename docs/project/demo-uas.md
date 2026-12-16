# Naskah Demo UAS Praktikum Web Service

**Status:** Usulan pemilik Order, 16 November 2026, untuk disepakati kelompok. Halaman UAS praktikum belum terbit, sehingga durasi, rubrik dan format presentasi belum diketahui. Sesuaikan naskah ini setelah halaman tersebut terbit.

Halaman praktikum menyebut UAS sebagai demo dan presentasi sistem microservices terintegrasi dengan minimal dua service, satu gateway dan komunikasi asinkron. Setiap anggota bertanggung jawab atas satu komponen ([C-11](../requirements/srs.md)), sehingga setiap pemilik komponen menyajikan bagiannya sendiri.

## Yang harus terlihat

| Syarat | Bukti dalam demo | Kebutuhan |
|---|---|---|
| Minimal dua service | Auth, Catalog, Order dan Payment sebagai Worker terpisah dengan database masing-masing | C-01 |
| Satu gateway sebagai pintu publik | Semua request lewat URL gateway; service tidak memiliki URL publik | C-02 |
| Komunikasi asinkron | `order.created` dari Order ke Payment, lalu `payment.succeeded` dari Payment ke Order lewat Cloudflare Queues | C-03, AR-02 |
| Keamanan lanjutan | Login Google (OIDC + PKCE), JWT RS256, role, Client Credentials antar service, API key partner, rate limit `429` | C-04 |
| Protokol selain REST | GraphQL Catalog di Apollo Sandbox, termasuk interface `Product` | C-05, AR-01 |
| Dokumentasi API | Swagger gabungan dan Apollo Sandbox online | C-09 |

## Persiapan

### H-1

- Pastikan akun Buyer A, Buyer B, seller pemilik toko uji dan admin dapat login. Simpan token hanya di `.local/`.
- Siapkan produk uji dengan stok yang mudah dibaca, misalnya Produk Uji Order dengan stok 10, ditambah satu produk berstok 1 untuk rebutan stok.
- Jalankan [koleksi Order](../../postman/order.postman_collection.json) dan, jika Payment sudah online, [rencana uji online Order dan Payment](order-payment-online-plan.md) dari awal sampai akhir.
- Jalankan `npm run demo:marketplace:local` sebagai cadangan, lalu pastikan 16 langkahnya lulus.

### 30 menit sebelum demo

- Jalankan `node scripts/check-production.mjs`; semua pemeriksaan harus lulus. Ini juga membangunkan database Neon yang sedang tidur.
- Login ulang semua akun. Token berlaku 15 menit, jadi ambil token Postman paling akhir.
- Buka tab: website, Apollo Sandbox, Swagger, Postman, dan diagram [arsitektur](../architecture/overview.md).
- Gunakan hotspot sendiri bila memungkinkan. Batas gateway 20 request per 10 detik berlaku per IP, sehingga satu jaringan kelas dapat berbagi kuota.

## Urutan demo

Durasi di bawah adalah perkiraan untuk sekitar 15 menit.

| No | Penyaji | Yang ditunjukkan | Bukti |
|---|---|---|---|
| 1 | Kelompok | Diagram arsitektur: gateway, empat service, Queues, Neon | C-01 sampai C-03 |
| 2 | Bambang (Auth + Gateway) | Login Google di website, profil dan role. Buyer mengajukan seller, lalu admin menyetujui | C-04, [ADR-0009](../architecture/adr/0009-seller-onboarding-and-order-completion.md) |
| 3 | Bambang | Request tanpa token ke `GET /orders` dijawab `401`; request berulang cepat dijawab `429` dengan `Retry-After` | C-02, NFR-PERF-01 |
| 4 | Benedictus Erlangga (Catalog) | Query di Apollo Sandbox yang memilih field dan atribut per kategori (`FoodProduct`, `ClothingProduct`); seller mengubah produk tokonya, sedangkan toko lain ditolak | C-05, AR-01 |
| 5 | Efraim (Order) | Checkout dari keranjang website. Di Postman, replay dengan `Idempotency-Key` yang sama mengembalikan order yang sama, dan Buyer B mendapat `404` untuk order Buyer A | FR-ORD-02, NFR-REL-03, NFR-SEC-03 |
| 6 | Benaya (Payment) dan Efraim | Halaman pesanan menampilkan tombol bayar. Bayar di Xendit Test Mode, order menjadi `PAID`, dan stok `onHand` berkurang | C-03, AR-02, FR-PAY-01 sampai 04 |
| 7 | Efraim | Seller menandai `SHIPPED`, buyer mengonfirmasi `COMPLETED`; tautan `_links` berubah sesuai status | FR-ORD-09, FR-ORD-10 |
| 8 | Efraim | Order lain dibatalkan dan stok kembali ke nilai awal | FR-ORD-06 |
| 9 | Kelompok | Swagger gabungan dengan Try it out, run CI terakhir, dan skrip `scripts/check-production.mjs` | C-09, NFR-TEST-01, NFR-OBS-03 |

## Jika Payment belum online

1. Pada langkah 6, tunjukkan order berstatus `PENDING_PAYMENT` dan jelaskan bahwa Order tetap menerima checkout walaupun Payment tidak tersedia, karena keduanya hanya terhubung lewat event ([ADR-0004](../architecture/adr/0004-order-payment-event-driven.md)).
2. Jalankan `npm run demo:marketplace:local` untuk memperlihatkan alur asinkron lengkap dengan handler asli: `order.created`, invoice simulasi, `payment.succeeded`, stok di-commit sekali walau event diulang, lalu ship dan complete.
3. Tunjukkan bukti online yang sudah ada: [rebutan stok terakhir dan expiry](session-12-order/README.md#rebutan-stok-terakhir-dan-expiry).
4. Sebutkan batas ini apa adanya. Jangan menyebut pembayaran online sudah berjalan.

## Setelah demo

- Batalkan order uji yang masih `PENDING_PAYMENT` dan kembalikan stok produk uji.
- Hapus token lokal.
- Catat pertanyaan penguji atau dosen sebagai issue bila menunjukkan bug.
