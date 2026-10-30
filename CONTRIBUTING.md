# Panduan Kontribusi

## Alur Branch

- `main` selalu dalam kondisi siap deploy. Tidak ada push langsung ke `main`.
- Buat branch dari `main` dengan format `<tipe>/<deskripsi-singkat>`, misalnya `feat/catalog-product-query` atau `fix/order-idempotency`.
- Buka pull request ke `main` dan minta review ke semua anggota lain. Minimal satu anggota lain menyetujui sebelum merge. Owner tidak menyetujui PR miliknya sendiri.
- Jika PR mengubah kontrak yang dipakai service lain, owner service konsumen wajib ikut menyetujui. Pembagian owner ada di [rencana kolaborasi](docs/project/collaboration-plan.md).
- Merge memakai **squash merge**. Branch otomatis terhapus setelah merge.
- CI wajib lulus sebelum merge.

## Format Commit

Gunakan [Conventional Commits](https://www.conventionalcommits.org/). Pesan commit ditulis dalam bahasa Inggris.

```text
<type>(<scope>): <description>
```

| Type | Kegunaan |
|---|---|
| `feat` | Fitur baru |
| `fix` | Perbaikan bug |
| `docs` | Perubahan dokumentasi |
| `refactor` | Perubahan kode tanpa mengubah perilaku |
| `test` | Menambah atau memperbaiki test |
| `chore` | Tooling, konfigurasi, dependensi |
| `ci` | Perubahan pipeline CI |

Scope yang dipakai: `gateway`, `auth`, `catalog`, `order`, `payment`, `infra`, `docs`.

Contoh: `feat(catalog): add Product interface for category attributes`.

## Keputusan Arsitektur (ADR)

Setiap keputusan yang memengaruhi arsitektur, protokol, keamanan, atau platform dicatat sebagai ADR di [docs/architecture/adr/](docs/architecture/adr/).

1. Salin [0000-template.md](docs/architecture/adr/0000-template.md) menjadi `NNNN-judul-singkat.md` dengan nomor berikutnya.
2. Isi dengan status `Proposed`, lalu buka pull request untuk didiskusikan.
3. Setelah disepakati, ubah status menjadi `Accepted`.
4. ADR yang sudah `Accepted` tidak diedit isinya. Jika keputusan berubah, buat ADR baru dan ubah status ADR lama menjadi `Superseded by ADR-NNNN`.

## Perubahan Kebutuhan

Kebutuhan di [SRS](docs/requirements/srs.md) memiliki ID tetap (misalnya `FR-CAT-01`). Jangan menghapus atau memakai ulang ID. Ubah statusnya menjadi `Changed` atau `Dropped` dan tambahkan catatan di bagian riwayat perubahan.

Sebelum implementasi fitur yang melibatkan service lain, buka PR kebutuhan dan kontraknya terlebih dahulu: ID kebutuhan, [kriteria penerimaan](docs/requirements/acceptance-criteria.md), endpoint/SDL atau payload event, error, dan aturan autentikasi. Owner serta reviewer mengikuti [rencana kolaborasi](docs/project/collaboration-plan.md); bagian yang belum disepakati tetap berstatus draf.

## Menangani Bug Report dari Kelompok Penguji

Respons terhadap bug report bernilai 15% dari nilai Web Service.

1. Kelompok E (penguji sistem Kelompok D) membuka issue dengan template **Bug Report**.
2. Anggota yang bertugas memberi label `severity:*` dan `service:*` dalam 1x24 jam.
3. Perbaikan dikerjakan di branch `fix/<nomor-issue>-<deskripsi>` dan PR menautkan issue (`Fixes #123`).
4. Setelah deploy, minta kelompok penguji melakukan retest lewat komentar di issue.

## Secret

- Jangan pernah meng-commit secret, token, password, atau private key.
- Gunakan `.env` lokal (di-gitignore) dan secret store platform hosting.
- Tambahkan variabel baru ke [.env.example](.env.example) dengan nilai placeholder.
- CI menjalankan gitleaks pada setiap push dan pull request.
