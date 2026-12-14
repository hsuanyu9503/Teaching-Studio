// 全域唯一的短 id。筆畫、頁面、教材都用字串 id，之後跨裝置同步、即時投影時才不會撞號。
const A = '0123456789abcdefghijklmnopqrstuvwxyz';
export function uid(n = 12) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  let s = '';
  for (const x of b) s += A[x % 36];
  return s;
}

// 筆畫的 z 順序：以毫秒時間為主，保證單調遞增。
// 同步時兩台裝置的筆畫也能依時間交錯排序。
let lastZ = 0;
export function nextZ() {
  const now = Date.now();
  lastZ = now > lastZ ? now : lastZ + 1;
  return lastZ;
}
export function seeZ(z) { if (z > lastZ) lastZ = Math.ceil(z); }
