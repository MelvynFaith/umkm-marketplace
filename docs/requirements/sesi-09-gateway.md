# Kebutuhan Gateway - Sesi 09

**Sistem:** Marketplace UMKM Lokal, Kelompok D

**Status:** Draft untuk review kelompok

**Tanggal:** 2026-10-30

Dokumen ini merinci kebutuhan gateway dari [SRS](srs.md), bukan mengganti SRS atau menyatakan kebutuhan sudah disetujui/diimplementasikan. ID `GW9-*` adalah rincian lokal dokumen ini; ID SRS tetap dipertahankan. Arsitektur pasangannya ada di [rancangan gateway](../architecture/gateway-design.md), sedangkan aturan endpoint ada di [kontrak integrasi](../architecture/contracts.md#3-route-publik-melalui-gateway).

## 1. Batas Pekerjaan Sesi 09

Target pengumpulan mengikuti [timeline proyek](../project/timeline.md): rancangan gateway **1-2 halaman sebelum sesi 10**, sebagai bahan bagian 4.1 laporan. Isinya diagram gateway di depan service, tabel tanggung jawab gateway/service/keduanya beserta alasan, dan satu paragraf risiko single point of failure serta mitigasinya.

Requirements dan kontrak terperinci berikut adalah bahan kerja kelompok sebelum melanjutkan implementasi. Jumlah request, timeout, TTL cache dan pemilihan counter bukan ketentuan angka wajib dosen. Praktikum individu tetap mengikuti instruksi praktikum, terpisah dari tugas kelompok ini.

| Tahap | Cakupan |
|---|---|
| Baseline yang dipertahankan | Auth Google OIDC/PKCE, JWT RS256, Catalog GraphQL publik, scope/ownership seller, API key partner dan data Catalog di Neon |
| Rancangan sesi 09 | Batas gateway dan service, diagram, kebijakan route/akses, penanganan kegagalan, kriteria penerimaan dan keputusan yang perlu direview |
| Kandidat integrasi pertama | Gateway di depan Auth dan Catalog yang sudah tersedia; frontend menjadi konsumen API yang sama |
| Tahap berikutnya | Reservasi, Order, Payment/Midtrans, Queues, deployment gateway terpadu dan penutupan ingress service internal |

Prototipe gateway lokal yang sudah tersedia adalah kandidat untuk dievaluasi terhadap kebutuhan ini. Hasil tes prototipe bukan persetujuan kebutuhan kelompok atau bukti sistem lengkap siap deploy.

## 2. Kebutuhan dan Traceability

Semua rincian `GW9-*` di bawah berstatus **Draft**. Pemetaan ke kebutuhan SRS tidak menaikkan status kebutuhan turunannya menjadi `Accepted`.

| ID | Kebutuhan gateway dan batasnya | Acuan SRS |
|---|---|---|
| GW9-01 | Satu pintu HTTP publik untuk API kelompok. Target produksi menutup URL `workers.dev`, preview, route dan domain publik service internal; komunikasi memakai service bindings. Port service lokal boleh terbuka untuk debugging, bukan bukti isolasi produksi | C-02, NFR-SEC-01 |
| GW9-02 | Routing hanya untuk pasangan method/path yang terdaftar. Path tidak dikenal atau route internal mendapat `404` JSON; method salah pada path dikenal mendapat `405` dan `Allow`. Route service yang belum tersedia belum dipublikasikan | NFR-API-01/02 |
| GW9-03 | Query katalog dan introspection tetap publik. Bearer yang disertakan wajib valid, termasuk pada query publik; token invalid menghasilkan `401`, tidak diperlakukan sebagai anonim. Gateway tidak menentukan izin mutation hanya dari teks GraphQL | AR-01, FR-CAT-04/05, NFR-SEC-02/07 |
| GW9-04 | Gateway dan service memverifikasi RS256, issuer, audience, expiry dan klaim JWT. Material verifikasi gateway berasal dari public JWKS Auth; private key tetap pada Auth. Service memeriksa scope dan kepemilikan data sendiri | FR-AUTH-02/04, NFR-SEC-02/03 |
| GW9-05 | Login/callback diteruskan ke Auth dengan cookie, query parameter dan redirect yang diperlukan tetap utuh. Callback berasal dari konfigurasi server, bukan header Host/Forwarded klien. Auth tetap memvalidasi state, nonce dan PKCE; role tidak dipilih pengguna | FR-AUTH-01/03, NFR-SEC-08 |
| GW9-06 | Partner memakai `X-API-Key`. Gateway menyaring header dan membatasi trafik; Catalog memeriksa hash, expiry/revocation, scope `write:stock`, dan toko pemilik. Gateway tidak membaca registry partner atau database Catalog | FR-PTR-01/02, NFR-SEC-04 |
| GW9-07 | Gateway membatasi trafik anonim berdasarkan IP tepercaya dan trafik beridentitas/key berdasarkan bucket terkait. Counter harus konsisten antareksekusi gateway. Kuota habis menghasilkan `429` dan `Retry-After`; kegagalan limiter tidak membuka akses tanpa kuota | NFR-PERF-01 |
| GW9-08 | Gateway membatasi ukuran byte request, metode dan header, tanpa mengubah JSON bisnis. Service memvalidasi schema/aturan bisnis. Header identitas/proxy buatan klien tidak menjadi sumber role, userId atau shopId | NFR-SEC-03/07, NFR-API-02 |
| GW9-09 | Panggilan upstream memiliki timeout dan error tersanitasi: `502` untuk koneksi/hasil upstream tidak dapat dipakai, `503` untuk dependensi/kebijakan gateway tidak tersedia, `504` untuk timeout. Mutation tidak diulang otomatis; retry tahap berikutnya hanya untuk operasi aman atau idempoten | NFR-REL-01/02/03, NFR-API-02 |
| GW9-10 | Gateway membuat atau memvalidasi UUID correlation ID, meneruskannya ke service, dan mencatat route template, method, status serta durasi. Log tidak memuat token, API key, cookie, query string OAuth, body atau detail koneksi database | NFR-OBS-02, NFR-SEC-08 |
| GW9-11 | Health gateway dibedakan dari health Auth/Catalog. Liveness tidak dinyatakan sebagai keberhasilan koneksi Neon, login Google, atau kesiapan seluruh sistem | NFR-OBS-01 |
| GW9-12 | Cache gateway dibatasi pada metadata publik yang aman, misalnya JWKS dengan TTL/rotasi terkontrol. Respons privat, mutation dan pembayaran tidak masuk cache bersama. Catalog dapat melakukan DataLoader/cache per request | NFR-SEC-02/03, NFR-PERF-02 |
| GW9-13 | CORS memakai daftar origin yang diizinkan serta method/header yang sesuai route. CORS tidak menggantikan autentikasi/otorisasi dan tidak membuat katalog publik menjadi privat bagi alat non-browser | FR-CAT-04, NFR-SEC-03 |
| GW9-14 | Arsitektur mendokumentasikan SPOF, bottleneck, kuota platform dan kegagalan konfigurasi; mitigasi mencakup gateway tipis/stateless, counter bersama, pemantauan, smoke test dan rollback. Redundansi/failover yang belum diuji ditulis sebagai rancangan | C-02, C-08, NFR-REL-01, NFR-OBS-03 |

## 3. Parameter Teknis Usulan

Angka berikut dipisahkan dari kewajiban tugas agar bisa direview tanpa mengubah arti kebutuhan.

| Parameter | Usulan awal | Batas/pertimbangan |
|---|---|---|
| JWT | RS256; maksimal 15 menit | Baseline keamanan sesi 08; issuer/audience harus konsisten pada Auth, gateway dan Catalog |
| Kuota | 20 request / 10 detik per bucket | Kandidat fixed window; IP satu NAT berbagi kuota dan lonjakan di batas window masih mungkin. Login/partner/webhook perlu kebijakan yang dievaluasi terpisah |
| Counter | Durable Object berbasis SQLite | Kandidat koordinasi kuota; tidak dipakai sebagai database bisnis. Pemakaian/biaya perlu diukur sebelum deployment |
| Request | Maksimal 64 KiB byte aktual | Periksa juga stream tanpa `Content-Length`; aturan service dapat lebih ketat. Kompresi/upload besar di luar lingkup awal |
| Respons proxy | Maksimal 1 MiB, dibuffer | Kandidat batas memory dan deadline; bukan proxy streaming untuk file besar |
| Timeout upstream | 5 detik | Mencakup pembacaan respons pada kandidat proxy buffered; bukan izin retry mutation |
| Cache JWKS | 60 detik | Key dengan `kid` baru mungkin baru terlihat setelah TTL; rotasi perlu overlap key lama setidaknya sampai JWT lama kedaluwarsa |
| Origin lokal | Frontend port 5173; Apollo Sandbox | Daftar origin produksi ditetapkan saat integrasi, bukan wildcard credential |
| Callback lokal gateway | `http://127.0.0.1:3000/auth/callback` | Memerlukan pendaftaran URI persis di Google; callback online ditetapkan saat rencana deployment tersedia |

## 4. Kriteria Penerimaan untuk Integrasi Berikutnya

Ini spesifikasi skenario penerimaan, bukan daftar hasil tes yang otomatis dianggap lulus.

| Skenario | Kebutuhan | Hasil yang diharapkan |
|---|---|---|
| Query/introspection anonim; ulangi dengan token palsu | GW9-03/04 | Anonim dapat membaca; token palsu `401`, tidak diteruskan sebagai anonim |
| Seller mengubah produk sendiri, buyer/lintas toko mencoba perubahan | GW9-04/08 | Seller dengan scope/owner valid berhasil; percobaan lain ditolak Catalog dan data tetap |
| Partner memakai key kosong, salah, expired/revoked atau milik toko lain | GW9-06 | Key salah tidak memberi akses; toko lain tidak dapat diubah. Penentuan validitas tetap pada Catalog |
| OAuth dimulai dan callback kembali melalui gateway | GW9-05 | Cookie/redirect tetap bekerja; state/nonce/verifier salah ditolak Auth. Login asli diuji terpisah dari token demo |
| Trafik bersamaan, berganti key, lalu counter/window pulih | GW9-07 | Kuota tidak terlewati akibat beberapa eksekusi; `429` menyertakan waktu tunggu; key baru tidak membebaskan bucket IP |
| Path internal/tidak dikenal, method salah, header role palsu, body melampaui batas | GW9-02/08 | `404`/`405`/`413` sesuai kasus; role palsu tidak menjadi identitas dan byte body yang valid tetap utuh |
| Upstream gagal/lambat; limiter atau JWKS tidak tersedia | GW9-09 | Error terkendali dan correlation ID tanpa secret; mutation tidak diduplikasi dan validasi tidak dilewati |
| Periksa log, CORS, cache dan health | GW9-10/11/12/13 | Tidak ada secret/identitas silang akibat cache, origin tidak diperluas upstream, health tidak mengklaim integrasi lain sehat |
| Uji semua ingress service internal dari internet pada target deployment | GW9-01 | URL langsung tidak bisa melewati gateway; keberhasilan uji lokal tidak menggantikan pemeriksaan produksi ini |

## 5. Checklist Review Sesi 09

- [ ] Diagram menempatkan gateway di depan Auth, Catalog, Order dan Payment; baseline dan tahap lanjut diberi keterangan.
- [ ] Enam tanggung jawab diskusi kelas (token, otorisasi data, rate limit, input, logging, caching) memiliki penempatan dan alasan.
- [ ] Satu paragraf SPOF/mitigasi sesuai Cloudflare, termasuk keterbatasan yang belum diuji.
- [ ] Kontrak method/path, akses publik/protected dan callback telah direview.
- [ ] Parameter kuota/timeout/cache serta pilihan counter disepakati untuk tahap integrasi.
- [ ] Owner/reviewer empat paket ditetapkan kelompok lewat [rencana kolaborasi](../project/collaboration-plan.md).
- [ ] Naskah pengumpulan diperiksa saat ekspor agar benar-benar 1-2 halaman sebelum sesi 10.

Kesepakatan ditulis setelah review anggota; tidak disimpulkan dari keberadaan kode atau tes pengembang. Laporan hasil pengujian berada pada catatan implementasi, terpisah dari kebutuhan ini.
