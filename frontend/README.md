# Frontend ZENTA

React, TypeScript, dan Vite. Warna mengikuti HTML referensi pengguna: biru `#1565C0`, putih, teks `#212121`, teks sekunder `#616161`, border `#E0E0E0`, dan footer abu-abu `#F5F5F5`. CSS dibangun lokal; tidak memakai Tailwind CDN. Foto ilustrasi mengikuti referensi pengguna, dengan fallback SVG lokal.

## Menjalankan

Dari root `umkm-marketplace`, gunakan Node.js 24 dan jalankan:

```powershell
npm ci
npm run dev
```

Pada terminal kedua:

```powershell
npm run dev:frontend
```

Buka [ZENTA lokal](http://127.0.0.1:5173/). Auth memakai port 3001 dan Catalog 3002. Proxy Vite `/api/catalog/graphql` meneruskan request ke Catalog lokal tanpa membuka CORS ke origin sembarang. `npm run dev` menggunakan konfigurasi lokal yang sudah ada; jangan menjalankan setup ulang untuk sekadar membuka frontend.

Untuk gateway sesi 09 gunakan `npm run dev:session09` lalu `npm run dev:frontend:gateway`. Frontend tetap di port 5173, tetapi login dan GraphQL melalui gateway port 3000; callback Google lokal menjadi `http://127.0.0.1:3000/auth/callback`.

## Halaman dan data

- `#/`: katalog publik, pencarian nama produk/toko, kategori, urutan harga, dan pagination sepuluh produk per halaman.
- `#/keranjang`: keranjang buyer yang tersimpan per akun pada browser yang sama; ubah/hapus jumlah dan checkout per toko.
- `#/produk/{id}`: detail produk publik dengan atribut kategori.
- `#/masuk`: login Google melalui popup.
- `#/profil`: profil pribadi dari `GET /auth/me`, berisi nama, email Google, peran dan ID pengguna; seller juga melihat toko dari produk miliknya. Menu akun menyediakan Profil Saya, navigasi sesuai peran, dan Keluar. Profil dibaca dari Auth dengan JWT, tidak disimpan di browser.
- `#/seller`: ringkasan dan produk seller; form edit nama, harga, stok fisik, serta kedaluwarsa/ukuran sesuai kategori.
- Detail produk untuk buyer: jumlah dan tombol **Beli sekarang** (`POST /orders` lewat gateway). `Idempotency-Key` dipertahankan saat retry aman (Catalog tidak tersedia, request masih diproses, koneksi putus), sehingga klik ganda tidak membuat dua order.
- `#/pesanan`: buyer melihat **Pesanan Saya**, seller melihat **Pesanan Masuk** tokonya (`GET /orders`, muat lebih banyak dengan cursor).
- `#/pesanan/{id}`: detail, item dan total. Tombol mengikuti `_links` dari Order: **Bayar sekarang** membuka URL Snap dari `GET /payments?orderId=`, **Batalkan pesanan** (dengan konfirmasi), **Tandai sudah dikirim** untuk seller, dan **Pesanan sudah diterima** untuk buyer.

Semua produk, toko, harga, dan stok berasal dari GraphQL. Pencarian dan urutan harga dilakukan di browser setelah seluruh halaman katalog dimuat secara berurutan; sesuai skala katalog tugas saat ini. Untuk katalog besar, perlu pencarian dan sorting pada API. Tidak ada produk fiktif sebagai pengganti respons API gagal.

API saat ini mendukung FOOD dan CLOTHING. Field deskripsi, foto asli, upload foto dan kerajinan belum tersedia. Checkout mendukung beli langsung atau beberapa produk dari satu toko melalui keranjang. Order dan Payment dipanggil lewat `VITE_GATEWAY_URL` (atau `VITE_AUTH_URL` dalam mode gateway). Gambar pada frontend merupakan ilustrasi; detail tidak mengarang atribut yang tidak dikembalikan API. Lihat [kelengkapan frontend dan batas verifikasi pembayaran](../docs/project/frontend-completion.md).

## Login dan otorisasi

Tombol Google membuka `/auth/login?ui=1`. Auth menyimpan origin tujuan tetap dalam state terenkripsi, memvalidasi OIDC seperti sebelumnya, lalu mengirim JWT aplikasi melalui `postMessage` ke origin frontend yang dikonfigurasi. Frontend memeriksa origin dan jendela pengirim. Token tidak dikirim melalui query string dan tidak disimpan di localStorage/sessionStorage. Access token hanya ada di memori. Login lewat browser juga menyetel cookie sesi `umkm.refresh` (HttpOnly, Secure, `SameSite=None`, tujuh hari) yang tidak dapat dibaca JavaScript. Setelah reload, frontend memanggil `POST /auth/refresh` dengan `credentials: include` dan mendapat access token baru; frontend juga memperbaruinya satu menit sebelum kedaluwarsa. Logout memanggil `POST /auth/logout` untuk menghapus cookie, sedangkan JWT yang telah terbit tetap berlaku sampai kedaluwarsa (paling lama 15 menit). Jika browser memblokir cookie pihak ketiga (misalnya Safari atau Firefox dengan perlindungan ketat), sesi tidak dapat dipulihkan dan pengguna perlu masuk kembali setelah reload atau setelah 15 menit.

`FRONTEND_ORIGIN` pada Auth harus berupa origin saja, misalnya `http://127.0.0.1:5173`. Development/test memakai nilai tersebut sebagai default. Production wajib dikonfigurasi eksplisit dengan HTTPS. Gunakan alamat `127.0.0.1`, bukan `localhost`, agar cocok dengan origin default.

Login `/auth/login` tanpa `ui=1` tetap mengembalikan JSON pada callback untuk Postman dan pengujian sebelumnya. Google authorized redirect URI tetap `http://127.0.0.1:3001/auth/callback`; tidak perlu menambahkan port frontend untuk alur lokal ini.

Hak seller ditentukan Auth, bukan form frontend. Pada mode database yang dipakai production, pengguna mengajukan diri lewat halaman Pengajuan Seller dan admin menyetujuinya ([ADR-0009](../docs/architecture/adr/0009-seller-onboarding-and-order-completion.md)); pada mode registry lokal, hak seller berasal dari registry server. `myProducts` memfilter kepemilikan tersimpan sebelum pagination; mutation tetap memeriksa role, scope, serta pemilik produk. Akun buyer tidak dapat membuka fitur pengelolaan. Tidak ada akun atau token demo yang disertakan dalam bundle frontend.

Pada mode registry, untuk enrollment seller Gmail yang diketahui, Auth juga menerima `GOOGLE_SELLERS_JSON` pada konfigurasi server: objek alamat Gmail ke ID pengguna internal pemilik toko. Alias ini hanya diperiksa setelah signature, issuer/audience, nonce, dan `email_verified` pada ID token Google valid. Alamat non-Gmail tidak memperoleh akses melalui alias ini. `ACCOUNTS_JSON` berdasarkan Google subject tetap lebih diprioritaskan; email bukan ID pengguna aplikasi. Setelah konfigurasi berubah, pengguna harus keluar dan login ulang agar JWT baru memuat role seller. Nilai enrollment akun nyata hanya disimpan di `.dev.vars` lokal yang diabaikan Git.

Pembatasan Gmail mengikuti [panduan verifikasi ID token Google](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token): Google menjadi otoritas alamat Gmail, sedangkan `email_verified` saja tidak menjamin kepemilikan alamat pihak ketiga saat ini.

## Build dan verifikasi

```powershell
npm run build:frontend
npm run typecheck
npm test
npm run test:frontend
```

Build berada di `frontend/dist/` dan diabaikan Git. Pengujian browser memakai Microsoft Edge headless pada Windows; pada platform lain instal Chromium Playwright dengan `npx playwright install chromium`. Pengujian browser memakai Catalog asli dengan penyimpanan memory terisolasi dan simulasi pengiriman hasil OAuth. Pengujian tersebut tidak mengubah Neon dan bukan bukti login Google asli melalui frontend.

## Deployment

Frontend tersedia online pada alamat yang tercatat di [panduan deployment](../docs/project/deployment-cloudflare.md), dengan API melalui gateway sesi 09. Vite hanya boleh menerima konfigurasi publik melalui `VITE_*`; jangan memasukkan database URL, private key, Google client secret, atau API key partner. `frontend/.env.production` menetapkan URL GraphQL gateway production sebagai fallback untuk static build; proses deploy resmi dapat mengoverride dengan URL dari konfigurasi deployment. `VITE_AUTH_URL`/`VITE_CATALOG_URL` menunjuk gateway; `VITE_GATEWAY_URL` membuat build dokumentasi menyesuaikan route health Auth.

Untuk hosting statis non-production, override `VITE_CATALOG_URL` menjadi URL GraphQL HTTPS yang sesuai, `VITE_AUTH_URL` menjadi origin Auth HTTPS, izinkan origin frontend di `ALLOWED_ORIGINS` Catalog, dan tetapkan `FRONTEND_ORIGIN` Auth. Proxy lokal Vite tidak ikut menjadi backend pada hosting statis. Hash routing memungkinkan refresh halaman tanpa aturan rewrite khusus.
