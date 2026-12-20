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
  if (st.t === 'text') return { id: st.id, z: st.z, t: 'text', r: st.r, s: st.s, c: st.c, f: st.f, b: st.b || '' };
  const o = { id: st.id, z: st.z, t: st.t, c: st.c, s: st.s, p: st.p };
  if (st.by) o.by = st.by; // 'by:s' = 學生在投影端寫的
  return o;
}

// ---------- 文字方塊 ----------
/**
 * 文字方塊（和筆畫存在同一個圖層，一起同步、投影、存回範本）
 * @typedef {{id:string, z:number, t:'text', r:number[], s:string, c:string, f:number, b:string}} TextData
 * r = [x0, y0, x1, y1]（高度依內容自動算好存下來，各裝置不必重新排版也知道範圍）
 * f = 字級（世界座標），b = 樣式：'' 無框、'line' 外框、'y'/'b'/'p'/'g' 便利貼底色
 */
export const TEXT_SIZES = [32, 48, 72];
export const TEXT_BG = { y: '#fff1a6', b: '#d4ebff', p: '#ffd8e8', g: '#d6f3d1' };
export const TEXT_LH = 1.35;
export const textFont = (f) => `${f}px Iansui, "PingFang TC", "Noto Sans TC", sans-serif`;
export const textPad = (st) => (st.b ? st.f * .45 : st.f * .12);
let mctx = null;
const measurer = () => (mctx ||= document.createElement('canvas').getContext('2d'));
/** 依寬度換行：中文逐字、英文以單字為單位（太長的單字再逐字斷） */
export function textLines(s, f, maxW, ctx = measurer()) {
  ctx.font = textFont(f);
  const out = [];
  for (const para of String(s).split('\n')) {
    let line = '';
    const toks = para.match(/[A-Za-z0-9'’_\-.,!?;:%()]+ ?| |[\s\S]/gu) || [];
    for (const t of toks) {
      if (line && ctx.measureText(line + t).width > maxW) {
        out.push(line.trimEnd()); line = '';
        if (t === ' ') continue;
      }
      if (!line && ctx.measureText(t).width > maxW) { // 單一個字太寬（長網址）：逐字斷
        for (const ch of t) { if (line && ctx.measureText(line + ch).width > maxW) { out.push(line); line = ''; } line += ch; }
        continue;
      }
      line += t;
    }
    out.push(line.trimEnd());
  }
  return out;
}
/** 依內容算出方塊高度 */
export function textHeight(st) {
  const pad = textPad(st);
  return textLines(st.s, st.f, Math.max(st.f, st.r[2] - st.r[0] - pad * 2)).length * st.f * TEXT_LH + pad * 2;
}
/** 介面字體是依字元分段載入的：畫字之前確認字形已載入，載入後通知重畫（事件 ts-font） */
const fontAsked = new Set();
function wantFont(st) {
  const f = textFont(st.f);
  try { if (!document.fonts || document.fonts.check(f, st.s)) return; } catch { return; }
  const k = st.s;
  if (fontAsked.has(k)) return;
  fontAsked.add(k);
  document.fonts.load(f, st.s).then(() => dispatchEvent(new Event('ts-font'))).catch(() => { /* ignore */ });
}
/** 匯出、縮圖前先等文字的字形載入 */
export async function loadTextFonts(list) {
  if (!document.fonts) return;
  const txt = (list || []).filter((s) => s.t === 'text').map((s) => s.s).join('');
  if (txt) await document.fonts.load(textFont(40), txt).catch(() => { /* ignore */ });
}
export function paintText(ctx, st, k = 1) {
  const [x0, y0, x1, y1] = st.r, w = x1 - x0, h = y1 - y0, pad = textPad(st);
  ctx.save();
  if (st.b) {
    const rad = Math.min(st.f * .3, w / 6, h / 6);
    ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x0, y0, w, h, rad); else ctx.rect(x0, y0, w, h);
    if (st.b === 'line') { ctx.lineWidth = Math.max(2, st.f * .06); ctx.strokeStyle = st.c; ctx.stroke(); }
    else if (!k) { ctx.fillStyle = TEXT_BG[st.b] || TEXT_BG.y; ctx.fill(); } // 匯出：不畫陰影
    else {
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.16)'; ctx.shadowBlur = st.f * .25 * k; ctx.shadowOffsetY = st.f * .06 * k;
      ctx.fillStyle = TEXT_BG[st.b] || TEXT_BG.y; ctx.fill(); ctx.restore();
    }
  }
  wantFont(st);
  ctx.font = textFont(st.f); ctx.fillStyle = st.c; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  const lh = st.f * TEXT_LH;
  textLines(st.s, st.f, Math.max(st.f, w - pad * 2), ctx).forEach((l, i) => { if (l) ctx.fillText(l, x0 + pad, y0 + pad + lh * (i + .5)); });
  ctx.restore();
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
export function bbox(st) { if (st.t === 'text') return st.r.slice(); let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let i = 0; i < st.p.length; i += 3) { const x = st.p[i], y = st.p[i + 1]; if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; } const m = st.s; return [x0 - m, y0 - m, x1 + m, y1 + m]; }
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
  if (!st.path && st.t === 'text') {
    const r = st.r; st.path = new Path2D(); st.path.rect(r[0], r[1], r[2] - r[0], r[3] - r[1]); st.fill = true; st.box = r.slice();
  }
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
  if (st.t === 'text') paintText(ctx, st, Math.abs(ctx.getTransform?.().a || 1));
  else if (st.t === 'hl') {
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
 * 依原型的順序畫一個圖層：先畫文字方塊（最下面，可以在上面書寫），再畫螢光筆，最後原子筆。
 * @param {(s:any)=>boolean} [vis] 可見判斷（視窗裁切、移動中隱藏）
 */
export function paintLayer(ctx, strokes, vis) {
  for (const s of strokes) if (s.t === 'text' && (!vis || vis(s))) paint(ctx, s);
  for (const s of strokes) if (s.t === 'hl' && (!vis || vis(s))) paint(ctx, s);
  for (const s of strokes) if (s.t === 'pen' && (!vis || vis(s))) paint(ctx, s);
}
