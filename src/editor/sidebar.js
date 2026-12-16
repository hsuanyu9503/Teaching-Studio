// 頁面縮圖側欄：點選跳頁、按住縮圖拖曳調整順序（手指滑動捲動清單）、插入空白頁、刪除頁面。
import { renderThumb } from './pagepaint.js';

const THUMB_W = 132;

/**
 * @param {{
 *  root:HTMLElement, list:HTMLElement,
 *  pages:()=>any[], ink:(id:string)=>any[], current:()=>string,
 *  go:(id:string)=>void, move:(from:number,to:number)=>void,
 *  mark?:(p:any)=>boolean,
 * }} o
 */
export function createSidebar(o) {
  const { list } = o;
  const urls = new Map(); // pageId -> objectURL
  const stale = new Set(); // 需要重畫縮圖的 pageId
  const visible = new Set();
  let busy = false, closed = false;
  const dpr = Math.min(devicePixelRatio || 1, 2);

  const io = new IntersectionObserver((ents) => {
    for (const e of ents) {
      const id = e.target.dataset.id;
      if (e.isIntersecting) visible.add(id); else visible.delete(id);
    }
    pump();
  }, { root: list, rootMargin: '300px 0px' });

  function render() {
    io.disconnect(); visible.clear();
    const cur = o.current();
    const pages = o.pages();
    const ids = new Set(pages.map((p) => p.id));
    for (const [id, u] of urls) if (!ids.has(id)) { URL.revokeObjectURL(u); urls.delete(id); }
    list.innerHTML = pages.map((p, i) => { const own = o.mark?.(p); return `<div class="th${p.id === cur ? ' on' : ''}${own ? ' own' : ''}" role="listitem" data-id="${p.id}" data-i="${i}">
      <div class="th-img" style="aspect-ratio:${p.w}/${p.h}">${urls.has(p.id) ? `<img src="${urls.get(p.id)}" alt="" draggable="false">` : ''}</div>
      <span class="th-n">${i + 1}${own ? '<em>本班</em>' : ''}</span></div>`; }).join('');
    for (const el of list.children) io.observe(el);
    for (const p of pages) if (!urls.has(p.id)) stale.add(p.id);
    pump();
  }
  function setCurrent(id) {
    for (const el of list.children) el.classList.toggle('on', el.dataset.id === id);
    const el = list.querySelector(`[data-id="${id}"]`);
    if (el && !o.root.hidden) el.scrollIntoView({ block: 'nearest' });
  }
  let invT = 0;
  const pendingInv = new Set();
  function invalidate(id) {
    pendingInv.add(id);
    clearTimeout(invT);
    invT = setTimeout(() => { for (const x of pendingInv) stale.add(x); pendingInv.clear(); pump(); }, 700);
  }
  async function pump() {
    if (busy || closed || o.root.hidden) return;
    const next = [...stale].find((id) => visible.has(id));
    if (!next) return;
    busy = true;
    stale.delete(next);
    try {
      const pg = o.pages().find((p) => p.id === next);
      if (pg) {
        const blob = await renderThumb(pg, o.ink(pg.id), THUMB_W * dpr);
        if (!closed && blob) {
          const old = urls.get(pg.id);
          const u = URL.createObjectURL(blob);
          urls.set(pg.id, u);
          const box = list.querySelector(`[data-id="${pg.id}"] .th-img`);
          if (box) box.innerHTML = `<img src="${u}" alt="" draggable="false">`;
          if (old) URL.revokeObjectURL(old);
        }
      }
    } catch (e) { if (String(e?.message) !== 'cancelled') console.warn('thumb', e); }
    busy = false;
    // 讓出主執行緒給書寫，再畫下一張
    setTimeout(pump, 30);
  }

  // ---------- 點選與拖曳排序（像 Goodnotes） ----------
  // 手指上下滑＝捲動清單；按住縮圖約 0.3 秒，縮圖浮起來後再拖＝換位置，其他縮圖即時讓位；拖到上下邊緣自動捲動。
  const HOLD = 300;
  let press = null; // {pid, el, i, x0, y0, timer, drag, over, lastY, grab, slots, step, st0}
  list.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.th');
    if (!el || press || (e.pointerType === 'mouse' && e.button !== 0)) return;
    press = { pid: e.pointerId, el, i: +el.dataset.i, x0: e.clientX, y0: e.clientY, drag: false, over: +el.dataset.i, lastY: e.clientY };
    press.timer = setTimeout(lift, HOLD);
  });
  /** 浮起來：記下每一格的位置，之後依手指位置算出要放在第幾格 */
  function lift() {
    if (!press || press.drag) return;
    const p = press;
    p.drag = true;
    try { list.setPointerCapture(p.pid); } catch { /* ignore */ }
    const lr = list.getBoundingClientRect();
    p.st0 = list.scrollTop;
    p.slots = [...list.children].map((it) => { const r = it.getBoundingClientRect(); return { top: r.top - lr.top + p.st0, h: r.height }; });
    const me = p.slots[p.i];
    const gap = p.slots.length > 1 ? (p.slots[1].top - p.slots[0].top - p.slots[0].h) : 14;
    p.step = me.h + gap; // 其他縮圖讓位的距離
    p.grab = p.y0 - lr.top + p.st0 - me.top; // 手指在縮圖裡的位置
    list.classList.add('sorting');
    p.el.classList.add('dragging');
    for (const it of list.children) if (it !== p.el) it.classList.add('shift');
    navigator.vibrate?.(10);
    dragTo(p.lastY);
  }
  function dragTo(y) {
    const p = press;
    p.lastY = y;
    const lr = list.getBoundingClientRect();
    const top = y - lr.top + list.scrollTop - p.grab; // 拖著的縮圖在清單裡的上緣
    p.el.style.transform = `translateY(${top - p.slots[p.i].top}px) scale(1.04)`;
    const mid = top + p.slots[p.i].h / 2;
    let to = 0;
    p.slots.forEach((sl, j) => { if (j !== p.i && sl.top + sl.h / 2 < mid) to++; });
    if (to === p.over) return;
    p.over = to;
    [...list.children].forEach((it, j) => {
      if (j === p.i) return;
      const d = j > p.i && j <= to ? -p.step : j < p.i && j >= to ? p.step : 0;
      it.style.transform = d ? `translateY(${d}px)` : '';
    });
  }
  list.addEventListener('pointermove', (e) => {
    if (!press || e.pointerId !== press.pid) return;
    if (!press.drag) {
      // 還沒浮起來就移動了：這是捲動，不是排序
      if (Math.hypot(e.clientX - press.x0, e.clientY - press.y0) > 8) { clearTimeout(press.timer); press = null; }
      return;
    }
    dragTo(e.clientY);
    autoScroll();
  });
  let scrollT = 0;
  function autoScroll() {
    cancelAnimationFrame(scrollT);
    if (!press?.drag) return;
    const r = list.getBoundingClientRect(), y = press.lastY;
    const v = y < r.top + 60 ? -Math.min(14, (r.top + 60 - y) / 4 + 3) : y > r.bottom - 60 ? Math.min(14, (y - r.bottom + 60) / 4 + 3) : 0;
    if (!v) return;
    const before = list.scrollTop;
    list.scrollTop += v;
    if (list.scrollTop !== before) dragTo(y);
    scrollT = requestAnimationFrame(autoScroll);
  }
  function endPress(e, cancel) {
    if (!press || e.pointerId !== press.pid) return;
    clearTimeout(press.timer); cancelAnimationFrame(scrollT);
    const p = press; press = null;
    if (p.drag) {
      list.classList.remove('sorting');
      for (const it of list.children) { it.classList.remove('dragging', 'shift'); it.style.transform = ''; }
      if (!cancel && p.over !== p.i) o.move(p.i, p.over);
    } else if (!cancel) {
      o.go(p.el.dataset.id);
    }
  }
  list.addEventListener('pointerup', (e) => endPress(e, false));
  list.addEventListener('pointercancel', (e) => endPress(e, true));
  // 浮起來之後不要讓清單跟著手指捲動
  list.addEventListener('touchmove', (e) => { if (press?.drag) e.preventDefault(); }, { passive: false });
  list.addEventListener('contextmenu', (e) => e.preventDefault());

  return {
    render, setCurrent, invalidate,
    show() { o.root.hidden = false; render(); setCurrent(o.current()); },
    hide() { o.root.hidden = true; },
    destroy() { closed = true; io.disconnect(); for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear(); },
  };
}
