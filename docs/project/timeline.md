# Timeline Proyek

Sumber: [sesi 08](https://webservice.philipus.my.id/kuliah/sesi-08) dan [daftar praktikum](https://webservice.philipus.my.id/praktikum/index.html). Kemajuan dilacak di milestone GitHub.

## Jadwal

| Sesi | Kuliah Web Service | Lab Web Service | Kami sebagai pembangun | Kami sebagai penguji (sistem Kelompok C) |
|---|---|---|---|---|
| 08 | Keamanan lanjutan, kick-off | API Gateway sederhana | Rancangan keamanan; fondasi Auth/Catalog, JWT, scope dan ownership | Teori strategi dan jenis pengujian |
| 09 | API Gateway & reverse proxy | Memecah aplikasi menjadi microservices | Rancangan gateway dan pembagian service; bahan bagian 4.1 laporan | Teori test plan dan test case design |
| 10 | Service discovery, load balancing | Komunikasi via message queue | Service inti dan broker | Menyusun rancangan test plan |
| 11 | Komunikasi asinkron | Dokumentasi API otomatis | Event Order/Payment; OpenAPI | Finalisasi test plan, siapkan tools |
| **12** | **Code freeze** | Automated testing & monitoring | **Dokumentasi lengkap, deploy stabil; serahkan akses ke Kelompok E** | Terima akses sistem Kelompok C |
| 13 | | Deployment microservices | Standby menerima laporan bug | Eksekusi pengujian fungsional, performa, keamanan |
| 14 | | Persiapan & integrasi proyek akhir | Perbaikan bug | Retest dan finalisasi bug report |
| Sebelum UAS | | | Finalisasi laporan, persiapan demo | Finalisasi laporan pengujian |
| UAS | | Demo sistem terintegrasi | Demo + laporan desain individual | Presentasi hasil pengujian |

Kolom lab adalah pemetaan materi. Pengumpulan praktikum mengikuti ketentuan individu dari dosen; tabel ini tidak menetapkan ulang praktikum sebagai tugas kelompok. Milestone integrasi kelompok dirinci di [rencana kolaborasi](collaboration-plan.md).

Fondasi [sesi 08](sesi-08-implementation.md) tersedia. Sesi 09 memiliki [kebutuhan gateway](../requirements/sesi-09-gateway.md), rancangan, kontrak dan [implementasi lokal](sesi-09-implementation.md) beserta pengujian. Requirements tetap draf untuk review kelompok. Pengumpulan sesi 09 tidak berubah menjadi kewajiban menyelesaikan seluruh kode. Baris berikutnya adalah target proyek; persetujuan kelompok dan deployment terpadu tidak disimpulkan dari hasil tes lokal.

## Deliverable

### Sebelum Sesi 09

- [x] Rancangan keamanan awal (1 sampai 2 halaman): tabel komponen, mekanisme, alasan, dan justifikasi protokol non-REST ([dokumen](../security/rancangan-keamanan-awal.md))

### Sebelum Sesi 10

- [ ] Rancangan gateway sesi 09 **1 sampai 2 halaman**: diagram gateway di depan service, tabel tanggung jawab gateway/service/keduanya beserta alasan, serta satu paragraf risiko single point of failure dan mitigasinya ([rancangan](../architecture/gateway-design.md))
- [ ] Review kebutuhan/kebijakan gateway untuk integrasi berikutnya ([rincian sesi 09](../requirements/sesi-09-gateway.md)); ini bahan kerja kelompok, bukan tambahan dokumen pengumpulan wajib dari dosen
- [ ] Owner/reviewer tiap paket kerja serta kebutuhan dan kontrak integrasi awal disepakati lewat PR ([rencana kolaborasi](collaboration-plan.md))

### Code Freeze (Sesi 12)

- [ ] Spesifikasi OpenAPI lengkap untuk semua endpoint REST (NFR-DOC-01): Auth dan Order lengkap; kontrak Payment menunggu Xendit
- [x] Skema GraphQL dengan contoh query dan mutation (NFR-DOC-02)
- [x] README: cara akses sistem, daftar endpoint, cara autentikasi (NFR-DOC-03); endpoint Payment diperbarui setelah kontrak Xendit
- [ ] Daftar environment variable untuk penguji dengan placeholder (NFR-DOC-04): tersedia kecuali variabel Payment Xendit
- [x] URL deployment stabil (C-08, NFR-TEST-03): URL production tetap sejak 12 November dan diperiksa dengan `scripts/check-production.mjs`
- [ ] Akun uji dan data seed untuk setiap role (NFR-TEST-02): toko uji Order tersedia; slot akun Kelompok E belum disepakati

### Sesi 13 sampai 14

- [ ] Triage setiap bug report dalam 1x24 jam
- [ ] Perbaikan dan permintaan retest lewat issue

### UAS

- [ ] Laporan gabungan format jurnal ([kerangka](../report/outline.md))
- [ ] Demo sistem terintegrasi
- [ ] Dokumen desain individual per anggota, satu komponen per anggota ([pembagian komponen](collaboration-plan.md#paket-kerja))

## Rubrik

### Web Service (kami sebagai pembangun)

| Komponen | Bobot |
|---|---|
| Arsitektur & desain sistem | 20% |
| Justifikasi pilihan protokol | 10% |
| Implementasi teknis | 25% |
| Keamanan | 15% |
| Dokumentasi API | 15% |
| Respons terhadap bug report | 15% |

### Software Testing (kami sebagai penguji)

| Komponen | Bobot |
|---|---|
| Test plan | 20% |
| Test case design | 25% |
| Eksekusi pengujian | 25% |
| Kualitas bug report | 20% |
| Retest & verifikasi | 10% |

## Aturan Keterlambatan

Jika code freeze molor, kelompok penguji tetap menyusun test plan dari dokumentasi yang ada dan menunda eksekusi penuh. Keterlambatan dicatat sebagai pengurangan nilai **Respons terhadap bug report** untuk kelompok pembangun.
