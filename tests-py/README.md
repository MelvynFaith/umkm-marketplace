# Suite PyTest dan Selenium

Suite ini melengkapi tes Node.js (`tests/`) dengan dua alat dari materi Software Testing:

| Materi | Alat | Berkas | Isi |
|---|---|---|---|
| Sesi 5, black-box, dan sesi 9–10, unit testing dengan PyTest | PyTest | [test_order_black_box.py](test_order_black_box.py) | 111 kasus API Order lewat gateway |
| Sesi 12, automated testing dengan Selenium | Selenium | [test_browser_flows.py](test_browser_flows.py) | 6 alur browser pada frontend asli |
| Sesi 6, white-box | Coverage Node | `npm run test:coverage` | Baris, branch dan fungsi kode service, dengan ambang minimum di CI |

PyTest di sini menguji API lewat gateway, bukan unit kode, karena service ditulis dalam TypeScript. Unit test kode TypeScript tetap berada di `tests/` (Node test runner).

## Yang dijalankan

Kedua suite memakai [scripts/test-stack.ts](../scripts/test-stack.ts): handler asli gateway, Auth (mode database), Catalog, Order dan Payment dalam satu proses di loopback. Database Auth, Order dan Payment memakai PGlite di memori, Catalog memakai penyimpanan memori, dan event antara Order dan Payment berjalan lewat consumer asli tanpa Cloudflare Queues. Tidak ada layanan cloud yang dihubungi.

Dua hal pada stack ini adalah pengganti untuk pengujian:

- **Login Google.** Login Google tidak dapat berjalan di CI. Popup `GET /auth/login?ui=1` menjawab seperti popup asli dengan token untuk identitas yang dipilih lewat API kontrol. Setelah login, JWT, role dan kepemilikan data diperiksa oleh kode asli.
- **Provider pembayaran.** Provider diganti objek yang mengembalikan URL checkout `checkout-staging.xendit.co` dan menjawab notifikasi yang dikirim lewat `POST /pay`. Callback melewati route webhook Payment yang asli. Browser memetakan host checkout ke loopback agar suite tidak menghubungi provider sungguhan. Suite ini bukan bukti transaksi Xendit; itu ada pada [rencana uji online](../docs/project/order-payment-online-plan.md).

## Menjalankan

Python 3.10 atau lebih baru dan Node.js 24. Di folder yang namanya memuat `&`, jalankan Node langsung dan jangan lewat `npm run`.

```bash
python -m venv .local/pyenv
.local/pyenv/bin/pip install -r tests-py/requirements.txt   # Windows: .local/pyenv/Scripts/pip
node --import tsx scripts/test-stack.ts &
node --import tsx scripts/frontend-gateway.ts &
cd tests-py
../.local/pyenv/bin/python -m pytest -m "not browser"       # API
../.local/pyenv/bin/python -m pytest -m browser             # Selenium
```

Stack berstatus per proses: ulangi dengan memulai ulang stack jika tes dihentikan di tengah jalan. Tiap tes membuat produk sendiri lewat mutation `createProduct` dengan stok yang dipilih, sehingga tes tidak bergantung pada stok produk demo dan tidak saling mengganggu.

Variabel lingkungan:

| Variabel | Fungsi | Bawaan |
|---|---|---|
| `STACK_GATEWAY_URL`, `STACK_CONTROL_URL`, `STACK_FRONTEND_URL` | Alamat stack dan frontend | `http://127.0.0.1:3000`, `:3999`, `:5173` |
| `BROWSER` | `chrome` atau `edge` | `chrome` |
| `HEADLESS` | `0` untuk melihat browser | `1` |
| `REQUIRE_BROWSER` | `1` membuat browser yang tidak tersedia menjadi kegagalan, bukan skip. Dipakai di CI | kosong |

## Teknik pada `test_order_black_box.py`

| Teknik | Contoh |
|---|---|
| Equivalence partitioning | 13 kelas body checkout (valid, field kurang atau lebih, tipe salah, produk ganda, produk tidak ada), kunci idempotensi, media type |
| Boundary value analysis | `quantity` −1, 0, 1, 2, 99, 100, 101; jumlah item 0, 20, 21; stok 0, 1, 5 terhadap jumlah beli; `limit` 0, 1, 2, 49, 50, 51 |
| Decision table | 60 kombinasi aksi (`cancel`, `ship`, `complete`) × pelaku (pemilik, bukan pemilik, peran salah) × status (5) |
| State transition | Jalur `PENDING_PAYMENT` → `PAID` → `SHIPPED` → `COMPLETED`, status tidak pernah mundur, pembayaran gagal atau kedaluwarsa melepas stok |
| Konkurensi dan idempotensi | Unit terakhir hanya untuk satu pembeli, replay checkout, notifikasi pembayaran ganda tidak men-commit stok dua kali |

Aturan keputusan yang diuji lewat gateway: peran diperiksa lebih dulu (`403` untuk peran yang salah, siapa pun pemilik ordernya), lalu kepemilikan (`404` untuk pembeli atau seller lain), lalu status (`409`). Mengulang aksi pada status tujuannya menjawab `200` tanpa efek tambahan.
