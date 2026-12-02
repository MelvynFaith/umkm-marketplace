// Creates web-sized WebP copies of the product and hero images.
// Usage: node scripts/optimize-product-images.mjs <source-dir> <output-dir> [--hero <file>]
// The original 1254 px PNGs are kept in git history (see frontend/public/products/README.md).
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const [src, out, ...rest] = process.argv.slice(2);
if (!src || !out) {
  console.error("usage: node scripts/optimize-product-images.mjs <source-dir> <output-dir> [--hero <file>]");
  process.exit(1);
}
fs.mkdirSync(out, { recursive: true });
const widths = [480, 960];
let before = 0;
let after = 0;
for (const file of fs.readdirSync(src).filter((f) => f.endsWith(".png"))) {
  const input = path.join(src, file);
  before += fs.statSync(input).size;
  for (const width of widths) {
    const target = path.join(out, `${path.basename(file, ".png")}-${width}.webp`);
    await sharp(input).resize({ width, withoutEnlargement: true }).webp({ quality: 78, effort: 5 }).toFile(target);
    after += fs.statSync(target).size;
  }
}
const heroIndex = rest.indexOf("--hero");
if (heroIndex >= 0) {
  const hero = rest[heroIndex + 1];
  const target = path.join(out, "hero-1.webp");
  await sharp(hero).webp({ quality: 82, effort: 5 }).toFile(target);
  console.log(`hero: ${fs.statSync(hero).size} -> ${fs.statSync(target).size} bytes`);
}
console.log(`PNG ${(before / 1e6).toFixed(1)} MB -> WebP ${(after / 1e6).toFixed(2)} MB (${widths.join(" and ")} px)`);
