// Source images for `npx capacitor-assets generate --android`, drawn from icon.svg
import { mkdirSync, readFileSync } from 'node:fs';
import sharp from 'sharp';

const BLUE = '#3D5A98', DARK = '#12161D', LIGHT = '#F6F7F9';
const svg = readFileSync('icon.svg', 'utf8');
const art = svg.replace(/^[\s\S]*?<rect[^>]*\/>/, '').replace(/<\/svg>\s*$/, '');

// artwork without the rounded plate, shrunk to stay inside the adaptive-icon safe circle
const fg = (scale) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">${art}</g></svg>`;
const square = (color) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${color}"/></svg>`;

async function png(src, size, out) {
  await sharp(Buffer.from(src), { density: 300 }).resize(size, size).png().toFile(out);
}

async function splash(bg, out) {
  const icon = await sharp(Buffer.from(svg), { density: 300 }).resize(560, 560).png().toBuffer();
  await sharp({ create: { width: 2732, height: 2732, channels: 4, background: bg } })
    .composite([{ input: icon, gravity: 'center' }]).png().toFile(out);
}

mkdirSync('assets', { recursive: true });
await png(fg(0.78), 1024, 'assets/icon-foreground.png');
await png(square(BLUE), 1024, 'assets/icon-background.png');
await png(svg.replace(/rx="112"/, ''), 1024, 'assets/icon-only.png');
await splash(LIGHT, 'assets/splash.png');
await splash(DARK, 'assets/splash-dark.png');
console.log('assets/: icon-foreground, icon-background, icon-only, splash, splash-dark');
