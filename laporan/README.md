# Draf Laporan Gabungan Marketplace UMKM Lokal

Folder ini menyimpan laporan gabungan untuk sistem Kelompok D. Kelompok D menulis bagian pengembangan, Kelompok E mengisi pengujian independen, dan pembahasan akhir ditulis bersama. Pengujian Kelompok D terhadap sistem klinik C tetap didokumentasikan terpisah.

- [main.tex](main.tex): sumber LaTeX lengkap, termasuk diagram TikZ dan daftar pustaka.
- [images/logo-ukwms.png](images/logo-ukwms.png): logo kampus untuk cover; sertakan folder `images` saat memindahkan sumber.
- [laporan-gabungan-draf.pdf](laporan-gabungan-draf.pdf): hasil kompilasi sumber yang sama.

Status draf diperbarui 16 November 2026. Gateway publik mengintegrasikan Auth/Catalog melalui service bindings; ingress publik/preview backend ditutup. Fitur aktivasi kembali dipublikasikan pada `ccd2a2c`; revisi tes `d2e63fe` lulus [CI 4/4](https://github.com/MelvynFaith/umkm-marketplace/actions/runs/41174601473), mencakup 104 tes backend/kontrak dan 15 tes browser frontend. Delapan pemeriksaan runtime gateway lokal pada baseline sebelumnya dan hasil 17 request/33 assertion lokal sesi 08 tetap bukti historis. Postman online publik/layanan lulus 8 request dan 15 assertion; tidak diklaim sebagai seluruh pengujian buyer/seller/partner online.

Pembaruan 16 November: Order diuji online pada 14 November melalui Gateway, lulus 22 request dan 51 assertion dengan akun Google asli. Payment dideploy dan diuji online pada 15 November dengan Xendit Test Mode. Smoke test mengamati autentikasi HTTP 200 dan invoice uji Rp10.000 berstatus `PENDING`; tidak ada transaksi sukses, callback sukses, atau commit stok yang tercatat. Sumber laporan juga memuat pembaruan PR #76: Kelompok E menggunakan akun Google mereka sendiri untuk Auth, sedangkan fixture produk uji Order bukan fixture Kelompok E. PDF dikompilasi ulang dengan Tectonic 0.17.0 menjadi 21 halaman, tanpa overfull atau referensi tidak terdefinisi. Provider dan batas expiry Payment dijelaskan di [status integrasi Payment](../docs/project/payment-gateway-integration.md).

Pengguna mengonfirmasi secara manual login Google online, edit harga/stok, akses produk kedua seller, persetujuan seller, penangguhan, aktivasi kembali dan penolakan halaman admin bagi buyer. Konfirmasi manual dibedakan dari tes otomatis dengan database SQL terisolasi. Gambar `images/admin-reactivate-success.png` berasal dari uji browser dengan akun sintetis, bukan akun nyata atau evaluasi independen.

Auth memakai database `umkm_auth` dengan role runtime terbatas; ID kedua seller lama dipertahankan. Lokal dan online masih memakai database yang sama, sehingga status penangguhan tetap berlaku setelah deployment. Aktivasi kembali melalui admin mempertahankan role dan ID; JWT lama tidak dicabut seketika. Frontend, Swagger dan Apollo dibahas sebagai klien gateway. Order, Payment dan queue telah dideploy; pengujian performa dan pengujian independen Kelompok E belum tersedia. Scope reservasi untuk client Order sudah didukung. Usulan pembagian owner mengikuti dokumen kelompok dan tidak dinyatakan sudah disetujui seluruh anggota.

Pembaruan 15 November 2026 menegaskan enam skenario edge Catalog sebagai usulan untuk test plan independen, bukan hasil uji Kelompok E. PR #72 menyiapkan produk `Toko Uji Order` untuk regresi Order, bukan sebagai produk toko seller Kelompok E. Kelompok E mendaftar/login dengan akun Google mereka dan menguji Auth sendiri; panduan Catalog menjelaskan pembuatan toko/produk setelah role seller aktif. Shop/product ID khusus penguji belum tercatat. Payment dan binding online belum siap; Xendit Test Mode dipilih pada 15 November; kode integrasi terbaru dan bukti alur pembayaran belum tersedia di main. Pada bagian Auth, Catalog dan gateway, uraian bukti lain tetap sesuai tanggal masing-masing. PDF dikompilasi ulang pada 16 November dan sudah memuat perubahan sumber ini.

Pembaruan 16 November 2026 mencatat bahwa ADR-0009 sudah diterima kelompok pada 14 November. PDF dikompilasi ulang dengan Tectonic 0.17.0 (21 halaman) dan kini juga memuat perubahan sumber PR #76.

## Pembaruan 14 November 2026

Laporan memuat rilis Swagger gabungan Auth/Order/Payment, 13 contoh sintetis Auth, frontend yang sudah dipublikasikan, introspection Catalog/Apollo dan inventaris empat Queue. Bagian keterbatasan diperbarui agar tidak lagi menyebut direktori pengguna serta UI administrasi API key sebagai fitur yang belum tersedia. Bukti 257 tes backend dan tiga tes browser dokumentasi dicatat terpisah dari hasil CI serta bukti historis.

Keputusan provider diperbarui 15 November: Xendit Test Mode menggantikan rencana Midtrans/BayarLab. Operator melaporkan autentikasi HTTP 200 dan invoice uji Rp10.000 berstatus PENDING, bukan keberhasilan pembayaran/webhook. Kode terbaru dari Benaya belum dipush saat konfirmasi; kode Payment pada main masih memakai Midtrans. Tidak ada klaim migrasi, deployment Xendit atau checkout pembayaran online selesai. Pembuatan akun dan fixture oleh Kelompok E menunggu jadwal pengujiannya. PDF tetap draf sampai bukti integrasi serta kontribusi penguji tersedia.

Pada malam yang sama, Tabel bukti Order ditambah hasil online dengan akun Google asli: koleksi Postman Order (22 request, 51 assertion), rebutan stok terakhir tiga putaran tanpa oversell, dan expiry order oleh Cron dengan stok kembali. Butir keterbatasan Order dan ringkasan diperbarui. Uji ini dijalankan pengembang, bukan pengujian independen. PDF dikompilasi ulang dengan Tectonic 0.17.0 (20 halaman).

## Pembagian Isi

| Bagian | Kontributor | Status |
|---|---|---|
| Abstrak, pendahuluan, tinjauan pustaka | D dan E | Draf awal oleh D; perlu peninjauan bersama |
| 4. Metode pengembangan | D | Gateway sesi 09, diagram, tabel tanggung jawab dan risiko SPOF |
| 5. Metode pengujian | E | Struktur pengisian dan usulan edge case Catalog; perlu dilengkapi/disetujui Kelompok E, belum menjadi test plan independen |
| 6.1 Hasil implementasi | D | Memuat bukti pengembang dan keterbatasannya |
| 6.2 Deployment backend | D | Gateway, penutupan ingress backend dan bukti otomatis/manual sesi 09 |
| 6.3 Order Service | D (Efraim Melvyn) | Alur checkout, siklus status, keandalan, keamanan, deployment 12 November dan bukti pengembang Order |
| 6.4 Pembaruan kesiapan 14 November | D (Bambang) | Dokumentasi, frontend, Queue dan keputusan provider yang masih terbuka |
| 6.5 Hasil pengujian | E | Belum ada hasil independen |
| 6.6 Pembahasan bersama dan kesimpulan | D dan E | Menunggu temuan dan retest independen |

## Kompilasi

Sumber memakai paket LaTeX umum dan dapat dikompilasi dengan XeLaTeX atau Tectonic. Cover mengikuti susunan contoh: judul, logo kampus, empat anggota Kelompok D, serta identitas universitas dan tahun 2026. Logo dibaca dari `images/logo-ukwms.png`; diagram isi menggunakan TikZ. Tidak membutuhkan font sistem khusus, credential, file `.dev.vars`, atau koneksi database untuk membangun PDF.

Jika Tectonic sudah terpasang, dari folder ini jalankan:

```powershell
tectonic --keep-logs main.tex
```

Compiler menghasilkan `main.pdf`; salin hasilnya menjadi `laporan-gabungan-draf.pdf` setelah memeriksa isinya. Pada workspace lokal saat penyusunan, compiler portable dan hasil build sementara berada di `.local/` pada root repository dan diabaikan Git. Binary compiler tidak disertakan dalam laporan.

Gunakan [kerangka laporan](../docs/report/outline.md), [status implementasi sesi 09](../docs/project/sesi-09-implementation.md), dan kontrak API sebagai acuan pembaruan. Tambahkan hasil pengujian independen ketika tersedia, dengan versi sistem dan bukti yang dapat ditelusuri. Jangan memasukkan token, API key, private key, atau URL/password database ke sumber maupun PDF.

PDF tugas sesi 08 pada folder `laporankelompokdweek8` di luar repository tetap dipertahankan; dokumen gabungan ini adalah artefak baru.

Readiness Auth/Gateway online pada 31 Oktober lulus 12 request/14 assertion tanpa perubahan data bisnis. Pada tanggal tersebut binding Order/Payment belum dikonfigurasi; status 503 pada readiness Order adalah hasil yang diharapkan, bukan checkout berhasil. Status pengujian Order/Payment setelah deployment dicatat terpisah di atas. Koleksi JSON: `postman/auth-gateway.postman_collection.json`.
