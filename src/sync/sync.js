// 雲端同步：這台裝置的 IndexedDB ⇄ 老師 Google 雲端硬碟的 appDataFolder。
//
// 雲端一個項目一個檔案：
//   f-<id>.pdf        PDF 原檔（不會改，只會新增或刪除；檔案資訊放在 description）
//   c-<id>.json.gz    班級
//   m-<id>.json.gz    教材（頁面清單 + 範本筆跡）
//   l-<id>.json.gz    上課紀錄（班級專屬頁 + 本班筆跡）
//   s-folders.json.gz 教材庫的資料夾清單（含空資料夾；名稱的集合，三方合併）
//
// 每個項目在 `sync` store 記下上次同步時的雲端版本、內容雜湊、筆畫與頁面 id。
// 比對後：只有本機變 → 上傳；只有雲端變 → 下載；兩邊都變 → 合併（以筆畫 id 三方合併，
// 一邊刪掉的筆畫不會被另一邊救回來），再上傳。
// 雲端被刪、本機沒改 → 本機也刪；本機刪了、雲端沒改 → 雲端也刪。其他情況一律保留資料。
import * as db from '../lib/db.js';
import * as store from '../lib/store.js';
import * as drive from './drive.js';
import * as auth from './auth.js';
import { getFolders, setFolders, mergeFolders } from '../lib/folders.js';

const LAST = 'ts-sync-last';
const ORDER = 'cml';

/** @type {{state:'unconfigured'|'off'|'auth'|'idle'|'syncing'|'error', detail:string, error:string, lastAt:number, account:any, rev:number}} */
const status = {
  state: 'off', detail: '', error: '',
  lastAt: +(globalThis.localStorage?.getItem(LAST) || 0),
  account: auth.account(), rev: 0,
};
const subs = new Set();
function set(p) { Object.assign(status, p); for (const f of subs) f(status); }
export function onStatus(fn) { subs.add(fn); fn(status); return () => subs.delete(fn); }
export const getStatus = () => status;
function idleState() {
  return !auth.configured() ? 'unconfigured' : auth.token() ? 'idle' : auth.connected() ? 'auth' : 'off';
}
export function refresh() { if (status.state !== 'syncing') set({ state: idleState(), account: auth.account() }); }

// 編輯中的項目：只上傳，不覆寫本機（畫面上的資料才是最新的）
const openKeys = new Set();
export function setOpen(keys) { openKeys.clear(); for (const k of keys) openKeys.add(k); }

// ---------- 序列化 ----------
const nameOf = (key) => key[0] === 'f' ? `f-${key.slice(2)}.pdf` : `${key[0]}-${key.slice(2)}.json.gz`;
function keyOf(name) {
  const m = /^([fcmls])-(.+?)\.(pdf|json\.gz)$/.exec(name);
  return m ? `${m[1]}:${m[2]}` : null;
}
async function sha(str) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function gz(str) {
  const s = new Blob([str]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Blob([await new Response(s).arrayBuffer()], { type: 'application/gzip' });
}
async function ungz(blob) {
  const s = blob.stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(s).text());
}
const inkObj = (map) => Object.fromEntries([...(map || new Map())].filter(([, s]) => s?.length).sort((a, b) => (a[0] < b[0] ? -1 : 1)));

/** 本機所有項目：key → { kind, id, rec, ink? } */
async function gatherLocal() {
  const [materials, lessons, classes, files, ink] = await Promise.all(['materials', 'lessons', 'classes', 'files', 'ink'].map((s) => db.getAll(s)));
  const by = new Map();
  for (const r of ink) {
    const k = `${r.materialId}|${r.layerId}`;
    if (!by.has(k)) by.set(k, new Map());
    by.get(k).set(r.pageId, r.strokes);
  }
  const L = new Map();
  for (const f of files) L.set('f:' + f.id, { kind: 'f', id: f.id, rec: f });
  for (const c of classes) L.set('c:' + c.id, { kind: 'c', id: c.id, rec: c });
  for (const m of materials) L.set('m:' + m.id, { kind: 'm', id: m.id, rec: m, ink: by.get(`${m.id}|${store.LAYER_TEMPLATE}`), priv: by.get(`${m.id}|${store.privLayer(null)}`), mask: by.get(`${m.id}|${store.MASK_LAYER}`), note: by.get(`${m.id}|${store.NOTE_LAYER}`) });
  for (const l of lessons) L.set('l:' + l.id, { kind: 'l', id: l.id, rec: l, ink: by.get(`${l.materialId}|${store.lessonLayer(l.id)}`), priv: by.get(`${l.materialId}|${store.privLayer(l.id)}`) });
  return L;
}
/** 要放上雲端的內容（不含這台裝置自己的東西：封面、上次看到第幾頁） */
function payload(d) {
  if (d.kind === 'c') return { kind: 'class', v: 1, rec: d.rec };
  const { cover, lastPageId, ...rec } = d.rec;
  const out = { kind: d.kind === 'm' ? 'material' : 'lesson', v: 1, rec, ink: inkObj(d.ink) };
  // 老師專用筆跡、遮罩、備註：有內容才放（沒有用到的教材內容和以前一模一樣，不會重新上傳）
  for (const f of EXTRA) { const o = inkObj(d[f]); if (Object.keys(o).length) out[f] = o; }
  return out;
}
/** 除了 ink 之外，也要三方合併的圖層欄位 */
const EXTRA = ['priv', 'mask', 'note'];
function baseOf(p) {
  const ids = [];
  for (const f of ['ink', ...EXTRA]) for (const s of Object.values(p[f] || {})) for (const st of s) ids.push(st.id);
  return { ids, pids: (p.rec.pages || []).map((x) => x.id) };
}

// ---------- 合併 ----------
/** 清單三方合併：以 winner 為準，加上 loser 新增的項目，去掉 loser 刪掉的項目 */
function mergeList(winner, loser, base) {
  const lids = new Set(loser.map((p) => p.id));
  const out = winner.filter((p) => !(base.has(p.id) && !lids.has(p.id)));
  const have = new Set(out.map((p) => p.id));
  loser.forEach((p, i) => {
    if (base.has(p.id) || have.has(p.id)) return;
    const prev = i > 0 ? out.findIndex((q) => q.id === loser[i - 1].id) : -1;
    out.splice(prev + 1, 0, p); have.add(p.id);
  });
  return out;
}
export function mergePayload(local, remote, entry) {
  const base = new Set(entry?.ids || []), pbase = new Set(entry?.pids || []);
  const localWins = (local.rec.updatedAt || 0) >= (remote.rec.updatedAt || 0);
  const W = localWins ? local : remote, Lo = localWins ? remote : local;
  const rec = { ...W.rec, updatedAt: Math.max(local.rec.updatedAt || 0, remote.rec.updatedAt || 0) };
  if (local.kind === 'class') return { ...W, rec };
  rec.pages = mergeList(W.rec.pages || [], Lo.rec.pages || [], pbase);
  if (local.kind === 'material') rec.fileIds = [...new Set([...(W.rec.fileIds || []), ...(Lo.rec.fileIds || [])])];
  const mergeInk = (lo = {}, ro = {}) => {
    const ink = {};
    const pids = new Set([...Object.keys(lo), ...Object.keys(ro)]);
    for (const pid of pids) {
      const li = new Map((lo[pid] || []).map((s) => [s.id, s]));
      const ri = new Map((ro[pid] || []).map((s) => [s.id, s]));
      const m = new Map();
      for (const [id, s] of (localWins ? ri : li)) m.set(id, s);
      for (const [id, s] of (localWins ? li : ri)) m.set(id, s);
      for (const id of [...m.keys()]) if (base.has(id) && (!li.has(id) || !ri.has(id))) m.delete(id);
      const arr = [...m.values()].sort((a, b) => a.z - b.z);
      if (arr.length) ink[pid] = arr;
    }
    return Object.fromEntries(Object.entries(ink).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  };
  const out = { kind: local.kind, v: 1, rec, ink: mergeInk(local.ink, remote.ink) };
  for (const f of EXTRA) { const o = mergeInk(local[f], remote[f]); if (Object.keys(o).length) out[f] = o; }
  return out;
}

// ---------- 寫入本機 ----------
async function replaceInk(materialId, layerId, inkO) {
  const recs = (await db.getAllByIndex('ink', 'materialId', materialId)).filter((r) => r.layerId === layerId);
  const now = Date.now();
  await db.batch([
    ...recs.filter((r) => !inkO[r.pageId]).map((r) => ({ store: 'ink', del: [r.materialId, r.layerId, r.pageId] })),
    ...Object.entries(inkO).map(([pageId, strokes]) => ({ store: 'ink', put: { materialId, layerId, pageId, strokes, updatedAt: now } })),
  ]);
}
async function applyLocal(p, local) {
  if (p.kind === 'class') return db.put('classes', p.rec);
  if (p.kind === 'material') {
    await replaceInk(p.rec.id, store.LAYER_TEMPLATE, p.ink);
    await replaceInk(p.rec.id, store.privLayer(null), p.priv || {});
    await replaceInk(p.rec.id, store.MASK_LAYER, p.mask || {});
    await replaceInk(p.rec.id, store.NOTE_LAYER, p.note || {});
    return db.put('materials', { ...p.rec, cover: null, lastPageId: local?.rec.lastPageId });
  }
  await replaceInk(p.rec.materialId, store.lessonLayer(p.rec.id), p.ink);
  await replaceInk(p.rec.materialId, store.privLayer(p.rec.id), p.priv || {});
  return db.put('lessons', { ...p.rec, lastPageId: local?.rec.lastPageId });
}
function deleteLocal(key) {
  const id = key.slice(2);
  if (key[0] === 'c') return store.deleteClass(id);
  if (key[0] === 'm') return store.deleteMaterial(id);
  if (key[0] === 'l') return store.deleteLesson(id);
  return db.batch([{ store: 'files', del: id }]);
}

// ---------- 主流程 ----------
let running = null, again = false;
/** 執行一次同步（同時只會跑一個；跑的途中又被要求就再跑一次） */
export function sync() {
  if (running) { again = true; return running; }
  running = (async () => {
    try { do { again = false; await run(); } while (again); }
    finally { running = null; }
  })();
  return running;
}
let schedT = 0;
/** 編輯時寫入後呼叫：停筆一陣子再同步 */
export function schedule(ms = 8000) {
  clearTimeout(schedT);
  if (auth.token()) schedT = setTimeout(() => sync().catch(() => {}), ms);
}

async function run() {
  if (!auth.token()) { refresh(); return; }
  set({ state: 'syncing', detail: '正在連線…', error: '' });
  let localChanged = false;
  try {
    // 換了 Google 帳號：舊帳號的同步記錄不能用，清掉（不會刪本機資料）
    const acct = await drive.about();
    const prev = await db.get('sync', '_account');
    if (prev?.email !== acct.email) { await db.clear('sync'); await db.put('sync', { key: '_account', email: acct.email }); }
    auth.setAccount(acct);
    set({ account: acct, detail: '正在比對…' });

    const R = new Map();
    for (const f of await drive.list()) {
      const k = keyOf(f.name);
      if (k && !R.has(k)) R.set(k, f);
    }
    let E = new Map((await db.getAll('sync')).filter((e) => e.key !== '_account').map((e) => [e.key, e]));
    // 雲端資料夾整個不見了（例如在雲端硬碟設定裡刪除了 App 資料）：當作第一次同步，全部重新上傳
    if (!R.size && E.size) {
      await db.clear('sync'); await db.put('sync', { key: '_account', email: acct.email }); E = new Map();
    }
    const putE = (e) => db.put('sync', e);
    const delE = (k) => db.batch([{ store: 'sync', del: k }]);

    let L = await gatherLocal();
    // 1) PDF：先把雲端有、本機沒有的下載（教材會用到），本機新增的上傳；刪除留到最後
    const fkeys = [...new Set([...L.keys(), ...R.keys(), ...E.keys()])].filter((k) => k[0] === 'f');
    const fileLater = [];
    let n = 0;
    for (const k of fkeys) {
      const Ld = L.get(k), Rf = R.get(k), Ent = E.get(k);
      if (Ld && Rf) { if (!Ent || Ent.remoteId !== Rf.id) await putE({ key: k, remoteId: Rf.id, version: Rf.version }); continue; }
      if (Ent) { fileLater.push(k); continue; } // 某一邊刪了：等教材處理完再看還有沒有人用
      if (Ld) {
        set({ detail: `正在上傳 PDF「${Ld.rec.name}」…` });
        await uploadFile(k, Ld.rec, putE);
      } else if (Rf) {
        set({ detail: `正在下載 PDF ${++n}…` });
        await downloadFile(k, Rf, putE); localChanged = true;
      }
    }

    // 2) 班級 → 教材 → 上課紀錄
    for (const kind of ORDER) {
      if (kind !== 'c') L = await gatherLocal(); // 刪除教材或班級會連帶刪掉上課紀錄
      const keys = [...new Set([...L.keys(), ...R.keys(), ...E.keys()])].filter((k) => k[0] === kind);
      for (const k of keys) {
        const Ld = L.get(k), Rf = R.get(k), Ent = E.get(k);
        const lp = Ld ? payload(Ld) : null;
        const ls = lp ? JSON.stringify(lp) : null;
        const lh = ls ? await sha(ls) : null;
        const lChanged = !Ent || Ent.hash !== lh;
        const rChanged = !!Rf && (!Ent || Ent.version !== Rf.version);
        const busy = openKeys.has(k);
        const up = async (p, s, h, remoteId) => {
          set({ detail: `正在上傳${label(kind)}…` });
          const r = await drive.upload({ id: remoteId, name: nameOf(k), blob: await gz(s), mimeType: 'application/gzip' });
          await putE({ key: k, remoteId: r.id, version: r.version, hash: h, ...baseOf(p) });
        };
        const down = async () => { set({ detail: `正在下載${label(kind)}…` }); return ungz(await drive.download(Rf.id)); };

        if (Ld && Rf) {
          if (!lChanged && !rChanged) continue;
          if (!rChanged) { await up(lp, ls, lh, Rf.id); continue; }
          if (busy) continue; // 正在編輯：等關閉後再處理雲端的變更
          const rp = await down();
          if (!lChanged) {
            await applyLocal(rp, Ld); localChanged = true;
            const s = JSON.stringify(rp);
            await putE({ key: k, remoteId: Rf.id, version: Rf.version, hash: await sha(s), ...baseOf(rp) });
          } else {
            const mp = mergePayload(lp, rp, Ent);
            await applyLocal(mp, Ld); localChanged = true;
            const s = JSON.stringify(mp);
            await up(mp, s, await sha(s), Rf.id);
          }
        } else if (Ld) {
          if (Ent?.remoteId && !lChanged && !busy) { await deleteLocal(k); await delE(k); localChanged = true; }
          else await up(lp, ls, lh, undefined);
        } else if (Rf) {
          if (Ent && !rChanged) { set({ detail: '正在刪除雲端的項目…' }); await drive.remove(Rf.id); await delE(k); continue; }
          const rp = await down();
          if (kind === 'l' && !(await db.get('materials', rp.rec.materialId))) continue; // 教材已不在
          await applyLocal(rp, null); localChanged = true;
          const s = JSON.stringify(rp);
          await putE({ key: k, remoteId: Rf.id, version: Rf.version, hash: await sha(s), ...baseOf(rp) });
        } else if (Ent) await delE(k);
      }
    }

    // 3) 資料夾清單（空資料夾也要出現在其他裝置）
    if (await syncFolders(R.get('s:folders'), E.get('s:folders'), putE)) localChanged = true;

    // 4) 刪除的 PDF：還有教材用到就補回來，沒有就跟著刪
    const used = new Set((await db.getAll('materials')).flatMap((m) => m.fileIds || []));
    L = await gatherLocal();
    for (const k of fileLater) {
      const Ld = L.get(k), Rf = R.get(k);
      if (used.has(k.slice(2))) {
        if (Ld && !Rf) await uploadFile(k, Ld.rec, putE);
        else if (!Ld && Rf) { set({ detail: '正在下載 PDF…' }); await downloadFile(k, Rf, putE); localChanged = true; }
      } else {
        if (Ld) { await deleteLocal(k); localChanged = true; }
        if (Rf) await drive.remove(Rf.id);
        await delE(k);
      }
    }

    const now = Date.now();
    try { localStorage.setItem(LAST, String(now)); } catch { /* ignore */ }
    set({ state: 'idle', detail: '', lastAt: now, rev: status.rev + (localChanged ? 1 : 0) });
  } catch (e) {
    console.warn('sync', e);
    const authErr = e instanceof drive.AuthError;
    set({ state: authErr ? 'auth' : 'error', detail: '', error: authErr ? '' : (e?.message || String(e)), rev: status.rev + (localChanged ? 1 : 0) });
  }
}
/**
 * 資料夾清單：一個名稱集合，跟其他項目一樣比對「本機變了／雲端變了」，兩邊都變就三方合併。
 * @returns {Promise<boolean>} 本機清單有沒有改變
 */
async function syncFolders(Rf, Ent, putE) {
  const local = getFolders();
  const ls = JSON.stringify({ kind: 'folders', v: 1, names: local });
  const lh = await sha(ls);
  const lChanged = !Ent || Ent.hash !== lh;
  const rChanged = !!Rf && (!Ent || Ent.version !== Rf.version);
  const up = async (names, remoteId) => {
    set({ detail: '正在上傳資料夾…' });
    const s = JSON.stringify({ kind: 'folders', v: 1, names });
    const r = await drive.upload({ id: remoteId, name: nameOf('s:folders'), blob: await gz(s), mimeType: 'application/gzip' });
    await putE({ key: 's:folders', remoteId: r.id, version: r.version, hash: await sha(s), names });
  };
  if (!Rf) {
    // 雲端還沒有（或被刪了）：本機有資料夾才上傳
    if (local.length || Ent) await up(local, undefined);
    return false;
  }
  if (!lChanged && !rChanged) return false;
  if (!rChanged) { await up(local, Rf.id); return false; }
  set({ detail: '正在下載資料夾…' });
  const rp = await ungz(await drive.download(Rf.id));
  const remote = mergeFolders(Array.isArray(rp?.names) ? rp.names : [], [], []); // 整理（排序、去重複）
  const names = lChanged ? mergeFolders(local, remote, Ent?.names) : remote;
  const changed = JSON.stringify(names) !== JSON.stringify(local);
  setFolders(names);
  if (JSON.stringify(names) !== JSON.stringify(remote)) await up(names, Rf.id); // 合併後跟雲端不同：上傳
  else {
    const s = JSON.stringify({ kind: 'folders', v: 1, names });
    await putE({ key: 's:folders', remoteId: Rf.id, version: Rf.version, hash: await sha(s), names });
  }
  return changed;
}
const label = (kind) => ({ c: '班級', m: '教材', l: '上課紀錄' })[kind];

async function uploadFile(k, f, putE) {
  const { blob, ...meta } = f;
  const r = await drive.upload({ name: nameOf(k), blob, mimeType: 'application/pdf', description: JSON.stringify(meta) });
  await putE({ key: k, remoteId: r.id, version: r.version });
}
async function downloadFile(k, Rf, putE) {
  let meta = {};
  try { meta = JSON.parse(Rf.description || '{}'); } catch { /* ignore */ }
  const b = await drive.download(Rf.id);
  const blob = new Blob([await b.arrayBuffer()], { type: 'application/pdf' });
  await db.put('files', { name: 'document.pdf', type: 'application/pdf', ...meta, size: blob.size, id: k.slice(2), blob });
  await putE({ key: k, remoteId: Rf.id, version: Rf.version });
}

/**
 * 只下載一個 PDF 原檔（投影端用：不需要整個教材庫）。
 * @returns {Promise<boolean>} 雲端找不到時回傳 false
 */
export async function fetchFile(fileId) {
  if (await db.get('files', fileId)) return true;
  const name = nameOf('f:' + fileId);
  const Rf = (await drive.list()).find((f) => f.name === name);
  if (!Rf) return false;
  let meta = {};
  try { meta = JSON.parse(Rf.description || '{}'); } catch { /* ignore */ }
  const b = await drive.download(Rf.id);
  const blob = new Blob([await b.arrayBuffer()], { type: 'application/pdf' });
  await db.put('files', { name: 'document.pdf', type: 'application/pdf', ...meta, size: blob.size, id: fileId, blob });
  return true;
}

/** 中斷連線：登出並清掉同步記錄（本機資料保留；之後重新連線會與雲端合併） */
export async function disconnect() {
  auth.signOut();
  await db.clear('sync');
  set({ state: idleState(), account: null, error: '' });
}
