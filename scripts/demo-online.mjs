import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--full')) {
  console.error('Pemakaian: npm run demo:online [-- --full]');
  process.exitCode = 1;
} else {
  const full = args[0] === '--full';
  console.log('\nDEMO MARKETPLACE UMKM — SESI 08 ONLINE');
  console.log('Mode: ' + (full ? 'lengkap, dengan token Google buyer dan seller' : 'publik dan client credentials'));
  console.log('Sumber: deployment Cloudflare Workers, bukan service localhost.');
  console.log('Credential layanan dan API key dibaca dari konfigurasi privat lokal.');
  console.log('\nUrutan demonstrasi:');
  console.log('1. Periksa health Auth/Catalog dan public JWKS.');
  console.log('2. Baca katalog tanpa login, baca schema GraphQL, dan tolak token palsu.');
  console.log('3. Minta service token melalui client credentials lalu baca katalog.');
  if (full) {
    console.log('4. Buktikan buyer/anonim tidak boleh mengubah produk.');
    console.log('5. Buktikan seller Kedai Rumpun hanya boleh mengubah produk tokonya.');
    console.log('6. Buktikan API key partner hanya berlaku untuk stok toko yang terikat.');
    console.log('7. Bandingkan harga/stok akhir dengan snapshot awal.');
    console.log('\nPrasyarat: buyer_token dan seller_token online yang masih berlaku sudah diisi');
    console.log('di .local/postman-sesi08.online.environment.json. Tidak ada login browser otomatis.');
    console.log('Mutation mengirim nilai snapshot yang sama. Jalankan saat tidak ada perubahan produk bersamaan.');
  } else {
    console.log('\nMode ini tidak menjalankan mutation maupun skenario buyer/seller/partner.');
  }
  console.log('\nMulai pengujian…\n');
  const child = spawn(process.execPath, [fileURLToPath(new URL('./postman-online.mjs', import.meta.url)), full ? 'run' : 'public'], {
    cwd: root,
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  const code = await new Promise(resolve => {
    child.once('error', () => resolve(1));
    child.once('exit', (status, signal) => resolve(signal ? 1 : (status ?? 1)));
  });
  process.exitCode = code;
  if (code === 0) {
    console.log('\nDemo ' + (full ? 'lengkap' : 'publik dan layanan') + ' selesai: seluruh skenario pada mode ini lulus.');
    console.log('Ringkasan: .local/postman-online-last-run.json (tanpa token/secret).');
    if (!full) console.log('Setelah token login manual tersedia, lanjutkan: npm run demo:online -- --full');
  } else {
    console.error('\nDemo berhenti: pengujian belum lulus.');
    console.error('Jika token belum ada/kedaluwarsa, login Google secara manual dan isi buyer_token/seller_token di file privat.');
    console.error('Kredensial tidak perlu ditempel ke terminal atau chat. Periksa kode kesalahan di atas.');
  }
}
