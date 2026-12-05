// Копирует файлы сайта в www/ — оттуда их берёт Android-приложение (Capacitor).
import { cpSync, mkdirSync, rmSync } from 'node:fs';

const files = ['index.html', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'];
rmSync('www', { recursive: true, force: true });
mkdirSync('www');
for (const f of files) cpSync(f, `www/${f}`);
console.log(`www/: ${files.length} files`);
