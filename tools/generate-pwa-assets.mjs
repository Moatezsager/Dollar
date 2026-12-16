// Regenerates PWA icons and Apple splash screens from public/logo.png.
// Run: node tools/generate-pwa-assets.mjs
// Assets live under public/icons and public/splash so the service worker
// precache (root-level glob in vite.config.ts) does not download them all.
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const logo = path.join(root, 'public/logo.png');
const BG = { r: 0x0b, g: 0x3d, b: 0x2e, alpha: 1 }; // sampled logo background

await mkdir(path.join(root, 'public/icons'), { recursive: true });
await mkdir(path.join(root, 'public/splash'), { recursive: true });

const png = { compressionLevel: 9, palette: true };

for (const size of [72, 96, 128, 144, 152, 167, 180, 192, 384, 512]) {
  await sharp(logo).resize(size, size).png(png)
    .toFile(path.join(root, `public/icons/icon-${size}.png`));
}
// Maskable icons keep the artwork inside the safe zone on the brand color.
for (const size of [192, 512]) {
  const inner = Math.round(size * 0.8);
  const art = await sharp(logo).resize(inner, inner).png().toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: BG } })
    .composite([{ input: art, gravity: 'centre' }]).png(png)
    .toFile(path.join(root, `public/icons/maskable-${size}.png`));
}
await sharp(logo).resize(180, 180).png(png)
  .toFile(path.join(root, 'public/apple-touch-icon.png'));

// Apple startup images: [pixelWidth, pixelHeight] for common iPhone/iPad.
const splashes = [
  [750, 1334], [828, 1792], [1125, 2436], [1170, 2532], [1179, 2556],
  [1242, 2688], [1284, 2778], [1290, 2796], [1320, 2868],
  [1536, 2048], [1668, 2388], [2048, 2732],
];
for (const [w, h] of splashes) {
  const artSize = Math.round(Math.min(w, h) * 0.55);
  const art = await sharp(logo).resize(artSize, artSize).png().toBuffer();
  await sharp({ create: { width: w, height: h, channels: 4, background: BG } })
    .composite([{ input: art, gravity: 'centre' }]).png(png)
    .toFile(path.join(root, `public/splash/apple-splash-${w}x${h}.png`));
}
console.log('PWA icons and splash screens generated.');
