# ADR-0001: Mencatat Keputusan Arsitektur dengan ADR

- **Status:** Accepted
- **Tanggal:** 2026-10-21
- **Kebutuhan terkait:** C-06

## Konteks

Desain sistem akan berubah selama sesi 08 sampai 14. Laporan gabungan (bagian 4.1 sampai 4.4) dan dokumen desain individual UAS meminta justifikasi setiap pilihan arsitektur, protokol, dan keamanan. Tanpa catatan, alasan keputusan hilang saat desain berubah.

## Keputusan

Setiap keputusan penting dicatat sebagai Architecture Decision Record (ADR) di folder ini dengan format [0000-template.md](0000-template.md). Proses lengkapnya ada di [CONTRIBUTING.md](../../../CONTRIBUTING.md#keputusan-arsitektur-adr).

ADR yang sudah `Accepted` tidak diubah isinya. Keputusan yang berubah dicatat sebagai ADR baru yang menggantikan ADR lama.

## Konsekuensi

- Riwayat keputusan dan alasannya tersedia untuk laporan dan UAS individual.
- Kelompok penguji dapat memahami alasan desain saat menyusun test plan.
- Ada sedikit beban menulis dokumen untuk setiap keputusan.
