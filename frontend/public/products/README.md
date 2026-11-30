# Gambar Merek Fiktif untuk Demo

- Kedai Rumpun: Kopi Rumpun Arabika 200 g, `kopi-rumpun-arabika.png`.
- Rumah Laras: Kaos Laras Katun, merek Laras Sandang, `kaos-laras-katun.png`.

Dibuat dengan tool imagegen pada 31 Oktober 2026. Seluruh merek, toko dan produk ini fiktif untuk demonstrasi proyek. Bukan foto barang fisik, afiliasi merek nyata, atau klaim sertifikasi. Nama merek belum diperiksa ketersediaannya. Frontend mengaitkan gambar hanya dengan ID produk dan toko fixture yang bersangkutan.

## Prompt Gambar Kopi

Create one square photorealistic ecommerce product photograph for a fictional Indonesian small business brand. Product: a single premium matte warm ivory stand-up coffee pouch, neatly standing on a warm off-white studio tabletop. Elegant dark forest green typographic label with exactly 'RUMPUN' as the large brand word, 'KOPI ARABIKA' below, and '200 g' small at bottom. Small tasteful botanical coffee-branch line illustration, no existing brand logos, no certifications, no barcodes. A few real roasted coffee beans beside the pouch at its base. Natural soft side daylight, realistic paper texture and restrained shadows, clean neutral background, catalog-quality professional photography. Product fills 75% of image height with generous consistent safe margins. No headline outside the packaging, no watermark, no camera metadata, no decorative frame. Brand and packaging are fictional for a university UMKM marketplace demonstration. Output a single finished product photo, not a collage.

## Prompt Gambar Pakaian

Create one square photorealistic ecommerce apparel product photograph for a fictional Indonesian small business brand 'LARAS SANDANG'. One plain premium indigo blue cotton crew-neck short sleeve T-shirt, carefully arranged flat lay on a warm off-white studio background, photographed directly from above. Natural cotton knit texture, realistic seams and subtle soft folds, front of shirt fully visible and nicely symmetrical, no mannequin, no person, no hanger, no props. A very small tasteful embroidered off-white 'LARAS' wordmark on the upper left chest, and a discreet inside neck label with 'LARAS SANDANG'. No large graphic print. Product fills around 75% of square canvas with generous consistent margins, natural soft side daylight and restrained shadows, professional clean catalog photography, understated independent local clothing brand. No existing brands, no watermark, no camera metadata, no surrounding captions, no collage. This fictional garment is for a university UMKM marketplace demonstration.

## Ilustrasi produk tambahan

Sebanyak 18 gambar tambahan dibuat dengan built-in imagegen pada 2 November 2026, masing-masing satu gambar untuk satu produk. Berkas `demo-food-01.png` sampai `demo-food-09.png` untuk Kedai Rumpun; `demo-clothing-01.png` sampai `demo-clothing-09.png` untuk Rumah Laras. Prompt lengkap dapat direkonstruksi dari `promptTemplate` dengan mengganti SUBJECT menggunakan `subject` tiap produk dalam [generated-assortment.json](generated-assortment.json). Gambar adalah ilustrasi produk fiktif, bukan foto barang fisik. Pemetaan di frontend memeriksa ID produk, toko, dan kategori.

## Format dan ukuran gambar

Gambar yang dilayani ke browser adalah WebP dengan dua ukuran, `<nama>-480.webp` dan `<nama>-960.webp`, dipilih lewat `srcset`. Total 20 gambar menjadi sekitar 1,2 MB, dari 44 MB pada PNG 1254 px. Berkas PNG asli dihapus dari `public/` dan tetap ada di riwayat git (commit sebelum perubahan ini). Untuk membuat ulang dari PNG: `node scripts/optimize-product-images.mjs <folder-png> frontend/public/products`. Ganti nama berkas bila isinya berubah, karena header cache `/products/*` berlaku 30 hari (lihat `frontend/public/_headers`).
