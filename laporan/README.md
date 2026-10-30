# Draf Laporan Gabungan Marketplace UMKM Lokal

Folder ini menyimpan laporan gabungan untuk sistem Kelompok D. Kelompok D menulis bagian pengembangan, Kelompok E mengisi pengujian independen, dan pembahasan akhir ditulis bersama. Pengujian Kelompok D terhadap sistem klinik C tetap didokumentasikan terpisah.

- [main.tex](main.tex): sumber LaTeX lengkap, termasuk diagram TikZ dan daftar pustaka.
- [images/logo-ukwms.png](images/logo-ukwms.png): logo kampus untuk cover; sertakan folder `images` saat memindahkan sumber.
- [laporan-gabungan-draf.pdf](laporan-gabungan-draf.pdf): hasil kompilasi sumber yang sama.

Status draf: 26 Oktober 2026, berdasarkan implementasi dan verifikasi sampai sesi 08. Bukti pengembang mencakup 28 unit test serta 17 request dan 33 assertion Postman. Pengujian developer tersebut dipisahkan dari pengujian independen Kelompok E, yang belum tersedia. Auth dan Catalog telah di-deploy pada Cloudflare Workers dengan 17 pemeriksaan online yang lulus. Frontend disebut sebagai antarmuka pendukung, tanpa pembahasan desain rinci. Gateway, Order/Payment, queue dan integrasi lengkap masih tahap berikutnya. Login Google asli online belum dinyatakan terverifikasi; bukti login asli yang sudah dicatat berasal dari lingkungan lokal. Nama PIC/reviewer belum ditetapkan.

## Pembagian Isi

| Bagian | Kontributor | Status |
|---|---|---|
| Abstrak, pendahuluan, tinjauan pustaka | D dan E | Draf awal oleh D; perlu peninjauan bersama |
| 4. Metode pengembangan | D | Diisi sesuai fondasi sesi 08 dan rancangan lanjut |
| 5. Metode pengujian | E | Struktur pengisian; belum ada test plan independen |
| 6.1 Hasil implementasi | D | Memuat bukti pengembang dan keterbatasannya |
| 6.2 Deployment backend | D | URL layanan, konfigurasi dan hasil 17 pemeriksaan online |
| 6.3 Hasil pengujian | E | Belum ada hasil independen |
| 6.4 Pembahasan bersama dan kesimpulan | D dan E | Menunggu temuan dan retest independen |

## Kompilasi

Sumber memakai paket LaTeX umum dan dapat dikompilasi dengan XeLaTeX atau Tectonic. Cover mengikuti susunan contoh: judul, logo kampus, empat anggota Kelompok D, serta identitas universitas dan tahun 2026. Logo dibaca dari `images/logo-ukwms.png`; diagram isi menggunakan TikZ. Tidak membutuhkan font sistem khusus, credential, file `.dev.vars`, atau koneksi database untuk membangun PDF.

Jika Tectonic sudah terpasang, dari folder ini jalankan:

```powershell
tectonic --keep-logs main.tex
```

Compiler menghasilkan `main.pdf`; salin hasilnya menjadi `laporan-gabungan-draf.pdf` setelah memeriksa isinya. Pada workspace lokal saat penyusunan, compiler portable dan hasil build sementara berada di `.local/` pada root repository dan diabaikan Git. Binary compiler tidak disertakan dalam laporan.

Gunakan [kerangka laporan](../docs/report/outline.md), [status implementasi](../docs/project/sesi-08-implementation.md), dan kontrak API sebagai acuan pembaruan. Tambahkan hasil pengujian independen ketika tersedia, dengan versi sistem dan bukti yang dapat ditelusuri. Jangan memasukkan token, API key, private key, atau URL/password database ke sumber maupun PDF.

PDF tugas sesi 08 pada folder `laporankelompokdweek8` di luar repository tetap dipertahankan; dokumen gabungan ini adalah artefak baru.
