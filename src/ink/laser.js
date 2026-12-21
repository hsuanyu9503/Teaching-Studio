// 雷射筆：畫的時候發光、過一下就自己淡掉，不留下筆跡（不存檔、不能復原）。
// iPad 與投影端共用同一套畫法；座標是頁面的世界座標，時間用各自的 performance.now()。
export const LASER_COLORS = ['#ff2d2d', '#22c55e', '#3b82f6'];
export const LASER_FADE = 700; // 軌跡多久淡掉（ms）

/**
 * 一條雷射軌跡。pts: [x, y, t][]（t = performance.now()）
 * @returns {{pts:number[][], down:boolean, c:string, m:'trail'|'dot', upAt:number}}
 */
export function laserTrail(c, m) { return { pts: [], down: true, c, m, upAt: 0 }; }

/** 移除淡掉的點；回傳這條軌跡是否還看得到 */
export function laserAlive(tr, now) {
  if (tr.m === 'dot') return tr.down || now - tr.upAt < 350;
  let i = 0; while (i < tr.pts.length - 1 && now - tr.pts[i][2] > LASER_FADE) i++;
  if (i) tr.pts.splice(0, i);
  if (tr.down) return true;
  return tr.pts.length > 0 && now - tr.pts[tr.pts.length - 1][2] < LASER_FADE;
}

/**
 * 畫雷射軌跡。k = 目前的縮放（世界座標 → 螢幕像素），讓線寬在螢幕上固定。
 * @param {CanvasRenderingContext2D} c
 */
export function paintLaser(c, tr, now, k) {
  // 投影端的點帶「之後才要播放」的時間：只畫到現在為止的點，筆尖在前後兩點之間內插，移動才會平順
  let p = tr.pts, n = p.length;
  while (n && p[n - 1][2] > now) n--;
  if (!n) return;
  if (n < p.length) {
    const a = p[n - 1], b = p[n], f = (now - a[2]) / Math.max(1, b[2] - a[2]);
    p = p.slice(0, n); p.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, now]);
  } else if (tr.ex && tr.down && n > 1 && now > (tr.known ?? Infinity)) {
    // 資料還沒到（網路慢了一下）：照最後的速度往前推一點，最多 tr.ex 毫秒，筆尖不會停住。
    // 已經知道筆停住了（tr.known 之前都沒有新的點）就不推
    const a = p[n - 2], b = p[n - 1], dt = Math.min(tr.ex, now - Math.max(b[2], tr.known)), span = b[2] - a[2];
    if (dt > 0 && span > 0 && span < 120 && tr.known - b[2] < 40) { const f = dt / span; p = p.slice(); p.push([b[0] + (b[0] - a[0]) * f, b[1] + (b[1] - a[1]) * f, now]); }
  }
  const last = p[p.length - 1];
  c.save();
  c.lineCap = 'round'; c.lineJoin = 'round';
  if (tr.m === 'trail' && p.length > 1) {
    // 外圈光暈（顏色、半透明）→ 中間顏色 → 最裡面白色亮芯；越舊越淡。
    // 依新舊分成幾段，每段畫成一條連續的線（一小段一小段畫，接點重疊會變成一顆顆的珠子）
    const B = 10, groups = [];
    let g = null;
    for (let i = 1; i < p.length; i++) {
      const b = Math.min(B - 1, Math.floor(Math.max(0, now - p[i][2]) / LASER_FADE * B));
      if (b >= B - 1 && now - p[i][2] > LASER_FADE) { g = null; continue; }
      if (!g || g.b !== b) { g = { b, pts: [p[i - 1]] }; groups.push(g); }
      g.pts.push(p[i]);
    }
    const passes = [[14, tr.c, .28], [6, tr.c, .95], [2.2, '#fff', .9]];
    for (const [w, col, a0] of passes) {
      c.strokeStyle = col; c.lineWidth = w / k;
      for (const gr of groups) {
        c.globalAlpha = a0 * (1 - (gr.b + .5) / B);
        curve(c, gr.pts);
        c.stroke();
      }
    }
  }
  // 筆尖的圓點（放開後淡掉）
  const fade = tr.down ? 1 : Math.min(1, Math.max(0, 1 - (now - tr.upAt) / (tr.m === 'dot' ? 350 : 250)));
  if (fade > .01) {
    c.globalAlpha = .3 * fade; c.fillStyle = tr.c;
    c.beginPath(); c.arc(last[0], last[1], 13 / k, 0, 7); c.fill();
    c.globalAlpha = fade;
    c.beginPath(); c.arc(last[0], last[1], 6 / k, 0, 7); c.fill();
    c.fillStyle = '#fff'; c.globalAlpha = .9 * fade;
    c.beginPath(); c.arc(last[0], last[1], 2.4 / k, 0, 7); c.fill();
  }
  c.restore();
}

/** 經過各點中點的二次曲線：轉彎處圓滑、沒有折角（頭尾仍在原本的點上） */
function curve(c, q) {
  c.beginPath(); c.moveTo(q[0][0], q[0][1]);
  if (q.length < 3) { for (let i = 1; i < q.length; i++) c.lineTo(q[i][0], q[i][1]); return; }
  for (let i = 1; i < q.length - 1; i++) c.quadraticCurveTo(q[i][0], q[i][1], (q[i][0] + q[i + 1][0]) / 2, (q[i][1] + q[i + 1][1]) / 2);
  const z = q[q.length - 1]; c.lineTo(z[0], z[1]);
}
