# Batas MVP dan Kriteria Penerimaan

**Status:** Draft untuk review kelompok, 2026-10-25. Dokumen ini memperjelas [SRS](srs.md), bukan bukti fitur sudah dibuat atau keputusan sudah disetujui. ID di tabel mengacu ke kebutuhan yang sudah ada; ID tidak dihapus atau dipakai ulang.

Rincian gateway dan kriteria penerimaan sesi 09 dipisahkan dalam [kebutuhan gateway sesi 09](sesi-09-gateway.md). Pengumpulan sesi 09 berupa rancangan; skenario uji di sana menjadi acuan integrasi, bukan kewajiban seluruh kode gateway harus selesai sebelum sesi 10.

## 1. Batas Implementasi Awal

Kewajiban tetap: Catalog GraphQL, Order dan Payment terpisah lewat event, gateway, keamanan lanjutan, Neon, serta dokumentasi dan deployment stabil sesi 12.

Usulan pembatasan agar empat anggota dapat menyelesaikan satu alur utuh terlebih dahulu:

- Satu seller memiliki satu toko; satu order hanya boleh berisi produk dari satu toko (`FR-ORD-08`). Checkout lintas toko ditunda.
- Dua kategori awal: makanan dengan `expiryDate`, pakaian dengan `size`. Ini usulan jawaban Q-06, belum daftar kategori final.
- Harga dan total memakai IDR integer rupiah; total dihitung dari snapshot harga Catalog. Klien hanya mengirim produk dan kuantitas.
- Login memakai satu provider yang disepakati Q-04. Role admin/seller dan akun uji boleh diprovisi operator; role tidak dipilih lewat request login.
- Midtrans hanya Sandbox; satu transaksi pembayaran per order pada tahap awal. Retry pembuatan harus merujuk identitas transaksi yang sama.
- Keranjang persisten (`FR-ORD-01`, Should), notifikasi (`FR-NOT-01`, Could), HATEOAS (`FR-ORD-07`, Could), serta demo mTLS (`NFR-SEC-09`, Could) dikerjakan setelah alur utama stabil. Prioritas di SRS tidak diubah.
- Logistik, refund otomatis, dan aplikasi mobile native di luar lingkup. Frontend web masuk lingkup (FR-UI-01 sampai 06) sebagai klien API yang sama; frontend tidak mengubah kontrak API.

## 2. Kriteria Selesai yang Dapat Diuji

Kriteria berikut adalah acuan penulisan test case, bukan hasil pengujian yang sudah dijalankan. Kelompok E menguji sistem D; unit/integration test milik pengembang tetap dikerjakan D.

| ID terkait | Skenario penerimaan | Bukti yang disiapkan |
|---|---|---|
| FR-AUTH-01 sampai 05, NFR-SEC-02 | Callback valid menghasilkan JWT dengan role dari server dan TTL 15 menit; state atau verifier salah ditolak, serta nonce salah ditolak jika memakai OIDC. Token palsu, expired, issuer/audience salah ditolak pada route terproteksi. Client Credentials tidak dapat meminta scope di luar izinnya | Test callback/provider uji, contoh JWKS tanpa private key, request token valid/invalid |
| FR-CAT-01/02, NFR-SEC-03 | Seller membuat tepat satu toko, dapat mengubah nama toko miliknya dan mengelola produk tokonya; buyer dan seller B ditolak. Seller tidak dapat mengubah nama toko milik orang lain. Setelah request ditolak, data toko/produk tidak berubah | Test ownership positif/negatif, penolakan toko kedua, dan query pembanding |
| FR-CAT-03 sampai 05, AR-01 | Tanpa login dapat query produk dan detail toko, filter, paginasi. Dua tipe kategori memiliki field khusus yang dapat diminta melalui fragment. SDL dan introspection tersedia sesuai ADR-0003; mutation tetap memerlukan token, scope, dan owner | SDL, contoh query/mutation, test publik dan otorisasi |
| FR-CAT-06, FR-ORD-02/03, NFR-REL-04 | Dua buyer checkout bersamaan untuk satu stok terakhir: tepat satu reservasi sukses; stok tidak negatif. Harga request yang dimanipulasi tidak mengubah snapshot harga di order | Test concurrency, rekaman order dan reservasi |
| FR-ORD-02/08, NFR-REL-03 | Buyer mengulang `POST /orders` dengan key dan body sama mendapat order yang sama. Key sama dengan body berbeda mendapat `409`; tidak ada reservasi atau event bisnis tambahan. Produk lintas toko ditolak | Test replay/konflik key, jumlah order/reservasi |
| FR-ORD-05, FR-PAY-02, NFR-SEC-03 | Buyer hanya melihat order dan pembayaran miliknya; seller hanya melihat order tokonya. Setelah order `201`, payment URL mungkin belum ada; retry baca Payment kemudian mendapat URL tanpa panggilan sinkron Order-Payment | Test dua buyer, polling payment dan pemeriksaan jalur komunikasi |
| FR-PAY-01/04, AR-02, NFR-REL-05 | Payment dimatikan saat checkout: order dan outbox tetap tersimpan. Setelah Payment pulih, event menghasilkan tepat satu transaksi bisnis. Redelivery tidak menggandakan transaksi | Test gangguan consumer, outbox/inbox, deduplikasi |
| FR-PAY-03, NFR-SEC-05 | Webhook palsu tidak mengubah status. Webhook valid dikonfirmasi ke provider sebelum menerbitkan event; webhook duplikat tidak menggandakan efek | Payload sandbox/simulasi, hasil validasi dan state sebelum/sesudah |
| FR-ORD-04/06, NFR-REL-03/04 | Cancel/expire melepas reservasi tepat sekali. Event terlambat tidak menurunkan `PAID`. Pembayaran setelah order terminal masuk rekonsiliasi; tidak menghidupkan ulang order atau mengurangi stok tanpa reservasi valid | Test event duplikat, terbalik urutan, dan late payment sesuai ADR-0006 |
| FR-AUTH-06 sampai 09, FR-CAT-01 | Login pertama membuat `buyer`. Pengajuan seller kedua saat masih `PENDING` ditolak `409`. Buyer yang memanggil endpoint admin ditolak `403`. Setelah admin menyetujui, token berikutnya berisi `seller` dan `createShop` berhasil satu kali; `createShop` kedua ditolak. Pengguna yang ditangguhkan tidak mendapat token baru | Test alur pengajuan, penolakan role, dan constraint satu toko |
| FR-ORD-04/09/10 | Seller pemilik menandai `PAID` menjadi `SHIPPED`; seller lain dan buyer ditolak. Buyer pemilik menandai `SHIPPED` menjadi `COMPLETED`; seller ditolak. Order `SHIPPED` lebih dari 3 hari selesai otomatis. Konfirmasi bersamaan dengan cron menghasilkan satu transisi | Test transisi status, otorisasi per peran, dan cron |
| FR-PTR-01/02/03, NFR-SEC-04 | Key salah, expired atau dicabut ditolak; key toko A tidak mengubah toko B. Partner hanya mengubah `onHand`; nilai di bawah `reserved` ditolak dan tidak mengubah harga/owner | Test key, expiry/revoke, ownership, stock invariant |
| NFR-PERF-01, NFR-SEC-07, NFR-API-02 | Rate limit terlampaui memberi `429`. Query terlalu dalam/mahal ditolak sebelum resolver mengakses data berlebihan. URL tidak dikenal mendapat `404` JSON. Body, pagination dan timeout dibatasi | Konfigurasi batas final dan test batas/negatif |
| NFR-REL-01/02/05, NFR-OBS-01/02 | Gangguan tujuan menghasilkan error terkendali dan correlation ID tanpa secret. Event ditangani dengan retry/backoff, gagal permanen dapat ditinjau dari antrean gagal | Health check, log tersanitasi dan test timeout/retry |
| C-09, NFR-DOC-01 sampai 05, NFR-TEST-02/03 | Pada sesi 12 penguji E dapat memakai URL gateway, OpenAPI, SDL, contoh query/mutation dan akun/data uji tanpa penjelasan lisan tambahan; deployment stabil sepanjang pengujian | Checklist code freeze dan uji jalan dari README |

## 3. Nilai Awal untuk Direview

Nilai ini proposal konfigurasi lokal untuk menyamakan ekspektasi, bukan batas wajib dosen atau hasil benchmark.

| Parameter | Usulan | Catatan |
|---|---|---|
| Access token | 15 menit | Mengikuti rancangan keamanan awal |
| Rate limit umum gateway | 20 request / 10 detik / IP | Nilai awal lab; login/partner dapat memakai bucket tersendiri. Webhook memakai kebijakan khusus agar retry provider tetap diproses |
| Halaman katalog | Default 20, maksimum 50 item | Argumen di luar batas ditolak; format disepakati di SDL |
| GraphQL depth | Maksimum 8 | Introspection tetap tersedia; operasi introspection punya budget aman khusus yang diuji dengan Apollo Sandbox |
| GraphQL biaya | Maksimum 1.000 unit | Sebelum implementasi tentukan rumus: field skalar 1, relasi mengikuti biaya anak, list dikali batas item, alias/fragment ikut dihitung |
| Body HTTP | Maksimum 64 KiB | Evaluasi terpisah untuk webhook sesuai payload Sandbox |
| Timeout internal | 5 detik | Retry hanya jika aman/idempoten; bukan mengulang transaksi dengan ID baru |
| Reservasi stok | TTL awal 15 menit | `expiresAt` absolut dari server diteruskan ke payment; kebijakan expiry provider harus diselaraskan |
| API key partner | 90 hari | Scope `write:stock`, satu toko, hash, dapat dicabut |

## 4. Profil Uji Performa Usulan

Memperjelas `NFR-PERF-03`: data seed 100 produk pada dua kategori, query halaman 20 produk dengan field `id`, `name`, `price`, `available` dan toko; 10 virtual user selama 60 detik pada staging yang sudah dipanaskan. Target usulan p95 < 500 ms untuk request query sukses. Catat jumlah `429`, error lain, throughput dan latensi; jangan membuang request gagal dari laporan. Jika rate limit menghalangi profil beban, gunakan konfigurasi staging terkontrol yang dicatat; uji rate limit dilakukan terpisah. Cold start diukur terpisah. Angka ini harus direview sesuai kapasitas hosting dan belum dinyatakan tercapai.

## 5. Aturan Perubahan

Setiap PR fitur mencantumkan ID SRS dan baris kriteria yang dipenuhi. Jika scope atau kriteria berubah, ubah SRS/kontrak terkait dalam PR yang sama, catat riwayatnya, dan minta review owner konsumen API. Usulan baru menjadi acuan tetap setelah disepakati lewat proses kontribusi; dokumen ini tidak menyatakan sudah ada persetujuan seluruh anggota.
