// PDF.js 包裝：開檔、取頁、算繪。原始 PDF 只讀不寫，筆跡永遠在獨立圖層。
// 使用 legacy 版本以相容較舊的 iPadOS Safari。
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import * as db from '../lib/db.js';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** 頁面世界座標：1 PDF point = 2 單位。和書寫原型的 1600×1000 頁面尺度接近，筆的粗細手感一致。 */
export const PT = 2;

const asset = (p) => new URL(`pdfjs/${p}/`, document.baseURI).href;
const docOpts = () => ({
  cMapUrl: asset('cmaps'),
  cMapPacked: true,
  standardFontDataUrl: asset('standard_fonts'),
  wasmUrl: asset('wasm'),
  iccUrl: asset('iccs'),
  isEvalSupported: false,
  enableXfa: false,
});

/** 關閉文件並釋放 worker 資源 */
export function destroyDoc(doc) { return doc?.loadingTask?.destroy(); }

/** 開啟位元組資料（匯入時用） */
export function openBytes(bytes) {
  return pdfjs.getDocument({ ...docOpts(), data: bytes }).promise;
}

// ---------- 已開啟文件快取（以 fileId 為 key） ----------
const docs = new Map(); // fileId -> Promise<PDFDocumentProxy>
const pages = new Map(); // `${fileId}:${index}` -> Promise<PDFPageProxy>

export function getDoc(fileId) {
  let p = docs.get(fileId);
  if (!p) {
    p = (async () => {
      const rec = await db.get('files', fileId);
      if (!rec) throw new Error('找不到 PDF 原檔');
      const bytes = new Uint8Array(await rec.blob.arrayBuffer());
      return openBytes(bytes);
    })();
    p.catch(() => docs.delete(fileId));
    docs.set(fileId, p);
  }
  return p;
}
export function getPage(fileId, index) {
  const k = `${fileId}:${index}`;
  let p = pages.get(k);
  if (!p) {
    p = getDoc(fileId).then((d) => d.getPage(index + 1));
    p.catch(() => pages.delete(k));
    pages.set(k, p);
  }
  return p;
}
/** 離開教材時釋放記憶體 */
export async function closeAll() {
  const list = [...docs.values()];
  docs.clear(); pages.clear();
  for (const p of list) { try { destroyDoc(await p); } catch { /* ignore */ } }
}

// iPad Safari 單一 canvas 上限約 1670 萬像素
export const MAX_AREA = 16_000_000;

/**
 * 把 PDF 頁面（或其中一塊區域）算繪到 canvas。
 * @param {any} pg 頁面模型 {fileId,index,w,h}
 * @param {number} devPerWorld 每個世界單位對應的裝置像素
 * @param {[number,number,number,number]} [rect] 世界座標區域，預設整頁
 * @returns {{canvas:HTMLCanvasElement, rect:number[], task:any, promise:Promise<HTMLCanvasElement>}}
 */
export function renderPdf(pg, devPerWorld, rect) {
  const r = rect || [0, 0, pg.w, pg.h];
  const ox = Math.floor(r[0] * devPerWorld), oy = Math.floor(r[1] * devPerWorld);
  const cw = Math.max(1, Math.ceil(r[2] * devPerWorld) - ox), ch = Math.max(1, Math.ceil(r[3] * devPerWorld) - oy);
  const canvas = document.createElement('canvas');
  canvas.width = cw; canvas.height = ch;
  const out = { canvas, rect: [ox / devPerWorld, oy / devPerWorld, (ox + cw) / devPerWorld, (oy + ch) / devPerWorld], task: null, cancelled: false, promise: null };
  out.promise = (async () => {
    const page = await getPage(pg.fileId, pg.index);
    if (out.cancelled) throw new Error('cancelled');
    const viewport = page.getViewport({ scale: devPerWorld * PT });
    out.task = page.render({ canvas, viewport, transform: [1, 0, 0, 1, -ox, -oy] });
    await out.task.promise;
    return canvas;
  })();
  return out;
}
export function cancelRender(r) {
  if (!r) return;
  r.cancelled = true;
  try { r.task?.cancel(); } catch { /* ignore */ }
}
/** 釋放 canvas 記憶體（iOS 對 canvas 總記憶體很敏感） */
export function freeCanvas(c) { if (c) { c.width = 0; c.height = 0; } }
