# Paket serah-terima code freeze (v1.0-freeze)

Dokumen ini adalah satu pintu untuk paket serah-terima Kelompok D ke Kelompok E dan dosen, mengikuti halaman [Code Freeze](https://ai.philipus.my.id/informatika/sesi/code-freeze) (bagian Peran, Yang dibekukan, Tagging, Paket serah-terima, Gerbang serah-terima, Kontrol perubahan, Lingkungan dan uji beban, Pemeriksaan dosen, Checklist ringkas).

**Berlaku untuk:** Web Service × Software Testing, titik freeze sesi 12, rotasi silang. Kelompok D adalah pembangun dan Kelompok E adalah penguji sistem ini. Sebaliknya Kelompok D menguji Kelompok C (paket uji di [testing-kelompok-c](../testing-kelompok-c/README.md)); sisi itu hanya muncul di checklist bagian 15.

**Status dokumen:** persiapan. Freeze belum dilakukan: tag `v1.0-freeze` belum dibuat dan Payment belum online. Dokumen ini tidak menyatakan fitur atau uji yang belum dibuktikan sebagai selesai. Status terkini yang dapat diperiksa ada di [kesiapan sesi 12](session-12-readiness.md) dan [SRS](../requirements/srs.md).

Dokumen ini hanya merujuk ke panduan yang sudah ada. Jika ada perbedaan, panduan per layanan (Auth, Order, Catalog, Payment) yang berlaku.

## 1. Identitas freeze

| Item | Nilai |
|---|---|
| Sistem | Marketplace UMKM Lokal (ZENTA), Kelompok D |
| Penguji | Kelompok E |
| Nama tag | `v1.0-freeze` (tag beranotasi) |
| Commit hash tag | `afa26f1ca860d030dce1969663882425aefdb2a6` (periksa dengan `git rev-parse v1.0-freeze^{commit}`) |
| Branch pengujian | `freeze`, dibuat dari tag |
| Repository | [MelvynFaith/umkm-marketplace](https://github.com/MelvynFaith/umkm-marketplace) (privat) |
| GitHub Release | [v1.0-freeze](https://github.com/MelvynFaith/umkm-marketplace/releases/tag/v1.0-freeze), dibuat dari tag; dokumen ini ada di branch `freeze` |

## 2. Siapa berbuat apa

| Pihak | Tugas pada freeze |
|---|---|
| Kelompok D (pembangun) | Menyiapkan paket ini, membuat tag dan branch `freeze`, menyediakan lingkungan uji yang stabil, memperbaiki bug hanya lewat issue |
| Kelompok E (penguji) | Menjalankan uji asap (bagian 8), menerima atau menolak freeze secara tertulis, melaporkan bug sebagai issue, retest setelah perbaikan |
| Dosen | Menetapkan tenggat, memeriksa tag dan riwayat commit, menengahi sengketa |

Pembagian di dalam Kelompok D (untuk eskalasi bug):

| Komponen | Pemilik | Akun GitHub |
|---|---|---|
| Auth Service dan Gateway | Bambang Herlambang | `bambangh31` |
| Catalog Service | Benedictus Erlangga | `Erlangga31` |
| Order Service | Efraim Melvyn Rafelino Lahai | `MelvynFaith` |
| Payment Service | Benaya Nathanael Yeroham | `benayanathanael` |

**Kontak teknis tunggal:** diusulkan Bambang Herlambang (`bambangh31`), karena memegang akun Cloudflare yang menjalankan seluruh deployment. Kelompok D mengonfirmasi pilihan ini sebelum freeze.

## 3. Apa yang dibekukan

Sejak hari freeze tidak ada perubahan fitur atau arsitektur. Empat hal dibekukan, dan lokasinya di repository:

| Dibekukan | Lokasi |
|---|---|
| Kode sumber | seluruh repository pada tag `v1.0-freeze` |
| Kontrak API | [OpenAPI Auth](../../services/auth/openapi.yaml), [OpenAPI Order](../../services/order/openapi.yaml), [OpenAPI Payment](../../services/payment/openapi.yaml), [SDL Catalog](../../services/catalog/schema.graphql), [kontrak internal Catalog](../../services/catalog/internal-openapi.yaml) |
| URL deployment | gateway dan frontend pada bagian 5 |
| Skema database | migrasi di `services/*/migrations/` (Auth 001 sampai 003, Catalog 001 sampai 006, Order 001, Payment sesuai README Payment) |

Perubahan setelah freeze:

| Perubahan setelah freeze | Boleh? | Syarat |
|---|---|---|
| Perbaikan bug dari laporan penguji | Ya | Wajib merujuk nomor issue, dikerjakan di branch `freeze` |
| Perbaikan dokumentasi yang diminta penguji | Ya | Dicatat di issue dan tidak mengubah perilaku sistem |
| Fitur baru atau perubahan arsitektur | Tidak | Tidak di lingkungan uji. Boleh di branch lain |
| Perubahan kontrak API | Tidak | Kecuali perbaikan bug yang disetujui penguji lewat issue |
| Perubahan skema database | Tidak | Kecuali diperlukan langsung oleh perbaikan bug dan dicatat di issue |

## 4. Menandai freeze di Git

Dilakukan Kelompok D pada hari freeze, hanya setelah prasyarat bagian 12 terpenuhi. Perintah (jalankan dari `main` yang sudah terbaru dan CI-nya hijau):

```bash
git switch main && git pull --ff-only
git tag -a v1.0-freeze -m "Code freeze Kelompok D"
git push origin v1.0-freeze
git switch -c freeze v1.0-freeze
git push -u origin freeze
gh release create v1.0-freeze --title "v1.0-freeze" --notes-file docs/project/handover-code-freeze.md
```

Langkah lanjutan:

1. Lampirkan salinan dokumen ini pada Release.
2. Gateway, Auth, Catalog, Order dan Payment di-deploy dari branch `freeze`, bukan dari `main`. Cloudflare Workers di proyek ini di-deploy manual oleh pemilik akun lewat skrip deploy di repository, jadi aturannya: operator melakukan `git switch freeze` sebelum menjalankan skrip deploy. Branch `main` boleh terus dipakai untuk pekerjaan setelah freeze.
3. Repository privat: tambahkan dosen dan anggota Kelompok E sebagai collaborator dengan akses baca, dan izinkan mereka membuka issue. Pemilik repository menjalankan `gh api -X PUT repos/MelvynFaith/umkm-marketplace/collaborators/<akun>` atau lewat pengaturan GitHub.
4. Verifikasi (dosen dan penguji dapat menjalankannya): `git for-each-ref refs/tags/v1.0-freeze` untuk memastikan tag ada dan tanggalnya, dan `git log v1.0-freeze..origin/freeze --oneline` untuk melihat commit setelah tag. Contoh pesan commit perbaikan: `Fix #7: validasi stok negatif`. Pesan bergaya conventional commit juga sah selama memuat nomor issue, misalnya `fix(order): tolak kuantitas nol (#7)`.
5. Proteksi branch bergantung pada paket GitHub. Repository privat pada paket gratis tidak dapat menegakkannya, jadi aturan ditegakkan lewat riwayat commit dan issue.

## 5. Akses sistem

| Komponen | URL |
|---|---|
| Frontend (ZENTA) | `https://umkm-frontend.bambangh31-umkm-d.workers.dev/` |
| Gateway (satu-satunya pintu publik API) | `https://umkm-gateway.bambangh31-umkm-d.workers.dev` |
| Dokumentasi API interaktif | `https://umkm-frontend.bambangh31-umkm-d.workers.dev/api-docs/` (Swagger Auth, Order, Payment dan Apollo Sandbox untuk Catalog) |
| GraphQL Catalog | `<gateway>/graphql` |
| JWKS | `<gateway>/.well-known/jwks.json` |
| Health | `<gateway>/health`, `/auth/health`, `/catalog/health`, `/orders/health`, `/payments/health` |

Service Auth, Catalog, Order dan Payment tidak punya URL publik sendiri (`workers.dev` dinonaktifkan; akses langsung menghasilkan error Cloudflare 1042). Semua akses lewat gateway. Daftar endpoint dan cara autentikasi ada di [README](../../README.md#akses-sistem-online). Daftar route per layanan ada di [serah-terima Auth + Gateway](session-12-auth-gateway/README.md#peta-endpoint).

Status `/payments/health` pada saat dokumen ini ditulis: gateway sudah merutekannya, tetapi Worker Payment masih placeholder, sehingga jawaban `200` bukan bukti Payment berjalan. Respons yang benar setelah deploy asli adalah JSON dengan `service` `payment-service` dan `status` `ok`.

## 6. Isi paket

| Item wajib | Lokasi | Status |
|---|---|---|
| OpenAPI REST lengkap | [Auth](../../services/auth/openapi.yaml), [Order](../../services/order/openapi.yaml), [Payment](../../services/payment/openapi.yaml), digabung di Swagger online | Auth dan Order lengkap dengan contoh error. Kontrak Payment mengikuti kode Xendit di `main` dan diperiksa ulang saat deploy |
| Skema GraphQL dan contoh query/mutation | [schema.graphql](../../services/catalog/schema.graphql) dan [README Catalog](../../services/catalog/README.md) | Lengkap; SDL diuji sama dengan runtime |
| README akses, daftar endpoint, autentikasi | [README](../../README.md) | Lengkap. Endpoint Payment lengkap setelah deploy |
| Daftar environment variable (placeholder) | [`.env.example`](../../.env.example), `services/*/.dev.vars.example` | Placeholder saja. Penguji tidak memerlukan secret asli |
| URL deployment stabil | bagian 5 | Stabil sejak 2026-11-12, dipantau [workflow Uptime](../../.github/workflows/uptime.yml) setiap dua jam |
| Nama tag dan commit hash | bagian 1 | Tercatat pada tag dan Release |
| Kredensial uji khusus penguji | bagian 7 | Slot akun disiapkan. Daftar akun diserahkan secara privat |
| Data uji, skrip seed dan cara reset | bagian 9 | Fixture Order tersedia. `scripts/tester-data.mjs seed` dan `reset` menyiapkan dan mengembalikan produk uji Kelompok E |
| Keterbatasan yang diketahui | bagian 10 | Daftar di bawah |
| Satu kontak teknis | bagian 2 | Diusulkan, menunggu konfirmasi |

Halaman code freeze menyebut sepuluh item paket dan tidak menandai mana yang disebut "kelima item dokumentasi inti" pada formulir penerimaan. Dokumen ini menafsirkannya sebagai lima item pertama: OpenAPI REST, skema GraphQL dengan contoh query dan mutation, README, daftar environment variable, dan URL deployment. Tafsiran ini perlu dikonfirmasi ke dosen atau Kelompok E bila berbeda.

Koleksi Postman (dengan environment kosong tanpa token) ada di [postman/README.md](../../postman/README.md): Auth/Gateway, Order, alur setelah pembayaran ([order-paid-flow](../../postman/order-paid-flow.postman_collection.json)), Catalog dan Payment Xendit.

## 7. Kredensial uji

Prinsip: Kelompok E memakai **akun Google miliknya sendiri**. Kelompok D tidak memberikan password Google, database URL, private key JWT, atau token. Akun aplikasi dibuat Auth saat login pertama (role `buyer`).

| Slot | Kebutuhan | Disiapkan oleh |
|---|---|---|
| Buyer A dan Buyer B | Dua akun Google berbeda. A untuk checkout, B untuk memastikan order A tidak terlihat atau berubah (BOLA) | Kelompok E login pertama kali |
| Seller aktif | Buyer mengajukan seller lewat menu **Pengajuan Seller**. Admin menyetujui, lalu login ulang | Penguji mengajukan, Bambang menyetujui |
| Seller ditangguhkan | Hanya bila uji status akun diperlukan | Disepakati sebelum uji |
| Kunci API partner | Untuk menguji `PATCH <gateway>/partner/products/{id}/stock` dengan header `X-API-Key`. Admin menerbitkan kunci lewat halaman admin atau GraphQL admin; kunci terikat satu toko, ber-scope `write:stock` dan masa berlaku maksimal 90 hari. Kunci mentah hanya tampil sekali, jadi diserahkan privat dan terpisah dari kunci pembangun | Bambang menerbitkan untuk toko milik penguji |
| Admin penguji | Hanya bila disepakati; akses admin diprovisi operator lewat konfigurasi server, bukan lewat request | Bambang, bila disetujui kelompok |

Aturan:

- Daftar akun penguji disimpan privat memakai format [accounts.private.example.json](session-12-auth-gateway/accounts.private.example.json). Jangan commit daftar akun, token, atau kredensial ke repository.
- Token JWT berlaku 15 menit. Ambil token baru lewat `<gateway>/auth/login` dan tempel hanya di environment Postman lokal.
- Persetujuan seller dan akses admin adalah langkah manual Bambang. Jadwalkan persetujuan sebelum jam uji dimulai.
- Panduan lengkap akun dan alur seller: [session-12-auth-gateway](session-12-auth-gateway/README.md#akun-dan-data-uji).

## 8. Gerbang serah-terima: uji asap penguji

Freeze sah hanya setelah Kelompok E menjalankan uji asap 15 sampai 30 menit dan menerimanya secara tertulis. Ini bukan pengujian mendalam. Contoh perintah memakai gateway production.

| # | Pemeriksaan | Cara | Hasil yang diharapkan |
|---|---|---|---|
| 1 | Kelima item dokumentasi inti tersedia dan terbaca | Buka OpenAPI Auth/Order/Payment, SDL Catalog dengan contohnya, README, `.env.example` dan URL pada bagian 5 | Semua terbuka dan berisi |
| 2 | URL merespons | `curl -i <gateway>/health` lalu `/auth/health`, `/catalog/health`, `/orders/health` | `200`. Permintaan pertama boleh lambat bila layanan tidur |
| 3 | Contoh endpoint di README berfungsi sesuai yang tertulis | Jalankan satu query dari [README Catalog](../../services/catalog/README.md) ke `<gateway>/graphql`, dan `GET <gateway>/orders` tanpa token | Query mengembalikan produk. Order tanpa token menjawab `401` |
| 4 | Autentikasi (token atau API key) bekerja dengan kredensial uji | Login Google dari frontend, lalu `GET <gateway>/orders` dengan token buyer. Untuk kunci partner: `PATCH` stok produk toko sendiri dengan `X-API-Key` | Login berhasil dan daftar order milik sendiri kembali (kosong bila belum ada). Kunci partner menerima `200` untuk toko terikat dan menolak toko lain |
| 5 | Data uji bisa direset dengan cara yang dijelaskan | Ikuti bagian 9: buat order, jalankan `node scripts/tester-data.mjs reset`, lalu periksa stok | Stok produk uji kembali ke nilai awal |
| 6 | Payment (setelah online) | `GET <gateway>/payments/health` | JSON `payment-service` dengan `status` `ok`. Sebelum itu, catat sebagai keterbatasan, bukan kegagalan |

Pemeriksaan otomatis sebagai pembanding: `node scripts/check-production.mjs` menjalankan pemeriksaan 2 dan 3 terhadap production.

Formulir penerimaan (diisi dan ditandatangani penguji):

| Kolom | Isi |
|---|---|
| Kelompok pembangun / penguji | Kelompok D / Kelompok E |
| Tag dan hash commit | `v1.0-freeze` / hash commit tag (`git rev-parse v1.0-freeze^{commit}`) |

| Pemeriksaan | Ya / Tidak | Catatan |
|---|---|---|
| Kelima item dokumentasi inti tersedia dan terbaca | | |
| URL deployment menjawab | | |
| Contoh endpoint di README berfungsi sesuai yang tertulis | | |
| Autentikasi (token atau API key) bekerja dengan kredensial uji | | |
| Data uji bisa direset dengan cara yang dijelaskan | | |

Keputusan: **DITERIMA / DITOLAK**. Alasan (jika ditolak): ______. Nama penguji dan waktu: ______.

Bila DITOLAK, Kelompok D memperbaiki dan mengirim ulang dalam tenggat dosen (usulan 2 hari). Dosen menengahi sengketa. Formulir yang sudah ditandatangani dilampirkan pada GitHub Release atau diserahkan ke dosen.

## 9. Data uji dan reset

| Data | Nilai | Catatan |
|---|---|---|
| Toko uji Order | `Toko Uji Order`, `36f93971-fd98-429d-83c5-dbc53d064495` | Milik seller pengembang Order |
| Produk uji Order | `dcd68d7b-f6de-480f-920f-ddec7eb64e44`, Rp10.000, stok awal 10 | Fixture regresi. Penguji memakainya hanya sebagai produk dari toko lain (`other_shop_product_id`) |
| Data demo Catalog | `shop-d` (Kedai Rumpun) dan `shop-other` (Rumah Laras), 10 produk demo masing-masing, hasil migrasi `003_demo_catalog_assortment.sql` | Data bersama; jangan dihapus atau dianggap milik penguji |
| Fixture seller Kelompok E | Produk Uji Kelompok E (CLOTHING, Rp15.000, `onHand` 10) di toko seller penguji | Dibuat dengan `scripts/tester-data.mjs seed` atau manual lewat alur di bawah |

Membuat fixture seller Kelompok E (dari [panduan Order](session-12-order/README.md#panduan-akun-dan-data-catalog-untuk-kelompok-e)):

1. Login dengan akun Google penguji, ajukan seller, tunggu persetujuan admin, login ulang.
2. Buka **Toko Saya** (`#/seller`), buat toko, lalu **Tambah produk** (nama, harga rupiah integer, stok, kategori; FOOD butuh tanggal kedaluwarsa, CLOTHING butuh ukuran).
3. Catat shop ID dan product ID pada environment Postman privat Kelompok E.
4. Untuk uji stok terakhir buat produk FOOD terpisah dengan stok 1.

Langkah 2 dapat diganti dengan script. Setelah toko dibuat, jalankan dengan access token seller penguji sendiri. Token diisi lewat environment, tidak dicetak dan tidak disimpan di repository:

```bash
SELLER_TOKEN=... node scripts/tester-data.mjs seed
```

**Cara reset:**

- Satu perintah: `BUYER_TOKEN=... SELLER_TOKEN=... node scripts/tester-data.mjs reset`. Script membatalkan semua order `PENDING_PAYMENT` milik buyer, lalu mengembalikan `onHand` produk uji ke 10. Order `PAID` tidak diubah.
- Order uji secara manual: batalkan order yang masih `PENDING_PAYMENT` (`POST /orders/{id}/cancel`) agar reservasi lepas. Order yang tidak dibayar kedaluwarsa otomatis lewat Cron (`EXPIRED`) setelah batas waktunya, dan reservasi dilepas.
- Stok produk uji Order: bila `onHand` berubah, pemilik toko mengembalikannya ke 10 lewat halaman seller.
- Fixture milik penguji: penguji mengubah atau menghapus sendiri lewat halaman seller. Penghapusan produk adalah soft delete.
- `scripts/tester-data.mjs` hanya mengubah toko dan order milik token yang dipakai. Data demo Catalog dibuat oleh migrasi `003_demo_catalog_assortment.sql` (tidak ada ledger migrasi, jadi waktu penerapannya tidak tercatat; hasil seed 18 produk terverifikasi). Skrip seed lokal untuk pengembangan: `npm run setup` dan `npm run dev` ([README](../../README.md#menjalankan-sistem-lokal)).
- Panduan detail reset Order: [session-12-order](session-12-order/README.md#reset-data).

## 10. Keterbatasan yang diketahui

Daftar ini jujur terhadap kondisi saat ditulis. Perbarui saat freeze.

| Keterbatasan | Dampak bagi penguji |
|---|---|
| **Payment online; alur bayar terbukti sampai `PAID`** (2026-11-16: order, invoice Xendit Test Mode, pembayaran simulasi, callback `200`, status `PAID`). Invoice dibuat oleh cron setiap menit, jadi tautan bayar muncul sampai satu menit setelah checkout | Status `SHIPPED` dan `COMPLETED` serta skenario gagal, kedaluwarsa, callback duplikat dan pembayaran terlambat ([OP-01 sampai OP-09](order-payment-online-plan.md)) baru teruji lokal. Callback hanya dikirim ke invoice yang dibuat dengan key akun Xendit yang menyimpan URL webhook |
| Provider pembayaran: Xendit **Test Mode** | Tidak ada uang sungguhan. Halaman bayar memakai host `checkout-staging.xendit.co` |
| Satu lingkungan production. Tidak ada staging terpisah dan data demo bersama dengan data uji | Uji yang mengubah data memerlukan fixture milik penguji dan koordinasi operator. Jangan menghapus data demo |
| Rate limit gateway 20 request per 10 detik per bucket IP serta identitas | Pengguna satu jaringan berbagi kuota. Lihat bagian 11 |
| JWT berlaku 15 menit dan tidak dicabut seketika | Setelah suspend, token lama dapat tetap berlaku di service lain sampai kedaluwarsa. Auth memeriksa akun aktif untuk profil dan operasi admin |
| Notifikasi dalam aplikasi (FR-NOT-01, prioritas C) tidak dibuat | Status order dilihat lewat daftar dan detail order |
| mTLS antar service (NFR-SEC-09, prioritas C) hanya berupa [rancangan](../../infra/mtls-design.md) | Service tidak punya URL publik; trafik antar service memakai service binding Cloudflare |
| Gateway tidak me-retry otomatis (NFR-REL-02) | Klien mengulang sendiri; `POST /orders` aman diulang dengan `Idempotency-Key` yang sama |
| Database Neon tidur setelah tidak dipakai beberapa menit | Request pertama setelah jeda dapat lambat beberapa detik atau sesekali `503`. Ulangi request; jalankan `node scripts/check-production.mjs` sebelum sesi uji untuk membangunkan database |
| Uji performa Catalog (p95 di bawah 500 ms, 100 produk, 10 VU, 60 detik) dan uji beban rate limit di production belum dijalankan | Jadwalkan bersama (bagian 11) |
| Keranjang belanja tersimpan per akun di browser yang sama | Berpindah browser atau perangkat memulai keranjang kosong |
| Batas teknis: body 64 KiB, respons 1 MiB, timeout upstream 5 detik, body terkompresi ditolak. Order: kuantitas 1 sampai 100, maksimal 20 item, `limit` 1 sampai 50 | Respons `4xx` di luar batas ini adalah perilaku yang dirancang |
| CORS hanya mengizinkan origin yang dikonfigurasi. Postman tidak membuktikan CORS | Uji UI dari website, bukan dari origin lain |

Perilaku yang sering disangka bug: pada order lewat gateway, urutan pemeriksaan adalah peran (`403`), kepemilikan (`404`), lalu status (`409`). Order milik pengguna lain menjawab `404`, bukan `403`.

## 11. Lingkungan, data uji dan uji beban

- **Pisahkan lingkungan.** Penguji memakai URL production pada bagian 5. Setelah freeze, deployment dibangun dari branch `freeze`. Kelompok D bereksperimen di branch dan lingkungan lokal lain, tidak di URL penguji. Pemisahan staging terpisah tidak tersedia (keterbatasan di atas).
- **Pisahkan data.** Data penguji dipisahkan dari data demo dengan aturan fixture bagian 9 (penguji memakai toko dan produk miliknya). Uji beban atau uji kegagalan tidak boleh merusak data demo.
- **Koordinasikan rate limiting.** Saat ini batasnya sama untuk semua klien: `RATE_LIMIT` 20 per jendela 10 detik, per bucket IP dan per bucket identitas atau partner. Belum ada mekanisme khusus penguji. Opsi yang bisa dipilih Kelompok D sebelum freeze: (a) menaikkan `RATE_LIMIT` di konfigurasi gateway selama jendela pengujian lalu mengembalikannya, (b) memakai kunci partner khusus penguji. Opsi mana pun harus dicatat di sini. Bambang, pemilik gateway, memutuskan sebelum freeze.
- **Sepakati jadwal dan batas uji beban.** Jadwal dan skala harus disepakati kedua kelompok sebelum dijalankan. Template kesepakatan: tanggal dan jam (WIB), endpoint yang diuji, jumlah pengguna virtual dan durasi, batas laju yang dipakai, pihak yang memantau Cloudflare dan Neon, dan siapa yang menghentikan uji bila layanan terganggu. Jangan menjalankan uji beban ke production tanpa kesepakatan tertulis. Pemilik akun Neon dan Cloudflare perlu diberi tahu karena compute dapat terganggu.
- **Cantumkan keterbatasan platform.** (layanan yang tidur setelah idle, batas paket gratis) tercantum di bagian 10 dan harus tetap sesuai saat freeze.

## 12. Prasyarat sebelum tag dibuat

Tag hanya dibuat bila seluruh butir ini benar. Centang saat freeze.

- [ ] CI `main` hijau (typecheck, tes backend, tes frontend, PyTest dan Selenium, markdownlint, gitleaks).
- [ ] Payment dideploy dengan secret Xendit Test Mode, migrasi `002` diterapkan, `<gateway>/payments/health` menjawab `payment-service`, dan callback `<gateway>/webhooks/xendit` terdaftar di dashboard Xendit.
- [ ] Skenario OP-01 sampai OP-09 dan koleksi `order-paid-flow` dijalankan online, hasilnya dicatat; SRS FR-ORD-04, FR-ORD-09, FR-ORD-10, FR-PAY-01 sampai FR-PAY-04 diperbarui sesuai bukti. Bila Payment tidak sempat online, keterbatasan bagian 10 dibiarkan dan freeze tetap diumumkan dengan keterbatasan itu.
- [ ] `node scripts/check-production.mjs` lulus, dan Payment ditambahkan ke pemeriksaan itu bila sudah online.
- [ ] Akun Kelompok E dikonfirmasi, seller disetujui, dan daftar akun diserahkan secara privat.
- [ ] Keputusan rate limit penguji dan kontak teknis dicatat di dokumen ini.
- [ ] Audit publikasi: tidak ada secret di riwayat ([publication-checklist](publication-checklist.md)). Repository tetap privat.
- [ ] Formulir pemeriksaan awal sesi 11 sudah dikirim (bila dosen mewajibkan).

## 13. Kontrol perubahan setelah freeze

1. **Penguji membuka issue**, satu per temuan, dengan template [bug report](../../.github/ISSUE_TEMPLATE/bug_report.yml). Kolom yang diminta halaman code freeze dipenuhi seperti berikut:

| Kolom halaman | Di template repository |
|---|---|
| Judul | judul issue (awalan `[Bug]`) |
| Tingkat keparahan (Kritis, Tinggi, Sedang, Rendah) | Severity: Critical, High, Medium, Low |
| Endpoint / komponen | Komponen dan Endpoint atau operasi |
| Langkah reproduksi | Langkah reproduksi |
| Hasil yang diharapkan | Hasil yang diharapkan |
| Hasil aktual | Hasil aktual |
| Bukti | Bukti tambahan |
| Lingkungan | Lingkungan (URL dan commit hash yang diuji) |

Template juga meminta kategori pengujian dan ID test case, supaya laporan dapat ditelusuri ke rencana uji.
2. **Pembangun memperbaiki di branch `freeze`.** Pembangun memperbaiki di branch `freeze`. **Setiap commit di `freeze` setelah tag wajib menyebut nomor issue** (misalnya `fix(order): ... (#123)`). Commit tanpa issue dihitung pelanggaran freeze.
3. **Deploy ulang.** Pemilik komponen men-deploy ulang dari `freeze` dan memberi tahu penguji.
4. **Penguji retest dan menutup issue.** Penguji melakukan retest dan menutup issue hanya setelah perbaikan terverifikasi.

Pemetaan label dan penanggung jawab: label `service:*` menunjukkan komponen, `severity:*` tingkat keparahan, dan `source:kelompok-e` menandai laporan dari penguji. Pemilik komponen pada bagian 2 menangani issue komponennya.

### Perubahan setelah freeze

Tag `v1.0-freeze` (`afa26f1`) tidak berubah. Perubahan berikut dibuat setelah tag dengan persetujuan dosen. Setiap commit merujuk issue, sesuai aturan di atas.

| Tanggal | Issue | Perubahan | Commit di `main` |
|---|---|---|---|
| 2026-11-23 | [#111](https://github.com/MelvynFaith/umkm-marketplace/issues/111) | Payment membuat invoice dan menerbitkan event `payment.*` segera setelah pemicunya, tanpa menunggu Cron. Cron menjadi jaring pengaman tiap 15 menit | `a6d866f` (PR #112) |
| 2026-11-23 | [#113](https://github.com/MelvynFaith/umkm-marketplace/issues/113) | Halaman order mengambil link pembayaran sendiri (paling banyak 7 permintaan dalam sekitar 41 detik) | `bf22cd7` (PR #114) |

Commit yang sama dibawa ke branch `freeze` lewat PR [#115](https://github.com/MelvynFaith/umkm-marketplace/pull/115). Hash di `freeze` dicatat setelah PR itu di-merge.

Latar belakang: kuota gratis compute Neon (100 CU-jam per project per bulan) habis pada 2026-11-23 karena Cron berjalan tiap menit dan menjaga database tetap menyala. Database dipindah ke project Neon baru dan data lama tidak ikut (database lama tidak dapat dibaca saat kuota habis). Jadwal Cron Payment, Order dan Catalog diperlambat.

Hal yang perlu diperhatikan siapa pun yang men-deploy:

- Jadwal Cron Order (tiap 10 menit) dan Catalog (tiap 15 menit) diubah lewat Cloudflare dan belum sama dengan `wrangler.production.jsonc`, yang masih tiap menit. Deploy dari repo mengembalikannya ke tiap menit dan dapat menghabiskan kuota lagi. Turunkan jadwalnya setelah deploy.
- Secret `*_DATABASE_URL` keempat Worker menunjuk ke project Neon yang baru. Jangan mengganti secret itu tanpa memberi tahu kelompok.
- Jangan memakai `wrangler rollback` pada Payment. Rollback membuat secret tidak dapat diubah sampai versi terbaru di-deploy ulang.

## 14. Pemeriksaan dosen dan keterlambatan

| Pemeriksaan | Waktu | Bukti di Kelompok D |
|---|---|---|
| Tag ada dan dibuat sebelum tenggat | Akhir sesi 12 | `git show v1.0-freeze`, GitHub Release |
| Formulir serah-terima ada dan DITERIMA | Akhir sesi 12 | Lampiran Release |
| Semua commit di `freeze` setelah tag merujuk issue | Sesi 14 | `git log v1.0-freeze..freeze` |
| Issue dibuka penguji dan ditutup setelah retest | Sesi 14 | Daftar issue dengan label `source:kelompok-e` |

### Jika freeze terlambat

Angka berikut adalah usulan awal dosen dan dapat disesuaikan sebelum diumumkan.

| Keterlambatan | Dampak pada pembangun | Dampak pada penguji |
|---|---|---|
| Sampai 1 hari | Peringatan tertulis | Tidak ada |
| 2 sampai 3 hari | Nilai "Respons terhadap bug report" berkurang | Cakupan uji dinilai proporsional terhadap waktu efektif yang tersedia |
| Lebih dari 3 hari | Dosen menentukan tindak lanjut | Boleh menguji dari dokumentasi yang ada; dosen menentukan penyesuaian jadwal |

Selama menunggu freeze, penguji menyusun rencana uji dari dokumentasi yang ada dan menyiapkan alat.

## 15. Checklist ringkas

**Kelompok D (pembangun)**

- [ ] Pemeriksaan awal sesi 11 dikirim.
- [ ] Prasyarat bagian 12 terpenuhi.
- [ ] Tag `v1.0-freeze` dibuat dan di-push, branch `freeze` dibuat dan menjadi sumber deployment.
- [ ] GitHub Release dibuat dengan dokumen ini terlampir.
- [ ] Dosen dan penguji menjadi collaborator dengan akses baca dan issue.
- [ ] Paket (bagian 6) lengkap, kredensial uji diserahkan privat, fixture dan cara reset terverifikasi.
- [ ] Formulir DITERIMA dari Kelompok E dilampirkan.
- [ ] Setiap perbaikan setelah freeze merujuk issue.

**Kelompok E (penguji sistem ini)**

- [ ] Uji asap dijalankan dan formulir penerimaan diisi.
- [ ] Bug dilaporkan memakai template issue.
- [ ] Retest dilakukan sebelum issue ditutup.
- [ ] Jadwal dan skala uji beban disepakati dengan Kelompok D.

**Dosen**

- [ ] Tenggat freeze dan tenggat paket diumumkan.
- [ ] Tag, commit, formulir dan issue diperiksa per pasangan (bagian 14).
- [ ] Aturan keterlambatan diumumkan sebelum sesi 11.

**Kelompok D sebagai penguji Kelompok C** (sisi sebaliknya dari rotasi; rinciannya di [testing-kelompok-c](../testing-kelompok-c/README.md))

- [ ] Uji asap serah-terima Kelompok C dijalankan dan formulir diisi.
- [ ] Bug dilaporkan memakai template issue dan di-retest sebelum ditutup.
- [ ] Jadwal dan skala uji beban disepakati dengan Kelompok C.
