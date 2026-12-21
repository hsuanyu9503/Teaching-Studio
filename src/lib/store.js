// 備課檔（教材範本）的讀寫。資料結構說明在 docs/ARCHITECTURE.md。
import * as db from './db.js';
import { uid } from './ids.js';
import { openBytes, destroyDoc, PT } from '../pdf/pdf.js';

export const SCHEMA = 1;
/** 範本本身的筆跡圖層。班級紀錄用 `lesson:<lessonId>` */
export const LAYER_TEMPLATE = 'tpl';
export const lessonLayer = (lessonId) => `lesson:${lessonId}`;
/** 老師專用（投影端看不到）的筆跡：備課寫的跟著範本，上課寫的只屬於那個班 */
export const privLayer = (lessonId) => (lessonId ? `priv:lesson:${lessonId}` : 'priv:tpl');
/** 遮罩（備課時建立，跟著範本）。紀錄格式 {id, z, t:'mask', r:[x0,y0,x1,y1], c, l}；各班掀開狀態存在 lesson.open */
export const MASK_LAYER = 'mask';
/** 每頁的備註（只有老師看得到，跟著範本）。紀錄格式見 src/editor/notes.js */
export const NOTE_LAYER = 'note';
const isLessonLayer = (layerId, lessonId) => layerId === lessonLayer(lessonId) || layerId === privLayer(lessonId);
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

/**
 * 把一份 PDF 原檔存進 files（內容相同的共用同一筆），回傳 fileId。
 * @param {ArrayBuffer} buf
 * @param {string} name
 * @param {number} pageCount
 */
export async function addFile(buf, name, pageCount) {
  const hash = await sha256(buf);
  if (hash) {
    const same = await db.getAllByIndex('files', 'sha256', hash);
    if (same.length) return same[0].id;
  }
  const id = uid();
  await db.put('files', { id, name, type: 'application/pdf', size: buf.byteLength, sha256: hash, pageCount, createdAt: Date.now(), blob: new Blob([buf], { type: 'application/pdf' }) });
  db.persist();
  return id;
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
/**
 * 刪除頁面：頁面所屬的紀錄（教材或上課紀錄）和該頁所有圖層的筆跡一起刪
 * @param {any} m 教材
 * @param {string} pageId
 * @param {any} [lesson] 刪的是班級專屬頁時傳入上課紀錄
 */
export async function deletePageData(m, pageId, lesson) {
  const recs = await db.getAllByIndex('ink', 'materialId', m.id);
  const owner = lesson || m;
  owner.updatedAt = Date.now();
  await db.batch([
    { store: lesson ? 'lessons' : 'materials', put: owner },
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

/** 把教材放進資料夾（'' = 未分類）。資料夾只是教材上的一個名稱，跟著教材同步、備份 */
export async function setMaterialFolder(ids, folder) {
  for (const id of ids) {
    const m = await db.get('materials', id);
    if (!m || (m.folder || '') === (folder || '')) continue;
    if (folder) m.folder = folder; else delete m.folder;
    await saveMaterial(m);
  }
}
export const listLessons = () => db.getAll('lessons');

export async function renameMaterial(id, title) {
  const m = await db.get('materials', id);
  if (!m) return;
  m.title = title;
  await saveMaterial(m);
}

// ---------- 班級與上課紀錄 ----------
/**
 * @typedef {{id:string, name:string, createdAt:number, updatedAt:number}} ClassRec
 * @typedef {BlankPage & {afterId:string|null}} LessonPage 只屬於這個班的頁面，排在範本頁 afterId 之後（null = 最前面）
 * @typedef {{id:string, materialId:string, classId:string, createdAt:number, updatedAt:number,
 *   lastPageId?:string, pages:LessonPage[]}} Lesson
 */
export async function listClasses() {
  const all = await db.getAll('classes');
  return all.sort((a, b) => a.createdAt - b.createdAt);
}
export const getClass = (id) => db.get('classes', id);
export async function createClass(name) {
  const now = Date.now();
  const c = { id: uid(), name, createdAt: now, updatedAt: now };
  await db.put('classes', c);
  return c;
}
/**
 * 班級的學生名單與課堂工具狀態（跟著班級紀錄同步）：
 *   roster: [{n, name}]           座號＋姓名
 *   absent: {d:'YYYY-MM-DD', n:[]} 今天缺席的座號（換一天自動清空）
 *   picked: [n]                   這一輪抽過的座號
 */
export async function saveClass(c, touch = true) {
  if (touch) c.updatedAt = Date.now();
  await db.put('classes', c);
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
  const ops = [{ store: 'classes', del: id }];
  for (const l of lessons) {
    ops.push({ store: 'lessons', del: l.id });
    const recs = await db.getAllByIndex('ink', 'materialId', l.materialId);
    for (const r of recs) if (isLessonLayer(r.layerId, l.id)) ops.push({ store: 'ink', del: [r.materialId, r.layerId, r.pageId] });
  }
  await db.batch(ops);
}
/** 刪除一筆上課紀錄與它的筆跡 */
export async function deleteLesson(id) {
  const l = await db.get('lessons', id);
  if (!l) return;
  const recs = await db.getAllByIndex('ink', 'materialId', l.materialId);
  await db.batch([{ store: 'lessons', del: id }, ...recs.filter((r) => isLessonLayer(r.layerId, id)).map((r) => ({ store: 'ink', del: [r.materialId, r.layerId, r.pageId] }))]);
}
/** 備註的存檔格式 */
export const noteData = (r) => {
  const o = { id: r.id, z: r.z, t: 'note', s: r.s || '' };
  if (Array.isArray(r.k)) o.k = r.k.map((k) => ({ id: k.id, u: k.u, l: k.l || '', ...(k.s ? { s: 1 } : {}) })); // s：用 Safari 開
  return o;
};
/** 遮罩紀錄的存檔格式 */
export const maskData = (k) => ({ id: k.id, z: k.z, t: 'mask', r: k.r.map((x) => Math.round(x * 100) / 100), c: k.c, l: k.l || '' });
/** 取得（沒有就建立）某班使用某份教材的上課紀錄 */
export async function getLesson(materialId, classId, create = true) {
  const list = await db.getAllByIndex('lessons', 'materialId', materialId);
  let l = list.find((x) => x.classId === classId);
  if (!l && create) {
    const now = Date.now();
    l = { id: uid(), materialId, classId, createdAt: now, updatedAt: now, pages: [] };
    await db.put('lessons', l);
  }
  return l || null;
}
export const lessonsOfMaterial = (materialId) => db.getAllByIndex('lessons', 'materialId', materialId);
export async function saveLesson(l, touch = true) {
  if (touch) l.updatedAt = Date.now();
  await db.put('lessons', l);
}
/** 班級畫面的頁面順序：範本頁，加上班級專屬頁（插在 afterId 那頁之後；找不到就放最後） */
export function mergePages(m, lesson) {
  if (!lesson?.pages?.length) return m.pages.slice();
  const after = new Map();
  const orphans = [];
  const ids = new Set(m.pages.map((p) => p.id));
  for (const lp of lesson.pages) {
    const k = lp.afterId === null ? '' : lp.afterId;
    if (k !== '' && !ids.has(k)) { orphans.push(lp); continue; }
    if (!after.has(k)) after.set(k, []);
    after.get(k).push(lp);
  }
  const out = [...(after.get('') || [])];
  for (const p of m.pages) { out.push(p); out.push(...(after.get(p.id) || [])); }
  return out.concat(orphans);
}
