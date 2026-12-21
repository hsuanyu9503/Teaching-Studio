// 完整備份與還原。備份檔是標準 zip：
//   backup.json          所有教材、班級、上課紀錄、筆跡、檔案資訊、資料夾清單
//   files/<id>.pdf       PDF 原檔
// 還原時「合併」：備份裡的項目加入這台裝置；同一個 id 已存在時，以備份的版本取代。
import * as db from '../lib/db.js';
import { makeZip, readZip } from './zip.js';
import { getFolders, setFolders } from '../lib/folders.js';

export const FORMAT = 'teaching-studio-backup';
export const FORMAT_VERSION = 1;
const LAST_KEY = 'ts-last-backup';

export function lastBackupAt() {
  try { return +localStorage.getItem(LAST_KEY) || 0; } catch { return 0; }
}

/**
 * 完整備份；給 ids 時只備份這幾份教材（含各班上課紀錄與用到的班級），
 * 還原方式完全相同，可以拿來把教材分享給別人或搬到另一台裝置。
 * @param {(s:string)=>void} [progress]
 * @param {string[]} [ids]
 * @returns {Promise<{blob:Blob, filename:string, counts:any}>}
 */
export async function exportBackup(progress, ids) {
  let [materials, files, ink, classes, lessons] = await Promise.all(
    ['materials', 'files', 'ink', 'classes', 'lessons'].map((s) => db.getAll(s)),
  );
  if (ids) {
    const want = new Set(ids);
    materials = materials.filter((m) => want.has(m.id));
    const fids = new Set(materials.flatMap((m) => m.fileIds || []));
    files = files.filter((f) => fids.has(f.id));
    ink = ink.filter((r) => want.has(r.materialId));
    lessons = lessons.filter((l) => want.has(l.materialId));
    const cids = new Set(lessons.map((l) => l.classId));
    classes = classes.filter((c) => cids.has(c.id));
  }
  const data = {
    format: FORMAT, version: FORMAT_VERSION, schema: 2, exportedAt: Date.now(),
    materials: materials.map(({ cover, ...m }) => m), // 封面可重新產生，不放進備份
    classes, lessons, ink,
    files: files.map(({ blob, ...f }) => f),
    ...(ids ? {} : { folders: getFolders() }), // 資料夾清單（含空資料夾）；只備份部分教材時不放
  };
  const entries = [{ name: 'backup.json', data: JSON.stringify(data) }];
  for (const f of files) entries.push({ name: `files/${f.id}.pdf`, data: f.blob });
  progress?.('正在打包…');
  const blob = await makeZip(entries);
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const counts = { materials: materials.length, classes: classes.length, files: files.length };
  const what = !ids ? '備份' : materials.length === 1 ? safeName(materials[0].title) : `${materials.length} 份教材`;
  return { blob, filename: `Teaching Studio ${what} ${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}.zip`, counts };
}
const safeName = (t) => String(t || '教材').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60) || '教材';
export function markBackedUp() { try { localStorage.setItem(LAST_KEY, String(Date.now())); } catch { /* ignore */ } }

/** 讀取備份檔，回傳摘要與實際還原的函式（讓呼叫端先確認） */
export async function readBackup(file) {
  const zip = await readZip(file);
  const get = zip.get('backup.json');
  if (!get) throw new Error('這不是 Teaching Studio 的備份檔');
  const data = JSON.parse(await (await get()).text());
  if (data.format !== FORMAT) throw new Error('這不是 Teaching Studio 的備份檔');
  if (data.version > FORMAT_VERSION) throw new Error('這個備份檔來自較新版本的 Teaching Studio，請先更新 App');
  const existing = new Set((await db.getAll('materials')).map((m) => m.id));
  const overwrite = data.materials.filter((m) => existing.has(m.id)).length;
  return {
    summary: { materials: data.materials.length, classes: data.classes.length, overwrite, exportedAt: data.exportedAt, titles: data.materials.map((m) => m.title) },
    async restore(progress) {
      // 先放 PDF 原檔（已存在相同 id 就略過，原檔內容不會變）
      const haveFiles = new Set((await db.getAll('files')).map((f) => f.id));
      let n = 0;
      for (const f of data.files) {
        n++;
        if (haveFiles.has(f.id)) continue;
        const getF = zip.get(`files/${f.id}.pdf`);
        if (!getF) throw new Error(`備份檔缺少「${f.name}」的原檔`);
        progress?.(`正在還原 PDF ${n} / ${data.files.length}…`);
        // 讀成獨立的 Blob 再存，不要存「上傳檔案的一部分」（iPad 上之後可能讀不到）
        const blob = new Blob([await (await getF()).arrayBuffer()], { type: 'application/pdf' });
        await db.put('files', { ...f, blob });
      }
      progress?.('正在還原筆跡與教材…');
      const ops = [
        ...data.classes.map((c) => ({ store: 'classes', put: c })),
        ...data.lessons.map((l) => ({ store: 'lessons', put: l })),
        ...data.ink.map((r) => ({ store: 'ink', put: r })),
        ...data.materials.map((m) => ({ store: 'materials', put: { ...m, cover: null } })),
      ];
      // 分批寫入，避免單一 transaction 太大
      for (let i = 0; i < ops.length; i += 500) await db.batch(ops.slice(i, i + 500));
      if (Array.isArray(data.folders)) setFolders([...getFolders(), ...data.folders]); // 加進來，不刪掉這台裝置原有的
      db.persist();
    },
  };
}
