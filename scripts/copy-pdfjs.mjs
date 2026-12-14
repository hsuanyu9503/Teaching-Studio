// 把 PDF.js 執行時需要的資源（中日韓字型對照表、標準字型、wasm 解碼器）複製到 public/pdfjs/，
// 讓它們跟著網站一起部署，也能被 Service Worker 預先快取（離線上課也能開 PDF）。
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', 'pdfjs-dist');
const out = join(root, 'public', 'pdfjs');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync(join(src, dir), join(out, dir), { recursive: true });
}
console.log('pdfjs assets copied to public/pdfjs');
