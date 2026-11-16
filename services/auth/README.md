# Auth Service - Fondasi Sesi 08

Stack: TypeScript, Hono, `openid-client` dan `jose` pada Cloudflare Workers. Kontrak endpoint yang sudah diimplementasikan ada di [openapi.yaml](openapi.yaml).

Implementasi onboarding, migrasi identitas dan cara mengaktifkan mode database dijelaskan pada [panduan onboarding](design/onboarding.md). [OpenAPI usulan](openapi-onboarding.proposed.yaml) tetap disimpan sebagai acuan review; kontrak implementasi ada di [openapi.yaml](openapi.yaml). Migrasi database Auth, import identitas lama dan deployment mode PostgreSQL sudah dilakukan pada 31 Oktober 2026. Bagian fondasi sesi 08 berikut adalah catatan mode registry lama; mode PostgreSQL tidak memakai registry JSON sebagai sumber role atau fallback. Status pekerjaan terbaru dan batas integrasi ada pada [serah-terima Auth/Gateway](../../docs/project/auth-gateway-handoff.md).

## Menjalankan Lokal

Pada halaman `#/admin`, bagian **Kelola status pengguna** menyediakan tindakan **Tangguhkan pengguna** dan **Aktifkan kembali** dengan ID pengguna lengkap. Aktivasi kembali memakai `POST /admin/users/{userId}/reactivate` dengan body `{}`; hanya admin ACTIVE dengan scope `manage:accounts` yang diizinkan. Target harus SUSPENDED. Aktivasi mempertahankan ID, role dan kepemilikan toko; pengguna masuk ulang melalui Google setelah berhasil. Endpoint ini merupakan tambahan pemulihan akun, sedangkan OpenAPI usulan sebelumnya tetap disimpan sebagai riwayat rancangan.

Dari root repository:

```powershell
npm ci
npm run setup
npm run dev:auth
```

`setup` membuat key dan credential acak pada `.dev.vars` yang diabaikan Git. Auth lokal menggunakan `http://127.0.0.1:3001`. Health dan public JWKS dapat dibuka tanpa Google credential. Untuk menjalankan Auth dan Catalog bersamaan, gunakan `npm run dev` dari root.

## Login Google

1. Buat OAuth Client bertipe Web application di Google Auth Platform.
2. Daftarkan redirect URI persis `http://127.0.0.1:3001/auth/callback`.
3. Isi `GOOGLE_CLIENT_ID` dan `GOOGLE_CLIENT_SECRET` di `services/auth/.dev.vars`, lalu restart dev server.
4. Buka `http://127.0.0.1:3001/auth/login` di browser.
5. Setelah login, callback memberi JSON `access_token` aplikasi untuk percobaan API. Token tidak ditempatkan di URL dan respons menggunakan `Cache-Control: no-store`.

Alamat callback ini milik implementasi kelompok sesi 08. Callback prototipe lama pada port 3100 berbeda; sesuaikan OAuth Client atau tambahkan redirect URI kelompok ini. Jangan menyalin credential ke `.dev.vars.example`, commit, screenshot, atau laporan.

Untuk memeriksa token hasil login pada Catalog lokal yang terhubung ke Neon, simpan JSON respons callback pada `.local/google-login.json` yang diabaikan Git, lalu jalankan `npm run verify:google -- buyer` dari root repository. Script memverifikasi JWT, pembacaan katalog, serta penolakan mutation buyer tanpa menampilkan token. Jika token kedaluwarsa, lakukan login baru dan ganti isi file lokal tersebut. Perintah `npm run verify:google -- seller` membutuhkan token hasil login akun yang telah diprovisi sebagai pemilik toko demo `shop-d`; perintah verifikasi tidak mengubah role akun. Uji seller menggunakan harga produk semula agar data demo tetap sama.

Scope Google hanya `openid email profile`. Kode memeriksa PKCE S256, state, nonce, signature ID token, issuer/audience dan email terverifikasi. State/verifier/nonce disimpan pada cookie JWE terenkripsi A256GCM selama lima menit, `HttpOnly`, `SameSite=Lax`, dan `Secure` pada HTTPS. Auth tidak memakai MemoryStore. Browser menghapus cookie pada callback; provider juga wajib menolak authorization code yang sudah digunakan. Konfigurasi produksi menolak callback HTTP.

## Role dan Scope

Google membuktikan identitas, sedangkan aplikasi menentukan izin. Akun Google yang belum diprovisi mendapat role `buyer` dengan sub `google:<Google-sub>`. Nilai role, userId atau shopId pada query/request login tidak dipercaya.

[ADR-0009](../../docs/architecture/adr/0009-seller-onboarding-and-order-completion.md) (Accepted) menetapkan database pengguna dan persetujuan admin. Production memakai `AUTH_STORAGE=postgres` sejak 31 Oktober 2026: role tersimpan di database Auth, dan role seller diberikan lewat pengajuan seller yang disetujui admin. Pada mode registry untuk development lokal, operator dapat memprovisi akun pada `ACCOUNTS_JSON`, dengan format berikut; contoh memakai identitas sintetis:

```json
{
  "GOOGLE_SUB_PEMILIK": { "userId": "demo:seller-d", "role": "seller" }
}
```

UserId tersebut harus sesuai pemilik toko pada data Catalog. Registry environment ini adalah fondasi provisioning, bukan fitur manajemen akun/database Auth lengkap. Role yang tersedia adalah `buyer`, `seller`, dan `admin`. Admin tidak otomatis memperoleh kepemilikan toko lain; Catalog tetap memeriksa owner pada mutation.

JWT aplikasi ditandatangani RS256, mempunyai issuer dan audience yang dikonfigurasi, serta masa berlaku 15 menit. Private key hanya tersedia pada Auth. Catalog mendapat public JWK dan tetap memverifikasi JWT secara mandiri. Endpoint JWKS tersedia untuk integrasi/rotasi key tahap berikutnya; tahap ini menggunakan satu signing key.

## Client Credentials

`POST /auth/token` menerima `application/x-www-form-urlencoded`:

```text
grant_type=client_credentials
client_id=order-service
client_secret=<nilai lokal dari setup>
scope=read:catalog
```

Registry `SERVICE_CLIENTS_JSON` berisi array objek `clientId`, `secretHash` SHA-256, dan `scopes`. Secret asli tidak disimpan pada registry; setup menyimpannya sebagai credential demo lokal yang diabaikan Git. Scope default tetap `read:catalog`. Untuk kontrak reservasi internal PR #10, client `order-service` juga dapat meminta `reserve:stock`, `commit:stock`, dan `release:stock`, hanya jika scope tersebut terdaftar untuk client di server. Scope dapat diminta satu per satu atau dipisahkan spasi. Client lain ditolak untuk scope reservasi walaupun registry keliru mencantumkannya. Scope `write:catalog`, `manage:accounts` atau scope tak dikenal tetap ditolak. Token ber-role `service`, sub `service:order-service`, dan berlaku 15 menit. Ini tidak mengimplementasikan handler reservasi Catalog atau membuka route `/internal` pada gateway publik. Template setup baru memasukkan empat scope; registry lokal yang sudah ada perlu diperbarui tanpa mengganti secret. Konfigurasi production lama tidak berubah otomatis dan belum di-deploy ulang.

## Batas Tahap Ini dan Verifikasi

Test pada `tests/auth.test.ts` menggunakan library OIDC asli dengan provider HTTP simulasi dan key provider yang berbeda dari key aplikasi. Cakupannya mencakup PKCE, state/nonce, signature, role dari server, replay authorization code, credential client, eskalasi scope dan keamanan cookie.

Pada 2026-10-26, login Google asli melalui browser berhasil pada Auth Wrangler lokal dengan konfigurasi Google yang sesuai. Permintaan `GET /auth/callback` menghasilkan HTTP 200; endpoint hanya memberi respons sukses setelah validasi OAuth/PKCE, state, nonce, ID token dan penerbitan JWT aplikasi berhasil.

`npm run verify:google -- buyer` dan `npm run verify:google -- seller` berhasil menggunakan respons login Google asli yang disimpan lokal. Signature, issuer, audience dan expiry JWT aplikasi valid: buyer memiliki scope `read:catalog`, sedangkan seller memiliki `read:catalog write:catalog`. Catalog Neon menerima token untuk membaca produk; mutation buyer serta mutation seller terhadap produk toko lain ditolak `FORBIDDEN`, sementara seller berhasil memperbarui harga produk miliknya ke nilai semula. Mutation anonim ditolak `UNAUTHENTICATED` dan token rusak ditolak HTTP 401. Harga kedua produk tetap sama, serta pembacaan publik tanpa login tetap berhasil.

Uji seller memakai provisioning sementara pada registry Auth lokal. Setelah pengujian, registry awal dipulihkan tanpa akun yang diprovisi, backup sementara dihapus, dan Auth dimulai ulang. Pemulihan registry tidak langsung mencabut JWT yang sudah terbit; token tersebut mengikuti expiry maksimal 15 menit. Pengujian ini tidak membuktikan nilai harga yang diubah bertahan melewati restart karena mutation sengaja menggunakan harga semula.

Belum ada refresh token, logout/revocation, manajemen akun permanen, frontend, gateway publik, rate limit terdistribusi atau deployment cloud. Pembatasan laju dan kebijakan ingress dibangun bersama gateway pada sesi berikutnya. Jangan menganggap flag `.dev.vars` development sebagai konfigurasi produksi siap pakai.

## Provisioning Seller dan Mode Browser

Registry `ACCOUNTS_JSON` memetakan Google subject ke ID pengguna internal dan role. Untuk enrollment Gmail yang diketahui operator, `GOOGLE_SELLERS_JSON` dapat memetakan alamat Gmail terverifikasi ke ID pengguna internal pemilik toko. Pemetaan subject lebih diprioritaskan. Alias Gmail hanya diperiksa setelah validasi ID token Google dan `email_verified`; email dari query/body pengguna tidak digunakan. Alamat pihak ketiga tidak mendapat akses melalui alias ini. Konfigurasi akun nyata disimpan pada secret/config lokal, bukan di repository.

Mode `/auth/login?ui=1` menyimpan origin frontend yang dikonfigurasi server dalam state terenkripsi. Callback mengirim JWT aplikasi melalui `postMessage` ke origin tersebut dengan CSP nonce; token tidak dimasukkan ke URL. `FRONTEND_ORIGIN` harus berupa origin HTTPS saat production; development/test memiliki default `http://127.0.0.1:5173`. Mode login tanpa `ui=1` tetap memberikan JSON seperti kontrak API awal. Logout/login baru diperlukan setelah perubahan provisioning agar JWT baru memuat role yang sesuai.

## Audit Log Keputusan Admin

Setiap keputusan admin dicatat pada tabel `auth_admin_audit_log` (migrasi [003_admin_audit_log.sql](migrations/003_admin_audit_log.sql), NFR-SEC-10). Pencatatan terjadi dalam transaksi yang sama dengan keputusannya, sehingga keputusan tanpa catatan, atau catatan tanpa keputusan, tidak dapat terjadi: bila penulisan catatan gagal, keputusannya dibatalkan.

| Aksi | Dicatat saat |
|---|---|
| `SELLER_APPLICATION_APPROVED`, `SELLER_APPLICATION_REJECTED` | Admin memutuskan pengajuan seller |
| `REACTIVATION_REQUEST_APPROVED`, `REACTIVATION_REQUEST_REJECTED` | Admin meninjau permohonan aktivasi |
| `USER_SUSPENDED`, `USER_REACTIVATED` | Admin menangguhkan atau mengaktifkan pengguna secara langsung. Dua aksi ini sebelumnya tidak meninggalkan jejak |

Kolomnya: waktu, ID admin, aksi, ID pengguna yang dituju, ID pengajuan atau permohonan yang diputuskan (kosong untuk suspend dan reactivate langsung), dan correlation ID dari gateway. Hanya ID internal yang disimpan, tanpa email, nama tampilan atau alasan bebas, agar data pribadi tetap minimal. Alasan penolakan tetap berada pada pengajuan atau permohonannya.

Catatan tidak dapat diubah atau dihapus: role runtime hanya mendapat `SELECT` dan `INSERT`, dan trigger menolak `UPDATE` dan `DELETE` dari role mana pun. Belum ada endpoint untuk membacanya. Operator membaca lewat SQL, misalnya `SELECT occurred_at, admin_id, action, target_user_id FROM auth_admin_audit_log ORDER BY occurred_at DESC LIMIT 50;`.

**Urutan rilis.** Kode Auth baru menulis ke tabel ini pada setiap keputusan admin. Jika Worker dideploy sebelum tabelnya ada atau sebelum role runtime mendapat hak, keputusan admin gagal dengan `503`. Lakukan dengan urutan ini:

1. Sebagai pemilik database Auth: `npm run db:auth:migrate -- --apply`. Migrasi 001 dan 002 yang sudah tercatat dilewati.
2. Sebagai pemilik database: `GRANT SELECT, INSERT ON TABLE auth_admin_audit_log TO <role runtime Auth>;`. Jangan memberi `UPDATE` atau `DELETE`.
3. Deploy Worker Auth.
4. Lakukan satu keputusan uji dengan akun uji (misalnya suspend lalu reactivate akun uji), lalu periksa dua barisnya pada tabel.

## Profil akun sendiri

`GET /auth/me` memerlukan JWT pengguna, scope `read:catalog`, serta akun aktif di database Auth. Mengembalikan hanya `id`, `displayName`, `email`, `role`, dan `status` dari pemilik token. Tidak menerima ID akun lain, tidak mengembalikan Google subject atau kredensial, dan memakai `Cache-Control: no-store`. Gateway meneruskan route yang sama. Frontend menampilkan profil sebagai informasi baca saja; kata sandi dikelola di Google.
