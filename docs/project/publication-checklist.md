# Pemeriksaan Sebelum Repository Publik

**Kebutuhan terkait:** NFR-SEC-11, C-10, NFR-SEC-08

Repository tetap private sampai sistem selesai. Sebelum visibilitas diubah menjadi public, jalankan pemeriksaan berikut. Seluruh riwayat Git ikut menjadi publik, bukan hanya isi branch `main` terbaru. Satu anggota menjalankan pemeriksaan, anggota lain mereview hasilnya di issue.

## 1. Pemindaian Secret

- [ ] Jalankan gitleaks pada seluruh riwayat dan semua branch: `gitleaks git --log-opts="--all" --redact -v .`. Hasil harus nol temuan.
- [ ] Pastikan job **Secret scan (gitleaks)** di CI lulus pada commit terakhir `main`.
- [ ] Cari pola yang mungkin lolos dari aturan gitleaks: `git log --all -p | grep -inE "neon.tech|postgres(ql)?://|client_secret|server_key|SB-Mid-server|private_key|\"d\":"`. Periksa setiap hasil secara manual.
- [ ] Pastikan file berikut tidak pernah di-commit: `.env`, `.dev.vars`, `.local/`, `*.pem`, `*.key`, environment Postman yang berisi token. Perintah: `git log --all --diff-filter=A --name-only | grep -E "\.env$|\.dev\.vars$|^\.local/|\.pem$|\.key$"`.

## 2. Jika Secret Ditemukan

Menghapus file pada commit baru tidak cukup karena secret tetap ada di riwayat.

1. **Rotasi secret terlebih dahulu** di layanan asalnya (Neon, Google OAuth, Midtrans, Cloudflare, key JWT). Secret yang pernah masuk Git dianggap bocor.
2. Hapus dari riwayat dengan `git filter-repo`, lalu force push setelah seluruh anggota sepakat. Semua anggota meng-clone ulang.
3. Jalankan ulang langkah 1.

## 3. Data Pribadi dan Informasi Internal

- [ ] Email pribadi pada metadata commit akan terlihat publik. Periksa dengan `git log --all --format="%an <%ae>" | sort -u`. Anggota yang tidak ingin email pribadinya terlihat mengatur email `noreply` GitHub untuk commit berikutnya; commit lama hanya dapat diubah dengan penulisan ulang riwayat.
- [ ] Tidak ada data pengguna asli, token, atau hasil verifikasi berisi identitas pada dokumen, laporan PDF, screenshot, dan koleksi Postman.
- [ ] Metadata PDF dan gambar tidak memuat informasi pribadi yang tidak diperlukan.
- [ ] URL deployment yang tercantum adalah URL yang memang dimaksudkan publik.

## 4. Pengaturan Setelah Publik

- [ ] Aktifkan branch protection atau ruleset pada `main`: wajib PR, minimal satu review, dan CI lulus.
- [ ] Aktifkan GitHub secret scanning dan push protection.
- [ ] Pastikan Actions tidak menjalankan workflow dengan secret untuk pull request dari fork.

## Catatan Pemeriksaan

| Tanggal | Pemeriksa | Reviewer | Hasil | Issue |
|---|---|---|---|---|
| | | | | |
