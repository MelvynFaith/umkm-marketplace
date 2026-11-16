# Pemeriksaan Sebelum Repository Publik

**Kebutuhan terkait:** NFR-SEC-11, C-10, NFR-SEC-08

Repository tetap private sampai sistem selesai. Sebelum visibilitas diubah menjadi public, jalankan pemeriksaan berikut. Seluruh riwayat Git ikut menjadi publik, bukan hanya isi branch `main` terbaru. Satu anggota menjalankan pemeriksaan, anggota lain mereview hasilnya di issue.

## 1. Pemindaian Secret

- [x] Jalankan gitleaks pada seluruh riwayat dan semua branch: `gitleaks git --log-opts="--all" --redact -v .`. Hasil harus nol temuan.
- [x] Pastikan job **Secret scan (gitleaks)** di CI lulus pada commit terakhir `main`.
- [x] Cari pola yang mungkin lolos dari aturan gitleaks: `git log --all -p | grep -inE "neon.tech|postgres(ql)?://|client_secret|server_key|SB-Mid-server|private_key|\"d\":"`. Periksa setiap hasil secara manual.
- [x] Pastikan file berikut tidak pernah di-commit: `.env`, `.dev.vars`, `.local/`, `*.pem`, `*.key`, environment Postman yang berisi token. Perintah: `git log --all --diff-filter=A --name-only | grep -E "\.env$|\.dev\.vars$|^\.local/|\.pem$|\.key$"`.

## 2. Jika Secret Ditemukan

Menghapus file pada commit baru tidak cukup karena secret tetap ada di riwayat.

1. **Rotasi secret terlebih dahulu** di layanan asalnya (Neon, Google OAuth, Midtrans, Cloudflare, key JWT). Secret yang pernah masuk Git dianggap bocor.
2. Hapus dari riwayat dengan `git filter-repo`, lalu force push setelah seluruh anggota sepakat. Semua anggota meng-clone ulang.
3. Jalankan ulang langkah 1.

## 3. Data Pribadi dan Informasi Internal

- [ ] Email pribadi pada metadata commit akan terlihat publik. Periksa dengan `git log --all --format="%an <%ae>" | sort -u`. Anggota yang tidak ingin email pribadinya terlihat mengatur email `noreply` GitHub untuk commit berikutnya; commit lama hanya dapat diubah dengan penulisan ulang riwayat.
- [x] Tidak ada data pengguna asli, token, atau hasil verifikasi berisi identitas pada dokumen, laporan PDF, screenshot, dan koleksi Postman.
- [x] Metadata PDF dan gambar tidak memuat informasi pribadi yang tidak diperlukan.
- [x] URL deployment yang tercantum adalah URL yang memang dimaksudkan publik.

## 4. Pengaturan Setelah Publik

- [ ] Aktifkan branch protection atau ruleset pada `main`: wajib PR, minimal satu review, dan CI lulus.
- [ ] Aktifkan GitHub secret scanning dan push protection.
- [ ] Pastikan Actions tidak menjalankan workflow dengan secret untuk pull request dari fork.

## Catatan Pemeriksaan

| Tanggal | Pemeriksa | Reviewer | Hasil | Issue |
|---|---|---|---|---|
| 2026-11-16 | Efraim Melvyn Rafelino Lahai | Menunggu review PR | Lihat rincian di bawah; repository belum siap publik karena keputusan email commit dan pengaturan bagian 4 masih terbuka | PR pemeriksaan ini |

### Rincian pemeriksaan 2026-11-16

Pemeriksaan dilakukan pada `main` `b5e978b` dan seluruh branch remote (123 commit). Nilai yang ditemukan tidak disalin ke dokumen ini.

- **gitleaks 8.30.1** (rilis resmi, checksum diverifikasi) menemukan dua kecocokan `generic-api-key` pada `services/payment/openapi.yaml`. Keduanya contoh `signature_key` sintetis berupa `0123456789abcdef` berulang, bukan secret. Fingerprint-nya dicatat di `.gitleaksignore` dengan alasan. Setelah itu pemindaian riwayat (`gitleaks git --log-opts="--all"`) dan isi kerja (`gitleaks dir`) tidak menemukan kebocoran.
- **Pencarian pola:** semua connection string berupa placeholder (`USER`, `HOST`, `ep-example`, `*.invalid`). Key berformat Midtrans dan Xendit hanya berupa placeholder atau fixture tes. Kecocokan lain adalah nama variabel atau kode validasi.
- **File sensitif:** `.env`, `.dev.vars`, `.local/`, `*.pem` dan `*.key` tidak pernah di-commit. Tujuh environment Postman pernah di-commit; setiap revisinya diperiksa dan tidak ada token, secret atau password yang terisi.
- **Data pribadi:** alamat email di file yang dilacak berupa domain contoh, fixture tes, atau akun demo sistem Kelompok C. Screenshot `laporan/images/admin-reactivate-success.png` tidak menampilkan identitas pengguna.
- **Metadata:** PDF laporan memakai author "Kelompok D". PDF rancangan keamanan dan docx paket penguji tidak memuat nama pribadi.
- **Masih terbuka:** dari tujuh alamat email author di riwayat, empat bukan alamat `noreply` GitHub. Anggota terkait perlu memutuskan apakah alamat itu boleh terlihat publik, karena mengubahnya memerlukan penulisan ulang riwayat. Pengaturan bagian 4 baru dapat diaktifkan setelah repository publik; GitHub Free tidak menyediakan branch protection untuk repository private.
