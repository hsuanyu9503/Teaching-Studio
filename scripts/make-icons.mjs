// 由 public/icons/icon.svg 產生 PWA 與 iOS 主畫面圖示（用預裝的 Playwright Chromium）
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
// 雲端開發環境的 Playwright 是全域安裝的；本機請先 npm i -g playwright
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
const svg = readFileSync(join(dir, 'icon.svg'), 'utf8');
const b = await chromium.launch();
const p = await b.newPage();
for (const [name, size, pad] of [['icon-192.png', 192, 0], ['icon-512.png', 512, 0], ['apple-touch-icon.png', 180, 0], ['maskable-512.png', 512, 0.1]]) {
  await p.setViewportSize({ width: size, height: size });
  const inner = Math.round(size * (1 - pad * 2));
  await p.setContent(`<body style="margin:0;background:#06222e;display:grid;place-items:center;height:${size}px">${svg.replace('<svg ', `<svg width="${inner}" height="${inner}" `)}</body>`);
  await p.screenshot({ path: join(dir, name) });
}
await b.close();
console.log('icons written');
