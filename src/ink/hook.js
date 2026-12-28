// 提筆時的小勾：Apple Pencil 離開螢幕的最後一瞬間，筆尖常會往旁邊滑一點，筆畫尾端就多出一個小勾。
// 收筆時檢查最後一小段：很短（螢幕上幾個點）、時間很短，而且方向和前面突然差很多，就把它剪掉。
// 刻意寫的鉤（例如「了」「小」）比這長得多，不會被剪。只用在 Apple Pencil，畫面上的線條平滑參數不變。

/** 判斷門檻（螢幕上的 CSS px、毫秒、角度） */
export const HOOK = { maxLen: 7, maxMs: 60, refLen: 10, minAng: 55 };

const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/**
 * @param {number[][]} pts [x, y, 壓力]（世界座標）
 * @param {number[]|null} ts 每個點的時間（毫秒），沒有就只看長度與角度
 * @param {number} k 縮放（世界座標 × k = 螢幕 px）
 * @returns {number} 要保留的點數（沒有小勾就是 pts.length）
 */
export function hookCut(pts, ts, k, o = HOOK) {
  const n = pts.length;
  if (n < 4) return n;
  const maxL = o.maxLen / k, refL = o.refLen / k, locL = 3 / k, cos = Math.cos(o.minAng * Math.PI / 180);
  const end = pts[n - 1];
  // 從 j 往回量 len 長度，回傳那個點
  const back = (j, len) => { let i = j, r = 0; while (i > 0 && r < len) { r += dist(pts[i - 1], pts[i]); i--; } return [i, r]; };
  const cosOf = (a, b, c) => { // 向量 a→b 和 b→c 的夾角餘弦
    const ax = b[0] - a[0], ay = b[1] - a[1], bx = c[0] - b[0], by = c[1] - b[1];
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    return la && lb ? (ax * bx + ay * by) / (la * lb) : 1;
  };
  let keep = n, best = 1, tail = 0;
  for (let j = n - 2; j >= 1; j--) {
    tail += dist(pts[j], pts[j + 1]);
    if (tail > maxL) break;
    if (ts && ts[n - 1] - ts[j] > o.maxMs) break;
    const [i, r] = back(j, refL);
    if (r < refL * 0.6) break; // 前面太短（點、很短的筆畫）就不處理
    if (dist(pts[j], end) < 1.5 / k) continue; // 尾巴還沒離開轉折點：看不出方向
    // 要在 j 這一點「突然」轉向：遠一點的方向、緊鄰的方向，都和尾巴差很多（平滑的小弧只有遠的差很多）
    const far = cosOf(pts[i], pts[j], end);
    const near = cosOf(pts[back(j, locL)[0]], pts[j], end);
    if (far < cos && near < cos && near < best) { best = near; keep = j + 1; } // 剪在轉得最急的那一點
  }
  return keep;
}
