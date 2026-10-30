# Draf Laporan Gabungan Marketplace UMKM Lokal

Folder ini menyimpan laporan gabungan untuk sistem Kelompok D. Kelompok D menulis bagian pengembangan, Kelompok E mengisi pengujian independen, dan pembahasan akhir ditulis bersama. Pengujian Kelompok D terhadap sistem klinik C tetap didokumentasikan terpisah.

- [main.tex](main.tex): sumber LaTeX lengkap, termasuk diagram TikZ dan daftar pustaka.
- [images/logo-ukwms.png](images/logo-ukwms.png): logo kampus untuk cover; sertakan folder `images` saat memindahkan sumber.
- [laporan-gabungan-draf.pdf](laporan-gabungan-draf.pdf): hasil kompilasi sumber yang sama.

Status draf: 30 Oktober 2026, berdasarkan implementasi sampai sesi 09. Gateway publik sudah mengintegrasikan Auth/Catalog melalui service bindings; ingress publik/preview backend ditutup. Bukti pada commit `cf81f14`: 60 tes backend/kontrak (termasuk 20 gateway dan 7 kontrak Order), 11 tes browser frontend, 8 pemeriksaan runtime gateway lokal, serta Postman online publik/layanan 8 request dan 15 assertion lulus. Hasil 17 request/33 assertion lokal sesi 08 tetap bukti historis, bukan hasil lengkap online sesi 09.

Pengguna mengonfirmasi secara manual login Google online, edit harga/stok dan akses produk masing-masing dua akun seller berhasil. Konfirmasi manual dibedakan dari tes otomatis penolakan lintas toko. Frontend, Swagger dan Apollo dibahas sebagai klien gateway. Order/Payment, reservasi, queue, benchmark dan pengujian independen Kelompok E belum tersedia. Usulan pembagian owner mengikuti dokumen kelompok dan tidak dinyatakan sudah disetujui seluruh anggota.

## Pembagian Isi

| Bagian | Kontributor | Status |
|---|---|---|
| Abstrak, pendahuluan, tinjauan pustaka | D dan E | Draf awal oleh D; perlu peninjauan bersama |
| 4. Metode pengembangan | D | Gateway sesi 09, diagram, tabel tanggung jawab dan risiko SPOF |
| 5. Metode pengujian | E | Struktur pengisian; belum ada test plan independen |
| 6.1 Hasil implementasi | D | Memuat bukti pengembang dan keterbatasannya |
| 6.2 Deployment backend | D | Gateway, penutupan ingress backend dan bukti otomatis/manual sesi 09 |
| 6.3 Hasil pengujian | E | Belum ada hasil independen |
| 6.4 Pembahasan bersama dan kesimpulan | D dan E | Menunggu temuan dan retest independen |

## Kompilasi

Sumber memakai paket LaTeX umum dan dapat dikompilasi dengan XeLaTeX atau Tectonic. Cover mengikuti susunan contoh: judul, logo kampus, empat anggota Kelompok D, serta identitas universitas dan tahun 2026. Logo dibaca dari `images/logo-ukwms.png`; diagram isi menggunakan TikZ. Tidak membutuhkan font sistem khusus, credential, file `.dev.vars`, atau koneksi database untuk membangun PDF.

Jika Tectonic sudah terpasang, dari folder ini jalankan:

```powershell
tectonic --keep-logs main.tex
```

Compiler menghasilkan `main.pdf`; salin hasilnya menjadi `laporan-gabungan-draf.pdf` setelah memeriksa isinya. Pada workspace lokal saat penyusunan, compiler portable dan hasil build sementara berada di `.local/` pada root repository dan diabaikan Git. Binary compiler tidak disertakan dalam laporan.

Gunakan [kerangka laporan](../docs/report/outline.md), [status implementasi sesi 09](../docs/project/sesi-09-implementation.md), dan kontrak API sebagai acuan pembaruan. Tambahkan hasil pengujian independen ketika tersedia, dengan versi sistem dan bukti yang dapat ditelusuri. Jangan memasukkan token, API key, private key, atau URL/password database ke sumber maupun PDF.

PDF tugas sesi 08 pada folder `laporankelompokdweek8` di luar repository tetap dipertahankan; dokumen gabungan ini adalah artefak baru.
