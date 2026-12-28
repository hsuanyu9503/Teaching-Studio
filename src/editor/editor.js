// 教材編輯畫面：PDF/空白頁 + 書寫。
// 書寫輸入（Pointer Events、getCoalescedEvents、getPredictedEvents、雙層 canvas、手勢）
// 移植自通過手感測試的原型，修改時請以「書寫手感不可退步」為第一原則。
import { PALETTE, SIZES, mk, toData, geom, paint, paintLive, paintLayer, ptSeg, segSeg, inPoly, TEXT_SIZES, TEXT_BG, TEXT_LH, textPad, textHeight } from '../ink/stroke.js';
import { hookCut } from '../ink/hook.js';
import { LASER_COLORS, laserTrail, laserAlive, paintLaser } from '../ink/laser.js';
import { seeZ, uid, nextZ } from '../lib/ids.js';
import { renderPdf, cancelRender, freeCanvas, closeAll, MAX_AREA } from '../pdf/pdf.js';
import * as store from '../lib/store.js';
import { paintRuling, clearThumbCache } from './pagepaint.js';
import { createSidebar } from './sidebar.js';
import { confirmDialog, menuDialog, openDialog, promptDialog, toast, hideToast, saveFileDialog } from '../ui/dialog.js';
import { ICONS } from '../ui/icons.js';
import * as cloud from '../sync/sync.js';
import * as auth from '../sync/auth.js';
import * as fb from '../live/fb.js';
import * as cast from '../live/cast.js';
import * as tools from '../tools/tools.js';
import { createNotes } from './notes.js';
import { createWebLayer } from './weblayer.js';
import { getTheme, setTheme, THEME_OPTS } from '../ui/theme.js';

const PREF_KEY = 'ts-prefs-v1';

function loadPrefs() {
  const d = { pencilOnly: true, side: false, ring: true, hand: 'right' };
  try { return { ...d, ...JSON.parse(localStorage.getItem(PREF_KEY) || '{}') }; } catch { return d; }
}
function savePrefs(p) { try { localStorage.setItem(PREF_KEY, JSON.stringify(p)); } catch { /* ignore */ } }

const TEMPLATE = `
<div id="board"><canvas id="scene"></canvas><canvas id="live"></canvas></div>
<div id="bar" role="toolbar" aria-label="書寫工具">
  <button id="b-home" aria-label="回到教材庫" title="教材庫">${ICONS.home}</button>
  <button id="b-side" aria-label="頁面縮圖" title="頁面縮圖">${ICONS.pages}</button>
  <button id="b-ctx" class="ctx" aria-label="切換備課或上課班級" title="備課／上課"></button>
  <span class="sep"></span>
  <button id="b-priv" aria-label="老師專用筆跡（投影看不到）" aria-pressed="false" title="老師專用：寫的東西投影端看不到">${ICONS.eye}</button>
  <button id="t-pen" data-tool="pen" aria-label="原子筆 (P)" title="原子筆">${ICONS.pen}</button>
  <button id="t-hl" data-tool="hl" aria-label="螢光筆 (H)" title="螢光筆">${ICONS.hl}</button>
  <button id="t-eraser" data-tool="eraser" aria-label="橡皮擦 (E)" title="橡皮擦">${ICONS.eraser}</button>
  <button id="t-lasso" data-tool="lasso" aria-label="套索選取 (L)" title="套索選取">${ICONS.lasso}</button>
  <button id="t-text" data-tool="text" aria-label="文字方塊 (T)" title="文字方塊">${ICONS.text}</button>
  <button id="t-mask" data-tool="mask" aria-label="遮罩 (M)" title="遮罩">${ICONS.mask}</button>
  <button id="t-laser" data-tool="laser" aria-label="雷射筆 (R)" title="雷射筆：指給學生看，過一下就消失">${ICONS.laser}</button>
  <span class="sep"></span>
  <div id="vary"></div>
  <span class="sep"></span>
  <button id="undo" aria-label="復原" title="復原 (⌘Z)">${ICONS.undo}</button>
  <button id="redo" aria-label="重做" title="重做 (⇧⌘Z)">${ICONS.redo}</button>
  <button id="b-cast" aria-label="投影" title="投影">${ICONS.cast}</button>
  <button id="more" aria-label="設定" title="設定">${ICONS.more}</button>
</div>
<aside id="side" hidden aria-label="頁面">
  <div id="thumbs" role="list"></div>
  <div id="side-act">
    <button id="p-add" title="新增頁面：空白頁、圖片或 PDF" aria-label="新增頁面" aria-haspopup="menu" aria-expanded="false">${ICONS.addPage}</button>
    <button id="p-del" title="刪除這頁" aria-label="刪除頁面">${ICONS.trash}</button>
  </div>
</aside>
<div id="add-pop" hidden role="menu" aria-label="新增頁面">
  <button id="p-blank" role="menuitem">${ICONS.addPage}<span>空白頁</span></button>
  <label id="p-img" role="menuitem">${ICONS.image}<span>圖片<small>可一次選多張</small></span><input type="file" accept="image/*" multiple hidden></label>
  <label id="p-pdf" role="menuitem">${ICONS.pdf}<span>PDF<small>選要加入的頁面</small></span><input type="file" accept="application/pdf,.pdf" hidden></label>
</div>
<div id="nav">
  <button id="pg-prev" aria-label="上一頁">${ICONS.prev}</button>
  <span id="pg-num" aria-live="polite"></span>
  <button id="pg-next" aria-label="下一頁">${ICONS.next}</button>
</div>
<div id="selbar"><button id="s-edit">編輯文字</button><button id="s-open">掀開</button><button id="s-label">標籤</button><button id="s-copy">複製</button><button id="s-del">刪除</button></div>
<textarea id="txt-ed" hidden aria-label="文字方塊內容" autocomplete="off"></textarea>
<div id="txt-pop" hidden role="menu" aria-label="文字方塊樣式"></div>
<button id="zoom" aria-label="重設縮放">100%</button>
<button id="b-note" aria-label="這一頁的備註" title="備註">${ICONS.note}<span>備註</span></button>
<div id="area-bar" hidden></div>
<div id="link-live" hidden><div class="ll-row"><span></span><button id="link-ipad" hidden>在 iPad 上看</button><button id="link-close">關閉，回到白板</button></div><div class="ll-yt" hidden>
  <button data-y="back" aria-label="倒退 10 秒"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/><text x="12" y="15.5" text-anchor="middle">10</text></svg></button><button data-y="play" class="ll-play" aria-label="播放／暫停"></button><button data-y="fwd" aria-label="快轉 10 秒"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v4h-4"/><text x="12" y="15.5" text-anchor="middle">10</text></svg></button>
  <span class="ll-time">0:00</span><input class="ll-seek" type="range" min="0" max="0" step="1" value="0" aria-label="影片進度" disabled><span class="ll-dur">--:--</span>
  <button data-y="mute" class="ll-mute" aria-label="靜音"></button><input class="ll-vol" type="range" min="0" max="100" step="1" value="100" aria-label="音量">
  <button data-y="restart" class="ll-txt">從頭</button></div></div>
<button id="b-tools" aria-label="課堂工具：計時、抽籤、分組" title="課堂工具"></button>
<div id="ring" hidden aria-label="工具轉盤">
  <svg class="ring-band" aria-hidden="true"><path/></svg>
  <button data-ring="color" aria-label="顏色"><b class="ring-color"></b></button>
  <button data-ring="size" aria-label="粗細"><b class="ring-size"></b></button>
  <button data-ring="pen" aria-label="原子筆">${ICONS.pen}<i></i></button>
  <button data-ring="hl" aria-label="螢光筆">${ICONS.hl}<i></i></button>
  <button data-ring="eraser" aria-label="橡皮擦">${ICONS.eraser}</button>
  <button data-ring="lasso" aria-label="套索選取">${ICONS.lasso}</button>
  <button data-ring="undo" aria-label="復原">${ICONS.undo}</button>
  <div class="ring-sub" hidden><svg class="ring-band" aria-hidden="true"><path/></svg><div class="ring-opts"></div></div>
</div>
<div id="panel" role="dialog" aria-label="設定">
  <h2>設定</h2>
  <div class="row"><label for="o-pencil">只用 Apple Pencil 書寫<small>開啟時手指只負責拖動、縮放與翻頁，手掌碰到螢幕也不會畫出線</small></label><input type="checkbox" id="o-pencil"></div>
  <div class="row"><label for="o-ring">筆尖停住叫出工具轉盤<small>Pencil 點在畫面上不動約半秒，筆尖旁會出現工具轉盤；往要的工具滑過去放開，或放開後再點選</small></label><input type="checkbox" id="o-ring"></div>
  <div class="row"><span>轉盤出現在筆尖的<small>右手寫字放左邊，才不會被手擋住</small></span><div class="seg" id="o-hand"><button data-v="right">左側</button><button data-v="left">右側</button></div></div>
  <div class="row"><span>外觀<small>紙面一律是白色，深色只改變周圍的介面</small></span><div class="seg" id="o-theme">${THEME_OPTS.map(([v, l]) => `<button data-v="${v}">${l}</button>`).join('')}</div></div>
  <div class="row" id="o-bg-row"><span>這一頁的背景</span><div class="seg" id="o-bg"><button data-v="blank">空白</button><button data-v="grid">方格</button><button data-v="lines">橫線</button></div></div>
  <div class="row"><span id="stats"></span><button class="danger" id="o-clear">清除此頁筆跡</button></div>
  <div class="row"><span>匯出<small id="o-export-hint">整份教材含筆跡匯出成 PDF，可存到「檔案」或傳給學生</small></span><button id="o-export">匯出 PDF</button></div>
  <p id="note"></p>
</div>`;

/**
 * 開啟一份教材。回傳關閉函式。
 * 備課模式：編輯範本圖層 `tpl`。
 * 上課模式（classId）：範本筆跡唯讀墊在下面，只寫入這個班的圖層 `lesson:<id>`；
 * 上課時插入的空白頁只屬於這個班，可「存回範本」。
 * @param {HTMLElement} root
 * @param {string} materialId
 * @param {{onExit:()=>void, onSwitch:(classId:string|null)=>void}} hooks
 * @param {{classId?:string|null}} [opts]
 */
export async function openEditor(root, materialId, hooks, opts = {}) {
  const m = await store.getMaterial(materialId);
  if (!m) throw new Error('找不到這份教材');
  const cls = opts.classId ? await store.getClass(opts.classId) : null;
  if (opts.classId && !cls) throw new Error('找不到這個班級');
  const lesson = cls ? await store.getLesson(m.id, cls.id) : null;
  const LAYER = lesson ? store.lessonLayer(lesson.id) : store.LAYER_TEMPLATE;
  const inkMap = await store.loadInk(m.id, LAYER);
  const baseInk = lesson ? await store.loadInk(m.id, store.LAYER_TEMPLATE) : null; // 上課時墊在下面的範本筆跡（唯讀）
  // 老師專用筆跡（投影端看不到）：備課寫在範本的，上課寫在本班的；上課時範本的老師筆跡唯讀墊在下面
  const PRIV = store.privLayer(lesson?.id || null);
  const privMap = await store.loadInk(m.id, PRIV);
  const basePriv = lesson ? await store.loadInk(m.id, store.privLayer(null)) : null;
  // 遮罩：備課時建立（範本），上課時只能掀開／蓋回，掀開狀態各班分開存在 lesson.open
  const MASK = store.MASK_LAYER;
  const maskMap = await store.loadInk(m.id, MASK);
  // 備註：跟著範本（上課時也可以改，所有班共用）
  const NOTE = store.NOTE_LAYER;
  const noteMap = await store.loadInk(m.id, NOTE);
  for (const mp of [inkMap, baseInk, privMap, basePriv, maskMap, noteMap]) if (mp) for (const arr of mp.values()) for (const s of arr) seeZ(s.z);
  /** 圖層 id → 這份教材在記憶體裡的 Map<pageId, 紀錄[]> */
  const layerMaps = new Map([[LAYER, inkMap], [PRIV, privMap], [MASK, maskMap], [NOTE, noteMap]]);
  if (lesson) { layerMaps.set(store.LAYER_TEMPLATE, baseInk); layerMaps.set(store.privLayer(null), basePriv); }
  const LID = { ink: LAYER, priv: PRIV, mask: MASK, note: NOTE }; // 操作用的簡稱 → 圖層 id
  const prepOpen = new Set(); // 備課時預覽掀開的遮罩（不存檔）
  let prepHint = false;
  const owner = lesson || m; // 存放頁面清單／上次頁面的紀錄
  const isLessonPage = (pg) => !!lesson && lesson.pages.includes(pg);
  let pages = store.mergePages(m, lesson);

  root.innerHTML = TEMPLATE;
  root.className = 'editor';
  const $ = (id) => root.querySelector('#' + id);
  const ac = new AbortController();
  const sig = { signal: ac.signal };
  const on = (t, ev, fn, opts) => t.addEventListener(ev, fn, { ...sig, ...(opts || {}) });

  const board = $('board');
  const scene = $('scene'), live = $('live');
  const sctx = scene.getContext('2d');
  const lctx = live.getContext('2d', { desynchronized: true }) || live.getContext('2d');
  const bar = $('bar'), side = $('side');

  const prefs = loadPrefs();
  let pageIdx = Math.max(0, pages.findIndex((p) => p.id === owner.lastPageId));
  let page = pages[pageIdx];
  let strokes = [];
  const stacks = new Map(); // pageId -> {u:[], r:[]}
  let W = 0, H = 0, dpr = 1;
  const view = { x: 0, y: 0, k: 1 };
  let swipeDx = 0; // 翻頁滑動中的水平位移（螢幕像素）
  let anim = null;
  let tool = 'pen';
  let act = 'ink'; // 目前寫在哪個圖層：ink（一般）或 priv（老師專用）
  const cur = { pen: { c: 0, s: 1 }, hl: { c: 0, s: 1 }, eraser: { s: 1, mode: 'whole' }, mask: { c: 0 }, text: { c: 0, s: 1, b: '' }, laser: { c: 0, m: 'trail' } };
  try { const l = JSON.parse(localStorage.getItem('ts-laser') || 'null'); if (l && LASER_COLORS[l.c] && (l.m === 'trail' || l.m === 'dot')) cur.laser = l; } catch { /* ignore */ }
  const saveLaser = () => { try { localStorage.setItem('ts-laser', JSON.stringify(cur.laser)); } catch { /* ignore */ } };
  let sel = null; // {ids:Set, box}
  let hidden = new Set();
  let sceneDirty = true, liveDirty = true;
  let closed = false;

  const stack = () => { let s = stacks.get(page.id); if (!s) stacks.set(page.id, (s = { u: [], r: [] })); return s; };
  /** 目前頁在某個圖層（ink / priv / mask）的陣列 */
  function arrOf(L, pid = page.id) {
    const mp = layerMaps.get(LID[L]);
    let a = mp.get(pid);
    if (!a) mp.set(pid, (a = []));
    return a;
  }
  function bindPage() { strokes = arrOf(act); }
  function setArr(L, a) { layerMaps.get(LID[L]).set(page.id, a); if (L === act) strokes = a; }
  bindPage();

  // ---------- ops (undo/redo)：每一頁各自一組；op.L 記錄是哪個圖層 ----------
  function sortZ() { strokes.sort((a, b) => a.z - b.z); }
  function apply(op, back) {
    const rm = back ? op.add : op.rm, add = back ? op.rm : op.add;
    const ids = new Set(rm.map((s) => s.id));
    const a = arrOf(op.L).filter((s) => !ids.has(s.id));
    a.push(...add); a.sort((x, y) => x.z - y.z);
    setArr(op.L, a);
  }
  function commit(op, already) {
    if (!op.rm.length && !op.add.length) return;
    op.L ||= act;
    if (!already) apply(op, false);
    const s = stack();
    s.u.push(op); if (s.u.length > 300) s.u.shift(); s.r = [];
    changed(op.L);
  }
  function undo() { clearSel(); const s = stack(); const op = s.u.pop(); if (!op) return; apply(op, true); s.r.push(op); changed(op.L); }
  function redo() { clearSel(); const s = stack(); const op = s.r.pop(); if (!op) return; apply(op, false); s.u.push(op); changed(op.L); }
  function changed(L = act) { sceneDirty = true; liveDirty = true; ui(); markDirty(page.id, L); sidebar.invalidate(page.id); }

  // ---------- persistence ----------
  const dirty = new Set(); // 要存的「圖層 id \n 頁 id」
  const dk = (layerId, pid) => layerId + '\n' + pid;
  let saveT = 0, coverDirty = false, materialDirty = false, saveFails = 0;
  function markDirty(pid, L = 'ink') {
    dirty.add(dk(LID[L], pid));
    if (!lesson && L === 'ink' && m.pages[0]?.id === pid) coverDirty = true;
    clearTimeout(saveT); saveT = setTimeout(flush, 400);
  }
  let saving = Promise.resolve();
  function flush() {
    clearTimeout(saveT);
    if (!dirty.size && !materialDirty) return saving;
    const keys = [...dirty]; dirty.clear();
    const md = materialDirty; materialDirty = false;
    saving = saving.then(async () => {
      try {
        for (const k of keys) {
          const [lid, pid] = k.split('\n');
          if (!pages.some((p) => p.id === pid)) continue;
          await store.saveInk(m.id, lid, pid, (layerMaps.get(lid).get(pid) || []).map(lid === MASK ? store.maskData : lid === NOTE ? store.noteData : toData));
        }
        if (coverDirty) m.cover = null;
        if (lesson) { await store.saveLesson(lesson); if (md || coverDirty) await store.saveMaterial(m); }
        else await store.saveMaterial(m);
        cloud.schedule();
        if (saveFails) { saveFails = 0; toast('已重新儲存'); }
      } catch (e) {
        console.error(e);
        for (const k of keys) dirty.add(k);
        if (md) materialDirty = true;
        // 沒存到的內容留著，過幾秒自動再存（不用等下一筆）；同樣的錯誤只提示一次
        saveFails++;
        const quota = e?.name === 'QuotaExceededError';
        if (saveFails === 1 || quota) toast(quota ? '儲存失敗：這台裝置的儲存空間不足。請刪掉用不到的教材或其他 App 的資料。' : `暫時存不進去（${e?.name || '錯誤'}），會自動再試。`, 6000);
        if (saveFails === 4) toast('一直存不進去：請先不要關掉 Teaching Studio，回到教材庫再重新打開這份教材試試。', 8000);
        if (!closed) { clearTimeout(saveT); saveT = setTimeout(flush, Math.min(15000, 2000 * saveFails)); }
      }
    });
    return saving;
  }
  let metaT = 0, metaPending = false;
  function saveMeta(touch) {
    clearTimeout(metaT);
    metaPending = true;
    metaT = setTimeout(() => flushMeta(touch), touch ? 0 : 300);
  }
  function flushMeta(touch = false) {
    clearTimeout(metaT);
    if (!metaPending) return;
    metaPending = false;
    saving = saving.then(() => (lesson ? store.saveLesson(lesson, touch) : store.saveMaterial(m, touch))).then(() => { if (touch) cloud.schedule(); }).catch(console.error);
  }

  // ---------- 版面與視角 ----------
  function area() {
    const br = bar.getBoundingClientRect();
    const L = side.hidden ? 0 : side.getBoundingClientRect().right;
    const T = br.bottom + 10, B = H - 62;
    return { L: L + 14, T, R: W - 14, B };
  }
  function fitView(pg) {
    const a = area();
    const aw = Math.max(50, a.R - a.L), ah = Math.max(50, a.B - a.T);
    const k = Math.min(aw / pg.w, ah / pg.h);
    return { k, x: a.L + (aw - pg.w * k) / 2, y: a.T + (ah - pg.h * k) / 2 };
  }
  const fitK = () => fitView(page).k;
  const atFit = () => view.k <= fitK() * 1.02;
  function resize() {
    W = innerWidth; H = innerHeight; dpr = Math.min(devicePixelRatio || 1, 3);
    for (const c of [scene, live]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.width = W + 'px'; c.style.height = H + 'px'; }
    side.style.top = Math.round(bar.getBoundingClientRect().bottom + 8) + 'px';
    sceneDirty = liveDirty = true; placeSel();
  }
  function fit() { anim = null; swipeDx = 0; Object.assign(view, fitView(page)); viewChanged(); }
  function viewChanged() {
    sceneDirty = liveDirty = true;
    $('zoom').textContent = Math.round(view.k / fitK() * 100) + '%';
    placeSel(); placeEdit(); placeAreaBar();
    scheduleTile();
  }
  const toWorld = (cx, cy) => [(cx - view.x) / view.k, (cy - view.y) / view.k];
  function setT(ctx) { ctx.setTransform(dpr * view.k, 0, 0, dpr * view.k, dpr * view.x, dpr * view.y); }
  function zoomAt(cx, cy, k) { k = Math.max(fitK() * .5, Math.min(fitK() * 10, k)); const [wx, wy] = toWorld(cx, cy); view.k = k; view.x = cx - wx * k; view.y = cy - wy * k; viewChanged(); }

  /** 放開手指後：縮太小就回到整頁，否則把頁面拉回可視範圍 */
  function settleTarget() {
    const f = fitView(page);
    if (view.k <= f.k * 1.02) return f;
    const a = area(), aw = a.R - a.L, ah = a.B - a.T;
    const pw = page.w * view.k, ph = page.h * view.k;
    const t = { k: view.k, x: view.x, y: view.y };
    t.x = pw <= aw ? a.L + (aw - pw) / 2 : Math.min(a.L, Math.max(a.R - pw, view.x));
    t.y = ph <= ah ? a.T + (ah - ph) / 2 : Math.min(a.T, Math.max(a.B - ph, view.y));
    return t;
  }
  function animateView(to, dur = 200, done) {
    const from = { ...view, dx: swipeDx };
    const target = { dx: 0, ...to };
    if (Math.abs(from.x - target.x) < .5 && Math.abs(from.y - target.y) < .5 && Math.abs(from.k - target.k) < 1e-4 && Math.abs(from.dx - target.dx) < .5) {
      Object.assign(view, { x: target.x, y: target.y, k: target.k }); swipeDx = target.dx; viewChanged(); done?.(); return;
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) dur = 0;
    anim = { from, to: target, t0: performance.now(), dur, done };
  }
  function stepAnim(now) {
    const a = anim; let t = a.dur ? Math.min(1, (now - a.t0) / a.dur) : 1;
    const e = 1 - Math.pow(1 - t, 3);
    view.x = a.from.x + (a.to.x - a.from.x) * e;
    view.y = a.from.y + (a.to.y - a.from.y) * e;
    view.k = a.from.k + (a.to.k - a.from.k) * e;
    swipeDx = a.from.dx + (a.to.dx - a.from.dx) * e;
    viewChanged();
    if (t >= 1) { anim = null; a.done?.(); }
  }
  function finishAnim() { if (anim) { anim.t0 = -1e9; stepAnim(performance.now()); } }

  // ---------- PDF 底圖：整頁基礎圖 + 放大時的清晰區塊 ----------
  const bases = new Map(); // pageId -> {canvas, rect, dpw, job, jobDpw}
  function baseDpw(pg) {
    const k = fitView(pg).k * dpr;
    return Math.min(k, Math.sqrt(MAX_AREA / (pg.w * pg.h)));
  }
  function ensureBase(pg) {
    if (pg.type !== 'pdf') return;
    const want = baseDpw(pg);
    let b = bases.get(pg.id);
    if (b) { bases.delete(pg.id); bases.set(pg.id, b); } // LRU
    if (b && ((b.canvas && Math.abs(b.dpw / want - 1) < .12) || (b.job && Math.abs(b.jobDpw / want - 1) < .12))) return;
    if (!b) { b = { canvas: null, rect: null, dpw: 0, job: null, jobDpw: 0 }; bases.set(pg.id, b); }
    cancelRender(b.job);
    const job = renderPdf(pg, want);
    b.job = job; b.jobDpw = want;
    job.promise.then((c) => {
      if (closed || b.job !== job) { freeCanvas(c); return; }
      freeCanvas(b.canvas);
      b.canvas = c; b.rect = job.rect; b.dpw = want; b.job = null;
      sceneDirty = true;
    }).catch((e) => {
      if (b.job === job) b.job = null;
      if (!job.cancelled) { console.warn('pdf render', e); toast('這一頁的 PDF 無法顯示：' + (e?.message || e), 5000); }
    });
    // 只留最近 4 頁的基礎圖（目前頁、前後頁），iPad 的 canvas 總記憶體有限
    while (bases.size > 4) {
      const [id, old] = bases.entries().next().value;
      if (id === page.id) { bases.delete(id); bases.set(id, old); continue; }
      cancelRender(old.job); freeCanvas(old.canvas); bases.delete(id);
    }
  }
  function preloadNeighbors() {
    for (const d of [1, -1, 2]) { const pg = pages[pageIdx + d]; if (pg) ensureBase(pg); }
  }

  let tile = null, tileJob = null, tileT = 0;
  function scheduleTile() {
    clearTimeout(tileT);
    tileT = setTimeout(requestTile, 160);
  }
  function requestTile() {
    if (closed || page.type !== 'pdf' || anim || swipeDx || touches.size) return;
    const dpw = view.k * dpr;
    const b = bases.get(page.id);
    if (!b || dpw <= (b.dpw || baseDpw(page)) * 1.05) {
      if (tile) { freeCanvas(tile.canvas); tile = null; sceneDirty = true; }
      return;
    }
    const [x0, y0] = toWorld(0, 0), [x1, y1] = toWorld(W, H);
    const mx = (x1 - x0) * .12, my = (y1 - y0) * .12;
    let r = [Math.max(0, x0 - mx), Math.max(0, y0 - my), Math.min(page.w, x1 + mx), Math.min(page.h, y1 + my)];
    if (r[2] <= r[0] || r[3] <= r[1]) return;
    // 超過 canvas 上限時縮小邊界
    const area = (r[2] - r[0]) * (r[3] - r[1]) * dpw * dpw;
    if (area > MAX_AREA) r = [Math.max(0, x0), Math.max(0, y0), Math.min(page.w, x1), Math.min(page.h, y1)];
    if (tile && tile.pageId === page.id && Math.abs(tile.dpw / dpw - 1) < .02 &&
      tile.rect[0] <= Math.max(0, x0) && tile.rect[1] <= Math.max(0, y0) && tile.rect[2] >= Math.min(page.w, x1) && tile.rect[3] >= Math.min(page.h, y1)) return;
    cancelRender(tileJob);
    const pg = page;
    const job = tileJob = renderPdf(pg, dpw, r);
    job.promise.then((c) => {
      if (closed || tileJob !== job || pg !== page) { freeCanvas(c); return; }
      if (tile) freeCanvas(tile.canvas);
      tile = { pageId: pg.id, dpw, rect: job.rect, canvas: c };
      tileJob = null; sceneDirty = true;
    }).catch(() => { /* 被取消 */ });
  }

  // ---------- render ----------
  function drawPage(c, pg, v, isCur) {
    const base = baseInk?.get(pg.id);
    c.setTransform(dpr * v.k, 0, 0, dpr * v.k, dpr * v.x, dpr * v.y);
    c.save(); c.shadowColor = 'rgba(0,0,0,.18)'; c.shadowBlur = 18 * dpr; c.shadowOffsetY = 3 * dpr; c.fillStyle = '#fff'; c.fillRect(0, 0, pg.w, pg.h); c.restore();
    c.save();
    c.beginPath(); c.rect(0, 0, pg.w, pg.h); c.clip();
    paintRuling(c, pg);
    if (pg.type === 'pdf') {
      const b = bases.get(pg.id);
      if (b?.canvas) { const r = b.rect; c.drawImage(b.canvas, r[0], r[1], r[2] - r[0], r[3] - r[1]); }
      if (isCur && tile && tile.pageId === pg.id) { const r = tile.rect; c.drawImage(tile.canvas, r[0], r[1], r[2] - r[0], r[3] - r[1]); }
    }
    const [vx0, vy0] = [(0 - v.x) / v.k, (0 - v.y) / v.k], [vx1, vy1] = [(W - v.x) / v.k, (H - v.y) / v.k];
    const inView = (s) => { geom(s); const b = s.box; return b[2] >= vx0 && b[0] <= vx1 && b[3] >= vy0 && b[1] <= vy1; };
    const gid = isCur ? textHiddenId() : null;
    const vis = isCur ? (s) => !hidden.has(s.id) && s.id !== gid && inView(s) : null;
    const priv = act === 'priv';
    // 切到老師專用時，一般筆跡變淡，老師專用的看得清楚
    c.save(); if (priv) c.globalAlpha = .4;
    if (base?.length) paintLayer(c, base, isCur ? inView : null); // 範本（唯讀）在下
    const pub = inkMap.get(pg.id);
    if (pub?.length) paintLayer(c, pub, vis);
    c.restore();
    // 老師專用筆跡：外圍一圈紫色光暈；平常很淡（提醒投影看不到），切到老師專用時完整顯示
    const bp = basePriv?.get(pg.id), pv = privMap.get(pg.id);
    const np = (bp?.length || 0) + (pv?.length || 0);
    if (np) {
      // 紫色光暈：沿著筆畫外圍畫一圈半透明紫色（不用模糊，iPad 上也不吃效能）
      const halo = (arr, f) => {
        for (const st of arr) {
          if (f && !f(st)) continue;
          geom(st);
          c.lineWidth = (st.fill ? 0 : st.s) + 9 / v.k;
          c.stroke(st.path);
        }
      };
      c.save();
      c.strokeStyle = priv ? 'rgba(123,44,191,.16)' : 'rgba(123,44,191,.3)'; c.lineCap = 'round'; c.lineJoin = 'round';
      if (bp?.length) halo(bp, isCur ? inView : null);
      if (pv?.length) halo(pv, vis);
      c.restore();
      c.save();
      if (!priv) c.globalAlpha = .3;
      if (bp?.length) paintLayer(c, bp, isCur ? inView : null);
      if (pv?.length) paintLayer(c, pv, vis);
      c.restore();
    }
    drawMasks(c, pg, v.k);
    c.restore();
    if (isCur && act === 'priv') {
      c.save(); c.setLineDash([10 / v.k, 7 / v.k]); c.lineWidth = 3 / v.k; c.strokeStyle = PRIV_COLOR;
      c.strokeRect(-4 / v.k, -4 / v.k, pg.w + 8 / v.k, pg.h + 8 / v.k); c.restore();
    }
  }
  // ---------- 遮罩 ----------
  const MASK_COLORS = ['#5a7184', '#d9a21b', '#3d9a5f', '#cf4f7c'];
  const PRIV_COLOR = '#7b2cbf';
  const isOpen = (id) => (lesson ? !!lesson.open?.[id] : prepOpen.has(id));
  const masksOf = (pid = page.id) => maskMap.get(pid) || [];
  let maskSel = null; // 備課時選取的遮罩 id
  let maskAct = null; // {pid, mode:'new'|'move'|'tap', id, from:[x,y], to:[x,y]}
  function rrect(c, x, y, w, h, r) { c.beginPath(); if (c.roundRect) c.roundRect(x, y, w, h, r); else c.rect(x, y, w, h); }
  function maskLabel(c, k, r, k2, color) {
    if (!k.l) return;
    const w = r[2] - r[0], h = r[3] - r[1];
    const fs = Math.min(h * .5, Math.max(12 / k2, Math.min(26 / k2, w / Math.max(2, k.l.length) * 1.4)));
    c.font = `600 ${fs}px Iansui, "PingFang TC", "Noto Sans TC", sans-serif`;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.lineWidth = fs * .22; c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineJoin = 'round';
    const x = (r[0] + r[2]) / 2, y = (r[1] + r[3]) / 2;
    c.strokeText(k.l, x, y, w * .92); c.fillStyle = color; c.fillText(k.l, x, y, w * .92);
  }
  /** iPad 上的遮罩：蓋著時半透明（老師看得到底下），掀開時只剩虛線框 */
  function drawMasks(c, pg, k2) {
    const list = masksOf(pg.id);
    for (const k of list) {
      let r = k.r;
      if (maskAct?.mode === 'move' && maskAct.id === k.id) { const dx = maskAct.to[0] - maskAct.from[0], dy = maskAct.to[1] - maskAct.from[1]; r = [r[0] + dx, r[1] + dy, r[2] + dx, r[3] + dy]; }
      const w = r[2] - r[0], h = r[3] - r[1], rad = Math.min(10 / k2, w / 4, h / 4);
      c.save();
      if (isOpen(k.id)) {
        rrect(c, r[0], r[1], w, h, rad); c.setLineDash([7 / k2, 5 / k2]); c.lineWidth = 1.6 / k2; c.strokeStyle = k.c; c.stroke();
      } else {
        rrect(c, r[0], r[1], w, h, rad); c.globalAlpha = .4; c.fillStyle = k.c; c.fill();
        c.globalAlpha = 1; c.lineWidth = 2 / k2; c.strokeStyle = k.c; c.stroke();
        maskLabel(c, k, r, k2, k.c);
      }
      if (maskSel === k.id) { c.setLineDash([6 / k2, 5 / k2]); c.lineWidth = 1.5 / k2; c.strokeStyle = '#ff2e7e'; c.strokeRect(r[0] - 6 / k2, r[1] - 6 / k2, w + 12 / k2, h + 12 / k2); }
      c.restore();
    }
  }
  function hitMask(w) {
    const list = masksOf();
    for (let i = list.length - 1; i >= 0; i--) { const r = list[i].r; if (w[0] >= r[0] && w[0] <= r[2] && w[1] >= r[1] && w[1] <= r[3]) return list[i]; }
    return null;
  }
  function setOpen(ids, open) {
    if (!ids.length) return;
    if (lesson) {
      lesson.open = { ...(lesson.open || {}) };
      for (const id of ids) { if (open) lesson.open[id] = 1; else delete lesson.open[id]; }
      saveMeta(true);
    } else {
      for (const id of ids) { if (open) prepOpen.add(id); else prepOpen.delete(id); }
      if (open && !prepHint) { prepHint = true; toast('備課模式：掀開只是預覽，離開後會蓋回。切到班級上課時，掀開狀態才會各班記住。', 5000); }
    }
    sceneDirty = true; placeSel();
  }
  const toggleMask = (k) => setOpen([k.id], !isOpen(k.id));
  const maskRect = (a, b) => [Math.max(0, Math.min(a[0], b[0])), Math.max(0, Math.min(a[1], b[1])), Math.min(page.w, Math.max(a[0], b[0])), Math.min(page.h, Math.max(a[1], b[1]))];
  function replaceMask(k, patch) { const n = { ...k, ...patch }; commit({ L: 'mask', rm: [k], add: [n] }); return n; }
  function drawScene() {
    const c = sctx; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, scene.width, scene.height);
    drawPage(c, page, { x: view.x + swipeDx, y: view.y, k: view.k }, true);
    if (swipeDx) {
      const nb = pages[pageIdx + (swipeDx < 0 ? 1 : -1)];
      if (nb) {
        const f = fitView(nb);
        drawPage(c, nb, { x: f.x + swipeDx + (swipeDx < 0 ? W : -W), y: f.y, k: f.k }, false);
      }
    }
  }
  let drawing = null; // {pid, st, pts, pred}
  let erasing = null; // {pid, last:[x,y], op}
  let lasso = null; // {pid, poly}
  let moving = null; // {pid, from:[x,y], dx, dy}
  let hover = null; // [x,y] eraser preview
  let laser = null; // 雷射筆軌跡（放開後還在淡出時也保留），{pid, pts, down, c, m, upAt}
  function drawLive() {
    const c = lctx; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, live.width, live.height); setT(c);
    if (drawing) {
      c.save(); c.beginPath(); c.rect(0, 0, page.w, page.h); c.clip();
      paintLive(c, drawing.st, drawing.pts.concat(drawing.pred));
      c.restore();
    }
    if (sel && moving) { c.save(); c.translate(moving.dx, moving.dy); for (const s of strokes) if (sel.ids.has(s.id)) paint(c, s, true); c.restore(); }
    if (sel) {
      const b = sel.box, dx = moving ? moving.dx : 0, dy = moving ? moving.dy : 0;
      c.save(); c.setLineDash([6 / view.k, 5 / view.k]); c.lineWidth = 1.5 / view.k; c.strokeStyle = '#ff2e7e';
      c.strokeRect(b[0] + dx, b[1] + dy, b[2] - b[0], b[3] - b[1]); c.restore();
    }
    if (lasso && lasso.poly.length > 1) {
      c.save(); c.beginPath(); lasso.poly.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]));
      c.setLineDash([6 / view.k, 5 / view.k]); c.lineWidth = 1.5 / view.k; c.strokeStyle = '#ff2e7e'; c.stroke();
      c.fillStyle = 'rgba(255,46,126,.06)'; c.fill(); c.restore();
    }
    if (maskAct?.mode === 'new') {
      const r = maskRect(maskAct.from, maskAct.to);
      c.save(); rrect(c, r[0], r[1], r[2] - r[0], r[3] - r[1], 8 / view.k); c.globalAlpha = .35; c.fillStyle = MASK_COLORS[cur.mask.c]; c.fill();
      c.globalAlpha = 1; c.setLineDash([6 / view.k, 5 / view.k]); c.lineWidth = 1.5 / view.k; c.strokeStyle = MASK_COLORS[cur.mask.c]; c.stroke(); c.restore();
    }
    drawTextSel(c);
    drawArea(c);
    const e = erasing ? erasing.last : hover;
    if (e && tool === 'eraser') { c.beginPath(); c.arc(e[0], e[1], SIZES.eraser[cur.eraser.s], 0, 7); c.lineWidth = 1.5 / view.k; c.strokeStyle = 'rgba(6,34,46,.55)'; c.stroke(); c.fillStyle = 'rgba(255,255,255,.35)'; c.fill(); }
    if (laser) { const now = performance.now(); if (laserAlive(laser, now)) paintLaser(c, laser, now, view.k); else laser = null; }
  }
  function frame(now) {
    if (closed) return;
    if (anim) stepAnim(now);
    if (sceneDirty) { sceneDirty = false; drawScene(); caster?.markDirty(); }
    if (laser) liveDirty = true; // 雷射筆淡出要一直重畫
    if (liveDirty) { liveDirty = false; drawLive(); }
    if (caster && !swipeDx && !anim) castTick();
    requestAnimationFrame(frame);
  }

  // ---------- eraser ----------
  function eraseSeg(a, b) {
    const r = SIZES.eraser[cur.eraser.s], op = erasing.op; let hit = false;
    const sx0 = Math.min(a[0], b[0]) - r, sy0 = Math.min(a[1], b[1]) - r, sx1 = Math.max(a[0], b[0]) + r, sy1 = Math.max(a[1], b[1]) + r;
    for (const st of strokes.slice()) {
      if (st.t === 'text') continue; // 文字方塊不會被擦掉（要刪請選取後按刪除）
      geom(st); const bx = st.box; if (bx[2] < sx0 || bx[0] > sx1 || bx[3] < sy0 || bx[1] > sy1) continue;
      const p = st.p, n = p.length / 3, rr = r + st.s / 2;
      if (cur.eraser.mode === 'whole') {
        let h = false;
        if (n === 1) h = ptSeg(p[0], p[1], a[0], a[1], b[0], b[1]) <= rr;
        else for (let i = 0; i < n - 1 && !h; i++) h = segSeg([p[i * 3], p[i * 3 + 1]], [p[i * 3 + 3], p[i * 3 + 4]], a, b) <= rr;
        if (h) { drop(st, op); hit = true; }
      } else {
        const gone = new Array(n).fill(false), cut = new Array(n).fill(false); let any = false;
        for (let i = 0; i < n; i++) if (ptSeg(p[i * 3], p[i * 3 + 1], a[0], a[1], b[0], b[1]) <= rr) { gone[i] = true; any = true; }
        for (let i = 0; i < n - 1; i++) if (!gone[i] && !gone[i + 1] && segSeg([p[i * 3], p[i * 3 + 1]], [p[i * 3 + 3], p[i * 3 + 4]], a, b) <= rr) { cut[i] = true; any = true; }
        if (!any) continue;
        drop(st, op); hit = true;
        let run = [], k = 0;
        const flush = () => { if (run.length >= 6) { const s = mk(st.t, st.c, st.s, run, st.z + (++k) * 1e-3); if (st.by) s.by = st.by; strokes.push(s); op.add.push(s); } run = []; };
        for (let i = 0; i < n; i++) { if (gone[i]) { flush(); continue; } run.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]); if (cut[i]) flush(); }
        flush();
      }
    }
    if (hit) { sortZ(); sceneDirty = true; }
  }
  function drop(st, op) { strokes.splice(strokes.indexOf(st), 1); const j = op.add.indexOf(st); if (j >= 0) op.add.splice(j, 1); else op.rm.push(st); }

  // ---------- selection ----------
  function selBox() { let b = [1e9, 1e9, -1e9, -1e9]; for (const s of strokes) if (sel.ids.has(s.id)) { geom(s); const x = s.box; b = [Math.min(b[0], x[0]), Math.min(b[1], x[1]), Math.max(b[2], x[2]), Math.max(b[3], x[3])]; } return b; }
  function setSel(ids) { sel = ids.size ? { ids, box: null } : null; if (sel) sel.box = selBox(); liveDirty = true; placeSel(); }
  function clearSel() {
    finishEdit();
    if (txtSel) { txtSel = null; liveDirty = true; placeSel(); }
    if (sel || moving) { sel = null; moving = null; hidden.clear(); sceneDirty = liveDirty = true; placeSel(); }
    if (maskSel) { maskSel = null; sceneDirty = true; placeSel(); }
  }
  function placeSel() {
    const sb = $('selbar');
    const mk2 = maskSel && masksOf().find((k) => k.id === maskSel);
    if (maskSel && !mk2) maskSel = null;
    const tk = !edit && !sel && selText();
    if ((!sel && !mk2 && !tk) || moving || maskAct || txtAct || swipeDx) { sb.style.display = 'none'; return; }
    for (const id of ['s-open', 's-label']) $(id).hidden = !mk2;
    $('s-edit').hidden = !tk;
    $('s-copy').hidden = !!mk2;
    if (mk2) $('s-open').textContent = isOpen(mk2.id) ? '蓋上' : '掀開';
    const b = mk2 ? mk2.r : tk ? tk.r : sel.box, x = (b[0] + b[2]) / 2 * view.k + view.x, y = b[1] * view.k + view.y;
    sb.style.display = 'flex'; const w = sb.offsetWidth, h = sb.offsetHeight;
    sb.style.left = Math.max(8, Math.min(W - w - 8, x - w / 2)) + 'px';
    const top = bar.getBoundingClientRect().bottom;
    sb.style.top = (y - h - 10 < top ? b[3] * view.k + view.y + 10 : y - h - 10) + 'px';
  }
  function finishLasso() {
    const poly = lasso.poly; lasso = null; liveDirty = true;
    if (poly.length < 3) return;
    const ids = new Set();
    for (const s of strokes) {
      if (s.t === 'text') { if (inPoly((s.r[0] + s.r[2]) / 2, (s.r[1] + s.r[3]) / 2, poly)) ids.add(s.id); continue; }
      const n = s.p.length / 3, step = Math.max(1, Math.floor(n / 24)); let tot = 0, inn = 0;
      for (let i = 0; i < n; i += step) { tot++; if (inPoly(s.p[i * 3], s.p[i * 3 + 1], poly)) inn++; }
      if (tot && inn / tot >= .5) ids.add(s.id);
    }
    setSel(ids);
  }
  function moved(st, dx, dy) {
    if (st.t === 'text') { const r = st.r; return { ...toData(st), r: [r[0] + dx, r[1] + dy, r[2] + dx, r[3] + dy].map((v) => +v.toFixed(2)) }; }
    const p = st.p.slice(); for (let i = 0; i < p.length; i += 3) { p[i] = +(p[i] + dx).toFixed(2); p[i + 1] = +(p[i + 1] + dy).toFixed(2); } return { ...toData(st), p }; }
  function selStrokes() { return strokes.filter((s) => sel.ids.has(s.id)); }
  const selMask = () => maskSel && masksOf().find((k) => k.id === maskSel);
  $('s-del').onclick = () => {
    const k = selMask(); if (k) { clearSel(); commit({ L: 'mask', rm: [k], add: [] }); return; }
    const tk = selText(); if (tk && !sel) { clearSel(); commit({ rm: [tk], add: [] }); return; }
    if (!sel) return; const rm = selStrokes(); clearSel(); commit({ rm, add: [] });
  };
  $('s-open').onclick = () => { const k = selMask(); if (k) toggleMask(k); };
  $('s-label').onclick = async () => {
    const k = selMask(); if (!k) return;
    const l = await promptDialog({ title: '遮罩標籤', body: '蓋著的時候顯示在遮罩上，例如「答案」「第 2 題」。留空就不顯示。', value: k.l || '', placeholder: '例如：答案', ok: '確定', allowEmpty: true });
    if (l == null || closed) return;
    const n = replaceMask(k, { l: l.trim().slice(0, 40) }); maskSel = n.id; sceneDirty = true; placeSel();
  };
  const dup = (s) => { const c = moved(s, 24, 24); return c.t === 'text' ? { ...c, id: uid(), z: nextZ() } : mk(c.t, c.c, c.s, c.p); };
  $('s-copy').onclick = () => {
    const tk = !sel && selText();
    if (tk) { const n = dup(tk); commit({ rm: [], add: [n] }); txtSel = n.id; liveDirty = true; placeSel(); return; }
    if (!sel) return; const add = selStrokes().map(dup); commit({ rm: [], add }); setSel(new Set(add.map((s) => s.id)));
  };
  $('s-edit').onclick = () => { const tk = selText(); if (tk) startEdit(tk); };
  function recolor(c) { const rm = selStrokes().filter((s) => s.t === 'pen' || s.t === 'text'); if (!rm.length) return; const add = rm.map((s) => ({ ...toData(s), c })); commit({ rm, add }); sel.box = selBox(); liveDirty = true; }

  // ---------- 文字方塊 ----------
  // 和筆畫存在同一個圖層（一般或老師專用），一起復原、同步、投影、匯出。
  // 點空白處新增（拖一下可以決定寬度）；點方塊選取（可拖移、拖右下角圓點改寬度），再點一次編輯文字。
  const TXT_STYLES = [['', '無'], ['line', '外框'], ['y', '黃色便利貼'], ['b', '藍色便利貼'], ['p', '粉色便利貼'], ['g', '綠色便利貼']];
  let txtSel = null; // 選取的文字方塊 id（目前圖層）
  let txtAct = null; // {pid, mode:'new'|'move'|'size', id, from, to, sx, sy, moved}
  let edit = null; // 編輯中：{id|null(新的), L, r, f, c, b, s}
  const ta = $('txt-ed');
  const selText = () => (txtSel && strokes.find((s) => s.id === txtSel && s.t === 'text')) || null;
  function hitText(w) {
    for (let i = strokes.length - 1; i >= 0; i--) { const s = strokes[i]; if (s.t !== 'text') continue; const r = s.r; if (w[0] >= r[0] && w[0] <= r[2] && w[1] >= r[1] && w[1] <= r[3]) return s; }
    return null;
  }
  const onHandle = (k, cx, cy) => Math.hypot(cx - (k.r[2] * view.k + view.x), cy - (k.r[3] * view.k + view.y)) < 26;
  /** 新方塊的預設，或選取／編輯中方塊目前的設定 */
  const txtProps = () => edit || selText() || { c: PALETTE.pen[cur.text.c], f: TEXT_SIZES[cur.text.s], b: cur.text.b };
  /** 畫面上暫時不畫的方塊（編輯中、拖動中） */
  const textHiddenId = () => edit?.id || (txtAct?.moved && txtAct.mode !== 'new' ? txtAct.id : null);
  const withH = (n) => { n.r = n.r.map((v) => +v.toFixed(2)); n.r[3] = +(n.r[1] + textHeight(n)).toFixed(2); return n; };
  /** 拖動／改寬度中的樣子 */
  function ghost(a) {
    const k = a?.moved && a.id && strokes.find((s) => s.id === a.id);
    if (!k) return null;
    if (a.mode === 'move') {
      const dx = Math.max(-k.r[0], Math.min(page.w - k.r[2], a.to[0] - a.from[0])), dy = Math.max(-k.r[1], Math.min(page.h - k.r[3], a.to[1] - a.from[1]));
      return moved(k, dx, dy);
    }
    const w = Math.max(k.f * 1.5, Math.min(page.w - k.r[0], a.to[0] - k.r[0]));
    return withH({ ...toData(k), r: [k.r[0], k.r[1], +(k.r[0] + w).toFixed(2), k.r[3]] });
  }
  function drawTextSel(c) {
    const g = ghost(txtAct);
    if (g) paint(c, g);
    let r = g?.r || (!edit && selText()?.r);
    if (txtAct?.mode === 'new' && txtAct.moved) { const a = txtAct; r = [Math.min(a.from[0], a.to[0]), a.from[1] - 4, Math.max(a.from[0], a.to[0]), a.from[1] + TEXT_SIZES[cur.text.s] * 1.6]; }
    if (!r) return;
    const k = view.k;
    c.save(); c.setLineDash([6 / k, 5 / k]); c.lineWidth = 1.5 / k; c.strokeStyle = '#ff2e7e';
    c.strokeRect(r[0] - 5 / k, r[1] - 5 / k, r[2] - r[0] + 10 / k, r[3] - r[1] + 10 / k);
    if (txtAct?.mode !== 'new') { c.setLineDash([]); c.beginPath(); c.arc(r[2] + 5 / k, r[3] + 5 / k, 8 / k, 0, 7); c.fillStyle = '#fff'; c.fill(); c.lineWidth = 2.5 / k; c.stroke(); }
    c.restore();
  }
  function finishText(w) {
    const a = txtAct; txtAct = null; sceneDirty = liveDirty = true;
    if (!w) { placeSel(); return; }
    a.to = w;
    if (!a.moved) { textTap(w); return; }
    if (a.mode === 'new') {
      const x0 = Math.min(a.from[0], w[0]), x1 = Math.max(a.from[0], w[0]);
      newText(x0, a.from[1], x1 - x0);
      return;
    }
    const k = strokes.find((s) => s.id === a.id), g = ghost(a);
    if (k && g) { commit({ rm: [k], add: [g] }); txtSel = g.id; }
    placeSel();
  }
  /** 點一下：點到方塊選取（已選取就編輯），點空白處取消選取或新增 */
  function textTap(w) {
    const k = hitText(w);
    if (k) { if (txtSel === k.id) startEdit(k); else { txtSel = k.id; liveDirty = true; placeSel(); ui(); } return; }
    if (txtSel) { txtSel = null; liveDirty = true; placeSel(); ui(); return; }
    const f = TEXT_SIZES[cur.text.s];
    newText(w[0], w[1] - f * .75, 0);
  }
  function newText(x, y, w) {
    const f = TEXT_SIZES[cur.text.s];
    w = Math.min(page.w, Math.max(w * 1 || f * 12, f * 3));
    x = Math.max(0, Math.min(page.w - w, x)); y = Math.max(0, Math.min(page.h - f * 2, y));
    startEdit({ id: null, t: 'text', r: [x, y, x + w, y + f * TEXT_LH], s: '', c: PALETTE.pen[cur.text.c], f, b: cur.text.b });
  }
  function startEdit(k) {
    finishEdit();
    edit = { id: k.id, L: act, r: k.r.slice(), f: k.f, c: k.c, b: k.b || '', s: k.s || '' };
    txtSel = k.id;
    ta.value = edit.s;
    ta.hidden = false;
    placeEdit();
    ta.focus({ preventScroll: true });
    sceneDirty = liveDirty = true; placeSel(); ui();
    setTimeout(revealEdit, 450);
  }
  function placeEdit() {
    if (!edit) return;
    const k = view.k, e = edit, pad = textPad(e);
    Object.assign(ta.style, {
      left: e.r[0] * k + view.x + 'px', top: e.r[1] * k + view.y + 'px', width: (e.r[2] - e.r[0]) * k + 'px',
      fontSize: e.f * k + 'px', lineHeight: String(TEXT_LH), padding: pad * k + 'px', color: e.c,
      background: e.b && e.b !== 'line' ? TEXT_BG[e.b] : 'rgba(255,255,255,.75)',
      borderColor: e.b === 'line' ? e.c : 'transparent', borderWidth: (e.b === 'line' ? Math.max(2, e.f * .06) * k : 0) + 'px',
      borderRadius: (e.b ? Math.min(e.f * .3, (e.r[2] - e.r[0]) / 6) * k : 0) + 'px',
    });
    ta.style.height = '0px';
    ta.style.height = Math.max(ta.scrollHeight, (e.f * TEXT_LH + pad * 2) * k) + 'px';
  }
  /** 鍵盤蓋住輸入框時把頁面往上推 */
  function revealEdit() {
    if (!edit || !window.visualViewport) return;
    const vv = visualViewport, b = ta.getBoundingClientRect();
    const bottom = vv.offsetTop + vv.height - 16, top = bar.getBoundingClientRect().bottom + 8;
    if (b.bottom > bottom) { const dy = Math.min(b.bottom - bottom, b.top - top); if (dy > 0) animateView({ x: view.x, y: view.y - dy, k: view.k }, 200); }
  }
  function finishEdit() {
    if (!edit) return;
    const e = edit; edit = null;
    const s = ta.value.replace(/\s+$/, '').slice(0, 5000);
    ta.hidden = true; ta.blur();
    const a = arrOf(e.L), old = e.id && a.find((x) => x.id === e.id);
    if (!s) { if (old) commit({ L: e.L, rm: [old], add: [] }); txtSel = null; }
    else {
      const n = withH({ id: old?.id || uid(), z: old?.z ?? nextZ(), t: 'text', r: e.r, s, c: e.c, f: e.f, b: e.b });
      if (!old || old.s !== n.s || old.c !== n.c || old.f !== n.f || old.b !== n.b) commit({ L: e.L, rm: old ? [old] : [], add: [n] });
      txtSel = null; // 編輯完不留選取：再點一下是選取，不會又進入編輯
    }
    sceneDirty = liveDirty = true; placeSel(); ui();
  }
  on(ta, 'input', placeEdit);
  on(ta, 'blur', () => setTimeout(() => { if (edit && document.activeElement !== ta) finishEdit(); }, 0));
  on(ta, 'keydown', (e) => { if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); finishEdit(); } });
  on(ta, 'pointerdown', (e) => e.stopPropagation());
  // iPad：鍵盤要在使用者的觸控裡叫出來，pointerup 之後的 touchend 再補一次
  on(board, 'touchend', () => { if (edit && document.activeElement !== ta) ta.focus({ preventScroll: true }); });
  if (window.visualViewport) on(visualViewport, 'resize', () => { if (edit) setTimeout(revealEdit, 50); });
  /** 改顏色、字級、樣式：編輯中或選取中的方塊跟著改，也成為新方塊的預設 */
  function applyText(patch) {
    if (patch.c) cur.text.c = Math.max(0, PALETTE.pen.indexOf(patch.c));
    if (patch.f) cur.text.s = Math.max(0, TEXT_SIZES.indexOf(patch.f));
    if (patch.b != null) cur.text.b = patch.b;
    if (edit) { Object.assign(edit, patch); placeEdit(); ta.focus({ preventScroll: true }); ui(); return; }
    const k = selText();
    if (k) { const n = withH({ ...toData(k), ...patch }); commit({ rm: [k], add: [n] }); txtSel = n.id; placeSel(); }
    ui();
  }
  const styleChip = (b) => `<i class="tchip" style="${b === 'line' ? 'background:#fff;box-shadow:inset 0 0 0 2px currentColor' : b ? `background:${TEXT_BG[b]}` : ''}">A</i>`;
  const pop = $('txt-pop');
  function togglePop(btn) {
    if (!pop.hidden) { closePop(); return; }
    const p = txtProps();
    pop.innerHTML = `<div class="tp-sizes">${TEXT_SIZES.map((f, i) => `<button data-f="${f}" class="${f === p.f ? 'on' : ''}" aria-label="字級 ${i + 1}"><b style="font-size:${[14, 19, 26][i]}px">A</b>${['小', '中', '大'][i]}</button>`).join('')}</div>`
      + TXT_STYLES.map(([v, l]) => `<button data-b="${v}" class="${v === p.b ? 'on' : ''}" role="menuitem">${styleChip(v)}<span>${l}</span></button>`).join('');
    pop.hidden = false;
    const r = btn.getBoundingClientRect();
    pop.style.top = r.bottom + 8 + 'px';
    pop.style.left = Math.max(8, Math.min(W - pop.offsetWidth - 8, r.left + r.width / 2 - pop.offsetWidth / 2)) + 'px';
  }
  function closePop() { pop.hidden = true; }
  on(pop, 'pointerdown', (e) => { if (edit) e.preventDefault(); });
  on(pop, 'click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.f) { applyText({ f: +b.dataset.f }); pop.querySelectorAll('[data-f]').forEach((x) => x.classList.toggle('on', x === b)); return; }
    closePop(); applyText({ b: b.dataset.b });
  });

  // ---------- 換頁 ----------
  function cancelInput() {
    drawing = null; erasing = null; lasso = null; moving = null; hover = null; maskAct = null; txtAct = null; laser = null;
  }
  function setPage(i) {
    i = Math.max(0, Math.min(pages.length - 1, i));
    finishEdit();
    flush();
    clearSel(); cancelInput(); cancelHold(); closeRing();
    if (tile) { freeCanvas(tile.canvas); tile = null; }
    cancelRender(tileJob); tileJob = null;
    pageIdx = i; page = pages[i];
    bindPage();
    swipeDx = 0;
    fit();
    ensureBase(page); preloadNeighbors();
    owner.lastPageId = page.id; saveMeta(false);
    sidebar.setCurrent(page.id);
    notes.pageChanged();
    if (areaMode === 'edit') areaMode = null;
    placeAreaBar();
    ui();
  }
  /** 帶動畫翻頁：dir = 1 下一頁、-1 上一頁 */
  function flip(dir) {
    const to = pageIdx + dir;
    if (to < 0 || to >= pages.length) { animateView(settleTarget(), 180); return; }
    finishAnim();
    clearSel();
    const f = fitView(page);
    animateView({ ...f, dx: -dir * W }, 220, () => setPage(to));
  }
  function goTo(id) {
    const i = pages.findIndex((p) => p.id === id);
    if (i >= 0 && i !== pageIdx) setPage(i);
  }

  // ---------- input ----------
  const touches = new Map();
  let gesture = null, tap = null, penActive = false;
  function rel(e) { return [e.clientX, e.clientY]; }
  function canDraw(e) { return e.pointerType === 'pen' || e.pointerType === 'mouse' || (e.pointerType === 'touch' && !prefs.pencilOnly); }
  function addPts(e) {
    const list = (e.getCoalescedEvents && e.getCoalescedEvents()) || [];
    const evs = list.length ? list : [e];
    for (const ev of evs) {
      const [x, y] = toWorld(ev.clientX, ev.clientY); const pr = ev.pressure || .5;
      const l = drawing.pts[drawing.pts.length - 1]; if (l && Math.abs(l[0] - x) < .05 && Math.abs(l[1] - y) < .05) continue;
      drawing.pts.push([+x.toFixed(2), +y.toFixed(2), +pr.toFixed(2)]);
      drawing.ts.push(ev.timeStamp);
    }
    const pred = (e.getPredictedEvents && e.getPredictedEvents()) || [];
    drawing.pred = pred.slice(0, 2).map((ev) => { const [x, y] = toWorld(ev.clientX, ev.clientY); return [x, y, ev.pressure || .5]; });
  }
  on(board, 'pointerdown', (e) => {
    closePanel(); closePop();
    if (ring) { closeRing(); return; } // 轉盤開著時點其他地方：只關閉轉盤
    if (e.pointerType === 'mouse' && e.button !== 0) { startPan(e); return; }
    if (areaMode && !areaAct && !touches.size && areaDown(e)) return;
    if (canDraw(e)) {
      if (e.pointerType === 'pen') { penActive = true; touches.clear(); gesture = null; tap = null; }
      if (anim || swipeDx) { finishAnim(); if (swipeDx) { swipeDx = 0; sceneDirty = true; } }
      board.setPointerCapture(e.pointerId);
      const w = toWorld(...rel(e));
      if (tool === 'pen' || tool === 'hl') {
        clearSel();
        const c = cur[tool]; drawing = { pid: e.pointerId, st: { t: tool, c: PALETTE[tool][c.c], s: SIZES[tool][c.s] }, pts: [], ts: [], pred: [], pen: e.pointerType === 'pen' }; addPts(e);
      } else if (tool === 'eraser') {
        erasing = { pid: e.pointerId, last: w, op: { rm: [], add: [] } }; eraseSeg(w, w);
      } else if (tool === 'mask') {
        clearSel();
        const k = hitMask(w);
        // 上課：點一下掀開／蓋回。備課：拖空白處畫新遮罩、拖遮罩移動、點遮罩選取
        maskAct = { pid: e.pointerId, mode: lesson ? 'tap' : k ? 'move' : 'new', id: k?.id || null, from: w, to: w, sx: e.clientX, sy: e.clientY };
      } else if (tool === 'text') {
        if (edit) { finishEdit(); liveDirty = true; return; } // 編輯中點到外面：只結束編輯
        const k0 = selText();
        const size = k0 && onHandle(k0, e.clientX, e.clientY);
        const k = size ? k0 : hitText(w);
        txtAct = { pid: e.pointerId, mode: size ? 'size' : k ? 'move' : 'new', id: k?.id || null, from: w, to: w, sx: e.clientX, sy: e.clientY, moved: false };
        placeSel();
      } else if (tool === 'laser') {
        clearSel();
        laser = laserTrail(LASER_COLORS[cur.laser.c], cur.laser.m); laser.pid = e.pointerId;
        laser.pts.push([...w, performance.now()]);
      } else if (tool === 'lasso') {
        if (sel) { const b = sel.box; if (w[0] >= b[0] && w[0] <= b[2] && w[1] >= b[1] && w[1] <= b[3]) { moving = { pid: e.pointerId, from: w, dx: 0, dy: 0 }; hidden = new Set(sel.ids); sceneDirty = true; placeSel(); liveDirty = true; return; } clearSel(); }
        lasso = { pid: e.pointerId, poly: [w] };
      }
      if (prefs.ring && e.pointerType === 'pen') startHold(e);
      liveDirty = true; return;
    }
    if (e.pointerType === 'touch') {
      if (penActive || drawing || erasing || lasso || moving) return; // palm rejection while Pencil is busy
      if (anim) { anim = null; }
      touches.set(e.pointerId, rel(e));
      const now = performance.now();
      if (touches.size === 1) tap = { t: now, n: 1, max: 1, start: new Map([[e.pointerId, rel(e)]]), moved: false };
      else if (tap && now - tap.t < 250) { tap.n++; tap.max = Math.max(tap.max, touches.size); tap.start.set(e.pointerId, rel(e)); }
      else tap = null;
      beginGesture();
    }
  }, { passive: false });
  function startPan(e) { board.setPointerCapture(e.pointerId); touches.set(e.pointerId, rel(e)); beginGesture(); }
  function beginGesture() {
    const pts = [...touches.values()];
    if (!pts.length) { gesture = null; return; }
    const c = center(pts);
    // 單指、整頁大小時：左右滑動翻頁；其他情況：拖動與縮放
    const prevMode = gesture?.mode;
    const mode = pts.length === 1 && atFit() && prevMode !== 'pinch' ? 'swipe?' : (pts.length > 1 ? 'pinch' : 'pan');
    if (mode !== 'swipe?' && swipeDx) { view.x += swipeDx; swipeDx = 0; }
    gesture = { mode, c0: c, d0: pts.length > 1 ? dist(pts[0], pts[1]) : 0, x0: view.x, y0: view.y, k0: view.k, dx0: swipeDx, hist: [[performance.now(), c[0]]] };
  }
  const center = (p) => p.length > 1 ? [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2] : p[0];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  on(board, 'pointermove', (e) => {
    if (ring && e.pointerId === ring.pid) { ringHover(e.clientX, e.clientY); return; }
    if (areaAct && e.pointerId === areaAct.pid) { areaAct.to = toWorld(...rel(e)); liveDirty = true; placeAreaBar(); return; }
    if (hold && e.pointerId === hold.pid && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > HOLD_SLOP) cancelHold();
    if (drawing && e.pointerId === drawing.pid) { addPts(e); liveDirty = true; return; }
    if (erasing && e.pointerId === erasing.pid) {
      const list = (e.getCoalescedEvents && e.getCoalescedEvents()) || []; for (const ev of (list.length ? list : [e])) { const w = toWorld(ev.clientX, ev.clientY); eraseSeg(erasing.last, w); erasing.last = w; }
      liveDirty = true; return;
    }
    if (lasso && e.pointerId === lasso.pid) { lasso.poly.push(toWorld(...rel(e))); liveDirty = true; return; }
    if (laser?.down && e.pointerId === laser.pid) {
      const w = toWorld(...rel(e)), l = laser.pts[laser.pts.length - 1];
      if (!l || Math.hypot(w[0] - l[0], w[1] - l[1]) * view.k > 1.5) laser.pts.push([+w[0].toFixed(1), +w[1].toFixed(1), performance.now()]);
      if (laser.pts.length > 400) laser.pts.splice(0, 100);
      return;
    }
    if (txtAct && e.pointerId === txtAct.pid) {
      txtAct.to = toWorld(...rel(e));
      if (Math.hypot(e.clientX - txtAct.sx, e.clientY - txtAct.sy) > 8) txtAct.moved = true;
      sceneDirty = liveDirty = true;
      return;
    }
    if (maskAct && e.pointerId === maskAct.pid) {
      maskAct.to = toWorld(...rel(e));
      if (maskAct.mode === 'move') sceneDirty = true; else liveDirty = true;
      return;
    }
    if (moving && e.pointerId === moving.pid) { const w = toWorld(...rel(e)); moving.dx = w[0] - moving.from[0]; moving.dy = w[1] - moving.from[1]; liveDirty = true; return; }
    if (touches.has(e.pointerId)) {
      touches.set(e.pointerId, rel(e));
      if (tap) { const s = tap.start.get(e.pointerId); if (s && dist(s, rel(e)) > 12) tap.moved = true; }
      if (!gesture) return;
      const pts = [...touches.values()], c = center(pts);
      gesture.hist.push([performance.now(), c[0]]); if (gesture.hist.length > 6) gesture.hist.shift();
      if (gesture.mode === 'swipe?') {
        const ddx = c[0] - gesture.c0[0], ddy = c[1] - gesture.c0[1];
        if (Math.hypot(ddx, ddy) > 10) gesture.mode = Math.abs(ddx) > Math.abs(ddy) ? 'swipe' : 'pan';
      }
      if (gesture.mode === 'swipe') {
        let dx = gesture.dx0 + c[0] - gesture.c0[0];
        const hasNb = pages[pageIdx + (dx < 0 ? 1 : -1)];
        if (!hasNb) dx *= .3;
        swipeDx = dx; sceneDirty = true; placeSel();
        return;
      }
      if (pts.length > 1 && gesture.d0) {
        const k = Math.max(fitK() * .5, Math.min(fitK() * 10, gesture.k0 * dist(pts[0], pts[1]) / gesture.d0));
        const wx = (gesture.c0[0] - gesture.x0) / gesture.k0, wy = (gesture.c0[1] - gesture.y0) / gesture.k0; view.k = k; view.x = c[0] - wx * k; view.y = c[1] - wy * k;
      } else if (gesture.mode !== 'swipe?') { view.x = gesture.x0 + c[0] - gesture.c0[0]; view.y = gesture.y0 + c[1] - gesture.c0[1]; }
      viewChanged(); return;
    }
    if (tool === 'eraser' && (e.pointerType === 'pen' || e.pointerType === 'mouse')) { hover = toWorld(...rel(e)); liveDirty = true; }
  }, { passive: false });
  function endGesture(g) {
    if (g?.mode === 'swipe') {
      const h = g.hist, a = h[0], b = h[h.length - 1];
      const vx = (b[1] - a[1]) / Math.max(1, b[0] - a[0]); // 最近幾次移動的水平速度 px/ms
      const thr = W * .18;
      if ((swipeDx < -thr || (vx < -.45 && swipeDx < -20)) && pages[pageIdx + 1]) { flip(1); return; }
      if ((swipeDx > thr || (vx > .45 && swipeDx > 20)) && pages[pageIdx - 1]) { flip(-1); return; }
    }
    animateView(settleTarget(), 200);
  }
  function endPointer(e) {
    if (areaAct && e.pointerId === areaAct.pid) { finishArea(e.type === 'pointerup'); return; }
    if (hold && e.pointerId === hold.pid) cancelHold();
    if (ring && e.pointerId === ring.pid) {
      if (e.pointerType === 'pen') penActive = false;
      ringRelease(e.type === 'pointerup');
      return;
    }
    if (drawing && e.pointerId === drawing.pid) {
      addPts(e); const d = drawing; drawing = null;
      if (d.pen && e.type === 'pointerup') d.pts.length = hookCut(d.pts, d.ts, view.k); // 提筆時的小勾
      if (d.pts.length) { const p = []; for (const q of d.pts) p.push(q[0], q[1], q[2]); commit({ rm: [], add: [mk(d.st.t, d.st.c, d.st.s, p)] }); }
      liveDirty = true;
    } else if (erasing && e.pointerId === erasing.pid) { const op = erasing.op; erasing = null; commit(op, true); liveDirty = true; }
    else if (lasso && e.pointerId === lasso.pid) { finishLasso(); }
    else if (laser?.down && e.pointerId === laser.pid) { laser.down = false; laser.upAt = performance.now(); }
    else if (txtAct && e.pointerId === txtAct.pid) { finishText(e.type === 'pointerup' ? toWorld(...rel(e)) : null); }
    else if (maskAct && e.pointerId === maskAct.pid) { finishMask(e.type === 'pointerup' ? toWorld(...rel(e)) : null, e); }
    else if (moving && e.pointerId === moving.pid) {
      const { dx, dy } = moving; moving = null; hidden.clear();
      if (Math.abs(dx) > .5 || Math.abs(dy) > .5) { const rm = selStrokes(); commit({ rm, add: rm.map((s) => moved(s, dx, dy)) }); }
      if (sel) sel.box = selBox(); sceneDirty = liveDirty = true; placeSel();
    } else if (touches.has(e.pointerId)) {
      touches.delete(e.pointerId);
      const g = gesture;
      if (!touches.size) {
        if (tap && !tap.moved && performance.now() - tap.t < 320) { if (tap.max === 2) undo(); else if (tap.max === 3) redo(); else if (tap.max === 1) fingerTap(...tap.start.values().next().value); }
        tap = null;
        gesture = null;
        endGesture(g);
      } else beginGesture();
    }
    if (e.pointerType === 'pen') penActive = false;
  }
  function finishMask(w, e) {
    const a = maskAct; maskAct = null; sceneDirty = liveDirty = true;
    if (!w) { placeSel(); return; }
    const tapped = Math.hypot(e.clientX - a.sx, e.clientY - a.sy) < 8;
    const k = a.id && masksOf().find((x) => x.id === a.id);
    if (a.mode === 'tap') { const h = hitMask(w); if (tapped && h) toggleMask(h); return; }
    if (a.mode === 'move' && k) {
      if (tapped) { maskSel = k.id; placeSel(); return; }
      let dx = w[0] - a.from[0], dy = w[1] - a.from[1];
      dx = Math.max(-k.r[0], Math.min(page.w - k.r[2], dx)); dy = Math.max(-k.r[1], Math.min(page.h - k.r[3], dy));
      const n = replaceMask(k, { r: [k.r[0] + dx, k.r[1] + dy, k.r[2] + dx, k.r[3] + dy] });
      maskSel = n.id; placeSel(); return;
    }
    if (a.mode === 'new') {
      const r = maskRect(a.from, w);
      if ((r[2] - r[0]) * view.k < 16 || (r[3] - r[1]) * view.k < 16) { placeSel(); return; } // 太小：當成點空白處
      const n = { id: uid(), z: nextZ(), t: 'mask', r, c: MASK_COLORS[cur.mask.c], l: '' };
      commit({ L: 'mask', rm: [], add: [n] });
      maskSel = n.id; placeSel();
    }
  }
  /** 手指點一下：點到遮罩就掀開／蓋回（備課時是預覽，不存檔） */
  function fingerTap(cx, cy) {
    if (edit) { finishEdit(); return; }
    if (tool === 'text') { textTap(toWorld(cx, cy)); return; }
    const k = hitMask(toWorld(cx, cy));
    if (k) toggleMask(k);
  }
  on(board, 'pointerup', endPointer);
  on(board, 'pointercancel', endPointer);
  on(board, 'pointerleave', () => { if (hover) { hover = null; liveDirty = true; } });
  // stop iOS loupe, Scribble, page zoom and text selection on the board
  for (const t of ['touchstart', 'touchmove']) on(board, t, (e) => e.preventDefault(), { passive: false });
  let wheelT = 0;
  on(board, 'wheel', (e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) zoomAt(e.clientX, e.clientY, view.k * Math.exp(-e.deltaY * .01));
    else { view.x -= e.deltaX; view.y -= e.deltaY; viewChanged(); }
    clearTimeout(wheelT); wheelT = setTimeout(() => animateView(settleTarget(), 200), 250);
  }, { passive: false });
  on(window, 'keydown', (e) => {
    if (e.target.closest?.('input,textarea,.dlg-wrap')) return;
    if ($('web-layer')?.hidden === false) return; // 正在 iPad 上看網頁
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { $('s-del').click(); return; }
    if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === 'ArrowDown') { e.preventDefault(); flip(1); return; }
    if (e.key === 'ArrowLeft' || e.key === 'PageUp' || e.key === 'ArrowUp') { e.preventDefault(); flip(-1); return; }
    const k = { p: 'pen', h: 'hl', e: 'eraser', l: 'lasso', m: 'mask', t: 'text', r: 'laser' }[e.key.toLowerCase()]; if (k && !mod) setTool(k);
    if ((e.key === 'Delete' || e.key === 'Backspace') && (maskSel || txtSel)) { $('s-del').click(); return; }
    if (e.key === 'Escape') { clearSel(); closePanel(); closeRing(); }
  });

  // ---------- toolbar ----------
  const vary = $('vary');
  // ---------- 工具轉盤（筆尖停住叫出） ----------
  // 網頁收不到 Apple Pencil Pro 的按壓訊號，改用「筆尖點下後不動約半秒」叫出。
  const HOLD_MS = 500, HOLD_SLOP = 4;
  // 弧形工具列（仿 Apple Pencil 工具盤）：以筆尖為圓心的 C 形弧，放在握筆手的另一側，由上往下排列。
  // 顏色與粗細在弧的上端，選到時在外圈展開第二層弧。
  const RING_R = 100, RING_BAND = 58, RING_STEP = 30; // 半徑、弧帶寬、項目間隔角度
  const SUB_R = RING_R + RING_BAND + 6, SUB_STEP = 19;
  const RING_ITEMS = ['color', 'size', 'pen', 'hl', 'eraser', 'lasso', 'undo'];
  const SIZE_DOT = { pen: [6, 10, 15], hl: [10, 15, 21], eraser: [8, 14, 21] };
  const ringEl = $('ring'), subEl = ringEl.querySelector('.ring-sub');
  const rad = (d) => d * Math.PI / 180;
  let hold = null; // {pid, x, y, timer}
  let ring = null; // {pid|null, cx, cy, side, hi, angles, sub:{kind, angles, opts}|null}
  function startHold(e) {
    cancelHold();
    hold = { pid: e.pointerId, x: e.clientX, y: e.clientY, timer: setTimeout(holdFired, HOLD_MS) };
  }
  function cancelHold() { if (hold) { clearTimeout(hold.timer); hold = null; } }
  function holdFired() {
    const h = hold; hold = null;
    if (!h || closed) return;
    // 放棄這一下點出來的內容（一個點、一下橡皮擦、套索起點）
    if (drawing?.pid === h.pid) drawing = null;
    else if (erasing?.pid === h.pid) { const op = erasing.op; erasing = null; if (op.rm.length || op.add.length) apply(op, true); sceneDirty = true; }
    else if (lasso?.pid === h.pid) lasso = null;
    else if (maskAct?.pid === h.pid) { maskAct = null; sceneDirty = true; }
    else return;
    liveDirty = true;
    openRing(h.x, h.y, h.pid);
  }
  /** 在 svg 畫一段以 (o,o) 為圓心的弧帶 */
  function bandPath(svg, r, band, from, to, side) {
    const S = (r + band) * 2, o = S / 2;
    svg.setAttribute('viewBox', `0 0 ${S} ${S}`); svg.style.width = svg.style.height = S + 'px';
    svg.style.left = svg.style.top = -o + 'px';
    const a0 = rad(from), a1 = rad(to);
    const path = svg.querySelector('path');
    const large = Math.abs(to - from) > 180 ? 1 : 0;
    path.setAttribute('d', `M${o + Math.cos(a0) * r},${o + Math.sin(a0) * r}A${r},${r} 0 ${large} ${side < 0 ? 0 : 1} ${o + Math.cos(a1) * r},${o + Math.sin(a1) * r}`);
    path.style.strokeWidth = band;
  }
  const place = (el, deg, r) => { el.style.transform = `translate(${Math.cos(rad(deg)) * r}px, ${Math.sin(rad(deg)) * r}px)`; };
  /** 顏色：筆類工具，或套索已選取時可換選取筆畫的顏色；粗細：筆類與橡皮擦 */
  const colorTool = () => (tool === 'pen' || tool === 'hl') ? tool : (tool === 'lasso' && sel ? 'pen' : null);
  const sizeTool = () => (tool === 'lasso' || tool === 'mask' || tool === 'text' || tool === 'laser' ? null : tool);
  function openRing(x, y, pid) {
    const reach = SUB_R + 30;
    // 右手：弧在筆尖左側；太靠邊時翻到另一側
    let side = prefs.hand === 'left' ? 1 : -1;
    if (side < 0 && x - (RING_R + RING_BAND) < 8) side = 1;
    else if (side > 0 && x + (RING_R + RING_BAND) > W - 8) side = -1;
    const cx = x, cy = Math.max(reach * .75, Math.min(H - RING_R - RING_BAND / 2, y));
    const n = RING_ITEMS.length, span = (n - 1) * RING_STEP;
    // 角度（螢幕座標，0 = 右、90 = 下）。左側弧以 180° 為中心，由上而下排列
    const mid = side < 0 ? 180 : 0;
    const angles = RING_ITEMS.map((_, i) => side < 0 ? mid + span / 2 - i * RING_STEP : mid - span / 2 + i * RING_STEP);
    ring = { pid, cx, cy, side, hi: null, angles, sub: null };
    ringEl.style.left = cx + 'px'; ringEl.style.top = cy + 'px';
    const pad = RING_STEP / 2 - 2;
    bandPath(ringEl.querySelector(':scope > svg'), RING_R, RING_BAND, angles[0] + (side < 0 ? pad : -pad), angles[n - 1] - (side < 0 ? pad : -pad), side);
    ringEl.querySelectorAll(':scope > [data-ring]').forEach((b, i) => place(b, angles[i], RING_R));
    ringEl.hidden = false;
    closeSub();
    refreshRing();
  }
  function refreshRing() {
    ringEl.querySelectorAll(':scope > [data-ring]').forEach((b) => {
      b.classList.toggle('on', b.dataset.ring === tool);
      const dot = b.querySelector('i');
      if (dot) dot.style.background = PALETTE[b.dataset.ring][cur[b.dataset.ring].c];
    });
    const ct = colorTool(), st = sizeTool();
    const cb = ringEl.querySelector('[data-ring="color"]'), sb = ringEl.querySelector('[data-ring="size"]');
    cb.disabled = !ct; sb.disabled = !st;
    cb.querySelector('b').style.background = ct ? (tool === 'lasso' ? 'conic-gradient(' + PALETTE.pen.join(',') + ',' + PALETTE.pen[0] + ')' : PALETTE[ct][cur[ct].c]) : 'var(--line)';
    const d = st ? SIZE_DOT[st][cur[st].s] : 8;
    Object.assign(sb.querySelector('b').style, { width: d + 'px', height: d + 'px' });
    ringEl.querySelector('[data-ring="undo"]').disabled = !stack().u.length;
  }
  function openSub(kind) {
    if (ring.sub?.kind === kind) return;
    const ct = colorTool(), st = sizeTool();
    if ((kind === 'color' && !ct) || (kind === 'size' && !st)) { closeSub(); return; }
    const opts = kind === 'color' ? PALETTE[ct].map((c, i) => ({ v: i, c })) : [0, 1, 2].map((i) => ({ v: i, d: SIZE_DOT[st][i] }));
    const base = ring.angles[RING_ITEMS.indexOf(kind)];
    // 沿著主弧外側、往主弧延伸的方向展開（避開右上方的筆桿）
    const dir = ring.side;
    const start = base - dir * SUB_STEP * .5;
    const angles = opts.map((_, i) => start + dir * i * SUB_STEP);
    ring.sub = { kind, angles, opts };
    const pad = SUB_STEP / 2 - 1;
    bandPath(subEl.querySelector('svg'), SUB_R, 50, angles[0] - dir * pad, angles[angles.length - 1] + dir * pad, dir);
    const box = subEl.querySelector('.ring-opts');
    const curV = kind === 'color' ? (tool === 'lasso' ? -1 : cur[ct].c) : cur[st].s;
    box.innerHTML = opts.map((o) => `<button data-opt="${o.v}" class="${o.v === curV ? 'on' : ''}" aria-label="${kind === 'color' ? '顏色' : '粗細'} ${o.v + 1}">${kind === 'color' ? `<b class="ring-color" style="background:${o.c}"></b>` : `<b class="ring-size" style="width:${o.d}px;height:${o.d}px"></b>`}</button>`).join('');
    box.querySelectorAll('button').forEach((b, i) => { place(b, angles[i], SUB_R); b.onclick = () => { applyOpt(kind, +b.dataset.opt); refreshRing(); ring && (ring.sub = null, openSub(kind)); }; });
    subEl.hidden = false;
  }
  function closeSub() { if (ring) ring.sub = null; subEl.hidden = true; }
  function applyOpt(kind, v) {
    if (kind === 'color') {
      if (tool === 'lasso') { if (sel) recolor(PALETTE.pen[v]); }
      else cur[tool].c = v;
    } else cur[tool].s = v;
    ui();
  }
  function closeRing() { ring = null; ringEl.hidden = true; subEl.hidden = true; }
  const angDist = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
  function nearest(deg, angles, tol) {
    let best = -1, bd = tol;
    angles.forEach((a, i) => { const d = angDist(deg, a); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  function ringHover(x, y) {
    const dx = x - ring.cx, dy = y - ring.cy, r = Math.hypot(dx, dy);
    const deg = Math.atan2(dy, dx) * 180 / Math.PI;
    // 外圈展開時：往外滑就在外圈選；介於兩圈之間維持原狀，避免斜著滑過去時誤切換
    if (ring.sub && r > RING_R + 12) {
      if (r < RING_R + RING_BAND / 2 + 4) return;
      const i = nearest(deg, ring.sub.angles, SUB_STEP / 2 + 4);
      ringHighlight(i >= 0 ? { opt: ring.sub.opts[i].v } : null);
      return;
    }
    if (r < RING_R - RING_BAND) { ringHighlight(null); return; }
    const i = nearest(deg, ring.angles, RING_STEP / 2 - 3);
    if (i < 0) return; // 兩格之間：維持目前的選擇
    let t = i >= 0 ? RING_ITEMS[i] : null;
    if (t && ringEl.querySelector(`[data-ring="${t}"]`).disabled) t = null;
    if (t === 'color' || t === 'size') openSub(t);
    else if (t) closeSub();
    ringHighlight(t ? { item: t } : null);
  }
  function ringHighlight(h) {
    if (ring) ring.hi = h;
    ringEl.querySelectorAll(':scope > [data-ring]').forEach((b) => b.classList.toggle('hi', !!h && b.dataset.ring === h.item));
    subEl.querySelectorAll('[data-opt]').forEach((b) => b.classList.toggle('hi', !!h && h.opt === +b.dataset.opt));
  }
  /** 筆離開螢幕：滑到哪一格就套用哪一格；停在顏色/粗細或原地放開則保留轉盤讓你點選 */
  function ringRelease(up) {
    const h = up ? ring.hi : null;
    ring.pid = null;
    if (h?.opt != null) { applyOpt(ring.sub.kind, h.opt); closeRing(); return; }
    if (h?.item && h.item !== 'color' && h.item !== 'size') { closeRing(); ringPick(h.item); return; }
    ringHighlight(null);
  }
  function ringPick(t) { if (t === 'undo') undo(); else setTool(t); }
  ringEl.querySelectorAll(':scope > [data-ring]').forEach((b) => (b.onclick = () => {
    const t = b.dataset.ring;
    if (t === 'color' || t === 'size') { if (ring?.sub?.kind === t) closeSub(); else openSub(t); return; }
    if (t === 'undo') { undo(); refreshRing(); return; } // 點復原：轉盤留著可連點
    setTool(t); closeRing();
  }));
  function setTool(t) { closePop(); if (t !== 'lasso') clearSel(); else finishEdit(); tool = t; hover = null; liveDirty = true; ui(); }
  root.querySelectorAll('[data-tool]').forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));
  function ui() {
    root.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === tool));
    let h = '';
    if (tool === 'pen' || tool === 'hl' || tool === 'lasso') {
      const pal = tool === 'lasso' ? 'pen' : tool, c = cur[pal];
      h += PALETTE[pal].map((col, i) => `<button class="sw${tool !== 'lasso' && i === c.c ? ' on' : ''}" data-c="${i}" aria-label="顏色 ${i + 1}"><i style="background:${col}"></i></button>`).join('');
    }
    if (tool === 'mask') {
      if (!lesson) h += MASK_COLORS.map((col, i) => `<button class="sw${i === cur.mask.c ? ' on' : ''}" data-mc="${i}" aria-label="遮罩顏色 ${i + 1}"><i style="background:${col}"></i></button>`).join('') + '<span class="sep"></span>';
      h += `<div class="seg"><button data-ma="open" title="這一頁的遮罩全部掀開">全掀開</button><button data-ma="close" title="這一頁的遮罩全部蓋上">全蓋上</button></div>`;
    } else if (tool === 'text') {
      const p = txtProps();
      h += PALETTE.pen.map((col, i) => `<button class="sw${col === p.c ? ' on' : ''}" data-tc="${i}" aria-label="文字顏色 ${i + 1}"><i style="background:${col}"></i></button>`).join('');
      h += '<span class="sep tsz-sep"></span>' + TEXT_SIZES.map((f, i) => `<button class="tsz${f === p.f ? ' on' : ''}" data-ts="${i}" aria-label="字級 ${i + 1}"><b style="font-size:${[13, 17, 23][i]}px">A</b></button>`).join('');
      h += `<span class="sep"></span><button class="tstyle" data-tstyle aria-label="字級、背景與外框" title="字級、背景與外框">${styleChip(p.b)}</button>`;
    } else if (tool === 'laser') {
      h += LASER_COLORS.map((col, i) => `<button class="sw${i === cur.laser.c ? ' on' : ''}" data-lc="${i}" aria-label="雷射顏色 ${['紅', '綠', '藍'][i]}"><i style="background:${col}"></i></button>`).join('');
      h += `<span class="sep"></span><div class="seg"><button data-lm="trail" class="${cur.laser.m === 'trail' ? 'on' : ''}" title="留下一段會淡掉的光">軌跡</button><button data-lm="dot" class="${cur.laser.m === 'dot' ? 'on' : ''}" title="只有筆尖一個光點">光點</button></div>`;
    } else if (tool !== 'lasso') {
      const c = cur[tool]; if (h) h += '<span class="sep"></span>';
      h += [0, 1, 2].map((i) => `<button class="sz${i === c.s ? ' on' : ''}" data-s="${i}" aria-label="粗細 ${i + 1}"><i style="width:${[6, 10, 15][i]}px;height:${[6, 10, 15][i]}px"></i></button>`).join('');
    }
    if (tool === 'eraser') h += `<span class="sep"></span><div class="seg"><button data-m="whole" class="${cur.eraser.mode === 'whole' ? 'on' : ''}">整筆</button><button data-m="part" class="${cur.eraser.mode === 'part' ? 'on' : ''}">局部</button></div>`;
    vary.innerHTML = h;
    const s = stack();
    $('undo').disabled = !s.u.length;
    $('redo').disabled = !s.r.length;
    $('pg-num').textContent = `${pageIdx + 1} / ${pages.length}`;
    $('b-priv').classList.toggle('priv-on', act === 'priv');
    $('b-priv').setAttribute('aria-pressed', String(act === 'priv'));
    $('pg-prev').disabled = pageIdx === 0;
    $('pg-next').disabled = pageIdx >= pages.length - 1;
    $('b-side').classList.toggle('on', !side.hidden);
    $('p-del').disabled = lesson ? !isLessonPage(page) : m.pages.length <= 1;
    $('p-add').title = lesson ? '新增只屬於本班的頁面：空白頁、圖片或 PDF' : '在這頁後面新增頁面：空白頁、圖片或 PDF';
    if ($('panel').classList.contains('open')) {
      const kb = (JSON.stringify(strokes.map(toData)).length / 1024).toFixed(1);
      const who = (lesson ? '本班' : '') + (act === 'priv' ? '老師專用 ' : lesson ? ' ' : '');
      $('stats').textContent = `${who}${strokes.length} 筆畫 · 約 ${kb} KB`;
      $('o-clear').textContent = `清除${lesson ? '本班' : ''}此頁${act === 'priv' ? '老師專用' : ''}筆跡`;
      $('note').textContent = lesson
        ? `上課模式：寫在「${cls.name}」自己的圖層，範本筆跡在下面、不會被擦到。PDF 原檔不會被修改。`
        : '備課模式：寫在範本上，所有班級都看得到。PDF 原檔不會被修改，資料只存在這台裝置。';
      if (act === 'priv') $('note').textContent += ' 目前是老師專用：寫的東西只有你看得到，投影與匯出的 PDF 都不會出現。';
      $('o-bg-row').hidden = page.type !== 'blank';
      root.querySelectorAll('#o-bg button').forEach((b) => b.classList.toggle('on', b.dataset.v === page.bg));
      $('o-pencil').checked = prefs.pencilOnly;
      $('o-ring').checked = prefs.ring;
      root.querySelectorAll('#o-hand button').forEach((b) => b.classList.toggle('on', b.dataset.v === prefs.hand));
      root.querySelectorAll('#o-theme button').forEach((b) => b.classList.toggle('on', b.dataset.v === getTheme()));
    }
  }
  on(vary, 'click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.c != null) { if (tool === 'lasso') { if (sel) recolor(PALETTE.pen[+b.dataset.c]); } else cur[tool].c = +b.dataset.c; }
    if (b.dataset.s != null) cur[tool].s = +b.dataset.s;
    if (b.dataset.lc != null) { cur.laser.c = +b.dataset.lc; saveLaser(); }
    if (b.dataset.lm) { cur.laser.m = b.dataset.lm; saveLaser(); }
    if (b.dataset.m) cur.eraser.mode = b.dataset.m;
    if (b.dataset.mc != null) { cur.mask.c = +b.dataset.mc; const k = selMask(); if (k) { const n = replaceMask(k, { c: MASK_COLORS[cur.mask.c] }); maskSel = n.id; } }
    if (b.dataset.ma) setOpen(masksOf().map((k) => k.id), b.dataset.ma === 'open');
    if (b.dataset.tc != null) applyText({ c: PALETTE.pen[+b.dataset.tc] });
    if (b.dataset.ts != null) applyText({ f: TEXT_SIZES[+b.dataset.ts] });
    if (b.dataset.tstyle != null) { togglePop(b); return; }
    ui();
  });
  // 編輯文字時按工具列：不要讓輸入框失去焦點（改顏色、字級時繼續打字）
  on(vary, 'pointerdown', (e) => { if (edit) e.preventDefault(); });
  function setAct(a) {
    if (a === act) return;
    clearSel(); cancelInput(); cancelHold(); closeRing();
    act = a; bindPage();
    sceneDirty = liveDirty = true; ui();
    toast(a === 'priv' ? '老師專用：現在寫的東西只有你看得到，投影端看不到' : '回到一般筆跡（投影端看得到）', 2500);
  }
  $('b-priv').onclick = () => setAct(act === 'priv' ? 'ink' : 'priv');
  $('undo').onclick = undo;
  $('redo').onclick = redo;
  $('zoom').onclick = () => animateView(fitView(page), 200);
  $('pg-prev').onclick = () => flip(-1);
  $('pg-next').onclick = () => flip(1);
  const panel = $('panel');
  function closePanel() { panel.classList.remove('open'); }
  $('more').onclick = () => { panel.classList.toggle('open'); ui(); };
  $('o-pencil').onchange = (e) => { prefs.pencilOnly = e.target.checked; savePrefs(prefs); };
  $('o-ring').onchange = (e) => { prefs.ring = e.target.checked; savePrefs(prefs); };
  $('o-theme').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; setTheme(b.dataset.v); sceneDirty = true; ui(); };
  $('o-hand').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; prefs.hand = b.dataset.v; savePrefs(prefs); ui(); };
  $('o-bg').onclick = (e) => {
    const b = e.target.closest('button'); if (!b || page.type !== 'blank') return;
    page.bg = b.dataset.v; sceneDirty = true; ui(); sidebar.invalidate(page.id);
    if (isLessonPage(page) || !lesson) saveMeta(true); else { materialDirty = true; flush(); }
    if (m.pages[0] === page) coverDirty = true;
  };
  $('o-clear').onclick = () => { if (!strokes.length) return; clearSel(); commit({ rm: strokes.slice(), add: [] }); closePanel(); };
  $('b-home').onclick = () => hooks.onExit();

  // ---------- 投影 ----------
  let caster = null;
  function castTick() {
    const x0 = Math.max(0, -view.x / view.k), y0 = Math.max(0, -view.y / view.k);
    const x1 = Math.min(page.w, (W - view.x) / view.k), y1 = Math.min(page.h, (H - view.y) / view.k);
    const whole = (x1 - x0) >= page.w * .97 && (y1 - y0) >= page.h * .97;
    caster.tick({
      page, mid: m.id, lid: lesson?.id || null, strokes: inkMap.get(page.id) || [], base: baseInk?.get(page.id),
      masks: masksOf(), isOpen,
      drawing: act === 'priv' ? null : drawing, // 老師專用的筆畫不送
      laser,
      view: whole || x1 <= x0 || y1 <= y0 ? null : [x0, y0, x1, y1],
    });
    const err = caster.error;
    if (!!err !== castErr) {
      castErr = !!err; castUi();
      if (err?.denied && !castDeniedShown) { castDeniedShown = true; toast('投影送不出去：Firebase 拒絕寫入。請確認資料庫的「規則」已貼上並發布（docs/FIREBASE_SETUP.md 第 5 步）', 8000); }
    }
  }
  let castErr = false, castDeniedShown = false;
  function castUi() { $('b-cast').classList.toggle('casting', !!caster && !castErr); $('b-cast').classList.toggle('cast-err', !!caster && castErr); }
  function startCast() {
    caster = cast.start(); castUi(); liveDirty = true;
    caster.tool(tools.castState());
    caster.link(null); notes.castChanged();
    caster.area(null); stuListen(true);
    cloud.schedule(300); // 投影端要從雲端硬碟讀 PDF：確保已上傳
    toast('投影中。在教室電腦打開 Teaching Studio 網址後面加上 #projector', 5000);
  }
  async function connectCast(needGoogle) {
    try {
      if (needGoogle) await auth.signIn();
      await fb.signInWithGoogle();
      startCast();
    } catch (e) { toast(e?.message || String(e), 6000); }
  }
  $('b-cast').onclick = async () => {
    if (!fb.configured()) { toast('還沒設定投影用的 Firebase，請看 docs/FIREBASE_SETUP.md', 5000); return; }
    if (caster) {
      const er = caster.error;
      const here = stuArea?.pid === page.id;
      const v = await menuDialog({ title: `${er ? (er.denied ? '投影送不出去：Firebase 拒絕寫入（請檢查資料庫規則是否已發布）' : `投影連線中斷，重試中…（${er.message}）`) : '投影中'}\n帳號：${fb.user()?.email || '（未知）'}（教室電腦要登入同一個）\n教室電腦打開：${location.origin}${location.pathname}#projector`, items: [
        here ? { v: 'area-off', label: '關閉學生書寫區' } : { v: 'area', label: stuArea ? '在這一頁重新拉出學生書寫區' : '在這一頁拉出學生書寫區' },
        { v: 'stop', label: '停止投影', danger: true }] });
      if (!v || closed || !caster) return;
      if (v === 'area') startArea();
      if (v === 'area-off') setArea(null);
      if (v === 'stop') { setArea(null); stuListen(false); caster.stop(); caster = null; castErr = false; cast.stopWanted(); castUi(); showLink(null); notes.castChanged(); toast('已停止投影'); }
      return;
    }
    if (fb.signedIn()) { startCast(); return; }
    // 需要 Google 登入時，必須在點擊當下（不能先 await）開登入視窗
    connectCast(!auth.token());
  };
  if (cast.wanted() && fb.configured() && fb.signedIn()) { caster = cast.start(); caster.tool(tools.castState()); caster.link(null); caster.area(null); }
  // ---------- 學生書寫區（投影端觸控螢幕） ----------
  // 上課投影時，老師在 iPad 拉出一塊範圍（可移動、拖四角改大小、關閉），學生只能在這個範圍裡寫。
  // 學生的筆畫由投影端寫到 room 的 stu/add，這裡收進本班圖層（標記 by:'s'）、存檔，再刪掉那筆當作確認；
  // 投影端擦掉的寫到 stu/del。老師在 iPad 上可以像一般筆跡一樣擦掉或留著。
  let stuArea = null; // {pid, r:[x0,y0,x1,y1]}
  let areaMode = null; // 'new'（等老師拖出範圍）| 'edit'（調整中）
  let areaAct = null; // {pid, kind:'new'|'move'|'nw'|'ne'|'sw'|'se', from, to}
  const AREA_MIN = 80;
  function startArea() {
    if (!lesson) { toast('學生書寫區要在班級上課時使用（學生寫的會存到這個班的紀錄）。請先用左上角的按鈕切換到班級。', 6000); return; }
    clearSel(); areaMode = 'new'; placeAreaBar(); liveDirty = true;
  }
  function setArea(a) {
    stuArea = a;
    if (!a) areaMode = null;
    caster?.area(a);
    placeAreaBar(); liveDirty = true;
  }
  /** 調整中的範圍（拖動時跟著手指） */
  function areaRect() {
    const a = areaAct;
    if (a?.kind === 'new') return maskRect(a.from, a.to);
    if (!stuArea || stuArea.pid !== page.id) return null;
    if (!a) return stuArea.r;
    let [x0, y0, x1, y1] = stuArea.r;
    const dx = a.to[0] - a.from[0], dy = a.to[1] - a.from[1];
    if (a.kind === 'move') {
      const mx = Math.max(-x0, Math.min(page.w - x1, dx)), my = Math.max(-y0, Math.min(page.h - y1, dy));
      return [x0 + mx, y0 + my, x1 + mx, y1 + my];
    }
    if (a.kind.includes('w')) x0 = Math.max(0, Math.min(x1 - AREA_MIN, x0 + dx)); else x1 = Math.min(page.w, Math.max(x0 + AREA_MIN, x1 + dx));
    if (a.kind.includes('n')) y0 = Math.max(0, Math.min(y1 - AREA_MIN, y0 + dy)); else y1 = Math.min(page.h, Math.max(y0 + AREA_MIN, y1 + dy));
    return [x0, y0, x1, y1];
  }
  function areaDown(e) {
    const w = toWorld(...rel(e));
    if (areaMode === 'new') { areaAct = { pid: e.pointerId, kind: 'new', from: w, to: w }; }
    else {
      const r = stuArea?.pid === page.id && stuArea.r;
      if (!r) { areaMode = null; placeAreaBar(); return false; }
      const sx = (x) => x * view.k + view.x, sy = (y) => y * view.k + view.y;
      const corner = [['nw', r[0], r[1]], ['ne', r[2], r[1]], ['sw', r[0], r[3]], ['se', r[2], r[3]]].find(([, x, y]) => Math.hypot(e.clientX - sx(x), e.clientY - sy(y)) < 30);
      if (corner) areaAct = { pid: e.pointerId, kind: corner[0], from: w, to: w };
      else if (w[0] >= r[0] && w[0] <= r[2] && w[1] >= r[1] && w[1] <= r[3]) areaAct = { pid: e.pointerId, kind: 'move', from: w, to: w };
      else { areaMode = null; placeAreaBar(); liveDirty = true; return true; } // 點外面：調整完成
    }
    board.setPointerCapture(e.pointerId);
    placeAreaBar(); liveDirty = true;
    return true;
  }
  function finishArea(ok) {
    const r = ok ? areaRect() : null, kind = areaAct.kind;
    areaAct = null; liveDirty = true;
    if (r && kind === 'new') {
      if ((r[2] - r[0]) * view.k < 40 || (r[3] - r[1]) * view.k < 40) { placeAreaBar(); return; } // 太小：當成點一下，繼續等
      areaMode = 'edit';
      setArea({ pid: page.id, r: r.map((x) => +x.toFixed(1)) });
      toast('學生現在可以在投影端的綠色框裡書寫。拖框可以移動、拖四角可以改大小，點框外面完成。', 5000);
      return;
    }
    if (r) setArea({ pid: stuArea.pid, r: r.map((x) => +x.toFixed(1)) });
    placeAreaBar();
  }
  function drawArea(c) {
    const r = areaRect(); if (!r) return;
    const k = view.k, edit = areaMode === 'edit' || areaAct?.kind === 'new';
    c.save();
    rrect(c, r[0], r[1], r[2] - r[0], r[3] - r[1], 8 / k);
    c.fillStyle = 'rgba(27,138,58,.06)'; c.fill();
    c.setLineDash([9 / k, 6 / k]); c.lineWidth = 2.5 / k; c.strokeStyle = '#1b8a3a'; c.stroke();
    if (edit && areaAct?.kind !== 'new') {
      c.setLineDash([]);
      for (const [x, y] of [[r[0], r[1]], [r[2], r[1]], [r[0], r[3]], [r[2], r[3]]]) { c.beginPath(); c.arc(x, y, 9 / k, 0, 7); c.fillStyle = '#fff'; c.fill(); c.lineWidth = 3 / k; c.stroke(); }
    }
    c.restore();
  }
  const areaBar = $('area-bar');
  function placeAreaBar() {
    if (areaMode === 'new' && !areaAct) {
      areaBar.innerHTML = '<span>用筆或手指在頁面上拖出學生書寫區</span><button data-a="cancel">取消</button>';
      areaBar.hidden = false;
      const br = bar.getBoundingClientRect();
      areaBar.style.left = Math.max(8, (W - areaBar.offsetWidth) / 2) + 'px'; areaBar.style.top = br.bottom + 10 + 'px';
      return;
    }
    const r = !areaAct && stuArea?.pid === page.id && stuArea.r;
    if (!r || swipeDx) { areaBar.hidden = true; return; }
    areaBar.innerHTML = `<span>學生書寫區</span>${areaMode === 'edit' ? '<button class="main" data-a="done">完成</button>' : '<button data-a="edit">調整</button>'}<button data-a="off">關閉</button>`;
    areaBar.hidden = false;
    const x = r[0] * view.k + view.x, y = r[1] * view.k + view.y, h = areaBar.offsetHeight;
    areaBar.style.left = Math.max(8, Math.min(W - areaBar.offsetWidth - 8, x)) + 'px';
    const top = bar.getBoundingClientRect().bottom + 6;
    areaBar.style.top = Math.max(top, y - h - 8) + 'px';
  }
  on(areaBar, 'pointerdown', (e) => e.stopPropagation());
  on(areaBar, 'click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const a = b.dataset.a;
    if (a === 'cancel' || a === 'done') areaMode = null;
    if (a === 'edit') { clearSel(); areaMode = 'edit'; }
    if (a === 'off') { setArea(null); toast('已關閉學生書寫區（學生寫的內容會留著）'); }
    placeAreaBar(); liveDirty = true;
  });
  // 收學生筆跡
  let stuConn = null;
  function stuListen(on1) {
    if (!on1) { stuConn?.close(); stuConn = null; return; }
    if (!lesson || stuConn || !caster) return;
    stuConn = fb.listen((t) => ingest(t), null, 'stu');
  }
  function ingest(t) {
    if (!caster || closed) return;
    const ack = {};
    const touched = new Set();
    const mp = layerMaps.get(LAYER);
    for (const [id, s] of Object.entries(t?.add || {})) {
      ack[`stu/add/${id}`] = null;
      if (!s?.p?.length || !pages.some((p) => p.id === s.pid)) continue;
      const a = mp.get(s.pid) || [];
      if (a.some((x) => x.id === id)) continue;
      seeZ(s.z);
      mp.set(s.pid, [...a, { id, z: s.z, t: 'pen', c: s.c, s: s.s, p: s.p, by: 's' }].sort((x, y) => x.z - y.z));
      touched.add(s.pid);
    }
    for (const [id, pid] of Object.entries(t?.del || {})) {
      ack[`stu/del/${id}`] = null;
      const a = mp.get(pid);
      if (!a?.some((x) => x.id === id && x.by === 's')) continue;
      mp.set(pid, a.filter((x) => x.id !== id));
      touched.add(pid);
    }
    for (const pid of touched) { markDirty(pid, 'ink'); sidebar.invalidate(pid); }
    if (touched.size) { if (act === 'ink') bindPage(); if (sel) { sel.ids = new Set(strokes.filter((x) => sel.ids.has(x.id)).map((x) => x.id)); if (!sel.ids.size) sel = null; else sel.box = selBox(); } sceneDirty = liveDirty = true; }
    if (Object.keys(ack).length) caster.write(ack);
  }
  if (caster) stuListen(true);
  // ---------- 備註（網址可以在投影端打開） ----------
  const notes = createNotes({
    root, btn: $('b-note'),
    page: () => page, pageNo: () => pageIdx + 1,
    recs: (pid) => arrOf('note', pid),
    save: (pid) => { dirty.add(dk(NOTE, pid)); materialDirty = true; clearTimeout(saveT); saveT = setTimeout(flush, 400); },
    casting: () => !!caster,
    openLink: async (l) => {
      if (!caster) { web.open(l); return; }
      const kind = l.s ? 'sf' : isVideo(l.u) ? 'yt' : 'app';
      const v = await linkOpenDialog(l, kind);
      if (!v) return;
      if (v.pj) showLink({ id: uid(), u: l.u, l: l.l, w: l.s ? 1 : 0 }); // 設成 Safari 的網址：投影端開新視窗
      if (v.ipad) {
        if (l.s) window.open(l.u, '_blank', 'noopener');
        else web.open(l, { pj: v.pj });
      }
    },
  });
  // 網頁打不開（空白）時按「以後都用 Safari 開」：記到這個網址上
  const web = createWebLayer(root, { onPjClose: () => showLink(null), preferSafari: (l) => { if (l.id) { notes.setMode(l.id, true); toast('這個網址以後都會用 Safari 開啟'); } } });
  // 投影中打開網址：勾「投影端」「iPad」決定在哪裡開。每種網址（一般／YouTube／Safari）記住上次的勾選。
  const LINK_OPEN_DEF = { app: { pj: 1, ipad: 1 }, yt: { pj: 1, ipad: 0 }, sf: { pj: 1, ipad: 0 } };
  function linkOpenDialog(l, kind) {
    let saved = {}; try { saved = JSON.parse(localStorage.getItem('ts-linkopen') || '{}'); } catch {}
    const st = { ...LINK_OPEN_DEF[kind], ...saved[kind] };
    const sub = {
      pj: kind === 'yt' ? '教室螢幕播放，iPad 可以遙控' : kind === 'sf' ? '教室電腦開新視窗' : '教室螢幕顯示',
      ipad: kind === 'sf' ? '用 Safari 開啟' : '可以直接操作（和投影端不同步）',
    };
    const row = (k, t) => `<label class="lo-row"><input type="checkbox" data-k="${k}"${st[k] ? ' checked' : ''}><span><b>${t}</b><small>${sub[k]}</small></span></label>`;
    const esc1 = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    return openDialog(`<h2>${esc1(l.l)}</h2><div class="lo">${row('pj', '投影端')}${row('ipad', 'iPad')}</div>
      <p class="lo-warn" hidden>兩邊都會播放，聲音會重複。</p>
      <div class="dlg-act"><button class="btn" data-x>取消</button><button class="btn btn-main" data-go>開啟</button></div>`,
    (w, close) => {
      const go = w.querySelector('[data-go]');
      const sync = () => {
        for (const c of w.querySelectorAll('[data-k]')) st[c.dataset.k] = c.checked ? 1 : 0;
        go.disabled = !st.pj && !st.ipad;
        w.querySelector('.lo-warn').hidden = !(kind === 'yt' && st.pj && st.ipad);
      };
      w.addEventListener('change', sync); sync();
      w.querySelector('[data-x]').onclick = () => close(null);
      go.onclick = () => {
        saved[kind] = { pj: st.pj, ipad: st.ipad };
        try { localStorage.setItem('ts-linkopen', JSON.stringify(saved)); } catch {}
        close({ pj: !!st.pj, ipad: !!st.ipad });
      };
      go.focus();
    });
  }
  /** 在投影端打開的連結（null = 關閉），iPad 下方顯示「投影端正在顯示…」 */
  let liveLink = null;
  function showLink(l) {
    liveLink = l;
    caster?.link(l);
    const bar = $('link-live');
    bar.hidden = !l;
    // YouTube 影片可以從 iPad 遙控（其他網站沒辦法從外面控制）
    const video = !!(l && isVideo(l.u));
    bar.classList.toggle('video', video);
    ytBar.hidden = !video;
    ytListen(video);
    ytSt = video ? { t: 0, d: 0, p: 1, m: 0, v: 100, at: performance.now(), known: false } : null;
    ytQN = 0; seeking = false;
    ytRender();
    if (!l) web.setPj(false);
    // 回到白板之後，可以再從這裡打開 iPad 上的網頁
    const ib = $('link-ipad');
    ib.hidden = !l || video;
    ib.textContent = l?.w ? '在 iPad 用 Safari 開' : '在 iPad 上看';
    if (l) { bar.querySelector('.ll-row span').textContent = `${l.w ? '投影端開了新視窗' : '投影端正在顯示'}：${l.l}`; toast(l.w ? '已在投影端開新視窗' : '已在投影端打開'); }
    if (video) notes.close(); // 備註面板會蓋住影片控制列
  }
  const isVideo = (u) => /\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(u);
  $('link-close').onclick = () => showLink(null);
  $('link-ipad').onclick = () => {
    const l = liveLink; if (!l) return;
    if (l.w) window.open(l.u, '_blank', 'noopener');
    else web.open(l, { pj: true });
  };
  // ---------- YouTube 遙控：指令寫到 link/q，投影端回報狀態到 link/st ----------
  const ytBar = $('link-live').querySelector('.ll-yt');
  const seekEl = ytBar.querySelector('.ll-seek'), volEl = ytBar.querySelector('.ll-vol');
  let ytSt = null, ytQN = 0, ytConn = null, ytTick = 0, seeking = false, volT = 0;
  const fmtT = (x) => { x = Math.max(0, Math.floor(x || 0)); const h = Math.floor(x / 3600), m = Math.floor(x / 60) % 60, sec = String(x % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`; };
  const ytNow = () => { const st = ytSt; if (!st) return 0; const t = st.t + (st.p ? (performance.now() - st.at) / 1000 : 0); return st.d ? Math.min(st.d, t) : t; };
  function ytListen(on1) {
    ytConn?.close(); ytConn = null; clearInterval(ytTick); ytTick = 0;
    if (!on1 || !caster) return;
    ytConn = fb.listen((st) => {
      if (!st || !liveLink || st.id !== liveLink.id || !ytSt) return;
      if ((st.q || 0) < ytQN) return; // 投影端還沒執行到最新的指令：先用 iPad 自己的估計
      ytSt = { t: +st.t || 0, d: +st.d || 0, p: st.p ? 1 : 0, m: st.m ? 1 : 0, v: st.v ?? 100, at: performance.now(), known: true };
      ytRender();
    }, null, 'link/st');
    ytTick = setInterval(ytRender, 250);
  }
  function ytRender() {
    const st = ytSt; if (!st) return;
    const play = ytBar.querySelector('.ll-play');
    play.innerHTML = st.p ? ICONS.pause : ICONS.play; play.setAttribute('aria-label', st.p ? '暫停' : '播放');
    const mute = ytBar.querySelector('.ll-mute');
    const silent = st.m || !st.v;
    mute.innerHTML = silent ? ICONS.muted : ICONS.volume; mute.setAttribute('aria-label', silent ? '開啟聲音' : '靜音'); mute.classList.toggle('on', !!silent);
    seekEl.disabled = !st.known || !st.d;
    if (st.d) { seekEl.max = Math.floor(st.d); ytBar.querySelector('.ll-dur').textContent = fmtT(st.d); }
    if (!seeking) { const t = ytNow(); seekEl.value = Math.floor(t); ytBar.querySelector('.ll-time').textContent = fmtT(t); }
    if (document.activeElement !== volEl) volEl.value = st.m ? 0 : st.v;
  }
  function yq(a, v) {
    if (!liveLink || !caster || !ytSt) return;
    caster.linkQ(++ytQN, a, v);
    // 先在 iPad 上反映，等投影端回報再校正
    const t = ytNow();
    if (a === 'play') Object.assign(ytSt, { t, p: 1 });
    if (a === 'pause') Object.assign(ytSt, { t, p: 0 });
    if (a === 'seek') ytSt.t = v;
    if (a === 'restart') Object.assign(ytSt, { t: 0, p: 1 });
    if (a === 'mute') ytSt.m = 1;
    if (a === 'unmute') { ytSt.m = 0; if (!ytSt.v) ytSt.v = 50; }
    if (a === 'vol') Object.assign(ytSt, { v, m: v ? 0 : ytSt.m });
    ytSt.at = performance.now();
    ytRender();
  }
  on(ytBar, 'click', (e) => {
    const b = e.target.closest('button[data-y]'); if (!b || !ytSt) return;
    const y = b.dataset.y, t = ytNow(), d = ytSt.d || Infinity;
    if (y === 'play') yq(ytSt.p ? 'pause' : 'play');
    if (y === 'back') yq('seek', Math.max(0, Math.round(t - 10)));
    if (y === 'fwd') yq('seek', Math.min(d, Math.round(t + 10)));
    if (y === 'restart') yq('restart');
    if (y === 'mute') { if (ytSt.m || !ytSt.v) { yq('unmute'); if (!ytSt.v || ytSt.v < 5) yq('vol', 50); } else yq('mute'); }
  });
  on(seekEl, 'input', () => { seeking = true; ytBar.querySelector('.ll-time').textContent = fmtT(+seekEl.value); });
  on(seekEl, 'change', () => { seeking = false; yq('seek', +seekEl.value); });
  on(volEl, 'input', () => { clearTimeout(volT); volT = setTimeout(() => yq('vol', +volEl.value), 150); });
  on(volEl, 'change', () => { clearTimeout(volT); yq('vol', +volEl.value); volEl.blur(); });
  // ---------- 課堂工具 ----------
  const toolPanel = tools.mount(root, $('b-tools'), { classId: cls?.id || null });
  const offTools = tools.onChange((st) => caster?.tool(st));
  $('o-export').onclick = async () => {
    closePanel(); clearSel();
    toast('正在匯出 PDF…', 0);
    try {
      flushMeta(); await flush();
      const { exportPdf } = await import('../export/pdfexport.js');
      const r = await exportPdf(m.id, cls?.id || null, (d, n) => toast(`正在匯出 PDF… ${d} / ${n} 頁`, 0));
      hideToast();
      await saveFileDialog({ title: 'PDF 已完成', body: lesson ? `範本筆跡＋「${cls.name}」的筆跡` : '範本與筆跡', ...r });
    } catch (e) { console.error(e); toast('匯出失敗：' + (e?.message || e), 6000); }
  };

  // ---------- 頁面縮圖與頁面操作 ----------
  const sidebar = createSidebar({
    root: side, list: $('thumbs'),
    pages: () => pages, current: () => page.id,
    ink: (id) => (baseInk ? [...(baseInk.get(id) || []), ...(inkMap.get(id) || [])] : inkMap.get(id) || []),
    mark: (p) => isLessonPage(p),
    go: goTo,
    move: (from, to) => { if (lesson) { toast('上課模式不能調整範本頁序，請回到備課模式'); return; } movePage(from, to); },
  });
  function toggleSide(show = side.hidden) {
    if (show) sidebar.show(); else sidebar.hide();
    prefs.side = show; savePrefs(prefs);
    // 側欄開關會改變可用寬度：整頁模式就重新置中，放大中則把頁面拉回可視範圍
    const wasFit = atFit();
    requestAnimationFrame(() => {
      if (wasFit) fit(); else animateView(settleTarget(), 0);
      ensureBase(page); ui();
    });
  }
  $('b-side').onclick = () => toggleSide();
  function afterPagesChanged() {
    pages = store.mergePages(m, lesson);
    pageIdx = pages.indexOf(page);
    if (!lesson) coverDirty = true;
    saveMeta(true);
    sidebar.render(); sidebar.setCurrent(page.id);
    ui();
  }
  function movePage(from, to) {
    if (lesson || from === to || to < 0 || to >= m.pages.length) return;
    const [p] = m.pages.splice(from, 1);
    m.pages.splice(to, 0, p);
    afterPagesChanged();
  }
  /** 在目前頁後面依序插入頁面（上課時只屬於本班） */
  function insertPages(list) {
    if (lesson) {
      if (isLessonPage(page)) {
        list.forEach((np) => (np.afterId = page.afterId));
        lesson.pages.splice(lesson.pages.indexOf(page) + 1, 0, ...list);
      } else {
        list.forEach((np) => (np.afterId = page.id));
        const i = lesson.pages.findIndex((p) => p.afterId === page.id);
        if (i >= 0) lesson.pages.splice(i, 0, ...list); else lesson.pages.push(...list);
      }
    } else m.pages.splice(m.pages.indexOf(page) + 1, 0, ...list);
    afterPagesChanged();
  }
  // ---- 新增頁面選單（＋）：空白頁、圖片、PDF ----
  const addPop = $('add-pop');
  function closeAdd() { addPop.hidden = true; $('p-add').setAttribute('aria-expanded', 'false'); }
  $('p-add').onclick = () => {
    if (!addPop.hidden) { closeAdd(); return; }
    $('p-blank').querySelector('span').textContent = lesson ? '空白頁（本班）' : '空白頁';
    addPop.hidden = false; $('p-add').setAttribute('aria-expanded', 'true');
    const r = $('p-add').getBoundingClientRect();
    addPop.style.left = Math.max(8, r.left - 4) + 'px';
    addPop.style.bottom = (innerHeight - r.top + 8) + 'px';
  };
  on(document, 'pointerdown', (e) => { if (!addPop.hidden && !e.target.closest('#add-pop,#p-add')) closeAdd(); }, { capture: true });
  // 圖片、PDF 是 <label>：點下去直接打開選檔（iPad 要在點擊當下開），選單稍後收起
  for (const id of ['p-img', 'p-pdf']) on($(id), 'click', () => setTimeout(closeAdd, 400));
  $('p-blank').onclick = () => {
    closeAdd();
    insertPages([store.blankPage(page.w, page.h, page.type === 'blank' ? page.bg : 'grid')]);
    flip(1);
  };
  /** 圖片／PDF 加進來的頁：原檔記在教材的 fileIds（上課加的也是，才會同步、投影端讀得到） */
  function insertFilePages(list) {
    if (closed || !list?.length) return;
    finishEdit();
    const ids = new Set(m.fileIds || []);
    let added = false;
    for (const p of list) if (!ids.has(p.fileId)) { ids.add(p.fileId); added = true; }
    if (added) { m.fileIds = [...ids]; materialDirty = true; }
    // 新教材只有一頁、還沒寫過的空白頁：加進來的頁直接取代它（不會多一張空白頁）
    const only = !lesson && m.pages.length === 1 && page.type === 'blank' && page === m.pages[0] && isEmptyPage(page.id) ? page : null;
    insertPages(list);
    if (only) dropPage(only);
    if (lesson && added) flush();
    cloud.schedule(1500); // 投影端要從雲端硬碟讀新的檔案
    setPage(pages.indexOf(list[0]));
    toast(`已加入 ${list.length} 頁`);
  }
  const imgIn = $('p-img').querySelector('input'), pdfIn = $('p-pdf').querySelector('input');
  imgIn.onchange = async () => {
    const fs = [...(imgIn.files || [])]; imgIn.value = '';
    if (!fs.length) return;
    const { imagePage } = await import('./addpages.js');
    const out = [];
    try {
      for (const [i, f] of fs.entries()) { toast(fs.length > 1 ? `正在加入圖片… ${i + 1} / ${fs.length}` : '正在加入圖片…', 0); out.push(await imagePage(f)); }
    } catch (e) { console.error(e); toast('無法加入圖片：' + (e?.message || e), 6000); }
    hideToast();
    insertFilePages(out);
  };
  pdfIn.onchange = async () => {
    const f = pdfIn.files?.[0]; pdfIn.value = '';
    if (!f) return;
    try {
      toast('正在開啟 PDF…', 0);
      const { pickPdfPages } = await import('./addpages.js');
      const list = await pickPdfPages(f);
      hideToast();
      insertFilePages(list);
    } catch (e) { console.error(e); toast(e?.message || String(e), 6000); }
  };
  function isEmptyPage(pid) {
    for (const mp of layerMaps.values()) if (mp?.get(pid)?.length) return false;
    return !stacks.get(pid)?.u.length;
  }
  /** 拿掉一頁（不詢問）：頁面、各圖層、快取一起清掉 */
  function dropPage(gone) {
    m.pages.splice(m.pages.indexOf(gone), 1);
    for (const mp of layerMaps.values()) mp?.delete(gone.id);
    stacks.delete(gone.id);
    for (const k of [...dirty]) if (k.endsWith('\n' + gone.id)) dirty.delete(k);
    const b = bases.get(gone.id); if (b) { cancelRender(b.job); freeCanvas(b.canvas); bases.delete(gone.id); }
    coverDirty = true;
    saving = saving.then(() => store.deletePageData(m, gone.id)).catch(console.error);
    pages = store.mergePages(m, lesson);
    sidebar.render();
  }
  $('p-del').onclick = async () => {
    const own = isLessonPage(page);
    if (lesson && !own) { toast('範本的頁面請在備課模式刪除；上課時只能刪除本班加的頁'); return; }
    if (!lesson && m.pages.length <= 1) { toast('至少要保留一頁'); return; }
    const body = own ? '這一頁是上課時為本班加的，頁面和上面的筆跡會被刪除。'
      : page.type === 'pdf' ? '這一頁和它上面的筆跡（包含各班的上課筆跡）會從這份備課檔移除。PDF 原檔不受影響。'
        : '這一頁和它上面的筆跡（包含各班的上課筆跡）會被刪除。';
    const ok = await confirmDialog({ title: `刪除第 ${pageIdx + 1} 頁？`, body, ok: '刪除', danger: true });
    if (!ok || closed) return;
    const gone = page;
    const i = pageIdx;
    if (own) lesson.pages.splice(lesson.pages.indexOf(gone), 1);
    else m.pages.splice(m.pages.indexOf(gone), 1);
    for (const mp of layerMaps.values()) mp.delete(gone.id);
    stacks.delete(gone.id);
    for (const k of [...dirty]) if (k.endsWith('\n' + gone.id)) dirty.delete(k);
    const b = bases.get(gone.id); if (b) { cancelRender(b.job); freeCanvas(b.canvas); bases.delete(gone.id); }
    if (!own) coverDirty = true;
    saving = saving.then(() => store.deletePageData(m, gone.id, own ? lesson : undefined)).catch(console.error);
    pages = store.mergePages(m, lesson);
    sidebar.render();
    setPage(Math.min(i, pages.length - 1));
    toast('已刪除頁面');
  };

  // ---------- 備課／上課切換、存回範本 ----------
  function ctxLabel() {
    const b = $('b-ctx');
    b.textContent = lesson ? cls.name : '備課';
    b.classList.toggle('ctx-lesson', !!lesson);
  }
  async function newClass() {
    const name = await promptDialog({ title: '新增班級', placeholder: '例如：三年二班', ok: '建立' });
    if (!name) return null;
    return store.createClass(name);
  }
  $('b-ctx').onclick = async () => {
    closePanel();
    const classes = await store.listClasses();
    const items = [
      { v: 'tpl', label: `${lesson ? '' : '✓ '}備課（範本，所有班共用）` },
      ...classes.map((c) => ({ v: 'c:' + c.id, label: `${lesson && c.id === cls.id ? '✓ ' : ''}上課：${c.name}` })),
      { v: 'new', label: '＋ 新增班級' },
    ];
    if (lesson && lesson.open && Object.keys(lesson.open).length) items.push({ v: 'cover', label: '遮罩全部蓋回（整份教材）' });
    if (lesson) {
      items.push({ v: 'back', label: '存回範本…' });
      items.push({ v: 'wipe', label: '清空本班在這份教材的筆跡…', danger: true });
    }
    const v = await menuDialog({ title: lesson ? `上課中：${cls.name}` : '要寫在哪裡？', items });
    if (!v || closed) return;
    if (v === 'tpl') { if (lesson) hooks.onSwitch(null); return; }
    if (v.startsWith('c:')) { const id = v.slice(2); if (!lesson || id !== cls.id) hooks.onSwitch(id); return; }
    if (v === 'new') { const c = await newClass(); if (c && !closed) hooks.onSwitch(c.id); return; }
    if (v === 'cover') { lesson.open = {}; saveMeta(true); sceneDirty = true; placeSel(); toast('遮罩已全部蓋回'); return; }
    if (v === 'back') return saveBack();
    if (v === 'wipe') return wipeLesson();
  };

  /** 把本班筆跡（與本班加的頁）移到範本 */
  async function saveBack() {
    const scope = await menuDialog({ title: '存回範本', items: [{ v: 'page', label: '只有這一頁' }, { v: 'all', label: '全部頁面' }] });
    if (!scope || closed) return;
    const targets = scope === 'page' ? [page] : pages.slice();
    const n = targets.reduce((a, p) => a + (inkMap.get(p.id)?.length || 0) + (privMap.get(p.id)?.length || 0), 0);
    const own = targets.filter(isLessonPage);
    if (!n && !own.length) { toast('沒有本班筆跡可以存回'); return; }
    const ok = await confirmDialog({
      title: '存回範本？',
      body: `${n} 筆本班筆跡（含老師專用）${own.length ? `與 ${own.length} 頁本班加的頁面` : ''}會移到範本，所有班級都看得到；本班畫面看起來不變。`,
      ok: '存回範本',
    });
    if (!ok || closed) return;
    clearSel(); cancelInput();
    const lastAt = new Map(); // afterId -> 最後一個轉成範本的頁（維持原順序）
    for (const p of targets) {
      if (isLessonPage(p)) {
        const anchor = lastAt.get(p.afterId) ?? p.afterId;
        const at = anchor === null ? 0 : m.pages.findIndex((x) => x.id === anchor) + 1;
        lesson.pages.splice(lesson.pages.indexOf(p), 1);
        lastAt.set(p.afterId, p.id);
        delete p.afterId;
        m.pages.splice(at > 0 || anchor === null ? at : m.pages.length, 0, p);
        materialDirty = true;
      }
      // 一般筆跡 → 範本；老師專用筆跡 → 範本的老師專用
      for (const [from, to, toId, fromId] of [[inkMap, baseInk, store.LAYER_TEMPLATE, LAYER], [privMap, basePriv, store.privLayer(null), PRIV]]) {
        const mine = from.get(p.id);
        if (!mine?.length) continue;
        const base = to.get(p.id) || [];
        base.push(...mine); base.sort((a, b) => a.z - b.z);
        to.set(p.id, base);
        from.set(p.id, []);
        dirty.add(dk(toId, p.id)); dirty.add(dk(fromId, p.id));
        if (fromId === LAYER && m.pages[0]?.id === p.id) coverDirty = true;
      }
      stacks.delete(p.id);
    }
    if (materialDirty) coverDirty = true;
    pages = store.mergePages(m, lesson);
    pageIdx = pages.indexOf(page);
    bindPage();
    sceneDirty = liveDirty = true;
    sidebar.render(); sidebar.setCurrent(page.id);
    ui();
    await flush();
    toast('已存回範本');
  }
  async function wipeLesson() {
    const ok = await confirmDialog({ title: `清空「${cls.name}」的筆跡？`, body: '這個班在這份教材每一頁上寫的筆跡（含老師專用）都會刪除，本班加的頁面會保留成空白頁。範本不受影響。', ok: '清空', danger: true });
    if (!ok || closed) return;
    clearSel(); cancelInput();
    for (const [mp, lid] of [[inkMap, LAYER], [privMap, PRIV]]) for (const [pid, arr] of mp) if (arr.length) { mp.set(pid, []); dirty.add(dk(lid, pid)); sidebar.invalidate(pid); }
    stacks.clear();
    bindPage();
    sceneDirty = liveDirty = true; ui();
    await flush();
    toast('已清空本班筆跡');
  }

  // ---------- 生命週期 ----------
  on(window, 'resize', () => { resize(); fit(); ensureBase(page); });
  on(document, 'visibilitychange', () => { if (document.visibilityState === 'hidden') { finishEdit(); notes.flush(); flushMeta(); flush(); } });
  on(window, 'pagehide', () => { notes.flush(); flushMeta(); flush(); });
  document.fonts?.ready.then(() => { sceneDirty = true; }); // 遮罩標籤用介面字體
  on(window, 'ts-font', () => { sceneDirty = true; }); // 文字方塊的字形載入後重畫

  ctxLabel();
  castUi();
  cloud.schedule(1500); // 剛匯入的 PDF 盡快上傳，投影端才讀得到
  cloud.setOpen(lesson ? ['m:' + m.id, 'l:' + lesson.id] : ['m:' + m.id]);
  resize();
  if (prefs.side) sidebar.show();
  setPage(pageIdx);
  requestAnimationFrame(frame);

  return async function close() {
    if (closed) return;
    finishEdit();
    closed = true;
    ac.abort();
    clearTimeout(tileT);
    notes.flush();
    flushMeta();
    await flush();
    if (coverDirty) { m.cover = null; await store.saveMaterial(m, false).catch(console.error); }
    await saving;
    cloud.setOpen([]);
    for (const b of bases.values()) { cancelRender(b.job); freeCanvas(b.canvas); }
    bases.clear();
    cancelRender(tileJob); if (tile) freeCanvas(tile.canvas);
    sidebar.destroy();
    offTools(); toolPanel.destroy();
    if (liveLink) caster?.link(null);
    ytListen(false);
    if (stuArea) caster?.area(null);
    stuListen(false);
    notes.destroy(); web.destroy();
    clearThumbCache();
    freeCanvas(scene); freeCanvas(live);
    root.innerHTML = '';
    await closeAll();
  };
}
