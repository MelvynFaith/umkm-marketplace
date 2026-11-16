# Dokumentasi

| Folder | Isi |
|---|---|
| [requirements/](requirements/srs.md) | Analisis kebutuhan (SRS) dengan ID kebutuhan dan traceability |
| [Kriteria penerimaan](requirements/acceptance-criteria.md) | Skenario uji untuk kebutuhan inti dan batas MVP |
| [Kebutuhan gateway sesi 09](requirements/sesi-09-gateway.md) | Batas tugas rancangan, traceability SRS, kebijakan gateway, parameter usulan dan checklist review |
| [course/](course/course-alignment.md) | Pemetaan materi sesi kuliah dan lab ke proyek |
| [architecture/](architecture/overview.md) | Arsitektur, [katalog event](architecture/events.md), dan [ADR](architecture/adr/README.md) |
| [Kontrak antar-service](architecture/contracts.md) | Kontrak integrasi untuk implementasi paralel |
| [Rancangan gateway](architecture/gateway-design.md) | Rancangan sesi 09 untuk bahan laporan bagian 4.1 |
| [security/](security/rancangan-keamanan-awal.md) | Rancangan keamanan sesi 08 dan revisinya |
| [project/](project/timeline.md) | Timeline, deliverable, dan rubrik |
| [Implementasi sesi 08](project/sesi-08-implementation.md) | Cara menjalankan Auth/Catalog lokal, pemetaan requirement, dan batas tahap keamanan awal |
| [Implementasi sesi 09](project/sesi-09-implementation.md) | Gateway, cara menjalankan frontend melalui gateway, hasil uji lokal dan batas deployment |
| [Postman sesi 08](../postman/README.md) | Koleksi Auth/Catalog, environment contoh, dan pengujian demo otomatis tanpa input token |
| [Permohonan aktivasi akun](reactivation-flow.md) | Alur pengguna/admin, endpoint, migrasi dan persiapan rilis Auth |
| [Status Auth + Gateway](project/auth-gateway-handoff.md) | Status implementasi, verifikasi dan ketergantungan integrasi sampai sesi 11 |
| [Serah-terima Auth + Gateway sesi 12](project/session-12-auth-gateway/README.md) | Panduan akses, Postman baca-saja, template akun privat dan prasyarat integrasi |
| [Serah-terima Order sesi 12](project/session-12-order/README.md) | Endpoint, aturan, kode error, data uji, skenario dan reset data Order untuk Kelompok E |
| [Kesiapan code freeze sesi 12](project/session-12-readiness.md) | Hasil pemeriksaan 13–14 November, satu pintu paket akses dan checklist yang masih terbuka |
| [Paket serah-terima code freeze](project/handover-code-freeze.md) | Satu pintu paket serah-terima ke Kelompok E dan dosen: identitas tag, akses, kredensial, data uji, keterbatasan, formulir penerimaan, kontrol perubahan |
| [Kelengkapan frontend](project/frontend-completion.md) | Keranjang, checkout, pagination dan batas pengujian pembayaran simulasi |
| [Demo Order–Payment lokal](project/order-payment-local-flow.md) | Checkout, event dua arah, webhook simulasi dan batas kesiapan production |
| [Rencana uji online Order dan Payment](project/order-payment-online-plan.md) | Syarat kontrak Payment Xendit, skenario dari checkout sampai `COMPLETED`, dan hasil tinjauan awal branch Payment |
| [Naskah demo UAS praktikum](project/demo-uas.md) | Urutan demo per pemilik komponen, persiapan, dan cadangan bila Payment belum online |
| [Rencana kolaborasi](project/collaboration-plan.md) | Paket kerja, penanggung jawab/reviewer, dan milestone integrasi |
| [Pemeriksaan sebelum publik](project/publication-checklist.md) | Langkah wajib sebelum repository dibuat public |
| [report/](report/outline.md) | Kerangka laporan gabungan format jurnal |
| [Desain individual Order](design/order-service.md) | Dokumen desain UAS untuk Order Service: protokol, keamanan dan trade-off |
| [testing-kelompok-c/](testing-kelompok-c/README.md) | Peran kami sebagai penguji sistem Kelompok C; sistem kami diuji Kelompok E |
| [assets/](assets/) | Gambar dan dokumen asli (PDF, diagram) |

## Cara Memperbarui Dokumentasi

Urutan baca untuk review sesi 09: [SRS](requirements/srs.md) → [kebutuhan gateway](requirements/sesi-09-gateway.md) → [rancangan gateway](architecture/gateway-design.md) → [kontrak](architecture/contracts.md) → [keputusan kandidat](architecture/adr/0008-session-09-gateway.md). Rancangan ringkas menjadi bahan pengumpulan; dokumen terperinci menjadi acuan integrasi.

- Kebutuhan berubah: perbarui status di SRS dan tambahkan riwayat perubahan.
- Keputusan arsitektur baru: buat ADR baru.
- Materi kuliah atau lab baru terbit: perbarui [keselarasan mata kuliah](course/course-alignment.md).
