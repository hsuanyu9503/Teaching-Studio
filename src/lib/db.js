// IndexedDB 存取層。所有資料都留在這台裝置上；之後的雲端同步（Google 雲端硬碟 appDataFolder）
// 會以這裡的資料為準，所以每筆紀錄都有 updatedAt / rev 方便比對。
// 資料結構說明請看 docs/ARCHITECTURE.md。

const DB_NAME = 'teaching-studio';
const DB_VERSION = 3;

/** @type {Promise<IDBDatabase>|null} */
let dbp = null;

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
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('資料庫被其他分頁占用，請關閉其他 Teaching Studio 分頁後重新整理'));
  });
  return dbp;
}

const done = (tx) => new Promise((res, rej) => {
  tx.oncomplete = () => res();
  tx.onerror = () => rej(tx.error);
  tx.onabort = () => rej(tx.error || new Error('transaction aborted'));
});
const result = (req) => new Promise((res, rej) => {
  req.onsuccess = () => res(req.result);
  req.onerror = () => rej(req.error);
});

export async function get(store, key) {
  const db = await openDB();
  return result(db.transaction(store).objectStore(store).get(key));
}
export async function getAll(store) {
  const db = await openDB();
  return result(db.transaction(store).objectStore(store).getAll());
}
export async function getAllByIndex(store, index, key) {
  const db = await openDB();
  return result(db.transaction(store).objectStore(store).index(index).getAll(key));
}
export async function put(store, value) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(value);
  return done(tx);
}
/** 在同一個 transaction 裡寫入多個 store。ops: [{store, put?, del?}] */
export async function batch(ops) {
  if (!ops.length) return;
  const db = await openDB();
  const names = [...new Set(ops.map((o) => o.store))];
  const tx = db.transaction(names, 'readwrite');
  for (const o of ops) {
    const s = tx.objectStore(o.store);
    if (o.put !== undefined) s.put(o.put);
    else if (o.del !== undefined) s.delete(o.del);
  }
  return done(tx);
}
export async function clear(store) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).clear();
  return done(tx);
}
/** 刪除某個 index 對應的所有紀錄 */
export async function deleteByIndex(store, index, key) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  const req = tx.objectStore(store).index(index).openKeyCursor(IDBKeyRange.only(key));
  req.onsuccess = () => {
    const c = req.result;
    if (c) { tx.objectStore(store).delete(c.primaryKey); c.continue(); }
  };
  return done(tx);
}

/** 請瀏覽器不要自動清掉資料（加到主畫面的 PWA 在 iPad 上本來就不會被清） */
export async function persist() {
  try {
    if (navigator.storage?.persisted && !(await navigator.storage.persisted())) {
      await navigator.storage.persist?.();
    }
  } catch { /* 不支援就算了 */ }
}
