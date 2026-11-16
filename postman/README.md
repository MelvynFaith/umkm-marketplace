# Postman - Fondasi Sesi 08

Pengujian Auth/admin lengkap tersedia pada [panduan Auth/Admin](AUTH-ADMIN.md): import koleksi `auth-admin.postman_collection.json` dan environment `auth-admin.online.postman_environment.json`. Untuk menjalankan tanpa mengubah Neon, gunakan `npm run postman:auth-admin`; [bukti respons](../docs/project/auth-admin-postman-evidence.md) membedakan hasil terisolasi dan login Google/online yang belum dijalankan.

Koleksi ini menguji API Auth dan Catalog yang sudah tersedia. Environment lokal sesi 08 mengakses service langsung, sedangkan environment online memakai gateway sesi 09. Variabel collection `auth_health_path`/`catalog_health_path` default ke `/health` untuk lokal; environment online menggantinya dengan `/auth/health` dan `/catalog/health`. Laporan PDF tidak diubah.

## Jalankan Otomatis

Koleksi tambahan [Auth/Gateway readiness](auth-gateway.postman_collection.json) memeriksa scope reservasi, penolakan akses dan route integrasi tanpa mengubah data bisnis. [Environment online template](auth-gateway.online.postman_environment.json) tersedia untuk import manual; secret sengaja kosong. Jalankan `npm run verify:auth-gateway:online` dengan konfigurasi deployment privat yang sudah tersedia untuk eksekusi otomatis tanpa menyalin secret. Template online saat ini mengharapkan health Order 200 karena ORDER_HEALTH terpasang; tanpa ORDER_HEALTH maupun ORDER, ubah expected_order_health_status menjadi 503. Kedua hasil tidak membuktikan checkout sudah berjalan. Koleksi tidak mengirim webhook pembayaran nyata atau mengubah status akun. Credential client dibaca runner di memori; file JSON koleksi tidak memuat credential.

Gunakan Node 24. Dari root repository, jalankan `npm ci` dan `npm run setup` jika environment belum disiapkan, kemudian `npm run dev` untuk menjalankan kedua service. Pada terminal kedua:

```powershell
npm run postman:test
```

Perintah tersebut membuat JWT demo buyer/seller/admin di memori, membuat seller lifecycle baru per run, mengambil API key serta credential client dari konfigurasi lokal, lalu menjalankan koleksi Sesi 08 dan Catalog Lifecycle dengan Newman. Koleksi lifecycle menguji createShop/createProduct/deleteProduct, issue/rotate/revoke partner key, reserve/replay/409/release/commit. Tidak perlu mengisi token secara manual, login Postman, atau memanggil layanan cloud Postman. Ringkasan yang tidak memuat kredensial disimpan pada `.local/postman-last-run.json`.

Setiap percobaan run memperbarui ringkasan, termasuk jika konfigurasi atau koneksi awal gagal sebelum request koleksi dijalankan. Kegagalan dicatat dengan `passed: false`, `stage`, dan `errorCode` yang tidak memuat detail rahasia; kode keluar proses tetap gagal. Jumlah request/assertion nol pada kegagalan awal menunjukkan koleksi belum dijalankan, bukan pengujian yang lulus.

Mode otomatis menggunakan identitas sintetis `demo:buyer`, `demo:seller-d`, dan `demo:admin`; seller lifecycle memakai subject unik per run agar dapat membuat toko baru. Ini menguji akses API dan tidak menggantikan pengujian login Google asli. Registry akun Google tidak diubah. Mode otomatis hanya menerima konfigurasi development dan mengirim request ke loopback port 3001/3002.

## Import ke Aplikasi Postman

1. Import [koleksi Sesi 08](sesi-08.postman_collection.json) dan [koleksi Catalog Lifecycle](catalog-lifecycle.postman_collection.json).
2. Jalankan `npm run postman:prepare` untuk membuat `.local/postman-sesi08.environment.json` yang sudah terisi kredensial demo, lalu import file itu dan pilih environment tersebut di Postman.
3. Jalankan folder 00 sampai 06 dari koleksi Sesi 08 secara berurutan. Folder 01 merekam harga/stok awal untuk request berikutnya.
4. Jalankan folder 07 dari koleksi Catalog Lifecycle sesudahnya. Folder tersebut membuat toko, produk, dan order demo baru; jangan menjalankannya pada deployment online.

JWT demo berlaku 15 menit. Jalankan prepare lagi dan import ulang ketika token kedaluwarsa atau sebelum pengulangan lifecycle. Environment yang terisi secret berada di `.local/` dan diabaikan Git; [environment contoh](sesi-08.local.example.postman_environment.json) yang dibagikan hanya memuat URL lokal dan kolom credential kosong. Ekspor kredensial demo tidak memakai atau mengekspor Google Client Secret, private RSA key, atau URL/password Neon.

## Environment Deployment Online

1. Import [koleksi](sesi-08.postman_collection.json) dan [environment online](sesi-08.online.postman_environment.json).
2. Pilih environment **UMKM Auth Catalog - Gateway Online Sesi 09** di Postman.
3. Jalankan folder **00 Kesiapan** dan **01 Catalog Publik** terlebih dahulu. Keduanya tidak memerlukan kredensial.

`auth_base_url` dan `catalog_base_url` sudah menunjuk deployment Cloudflare Workers, tanpa garis miring di akhir. URL Catalog tidak memakai akhiran `/graphql` karena koleksi menambahkannya pada request GraphQL.

Kolom `buyer_token`, `seller_token`, `partner_api_key`, dan `service_client_secret` sengaja kosong. Isi nilai privat di Postman dengan kredensial deployment online ketika diperlukan; token/key lokal tidak otomatis berlaku di deployment online. `service_token` diisi otomatis oleh request penerbitan token setelah client credentials yang benar tersedia. Jangan commit atau membagikan ekspor environment yang sudah berisi kredensial.

Untuk memperoleh token buyer/seller online, selesaikan login Google melalui website atau endpoint Auth online `/auth/login`, lalu gunakan token aplikasi sesuai role akun. Nama variabel `seller_token` tidak memberikan role seller kepada token buyer.

Folder pengujian seller/partner bergantung pada produk demo `p-1` dan `p-2`. Jalankan hanya pada deployment pengujian saat tidak ada pengguna lain yang mengubah kedua produk. Walaupun mutation memakai nilai snapshot, penulisan bersamaan dapat menimpa perubahan pengguna lain.

`npm run postman:test` and `npm run postman:prepare` remain local-only; the Newman runner combines both local collections and omits the manual Google redirect folder. Selecting the online environment in Postman does not change the local runner.

### Otomatisasi Online

Untuk demo melalui terminal dengan urutan penjelasan dan hasil PASS/FAIL, jalankan:

```powershell
npm run demo:online
```

Mode default menjalankan delapan request publik dan client credentials tanpa mutation atau login Google. Untuk demonstrasi lengkap, isi `buyer_token` dan `seller_token` pada `.local/postman-sesi08.online.environment.json` dari hasil login manual online, lalu jalankan:

```powershell
npm run demo:online -- --full
```

Mode lengkap menjalankan 17 request koleksi sesi 08. Token seller harus milik Kedai Rumpun. JWT yang belum diisi, kedaluwarsa, atau salah role/deployment menghentikan demo sebelum koleksi lengkap dijalankan. Tidak ada token demo lokal yang diterbitkan untuk menggantikan login Google. Laporan ringkas memakai `.local/postman-online-last-run.json`; mode publik dan lengkap dibedakan pada `credentialMode`. Hindari perubahan produk bersamaan selama mode lengkap berjalan karena skenario seller/partner menulis nilai snapshot.

Perintah `npm run demo` yang lama tetap khusus service lokal dengan penyimpanan memory; gunakan `demo:online` untuk deployment Cloudflare/Neon ini.

Pada komputer pengelola yang sudah memiliki konfigurasi deployment privat, jalankan dengan Node 24:

```powershell
npm run postman:online:prepare
npm run postman:online:public
npm run postman:online:login -- buyer
npm run postman:online:login -- seller
npm run postman:online:test
```

`prepare` membaca URL dan credential layanan/partner dari `.local/cloudflare-production/`, lalu membuat `.local/postman-sesi08.online.environment.json` yang diabaikan Git. File ini juga bisa diimpor ke aplikasi Postman. Tidak diperlukan salin-tempel secret atau private key JWT. Komputer anggota lain membutuhkan konfigurasi privat yang diberikan pengelola; clone repository saja tidak menyediakan secret.

`public` menjalankan delapan request publik dan client credentials tanpa login Google atau mutation produk. `login -- buyer` membuka browser Edge di Windows (Chrome pada platform lain); selesaikan login dengan akun buyer yang tidak diprovisi sebagai seller. Setelah callback, token aplikasi ditangkap, diverifikasi melalui JWKS online, dan disimpan otomatis. Ulangi `login -- seller` dengan akun pemilik **Kedai Rumpun**, karena koleksi memakai produk `p-1` milik `shop-d`. Akun Rumah Laras tidak sesuai skenario seller ini. Setiap perintah memakai sesi browser baru dan menunggu maksimal lima menit; password dan persetujuan Google tetap ditangani pengguna.

Jika Google menolak browser yang dikendalikan automation, hentikan perintah dan selesaikan login melalui browser biasa pada `/auth/login` online. Isi token pada field role yang sesuai di file environment privat tersebut. Runner tidak melewati pemeriksaan keamanan Google. Token dari deployment lokal, akun dengan role salah, signature tidak valid, scope tidak sesuai, serta token kedaluwarsa akan ditolak sebelum koleksi lengkap dijalankan.

`test` memerlukan kedua token Google yang masih berlaku. JWT berlaku 15 menit; ulangi login jika kedaluwarsa. Perintah tidak membuat token buyer/seller dengan private key, tidak mengubah role akun, dan tidak mengubah konfigurasi server. Setelah login keduanya selesai, segera jalankan `test`. Skenario mutation memakai nilai snapshot; pastikan tidak ada perubahan produk bersamaan seperti dijelaskan di atas.

Ringkasan tanpa token disimpan di `.local/postman-online-last-run.json`. Hasil mode `public` tidak membuktikan seluruh skenario buyer/seller/partner sudah lulus. Ekspor environment privat tidak boleh di-commit atau dibagikan sebagai bukti pengujian.

## Login Google Asli

Folder 90 memeriksa redirect Google secara manual dan tidak ikut perintah `postman:test`. Matikan pengikutan redirect pada request itu jika menjalankannya di aplikasi Postman. Untuk menyelesaikan login, buka `http://127.0.0.1:3001/auth/login` di browser. Token aplikasi dari callback dapat dipakai sebagai `buyer_token` atau `seller_token` sesuai role yang diprovisi server. Mengisi variabel seller tidak mengubah role token.

Pada konfigurasi awal, akun Google baru adalah buyer. Seller Google harus diprovisi operator sebagai pemilik toko yang sesuai sebelum login; perintah Postman tidak melakukan provisioning. Pengujian Google asli yang sudah dilakukan dicatat di [status sesi 08](../docs/project/sesi-08-implementation.md).

## Cakupan dan Perubahan Data

- Health Auth/Catalog dan JWKS publik tanpa parameter private RSA.
- Katalog dan introspection publik, JWT invalid ditolak.
- Client Credentials menerbitkan scope `read:catalog`; token disimpan otomatis ke variabel runtime `service_token`.
- Buyer/anonim tidak dapat melakukan mutation; seller hanya dapat memperbarui produk tokonya.
- API key partner hanya dapat memperbarui stok toko yang terikat; key tidak tersedia ditolak.
- Harga dan stok awal diperiksa kembali pada akhir pengujian.

Koleksi memerlukan data seed `p-1` pada `shop-d` dan `p-2` pada `shop-other`. Mutation menggunakan harga/stok yang sama dengan nilai saat snapshot, bukan angka tetap. Jalankan pada lingkungan pengujian tanpa proses lain yang mengubah kedua produk bersamaan; mode ini tidak disiapkan untuk database produksi. Untuk Neon yang baru disiapkan, jalankan migrasi sesuai README Catalog.

Koleksi mencakup operasi Auth/Catalog sesi 08 yang kini juga dapat dijalankan melalui gateway online sesi 09. Tidak ada simulasi Order/Payment, reserve/commit/release atau refresh token. Penghitung kuota gateway aktif; jika beberapa percobaan berdekatan mendapat `429`, ikuti `Retry-After` sebelum mengulang.

## Hasil Verifikasi dan Batas Tooling

Pada 26 Oktober 2026, `postman:test` berhasil menjalankan 17 request dan 33 assertion pada Auth/Catalog lokal dengan penyimpanan Neon. JSON dan seluruh script koleksi diperiksa, variabel yang dipakai memiliki deklarasi, serta kolom secret pada environment contoh tetap kosong. Folder 90 tidak ikut pengujian otomatis tersebut. Harga dan stok kedua produk demo tetap sesuai snapshot.

Newman adalah dependency development untuk koleksi lokal tepercaya ini. Audit saat pemeriksaan masih melaporkan advisory pada dependency development, termasuk rantai Newman dan tooling lain; `npm audit --omit=dev` melaporkan 0 vulnerability. Override Handlebars 4.7.10 menghindari versi yang ditandai critical. Runner dibatasi konfigurasi development dan koleksi di repository, tidak menerima URL/koleksi eksternal dari argumen. Batas ini tidak menyatakan seluruh dependency tooling bebas masalah keamanan.

## Serah-terima sesi 12

Import [koleksi baca-saja](auth-gateway-handoff.postman_collection.json) dan [environment penguji](auth-gateway-testing.example.postman_environment.json), lalu jalankan hanya folder 00 Public terlebih dahulu. Folder 01 Own profile memerlukan user_token pribadi dan expected_role yang sesuai. Delapan pemeriksaan publik tidak membutuhkan credential layanan. Akun Google khusus penguji dan data mutation disiapkan terpisah; [panduan lengkap](../docs/project/session-12-auth-gateway/README.md) mencatat status serta batas aksesnya.

## Koleksi Order

[Koleksi Order](order.postman_collection.json) menguji checkout, idempotensi, pembacaan, kepemilikan (BOLA) dan transisi status Order lewat gateway dalam 22 request berurutan. Kontraknya [OpenAPI Order](../services/order/openapi.yaml). Alur setelah pembayaran ada di koleksi terpisah di bawah.

`tests/order-postman.test.ts` menjalankan koleksi ini dengan Newman terhadap gateway, Auth dan Order asli (PGlite dan Catalog tiruan sesuai kontrak), sehingga koleksi ikut diperiksa CI.

Untuk menjalankan pada deployment online setelah Worker Order lengkap terpasang:

1. Salin [environment online](order.online.postman_environment.json) ke `.local/order.online.postman_environment.json` (diabaikan Git).
2. Isi `buyer_token`, `other_buyer_token` dan `seller_token` dari login Google online. Buyer dan buyer lain harus akun yang berbeda; seller harus pemilik toko `product_id`.
3. Isi `product_id` dengan produk toko uji yang stoknya antara 1 dan 99, dan `other_shop_product_id` dengan produk dari toko lain.
4. Jalankan `npx newman run postman/order.postman_collection.json -e .local/order.online.postman_environment.json`.

### Koleksi Order setelah pembayaran

[Koleksi setelah pembayaran](order-paid-flow.postman_collection.json) memeriksa satu order yang sudah `PAID` dalam 15 request berurutan: kepemilikan, cancel yang ditolak, peran yang salah, ship oleh seller, complete oleh buyer dan pengulangan aksi. Koleksi ini mengubah order menjadi `SHIPPED` lalu `COMPLETED`, sehingga satu order hanya dapat dipakai sekali. `tests/order-postman.test.ts` juga menjalankannya di CI terhadap order yang ditandai `PAID` di database uji.

Untuk online, bayar order lewat Payment (Xendit Test Mode), isi `paid_order_id` pada environment lokal yang sama, lalu jalankan `npx newman run postman/order-paid-flow.postman_collection.json -e .local/order.online.postman_environment.json`. Skenario dan syarat lengkapnya ada di [rencana uji online Order dan Payment](../docs/project/order-payment-online-plan.md).

Satu run membuat satu order lalu membatalkannya, sehingga stok kembali seperti semula. Jangan commit environment yang sudah berisi token.

## Payment Xendit Test Mode

Import [koleksi Xendit](payment-xendit.postman_collection.json). Health dan penolakan token salah dapat diuji tanpa credential. Lookup memerlukan JWT buyer pemilik order. Untuk callback valid/replay, isi invoice dan order uji yang dibuat Payment serta callback token privat; pembayaran harus disimulasikan lewat Xendit Test Mode lebih dahulu. Respons 200 dapat berarti status belum berubah atau perlu rekonsiliasi, jadi periksa paymentStatus dan Order/stok sesuai [rencana online](../docs/project/order-payment-online-plan.md). Jangan mengekspor nilai token terisi ke Git.
