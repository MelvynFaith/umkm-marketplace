# Kelengkapan Frontend ZENTA

Tanggal implementasi: 13 November 2026. Lingkup mengikuti FR-UI-01 sampai FR-UI-06 dan FR-ORD-01. Status kesepakatan kebutuhan di SRS tetap mengikuti dokumen kebutuhan.

## Alur yang tersedia

- Pengunjung: katalog dengan pencarian, filter kategori, urutan harga, pagination sepuluh produk, detail produk dan toko.
- Akun: login Google, profil, pendaftaran seller dan permintaan pemulihan akun. Token autentikasi tetap hanya di memory.
- Buyer: beli langsung, keranjang, checkout, daftar/detail pesanan, buka halaman pembayaran, batalkan pesanan dan konfirmasi barang diterima.
- Seller: buat/perbarui toko, tambah/ubah/hapus produk, stok, daftar pesanan masuk dan tandai dikirim.
- Admin: tinjau pengajuan seller, pencarian dan administrasi pengguna, tinjau pemulihan akun dan kelola API key partner.
- Dokumentasi: Swagger UI dan Apollo Sandbox menggunakan kontrak API repository.

## Keranjang dan checkout

Keranjang disimpan pada browser yang sama, terpisah menurut akun buyer. Keranjang tidak tersinkron antarperangkat. Pengguna dapat mengubah jumlah dan menghapus produk. Produk dikelompokkan berdasarkan toko karena kontrak Order membatasi satu toko dan maksimal 20 jenis produk per pesanan.

Harga dan stok dibaca ulang dari Catalog ketika halaman keranjang dibuka atau tombol **Muat ulang harga dan stok** ditekan. Produk yang dihapus ditandai tidak tersedia. Order tetap memvalidasi stok dan menentukan harga akhir; frontend hanya mengirim ID produk dan jumlah.

Idempotency key disimpan bersama percobaan checkout. Bila respons hilang setelah server membuat order, pengulangan dengan isi yang sama memakai key yang sama. Setelah berhasil, hanya isi keranjang yang dibeli yang dihapus; produk dari toko lain tetap ada. Saat browser menolak penyimpanan lokal, halaman memberi peringatan bahwa keranjang hanya bertahan selama halaman terbuka.

## Pembayaran dan batas verifikasi

Halaman pesanan membuka URL HTTPS dari host Snap Midtrans yang diizinkan. Tautan cadangan tersedia bila tab baru diblokir. Status pembayaran yang belum siap atau layanan yang belum dikonfigurasi dijelaskan di halaman. Pesanan menunggu pembayaran dimuat ulang setiap 15 detik ketika halaman terlihat, saat kembali fokus, atau melalui tombol muat ulang.

Pengujian browser menggunakan simulasi hasil OAuth dan provider pembayaran, aplikasi Order asli dengan PGlite, serta Catalog memory/fake sesuai kontrak. Ini membuktikan alur frontend dan kontrak permintaan, bukan transaksi Midtrans online. Verifikasi pembayaran online memerlukan Server Key Sandbox asli, Worker Payment dan binding Gateway yang berfungsi.

## Pemeriksaan yang dapat diulang

```powershell
npm run build:frontend
npm run test:frontend
```

Gunakan Node.js sesuai `engines` di `package.json`. Pengujian mencakup hak akses per peran, pengelolaan toko/admin, pagination, tata letak desktop/mobile, keranjang antar akun, pengulangan checkout setelah respons hilang, validasi stok, tautan pembayaran cadangan dan konfirmasi pesanan selesai. Screenshot lokal di `.local` merupakan bukti simulasi browser, bukan bukti pembayaran online.
