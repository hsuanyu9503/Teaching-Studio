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
/** 一次寫入多個圖層的筆跡（同一個 transaction）。recs: [{layerId, pageId, strokes}] */
export async function saveInkMany(materialId, recs) {
  const now = Date.now();
  await db.batch(recs.map((r) => ({ store: 'ink', put: { materialId, layerId: r.layerId, pageId: r.pageId, strokes: r.strokes, updatedAt: now } })));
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
  await db.deleteByIndex('lessons', 'materialId', id);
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

// ---------- 班級與上課紀錄 ----------
// 一份範本、多個班級：上課時畫面 = 範本圖層 `tpl`（唯讀）+ 該班圖層 `lesson:<lessonId>`，只寫入班級圖層。

/**
 * @typedef {{id:string, name:string, createdAt:number, updatedAt:number}} SchoolClass
 * @typedef {{id:string, materialId:string, classId:string, createdAt:number, updatedAt:number, lastPageId?:string}} Lesson
 */

export const lessonLayer = (lessonId) => 'lesson:' + lessonId;

/** 班級依名稱排序（「301」「302」「五年甲班」這類名稱用數字感知排序） */
export async function listClasses() {
  const all = await db.getAll('classes');
  return all.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant', { numeric: true }));
}
export const getClass = (id) => db.get('classes', id);

export async function createClass(name) {
  const now = Date.now();
  /** @type {SchoolClass} */
  const c = { id: uid(), name, createdAt: now, updatedAt: now };
  await db.put('classes', c);
  return c;
}
export async function renameClass(id, name) {
  const c = await db.get('classes', id);
  if (!c) return;
  c.name = name; c.updatedAt = Date.now();
  await db.put('classes', c);
}
/** 刪除班級：連同這個班在所有教材上的上課紀錄與筆跡 */
export async function deleteClass(id) {
  const lessons = await db.getAllByIndex('lessons', 'classId', id);
  for (const l of lessons) await deleteLesson(l.id);
  await db.batch([{ store: 'classes', del: id }]);
}

export const getLesson = (id) => db.get('lessons', id);
export const listLessonsOf = (materialId) => db.getAllByIndex('lessons', 'materialId', materialId);
export const listAllLessons = () => db.getAll('lessons');
export async function saveLesson(l, touch = true) {
  if (touch) l.updatedAt = Date.now();
  await db.put('lessons', l);
}

/** 某班使用某份範本的上課紀錄；一班一份，沒有就建立 */
export async function lessonFor(materialId, classId) {
  const ls = await listLessonsOf(materialId);
  const found = ls.find((l) => l.classId === classId);
  if (found) return found;
  const now = Date.now();
  /** @type {Lesson} */
  const l = { id: uid(), materialId, classId, createdAt: now, updatedAt: now };
  await db.put('lessons', l);
  return l;
}

/** 刪除上課紀錄與它的班級筆跡（範本不受影響） */
export async function deleteLesson(id) {
  const l = await db.get('lessons', id);
  if (!l) return;
  const layer = lessonLayer(id);
  const recs = await db.getAllByIndex('ink', 'materialId', l.materialId);
  await db.batch([
    { store: 'lessons', del: id },
    ...recs.filter((r) => r.layerId === layer).map((r) => ({ store: 'ink', del: [r.materialId, r.layerId, r.pageId] })),
  ]);
}
