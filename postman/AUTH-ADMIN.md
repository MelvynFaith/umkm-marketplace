# Postman Auth/Admin

Koleksi ini menguji sistem marketplace Kelompok D, bukan sistem Kelompok C. Cakupan: FR-AUTH-06/07/08/09 dan NFR-SEC-03. Bukti respons aktual ada di [hasil Newman](../docs/project/auth-admin-postman-evidence.md).

## Jalankan otomatis tanpa akun atau secret production

```powershell
npm run postman:auth-admin
```

Runner memakai Newman melalui HTTP loopback, kode Gateway/Auth asli, database PGlite sementara dan JWT fixture dengan key baru setiap proses. Tidak membaca konfigurasi deployment, menghubungi Google, atau menulis Neon. Keputusan rate limiter disimulasikan allow; rate limiting tidak diuji di sini. Database sementara ditutup pada akhir proses.

Runner menjalankan 29 request secara berurutan: profil buyer/admin, akses anonim/token rusak, penolakan seluruh tindakan admin oleh buyer, pengajuan ganda, reject dan pengajuan ulang, approve, suspend, penolakan akses memakai JWT yang masih berlaku, reactivate dan pemeriksaan identitas/role tetap. Respons dan assertion dicatat tanpa header Authorization atau secret pada `.local/postman-auth-admin-last-run.json`. Ringkasan serta respons fixture yang aman dibagikan ditulis ulang ke `docs/project/auth-admin-postman-evidence.md` setiap kali runner dijalankan.

Token buyer lama sengaja digunakan untuk memeriksa perubahan role tersimpan dan status akun pada `/auth/me`. Itu tidak membuktikan JWT lama berubah role: JWT seller baru tetap memerlukan login ulang. Pengujian OAuth/provider simulasi ada di `tests/auth.test.ts`; jalankan `node --import tsx --test tests/auth.test.ts tests/auth-accounts.test.ts`.

## Import dan pengujian online manual

1. Import `postman/auth-admin.postman_collection.json` dan `postman/auth-admin.online.postman_environment.json`.
2. Pilih environment **UMKM Auth Admin - Online Dedicated Test**.
3. Gunakan akun buyer khusus pengujian yang ACTIVE, belum disetujui menjadi seller dan tidak mempunyai pengajuan PENDING. Akun ini akan menjadi seller setelah skenario approval; runner tidak mengembalikannya menjadi buyer.
4. Selesaikan login Google melalui browser biasa di `https://umkm-d-gateway-sesi09.bambangh31-umkm-d.workers.dev/auth/login`. Callback mode langsung mengembalikan JSON `access_token`. Simpan token buyer khusus di `buyer_token`, serta ID akun dari `/auth/me` di `test_user_id`. Ulangi login menggunakan akun admin terpisah dan simpan tokennya di `admin_token`. Token berlaku 15 menit; jangan gunakan token fixture lokal untuk online.
5. Isi `allow_test_account_mutations` dengan `YES_DEDICATED_TEST_ACCOUNT` hanya setelah memastikan target adalah akun uji. Nilai default `NO` memblokir folder lifecycle. Script juga mencocokkan sub/role token dengan target; server tetap bertanggung jawab memverifikasi signature dan izin.
6. Jalankan **00 Dedicated account lifecycle** secara berurutan. Aktifkan penghentian run saat terjadi error/kegagalan jika tersedia. Jangan langsung menjalankan seluruh collection karena folder 90 khusus manual. Untuk pengulangan penuh gunakan buyer uji baru; keadaan akhir run sebelumnya sudah seller.

Semua tindakan suspend/reactivate menargetkan `test_user_id`; ID pengajuan diambil dari respons pengajuan akun itu sendiri. Folder ini benar-benar mengubah data online ketika diizinkan. Setelah kegagalan di antara suspend dan reactivate, admin dapat mengirim request **26 Admin reactivates same seller** dengan target akun uji yang sama. Request pemulihan 26 menerima token buyer awal yang sudah kedaluwarsa sebagai penanda ID, tetapi token admin wajib masih berlaku; bila perlu login ulang admin dan perbarui `admin_token`. Token buyer tidak dikirim pada tindakan admin. Periksa keadaan akun dahulu; jangan mengulang seluruh alur secara buta.

## Bukti login Google asli

Folder **90 Google login - MANUAL ONLY** hanya memeriksa redirect. Nonaktifkan follow redirects pada request tersebut. HTTP 302 bukan bukti callback sukses. Untuk bukti lengkap, catat waktu, HTTP/status, ID pengguna dan role tanpa token:

| Titik pengujian | Hasil yang diharapkan | Status pada pengujian otomatis |
|---|---|---|
| Login Google buyer dan admin | Callback sukses, `/auth/me` sesuai akun/role | NOT RUN |
| Setelah request 20 approval, login ulang akun uji | JWT baru ber-role seller, scope `write:catalog`, ID tetap | NOT RUN |
| Setelah request 23 suspend, login baru akun uji | Login ditolak `ACCOUNT_SUSPENDED` | NOT RUN |
| Setelah request 26 reactivate, login ulang | Login berhasil sebagai seller dengan ID tetap | NOT RUN |

Untuk memeriksa titik login tersebut, jalankan request secara bertahap dan berhenti setelah nomor terkait; jangan langsung menjalankan folder hingga selesai. Pertahankan `buyer_token` awal selama lifecycle agar pemeriksaan penolakan hak buyer tetap konsisten. Token seller baru dapat disimpan secara privat di luar environment ini untuk verifikasi klaim; jangan mengganti `buyer_token` dengan token seller di tengah run.

Jangan mengekspor token, cookie, OAuth code atau credential ke bukti pengujian yang dibagikan. Template environment di repo sengaja tidak berisi token. Hasil terisolasi tidak dinyatakan sebagai hasil mutasi admin online atau uji independen Kelompok E.
