// IndexedDB 存取層。所有資料都留在這台裝置上；之後的雲端同步（Google 雲端硬碟 appDataFolder）
// 會以這裡的資料為準，所以每筆紀錄都有 updatedAt / rev 方便比對。
// 資料結構說明請看 docs/ARCHITECTURE.md。

const DB_NAME = 'teaching-studio';
const DB_VERSION = 3;

/** @type {Promise<IDBDatabase>|null} */
let dbp = null;
/** @type {IDBDatabase|null} */
let cur = null;

export function openDB() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      // 備課範本（教材）：頁面順序、每頁來源（PDF 第幾頁或空白頁）
      if (!db.objectStoreNames.contains('materials')) db.createObjectStore('materials', { keyPath: 'id' });
      // 原始檔案（PDF）：只存不改，以 sha256 去重
      if (!db.objectStoreNames.contains('files')) {
        const s = db.createObjectStore('files', { keyPath: 'id' });
        s.createIndex('sha256', 'sha256');
      }
      // 筆跡：一頁一個圖層一筆紀錄，key = [materialId, layerId, pageId]
      if (!db.objectStoreNames.contains('ink')) {
        const s = db.createObjectStore('ink', { keyPath: ['materialId', 'layerId', 'pageId'] });
        s.createIndex('materialId', 'materialId');
      }
      // v2：班級，與「某班使用某份範本」的上課紀錄（每班每份教材一筆，接著寫）
      if (!db.objectStoreNames.contains('classes')) db.createObjectStore('classes', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('lessons')) {
        const s = db.createObjectStore('lessons', { keyPath: 'id' });
        s.createIndex('materialId', 'materialId');
        s.createIndex('classId', 'classId');
      }
      // v3：雲端同步的記錄（每個項目上次同步時的雲端檔案 id、版本、內容雜湊）
      if (!db.objectStoreNames.contains('sync')) db.createObjectStore('sync', { keyPath: 'key' });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbp = null; };
      // iPad 的 Safari 在 App 放到背景一段時間後，可能把資料庫連線關掉：下次存取時重新連線
      db.onclose = () => { if (dbp && cur === db) dbp = null; };
      cur = db;
      resolve(db);
    };
    req.onerror = () => { dbp = null; reject(req.error || named('UnknownError', '無法開啟資料庫')); };
    req.onblocked = () => reject(new Error('資料庫被其他分頁占用，請關閉其他 Teaching Studio 分頁後重新整理'));
  });
  return dbp;
}

const named = (name, message) => Object.assign(new Error(message), { name });
/** 連線斷掉、Safari 回報不明錯誤：重新連線再試一次就會好；空間不足、資料格式錯誤則不重試 */
const retryable = (e) => !e || ['UnknownError', 'InvalidStateError', 'TransactionInactiveError', 'AbortError'].includes(e.name) || /connection|lost|closing|closed/i.test(e.message || '');
function reset(db) {
  try { db?.close(); } catch { /* ignore */ }
  if (!db || cur === db) { dbp = null; cur = null; }
}
/**
 * 開一個 transaction 執行 fn(tx)，等它完成；fn 回傳的函式在完成後呼叫，取得結果。
 * Safari 的 transaction 錯誤常常沒有 error 物件（null），這裡改用第一個失敗的 request 的錯誤，
 * 都沒有時給一個有名字的錯誤，畫面上才看得出原因。連線斷掉時重新連線、重試一次（寫入都是 put／delete，重做沒有副作用）。
 */
async function run(names, mode, fn) {
  for (let attempt = 0; ; attempt++) {
    let db = null;
    try {
      db = await openDB();
      const tx = db.transaction(names, mode);
      let reqErr = null;
      const track = (req) => { req.addEventListener('error', () => { reqErr ||= req.error; }); return req; };
      const finish = new Promise((res, rej) => {
        tx.oncomplete = () => res();
        tx.onabort = () => rej(tx.error || reqErr || named('UnknownError', '資料庫沒有回應'));
      });
      let out;
      try { out = fn(tx, track); } catch (e) { try { tx.abort(); } catch { /* ignore */ } finish.catch(() => {}); throw e; }
      await finish;
      return typeof out === 'function' ? out() : undefined;
    } catch (e) {
      if (attempt === 0 && retryable(e)) { reset(db); continue; }
      throw e || named('UnknownError', '資料庫沒有回應');
    }
  }
}

export function get(store, key) {
  return run(store, 'readonly', (tx, track) => { const r = track(tx.objectStore(store).get(key)); return () => r.result; });
}
export function getAll(store) {
  return run(store, 'readonly', (tx, track) => { const r = track(tx.objectStore(store).getAll()); return () => r.result; });
}
export function getAllByIndex(store, index, key) {
  return run(store, 'readonly', (tx, track) => { const r = track(tx.objectStore(store).index(index).getAll(key)); return () => r.result; });
}
export function put(store, value) {
  return run(store, 'readwrite', (tx, track) => { track(tx.objectStore(store).put(value)); });
}
/** 在同一個 transaction 裡寫入多個 store。ops: [{store, put?, del?}] */
export async function batch(ops) {
  if (!ops.length) return;
  const names = [...new Set(ops.map((o) => o.store))];
  return run(names, 'readwrite', (tx, track) => {
    for (const o of ops) {
      const s = tx.objectStore(o.store);
      if (o.put !== undefined) track(s.put(o.put));
      else if (o.del !== undefined) track(s.delete(o.del));
    }
  });
}
export function clear(store) {
  return run(store, 'readwrite', (tx, track) => { track(tx.objectStore(store).clear()); });
}
/** 刪除某個 index 對應的所有紀錄 */
export function deleteByIndex(store, index, key) {
  return run(store, 'readwrite', (tx, track) => {
    const req = track(tx.objectStore(store).index(index).openKeyCursor(IDBKeyRange.only(key)));
    req.onsuccess = () => {
      const c = req.result;
      if (c) { track(tx.objectStore(store).delete(c.primaryKey)); c.continue(); }
    };
  });
}

/** 請瀏覽器不要自動清掉資料（加到主畫面的 PWA 在 iPad 上本來就不會被清） */
export async function persist() {
  try {
    if (navigator.storage?.persisted && !(await navigator.storage.persisted())) {
      await navigator.storage.persist?.();
    }
  } catch { /* 不支援就算了 */ }
}
