# Dokumentasi API Online

Build dokumentasi menggabungkan kontrak Auth, Order dan Payment dalam satu Swagger UI REST/OpenAPI 3.0.3 melalui gateway; Catalog memakai GraphQL SDL. Kontrak Payment tidak membuktikan deployment atau transaksi Midtrans sudah aktif. Backend Catalog tetap GraphQL Yoga, sedangkan Apollo Sandbox adalah antarmuka untuk menjelajahi schema dan menjalankan operasi.

## Alamat

- [Panduan API](https://umkm-frontend.bambangh31-umkm-d.workers.dev/api-docs/)
- [Swagger UI REST](https://umkm-frontend.bambangh31-umkm-d.workers.dev/api-docs/swagger/)
- [Apollo Sandbox Catalog](https://umkm-frontend.bambangh31-umkm-d.workers.dev/api-docs/apollo/)
- [OpenAPI YAML](https://umkm-frontend.bambangh31-umkm-d.workers.dev/api-docs/generated/openapi.yaml)
- [OpenAPI JSON](https://umkm-frontend.bambangh31-umkm-d.workers.dev/api-docs/generated/openapi.json)
- [GraphQL SDL](https://umkm-frontend.bambangh31-umkm-d.workers.dev/api-docs/generated/schema.graphql)

## Mencoba Swagger

Alamat API online adalah `https://umkm-gateway.bambangh31-umkm-d.workers.dev`. Root gateway memberi petunjuk JSON; `GET /graphql` memberi panduan Catalog dan `POST /graphql` menjalankan query/mutation. Health gateway adalah `/health`; health Auth melalui gateway adalah `/auth/health`, dan Catalog `/catalog/health`. URL langsung service lama telah ditutup. Health tidak membuktikan login Google atau koneksi Neon berhasil.

1. Buka Swagger UI dan periksa server yang dipilih.
2. Buka `GET /auth/health` atau `GET /.well-known/jwks.json` pada dokumentasi online. Mode lokal langsung sesi 08 tetap memakai `/health`.
3. Klik **Try it out**, lalu **Execute**. Keduanya dapat dipanggil tanpa credential.
4. `POST /auth/token` memerlukan credential client layanan yang diberikan pengelola. Tidak ada credential yang diisi otomatis oleh dokumentasi.

Alur `GET /auth/login` dan `GET /auth/callback` tetap tercantum dalam kontrak. Untuk menyelesaikan alur tersebut gunakan tombol login Google di website karena redirect, state, PKCE dan cookie sesi harus diproses browser. Eksekusi kedua endpoint itu melalui Try it out dihentikan dengan petunjuk tersebut. Password Google tidak pernah dimasukkan ke Swagger.

Auth mengizinkan CORS untuk origin frontend yang dikonfigurasi pengelola. Origin lain tidak memperoleh izin CORS, dan dokumentasi tidak memakai credential cookie lintas origin. External validator Swagger dan penyimpanan authorization permanen dinonaktifkan.

## Mencoba Apollo

1. Buka Apollo Sandbox Catalog. Endpoint terkunci ke Catalog untuk build tersebut.
2. Tunggu introspection selesai; contoh query `KatalogPublik` tersedia di editor.
3. Jalankan query untuk membaca produk, harga, stok, toko dan atribut kategori tanpa login.
4. Mutation dan `myProducts` memerlukan JWT seller serta izin yang diperiksa server. Mengubah header atau nama variabel tidak memberi hak seller.

Sandbox memakai iframe Apollo dan membutuhkan akses jaringan ke layanan Apollo. Tersedia tautan untuk membuka Sandbox di tab terpisah serta unduhan SDL jika iframe tidak dapat dimuat. Request API dijalankan browser ke endpoint Catalog; dokumentasi tidak membaca token dari sesi website dan tidak menambahkan Authorization secara otomatis. Cookie dinonaktifkan dan polling schema berkala dimatikan.

## Sumber dan Build

Sumber kontrak REST adalah `services/auth/openapi.yaml`, `services/order/openapi.yaml` dan `services/payment/openapi.yaml`; Catalog memakai `services/catalog/schema.graphql`. Komponen tiap service diberi awalan agar schema, error dan security scheme tidak saling menimpa. Contoh Auth memakai identitas sintetis dan placeholder credential yang tidak berlaku. Jalankan:

Tanpa konfigurasi gateway, setiap operasi memakai server lokal service asalnya (Auth 3001, Order 3003, Payment 3004). Build gateway dengan `VITE_GATEWAY_URL` memetakan health ke `/auth/health`, menghapus halaman root service, dan memilih server gateway. Berkas unduhan pada website adalah kontrak gateway hasil build tersebut.

```powershell
npm run docs:build
npm run dev:frontend
```

Halaman lokal memakai Auth port 3001 dan Catalog port 3002; jalankan keduanya dengan `npm run dev` pada terminal lain. Jika API belum berjalan, halaman dapat ditampilkan tetapi Try it out dan introspection tidak akan terhubung.

`docs:build` memvalidasi referensi OpenAPI serta SDL, kemudian menghasilkan salinan kontrak publik dan URL endpoint pada `frontend/public/api-docs/generated/`. Folder tersebut diabaikan Git dan dibangun kembali dari sumber. `predev:frontend`, `prebuild:frontend`, dan `pretest:frontend` menjalankannya otomatis. Script deployment juga menjalankannya dengan URL production sebelum Vite build.

Swagger UI dan SDK embed Apollo berasal dari package npm yang versinya dikunci di lockfile. Bundle Swagger dimuat hanya pada halaman Swagger, terpisah dari bundle katalog. Secret Google, private key JWT, registry akun, URL database, token seller dan API key partner tidak disalin ke aset dokumentasi.

## Referensi

- [Swagger UI installation](https://swagger.io/docs/open-source-tools/swagger-ui/usage/installation/)
- [Apollo Sandbox dan konfigurasi embed](https://www.apollographql.com/docs/graphos/platform/sandbox)
