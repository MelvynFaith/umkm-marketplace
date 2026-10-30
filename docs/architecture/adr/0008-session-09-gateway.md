# ADR-0008: Gateway Lokal Sesi 09

- **Status:** Proposed untuk review kelompok; kode lokal merupakan prototipe evaluasi
- **Tanggal:** 2026-10-30
- **Kebutuhan terkait:** C-02, NFR-SEC-01/02, NFR-PERF-01, NFR-API-02, NFR-OBS-01/02

## Konteks

Auth/Catalog dan frontend sesi 08 sudah tersedia. Sesi 09 membutuhkan gateway tipis yang sesuai rancangan: routing, pemeriksaan identitas, pembatasan trafik dan korelasi request, sementara keputusan bisnis tetap milik service. Counter dalam memory gateway tidak konsisten antareksekusi Workers.

Pengumpulan sesi 09 tetap berupa rancangan 1-2 halaman. Acuan keputusan ini adalah [kebutuhan gateway](../../requirements/sesi-09-gateway.md), [rancangan](../gateway-design.md) dan [kontrak](../contracts.md#32-kebijakan-http-gateway-sesi-09). Keberadaan prototipe lokal tidak menggantikan review kebutuhan/kontrak atau menambah kewajiban pengumpulan kode pada sesi 09.

## Opsi Counter yang Direview

| Opsi | Pertimbangan |
|---|---|
| Memory per proses/eksekusi | Sederhana untuk demo, tetapi tidak menjadi counter bersama antareksekusi gateway |
| Limiter terkelola platform | Perlu memeriksa cakupan kuota, konsistensi, konfigurasi serta batas paket terhadap kebutuhan kelompok |
| Durable Object dengan SQLite | Kandidat counter bersama dengan transaksi; menambah dependensi, pemakaian storage dan pekerjaan pengukuran biaya/ketahanan |

## Kandidat untuk Evaluasi Lokal

- Gunakan Hono pada Worker `umkm-gateway` dengan service bindings ke Auth dan Catalog, sesuai baseline ADR-0005/0007.
- Gateway memverifikasi JWT opsional dari JWKS Auth dengan TTL cache 60 detik. Token invalid tidak diturunkan menjadi akses anonim. Catalog tetap memverifikasi signature, scope dan ownership.
- Gunakan Durable Object dengan SQLite storage dan transaksi per bucket yang di-hash. Kuota awal 20 request/10 detik berlaku pada IP serta identitas/key jika disertakan. Ini fixed window, bukan sliding window atau pernyataan kuota/beban final telah disepakati.
- Hanya route Auth/Catalog yang sudah ada diteruskan. Route internal dan service tahap berikutnya tetap tidak tersedia.
- Gunakan buffer berbatas 64 KiB request dan 1 MiB respons, timeout upstream 5 detik, tanpa retry otomatis mutation. Proxy tidak menafsirkan atau menulis ulang JSON bisnis.
- Pada mode lokal sesi 09, frontend dan dokumentasi memakai gateway port 3000; callback Auth diubah hanya pada proses development tersebut. Mode sesi 08 tetap tersedia.

## Konsekuensi dan Batas

Gateway tidak memerlukan credential database, Google secret atau private signing key. Kuota masih dibagi pengguna satu NAT dan dapat melonjak di batas window. Durable Object menjadi dependensi tambahan yang perlu diukur penggunaan dan biayanya sebelum deployment; kode lokal tidak membeli atau mengaktifkan paket cloud.

Browser Google membutuhkan pendaftaran callback yang sesuai lingkungan. Login lokal melalui gateway sudah dikonfirmasi pengguna; gateway online kemudian dipublikasikan dengan callback HTTPS tersendiri dan ingress langsung Auth/Catalog ditutup. Hasil dan batas pengujian online dicatat pada [panduan deployment](../../project/deployment-cloudflare.md). Redundansi fisik Workers dikelola platform, tetapi kesalahan kode/config dan gangguan penyedia tetap dapat menghentikan akses bersama; failover/rollback produksi belum diuji.

Kode gateway tersedia di [gateway](../../../gateway/README.md); batas dan hasil pengujiannya ada di [implementasi sesi 09](../../project/sesi-09-implementation.md). Implementasi lokal tidak mengubah status review kebutuhan menjadi Accepted. Referensi platform: [service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/), [Durable Object storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/).
