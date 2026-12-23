// 老師端：把目前頁面送到投影端。
// 由編輯畫面每一幀呼叫 tick()（不在筆的事件裡做任何網路工作，書寫手感不受影響）。
// 只送：目前頁面的資訊、這頁的筆畫（新增／刪除的差異）、正在畫的那一筆、放大時的可視範圍。
// PDF 本身不送，投影端從雲端硬碟讀。
//
// /rooms/<uid> = {
//   on: true,                       投影中
//   page: { id, type, fileId, index, w, h, bg, mid, lid,
//           b: { <strokeId>: stroke },   範本筆跡（上課模式時唯讀墊在下面）
//           s: { <strokeId>: stroke },   目前圖層的筆跡（不含老師專用）
//           k: { <maskId>: {r, c, l, o} } }, 遮罩（o = 已掀開）
//   live: { t, c, s, p } | null,     正在畫的筆畫
//   laser: { id, c, m, d, n, p:[x,y,t,…] } | null   雷射筆（不存檔，獨立通道 PUT，每 25ms）：id 每一筆換新、c 顏色、
//                                    m trail|dot、d 1 = 筆還壓著、n = 送出當下 iPad 的時間、p = 最近 0.4 秒的點（t 是 iPad 的時間）
//   view: [x0, y0, x1, y1] | null,   老師放大時看到的範圍（世界座標）
//   tool: { timer: {run, ms, done} | null,  課堂工具：倒數計時（ms = 送出當下的剩餘時間）
//           show: {k:'pick', id, who, pool} | {k:'groups', id, groups} | null } | null
//   link: { id, u, l, w?,                   老師在投影端打開的連結（投影端以內嵌畫面顯示；w=1：開新視窗，給不允許內嵌的網站）
//           q?: { <n>: { a, v? } },         iPad 的影片遙控指令，投影端依 n 順序執行
//           st?: { id, q, t, d, p, m, v } } | null   投影端回報的影片狀態（已執行到第幾個指令、秒數、長度、播放中、靜音、音量）
//   area: { pid, r:[x0,y0,x1,y1] } | null   學生書寫區（老師在 iPad 拉出來的範圍；投影端只在這頁、這個範圍裡接受書寫）
//   stu: { add: { <strokeId>: {…stroke, by:'s', pid} },   投影端寫的學生筆畫，iPad 收進本班圖層後刪掉這筆（確認）
//          del: { <strokeId>: pid } }                    投影端擦掉的學生筆畫，iPad 刪除後同樣刪掉這筆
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
const maskOut = (k, open) => ({ r: k.r.map((x) => Math.round(x)), c: k.c, l: k.l || '', o: !!open });
const maskSig = (k, open) => `${k.r.join(',')}|${k.c}|${k.l || ''}|${open ? 1 : 0}`;

export function createCaster() {
  const w = fb.createWriter();
  let pageId = null, dirty = true;
  let sentS = new Map(), sentB = new Map(), sentK = new Map();
  let liveOn = false, liveT = 0, liveLen = -1;
  let viewKey = '', viewT = 0;
  let laserKey = '', laserT = 0, laserIds = new WeakMap(), laserN = 0, laserDown = false;
  const lw = fb.createFastWriter('laser'); // 雷射筆走自己的通道，不跟筆跡排隊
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
     *   masks:any[], isOpen:(id:string)=>boolean,
     *   drawing:{st:any, pts:number[][]}|null, laser?:any, view:number[]|null}} st
     */
    tick(st) {
      const up = {};
      const t = performance.now();
      if (st.page.id !== pageId) {
        pageId = st.page.id;
        const k = {};
        sentK = new Map();
        for (const m of st.masks || []) { const o = st.isOpen(m.id); k[m.id] = maskOut(m, o); sentK.set(m.id, maskSig(m, o)); }
        up.page = { ...pageMeta(st.page, st.mid, st.lid), b: obj(st.base), s: obj(st.strokes), k };
        sentS = new Map((st.strokes || []).map((s) => [s.id, s]));
        sentB = new Map((st.base || []).map((s) => [s.id, s]));
        up.live = null; liveOn = false;
        if (laserKey) { lw.final(null); laserKey = ''; }
        viewKey = ''; dirty = false;
      } else if (dirty) {
        dirty = false;
        sentS = diff('page/s', st.strokes, sentS, up);
        sentB = diff('page/b', st.base, sentB, up);
        const now = new Map();
        for (const m of st.masks || []) {
          const o = st.isOpen(m.id), sig = maskSig(m, o);
          now.set(m.id, sig);
          if (sentK.get(m.id) !== sig) up[`page/k/${m.id}`] = maskOut(m, o);
        }
        for (const id of sentK.keys()) if (!now.has(id)) up[`page/k/${id}`] = null;
        sentK = now;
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
      // 雷射筆：每 25ms 最多送一次最近 0.4 秒的點（投影端用 t 去掉重複的點，掉一兩次也不會斷線）。
      // 走獨立的通道、可以同時送好幾個請求，網路慢的時候也不會一大批一大批地到
      const L = st.laser;
      if (L && L.pts.length) {
        if (!laserIds.has(L)) laserIds.set(L, ++laserN + '-' + Math.round(t));
        // 筆壓著但沒移動時也每 25ms 送一次：投影端才知道「筆停住了」，不是網路慢了
        const last = L.pts[L.pts.length - 1], key = `${laserIds.get(L)}|${last[2]}|${L.down ? 'd' + Math.floor(t / 25) : 'u'}`;
        const upNow = laserDown && !L.down;
        if (key !== laserKey && (t - laserT > 25 || upNow)) {
          const p = [];
          for (const q of L.pts) if (t - q[2] < 400) p.push(Math.round(q[0] * 10) / 10, Math.round(q[1] * 10) / 10, Math.round(q[2]));
          if (!p.length) p.push(Math.round(last[0] * 10) / 10, Math.round(last[1] * 10) / 10, Math.round(last[2]));
          const v = { id: laserIds.get(L), c: L.c, m: L.m, d: L.down ? 1 : 0, n: Math.round(t), p };
          if (L.down) lw.send(v); else lw.final(v); // 放開：等前面的送完再送，才不會被舊的蓋掉
          laserKey = key; laserT = t; laserDown = L.down;
        }
      } else if (laserKey) { lw.final(null); laserKey = ''; laserDown = false; }
      // 放大的範圍
      const vk = st.view ? st.view.map((x) => Math.round(x)).join(',') : '';
      if (vk !== viewKey && t - viewT > 120) { up.view = st.view ? st.view.map((x) => Math.round(x)) : null; viewKey = vk; viewT = t; }
      if (Object.keys(up).length) w.update(up);
    },
    /** 課堂工具（計時器、抽籤、分組結果） */
    tool(st) { w.update({ tool: st && (st.timer || st.show) ? st : null }); },
    /** 在投影端打開連結（null = 關閉） */
    link(st) { w.update({ link: st ? { id: st.id, u: st.u, l: st.l || '', ...(st.w ? { w: 1 } : {}) } : null }); },
    /** 投影端的影片播放／暫停（n 每次加一，投影端看到新的 n 才執行） */
    linkCmd(id, a, n) { w.update({ 'link/cmd': { id, a, n } }); },
    /** 影片遙控指令（依序執行）：a = play|pause|seek|restart|mute|unmute|vol，v = 秒數或音量 */
    linkQ(n, a, v) { w.update({ [`link/q/${n}`]: v == null ? { a } : { a, v } }); },
    /** 學生書寫區（null = 關閉） */
    area(a) { w.update({ area: a ? { pid: a.pid, r: a.r.map((x) => Math.round(x)) } : null }); },
    /** 其他寫入（例如確認已收到學生筆跡：stu/add/<id> = null） */
    write(map) { w.update(map); },
    /** 停止投影：投影端回到等待畫面 */
    stop() { w.update({ on: false, page: null, live: null, laser: null, view: null, tool: null, link: null, area: null, stu: null, ts: Date.now() }); setTimeout(() => w.stop(), 3000); },
  };
}

/** 開始投影（已登入 Firebase 時） */
export function start() { setWanted(true); return createCaster(); }
export function stopWanted() { setWanted(false); }
