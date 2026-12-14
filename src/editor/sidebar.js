// 頁面縮圖側欄：點選跳頁、長按拖曳調整順序、插入空白頁、刪除頁面。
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

  // ---------- 點選與長按拖曳排序 ----------
  let press = null; // {pid, el, i, y0, timer, drag, over}
  list.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.th');
    if (!el || press) return;
    press = { pid: e.pointerId, el, i: +el.dataset.i, x0: e.clientX, y0: e.clientY, drag: false, over: +el.dataset.i, moved: false };
    press.timer = setTimeout(() => startDrag(e), 380);
  });
  function startDrag() {
    if (!press || press.moved) return;
    press.drag = true;
    try { list.setPointerCapture(press.pid); } catch { /* ignore */ }
    press.el.classList.add('dragging');
    list.classList.add('sorting');
    navigator.vibrate?.(10);
  }
  list.addEventListener('pointermove', (e) => {
    if (!press || e.pointerId !== press.pid) return;
    if (!press.drag) {
      if (Math.hypot(e.clientX - press.x0, e.clientY - press.y0) > 8) { press.moved = true; clearTimeout(press.timer); }
      return;
    }
    press.el.style.transform = `translateY(${e.clientY - press.y0}px)`;
    // 找出放下的位置
    const items = [...list.children];
    let to = items.length - 1;
    for (let i = 0; i < items.length; i++) {
      if (items[i] === press.el) continue;
      const r = items[i].getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) { to = i > press.i ? i - 1 : i; break; }
    }
    press.over = to;
    items.forEach((it, i) => it.classList.toggle('drop-before', press.over < press.i ? i === press.over : false));
    items.forEach((it, i) => it.classList.toggle('drop-after', press.over > press.i ? i === press.over : false));
    autoScroll(e.clientY);
  });
  let scrollT = 0;
  function autoScroll(y) {
    cancelAnimationFrame(scrollT);
    const r = list.getBoundingClientRect();
    const v = y < r.top + 50 ? -8 : y > r.bottom - 50 ? 8 : 0;
    if (v && press?.drag) { list.scrollTop += v; scrollT = requestAnimationFrame(() => autoScroll(y)); }
  }
  function endPress(e, cancel) {
    if (!press || e.pointerId !== press.pid) return;
    clearTimeout(press.timer); cancelAnimationFrame(scrollT);
    const p = press; press = null;
    if (p.drag) {
      p.el.classList.remove('dragging'); p.el.style.transform = '';
      list.classList.remove('sorting');
      for (const it of list.children) it.classList.remove('drop-before', 'drop-after');
      if (!cancel && p.over !== p.i) o.move(p.i, p.over);
    } else if (!p.moved && !cancel) {
      o.go(p.el.dataset.id);
    }
  }
  list.addEventListener('pointerup', (e) => endPress(e, false));
  list.addEventListener('pointercancel', (e) => endPress(e, true));
  // 拖曳中阻止 iOS 捲動整個清單
  list.addEventListener('touchmove', (e) => { if (press?.drag) e.preventDefault(); }, { passive: false });
  list.addEventListener('contextmenu', (e) => e.preventDefault());

  return {
    render, setCurrent, invalidate,
    show() { o.root.hidden = false; render(); setCurrent(o.current()); },
    hide() { o.root.hidden = true; },
    destroy() { closed = true; io.disconnect(); for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear(); },
  };
}
