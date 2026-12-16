// 頁面底圖（白紙、方格、橫線）與縮圖算繪。
import { paintLayer, loadTextFonts } from '../ink/stroke.js';
import { renderPdf, freeCanvas } from '../pdf/pdf.js';
import { loadInk, saveMaterial, LAYER_TEMPLATE } from '../lib/store.js';

/** 在世界座標下畫空白頁的格線（呼叫前已 clip 到頁面範圍） */
export function paintRuling(c, pg) {
  if (pg.type !== 'blank' || pg.bg === 'blank') return;
  c.beginPath(); const g = 40;
  if (pg.bg === 'grid') { for (let x = g; x < pg.w; x += g) { c.moveTo(x, 0); c.lineTo(x, pg.h); } }
  for (let y = (pg.bg === 'lines' ? 80 : g); y < pg.h; y += (pg.bg === 'lines' ? 48 : g)) { c.moveTo(0, y); c.lineTo(pg.w, y); }
  c.strokeStyle = pg.bg === 'grid' ? '#e4e9ef' : '#cfdbe6'; c.lineWidth = 1; c.stroke();
}

// 縮圖用的 PDF 小圖快取（只留最近幾頁，避免 iPad canvas 記憶體爆掉）
const pdfThumbs = new Map(); // key -> {canvas, rect}
const THUMB_CACHE = 16;
function cachePut(k, v) {
  pdfThumbs.delete(k); pdfThumbs.set(k, v);
  while (pdfThumbs.size > THUMB_CACHE) { const [k0, v0] = pdfThumbs.entries().next().value; pdfThumbs.delete(k0); freeCanvas(v0.canvas); }
}
export function clearThumbCache() { for (const v of pdfThumbs.values()) freeCanvas(v.canvas); pdfThumbs.clear(); }

/**
 * 產生一頁的縮圖（PDF + 筆跡），回傳 JPEG Blob。
 * @param {any} pg 頁面模型
 * @param {any[]} strokes 筆跡（可含多個圖層時，依序傳入多次合併後的陣列）
 * @param {number} width 輸出寬度（像素）
 */
export async function renderThumb(pg, strokes, width) {
  const s = width / pg.w;
  const cw = Math.round(width), ch = Math.max(1, Math.round(pg.h * s));
  let pdfImg = null;
  if (pg.type === 'pdf') {
    const key = `${pg.fileId}:${pg.index}@${cw}`;
    pdfImg = pdfThumbs.get(key);
    if (!pdfImg) {
      const r = renderPdf(pg, s);
      await r.promise;
      pdfImg = { canvas: r.canvas, rect: r.rect };
      cachePut(key, pdfImg);
    }
  }
  const c = document.createElement('canvas');
  c.width = cw; c.height = ch;
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, cw, ch);
  x.setTransform(s, 0, 0, s, 0, 0);
  paintRuling(x, pg);
  if (pdfImg) { const r = pdfImg.rect; x.drawImage(pdfImg.canvas, r[0], r[1], r[2] - r[0], r[3] - r[1]); }
  if (strokes?.length) { await loadTextFonts(strokes); paintLayer(x, strokes); }
  const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.85));
  freeCanvas(c);
  return blob;
}

/** 重新產生教材庫用的封面（第一頁縮圖） */
export async function makeCover(m) {
  const pg = m.pages[0];
  if (!pg) return null;
  const ink = await loadInk(m.id, LAYER_TEMPLATE);
  const blob = await renderThumb(pg, ink.get(pg.id) || [], 480);
  m.cover = blob;
  await saveMaterial(m, false);
  return blob;
}
