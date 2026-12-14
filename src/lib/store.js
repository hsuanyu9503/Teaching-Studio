// 備課檔（教材範本）的讀寫。資料結構說明在 docs/ARCHITECTURE.md。
import * as db from './db.js';
import { uid } from './ids.js';
import { openBytes, destroyDoc, PT } from '../pdf/pdf.js';

export const SCHEMA = 1;
/** 範本本身的筆跡圖層。之後的班級紀錄會用 `lesson:<lessonId>`，老師專用圖層用 `private:...` */
export const LAYER_TEMPLATE = 'tpl';
export const BLANK = { w: 1600, h: 1000 };

/**
 * @typedef {{id:string, type:'pdf', fileId:string, index:number, w:number, h:number}} PdfPage
 * @typedef {{id:string, type:'blank', w:number, h:number, bg:'blank'|'grid'|'lines'}} BlankPage
 * @typedef {PdfPage|BlankPage} Page
 * @typedef {{id:string, v:number, kind:'template', title:string, createdAt:number, updatedAt:number,
 *   pages:Page[], fileIds:string[], lastPageId?:string, cover?:Blob|null}} Material
 */

export const blankPage = (w = BLANK.w, h = BLANK.h, bg = 'grid') => ({ id: uid(), type: 'blank', w, h, bg });

export async function listMaterials() {
  const all = await db.getAll('materials');
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}
export const getMaterial = (id) => db.get('materials', id);

export async function saveMaterial(m, touch = true) {
  if (touch) m.updatedAt = Date.now();
  await db.put('materials', m);
}

export async function createBlank(title) {
  const now = Date.now();
  /** @type {Material} */
  const m = { id: uid(), v: SCHEMA, kind: 'template', title, createdAt: now, updatedAt: now, pages: [blankPage()], fileIds: [], cover: null };
  await db.put('materials', m);
  return m;
}

async function sha256(buf) {
  try {
    const h = await crypto.subtle.digest('SHA-256', buf);
    return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch { return null; } // 非 https 環境沒有 crypto.subtle
}

/**
 * 匯入 PDF 成為新的備課檔。原檔原封不動存進 files。
 * @param {File} file
 * @param {(done:number,total:number)=>void} [progress]
 */
export async function importPdf(file, progress) {
  const buf = await file.arrayBuffer();
  const hash = await sha256(buf);
  // PDF.js 會把傳入的 buffer 轉移給 worker，所以給它一份複本
  const doc = await openBytes(new Uint8Array(buf.slice(0)));
  try {
    const n = doc.numPages;
    let fileId = null;
    if (hash) {
      const same = await db.getAllByIndex('files', 'sha256', hash);
      if (same.length) fileId = same[0].id;
    }
    const newFile = !fileId;
    if (newFile) fileId = uid();
    const pages = [];
    for (let i = 0; i < n; i++) {
      const p = await doc.getPage(i + 1);
      const vp = p.getViewport({ scale: 1 });
      pages.push({ id: uid(), type: 'pdf', fileId, index: i, w: Math.round(vp.width * PT * 100) / 100, h: Math.round(vp.height * PT * 100) / 100 });
      p.cleanup();
      progress?.(i + 1, n);
    }
    const now = Date.now();
    const title = file.name.replace(/\.pdf$/i, '') || '未命名教材';
    /** @type {Material} */
    const m = { id: uid(), v: SCHEMA, kind: 'template', title, createdAt: now, updatedAt: now, pages, fileIds: [fileId], cover: null };
    const ops = [{ store: 'materials', put: m }];
    if (newFile) {
      ops.push({ store: 'files', put: { id: fileId, name: file.name, type: 'application/pdf', size: buf.byteLength, sha256: hash, pageCount: n, createdAt: now, blob: new Blob([buf], { type: 'application/pdf' }) } });
    }
    await db.batch(ops);
    db.persist();
    return m;
  } finally {
    destroyDoc(doc);
  }
}

/** 讀取一份教材的某個圖層全部筆跡：Map<pageId, StrokeData[]> */
export async function loadInk(materialId, layerId = LAYER_TEMPLATE) {
  const recs = await db.getAllByIndex('ink', 'materialId', materialId);
  const map = new Map();
  for (const r of recs) if (r.layerId === layerId) map.set(r.pageId, r.strokes);
  return map;
}
export async function saveInk(materialId, layerId, pageId, strokes) {
  await db.put('ink', { materialId, layerId, pageId, strokes, updatedAt: Date.now() });
}
/** 刪除頁面：教材的頁面清單和該頁所有圖層的筆跡一起刪 */
export async function deletePageData(m, pageId) {
  const recs = await db.getAllByIndex('ink', 'materialId', m.id);
  m.updatedAt = Date.now();
  await db.batch([
    { store: 'materials', put: m },
    ...recs.filter((r) => r.pageId === pageId).map((r) => ({ store: 'ink', del: [r.materialId, r.layerId, r.pageId] })),
  ]);
}

export async function deleteMaterial(id) {
  const m = await db.get('materials', id);
  if (!m) return;
  await db.deleteByIndex('ink', 'materialId', id);
  const others = (await db.getAll('materials')).filter((x) => x.id !== id);
  const used = new Set(others.flatMap((x) => x.fileIds || []));
  await db.batch([
    { store: 'materials', del: id },
    ...(m.fileIds || []).filter((f) => !used.has(f)).map((f) => ({ store: 'files', del: f })),
  ]);
}

export async function renameMaterial(id, title) {
  const m = await db.get('materials', id);
  if (!m) return;
  m.title = title;
  await saveMaterial(m);
}
