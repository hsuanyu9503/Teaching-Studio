// 老師端：把目前頁面送到投影端。
// 由編輯畫面每一幀呼叫 tick()（不在筆的事件裡做任何網路工作，書寫手感不受影響）。
// 只送：目前頁面的資訊、這頁的筆畫（新增／刪除的差異）、正在畫的那一筆、放大時的可視範圍。
// PDF 本身不送，投影端從雲端硬碟讀。
//
// /rooms/<uid> = {
//   on: true,                       投影中
//   page: { id, type, fileId, index, w, h, bg, mid, lid,
//           b: { <strokeId>: stroke },   範本筆跡（上課模式時唯讀墊在下面）
//           s: { <strokeId>: stroke } }, 目前圖層的筆跡
//   live: { t, c, s, p } | null,     正在畫的筆畫
//   view: [x0, y0, x1, y1] | null,   老師放大時看到的範圍（世界座標）
//   ts }
import * as fb from './fb.js';
import { toData } from '../ink/stroke.js';

const KEY = 'ts-cast';
export const wanted = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
const setWanted = (v) => { try { localStorage.setItem(KEY, v ? '1' : '0'); } catch { /* ignore */ } };

function pageMeta(pg, mid, lid) {
  const o = { id: pg.id, type: pg.type, w: pg.w, h: pg.h, mid, lid: lid || null };
  if (pg.type === 'pdf') { o.fileId = pg.fileId; o.index = pg.index; } else o.bg = pg.bg || 'blank';
  return o;
}
const obj = (arr) => { const o = {}; for (const s of arr || []) o[s.id] = toData(s); return o; };

export function createCaster() {
  const w = fb.createWriter();
  let pageId = null, dirty = true;
  let sentS = new Map(), sentB = new Map();
  let liveOn = false, liveT = 0, liveLen = -1;
  let viewKey = '', viewT = 0;
  w.update({ on: true, ts: Date.now() });

  function diff(prefix, arr, sent, up) {
    const now = new Map();
    for (const s of arr || []) {
      now.set(s.id, s);
      if (sent.get(s.id) !== s) up[`${prefix}/${s.id}`] = toData(s);
    }
    for (const id of sent.keys()) if (!now.has(id)) up[`${prefix}/${id}`] = null;
    return now;
  }

  return {
    get error() { return w.error; },
    markDirty() { dirty = true; },
    /**
     * @param {{page:any, mid:string, lid:string|null, strokes:any[], base:any[]|undefined,
     *   drawing:{st:any, pts:number[][]}|null, view:number[]|null}} st
     */
    tick(st) {
      const up = {};
      const t = performance.now();
      if (st.page.id !== pageId) {
        pageId = st.page.id;
        up.page = { ...pageMeta(st.page, st.mid, st.lid), b: obj(st.base), s: obj(st.strokes) };
        sentS = new Map((st.strokes || []).map((s) => [s.id, s]));
        sentB = new Map((st.base || []).map((s) => [s.id, s]));
        up.live = null; liveOn = false;
        viewKey = ''; dirty = false;
      } else if (dirty) {
        dirty = false;
        sentS = diff('page/s', st.strokes, sentS, up);
        sentB = diff('page/b', st.base, sentB, up);
      }
      // 正在畫的筆畫：每 70ms 最多送一次
      const d = st.drawing;
      if (d && d.pts.length) {
        if (d.pts.length !== liveLen && t - liveT > 70) {
          const p = []; for (const q of d.pts) p.push(q[0], q[1], q[2]);
          up.live = { t: d.st.t, c: d.st.c, s: d.st.s, p };
          liveOn = true; liveT = t; liveLen = d.pts.length;
        }
      } else if (liveOn) { up.live = null; liveOn = false; liveLen = -1; }
      // 放大的範圍
      const vk = st.view ? st.view.map((x) => Math.round(x)).join(',') : '';
      if (vk !== viewKey && t - viewT > 120) { up.view = st.view ? st.view.map((x) => Math.round(x)) : null; viewKey = vk; viewT = t; }
      if (Object.keys(up).length) w.update(up);
    },
    /** 停止投影：投影端回到等待畫面 */
    stop() { w.update({ on: false, page: null, live: null, view: null, ts: Date.now() }); setTimeout(() => w.stop(), 3000); },
  };
}

/** 開始投影（已登入 Firebase 時） */
export function start() { setWanted(true); return createCaster(); }
export function stopWanted() { setWanted(false); }
