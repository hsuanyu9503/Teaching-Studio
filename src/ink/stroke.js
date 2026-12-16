// 筆畫的幾何與繪製。直接移植自通過手感測試的書寫原型（MJ6jndPLiTJSmzQqSFvxVy），
// 參數（thinning / smoothing / streamline、螢光筆透明度與 multiply）都不要隨意更動。
import { getStroke } from 'perfect-freehand';
import { uid, nextZ } from '../lib/ids.js';

export const PALETTE = {
  pen: ['#1a1a1a', '#1f4fd1', '#d62828', '#1b8a3a', '#e07b00', '#7b2cbf'],
  hl: ['#ffe14d', '#86f08a', '#ff9bdc', '#8fd3ff', '#ffb35c'],
};
export const SIZES = { pen: [2.2, 3.6, 6], hl: [14, 22, 34], eraser: [8, 18, 36] };

/**
 * 筆畫（存檔格式，世界座標＝頁面座標）
 * @typedef {{id:string, z:number, t:'pen'|'hl', c:string, s:number, p:number[]}} StrokeData
 * p 是扁平陣列 [x, y, 壓力, x, y, 壓力, ...]
 * 執行期另外掛上 path / fill / box 快取，存檔時會去掉。
 */

export function mk(t, c, s, p, z, id) {
  return { id: id || uid(), z: z ?? nextZ(), t, c, s, p };
}
export function toData(st) {
  return { id: st.id, z: st.z, t: st.t, c: st.c, s: st.s, p: st.p };
}

// ---------- geometry ----------
export const ptSeg = (px, py, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy; let t = l ? ((px - ax) * dx + (py - ay) * dy) / l : 0; t = t < 0 ? 0 : t > 1 ? 1 : t; const x = ax + t * dx - px, y = ay + t * dy - py; return Math.sqrt(x * x + y * y); };
const cross = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
export const segSeg = (a, b, c, d) => {
  const d1 = cross(c[0], c[1], d[0], d[1], a[0], a[1]), d2 = cross(c[0], c[1], d[0], d[1], b[0], b[1]), d3 = cross(a[0], a[1], b[0], b[1], c[0], c[1]), d4 = cross(a[0], a[1], b[0], b[1], d[0], d[1]);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(ptSeg(a[0], a[1], c[0], c[1], d[0], d[1]), ptSeg(b[0], b[1], c[0], c[1], d[0], d[1]), ptSeg(c[0], c[1], a[0], a[1], b[0], b[1]), ptSeg(d[0], d[1], a[0], a[1], b[0], b[1]));
};
export const inPoly = (x, y, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };

// ---------- stroke model ----------
export function ptsOf(st) { const a = []; for (let i = 0; i < st.p.length; i += 3) a.push([st.p[i], st.p[i + 1], st.p[i + 2]]); return a; }
export function bbox(st) { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let i = 0; i < st.p.length; i += 3) { const x = st.p[i], y = st.p[i + 1]; if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; } const m = st.s; return [x0 - m, y0 - m, x1 + m, y1 + m]; }
export const penOpts = (size, last) => ({ size, thinning: .32, smoothing: .6, streamline: .28, simulatePressure: false, last, start: { taper: 0, cap: true }, end: { taper: 0, cap: true } });
/** perfect-freehand 外框 → SVG path 字串（畫面與匯出 PDF 共用，確保一模一樣） */
export function outlineD(o) {
  const n = o.length; if (n < 3) return null;
  let d = `M${o[0][0].toFixed(2)},${o[0][1].toFixed(2)}Q`;
  for (let i = 0; i < n; i++) { const a = o[i], b = o[(i + 1) % n]; d += `${a[0].toFixed(2)},${a[1].toFixed(2)} ${((a[0] + b[0]) / 2).toFixed(2)},${((a[1] + b[1]) / 2).toFixed(2)} `; }
  return d + 'Z';
}
export function outlinePath(o) {
  const d = outlineD(o);
  return d ? new Path2D(d) : null;
}
/** 與 linePath 相同的曲線，輸出成 SVG path 字串（螢光筆與無法算外框的筆畫用） */
export function lineD(pts) {
  if (!pts.length) return '';
  const f = (v) => v.toFixed(2);
  let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
  if (pts.length === 1) return d + `L${f(pts[0][0] + .01)},${f(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1]; d += `Q${f(a[0])},${f(a[1])} ${f((a[0] + b[0]) / 2)},${f((a[1] + b[1]) / 2)}`; }
  const l = pts[pts.length - 1];
  return d + `L${f(l[0])},${f(l[1])}`;
}
/** 筆畫的向量描述：{fill:SVG path} 或 {stroke:SVG path, width} */
export function strokeVector(st) {
  const pts = ptsOf(st);
  if (st.t === 'pen') { const d = outlineD(getStroke(pts, penOpts(st.s, true))); if (d) return { fill: d }; }
  return { stroke: lineD(pts), width: st.s };
}
export function linePath(pts) {
  const p = new Path2D(); if (!pts.length) return p;
  p.moveTo(pts[0][0], pts[0][1]);
  if (pts.length === 1) { p.lineTo(pts[0][0] + .01, pts[0][1]); return p; }
  for (let i = 1; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1]; p.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); }
  const l = pts[pts.length - 1]; p.lineTo(l[0], l[1]); return p;
}
export function geom(st) {
  if (!st.path) {
    const pts = ptsOf(st);
    st.fill = false;
    if (st.t === 'pen') { const o = outlinePath(getStroke(pts, penOpts(st.s, true))); if (o) { st.path = o; st.fill = true; } }
    if (!st.path) st.path = linePath(pts);
    st.box = bbox(st);
  }
  return st;
}
export function paint(ctx, st, liveMode) {
  geom(st);
  if (st.t === 'hl') {
    ctx.save(); ctx.globalAlpha *= .5; if (!liveMode) ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = st.c; ctx.lineWidth = st.s; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(st.path); ctx.restore();
  } else if (st.fill) { ctx.fillStyle = st.c; ctx.fill(st.path); }
  else { ctx.strokeStyle = st.c; ctx.lineWidth = st.s; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(st.path); }
}
/** 書寫中（還沒放開筆）的即時預覽，含預測點 */
export function paintLive(ctx, st, pts) {
  if (st.t === 'pen') { const o = outlinePath(getStroke(pts, penOpts(st.s, false))); if (o) { ctx.fillStyle = st.c; ctx.fill(o); } }
  else paint(ctx, { t: st.t, c: st.c, s: st.s, p: [], path: linePath(pts), box: [0, 0, 0, 0] }, true);
}
/**
 * 依原型的順序畫一個圖層：先畫螢光筆（在下），再畫原子筆。
 * @param {(s:any)=>boolean} [vis] 可見判斷（視窗裁切、移動中隱藏）
 */
export function paintLayer(ctx, strokes, vis) {
  for (const s of strokes) if (s.t === 'hl' && (!vis || vis(s))) paint(ctx, s);
  for (const s of strokes) if (s.t !== 'hl' && (!vis || vis(s))) paint(ctx, s);
}
