// 教材庫的資料夾清單（使用者建立的資料夾名稱，包含還沒放教材的空資料夾）。
// 存在這台裝置的 localStorage，並由雲端同步（s-folders.json.gz）三方合併到其他裝置。
// 有教材的資料夾另外由教材上的 m.folder 決定，兩者合起來就是畫面上的資料夾。
const KEY = 'ts-folders';

/** @returns {string[]} 排序、去重複 */
export function getFolders() {
  try {
    const a = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(a) ? norm(a) : [];
  } catch { return []; }
}
export function setFolders(names) {
  try { localStorage.setItem(KEY, JSON.stringify(norm(names))); } catch { /* ignore */ }
}
const norm = (a) => [...new Set(a.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()))].sort();

/**
 * 三方合併：兩邊都有的保留；只有一邊有、而且上次同步時沒有的（新建立）保留；
 * 上次同步時有、但其中一邊已經沒有的（刪除或改名）拿掉。
 */
export function mergeFolders(local, remote, base) {
  const L = new Set(local), R = new Set(remote), B = new Set(base || []);
  const out = new Set();
  for (const x of L) if (R.has(x) || !B.has(x)) out.add(x);
  for (const x of R) if (L.has(x) || !B.has(x)) out.add(x);
  return norm([...out]);
}
