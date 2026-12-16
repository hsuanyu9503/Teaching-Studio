// 頁面縮圖側欄：點選跳頁、按住拖曳調整順序（右側捲動條捲動清單）、插入空白頁、刪除頁面。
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
    requestAnimationFrame(placeKnob);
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

  // ---------- 點選與拖曳排序 ----------
  // 按住縮圖一拖就換位置（不必長按）；清單用右側的捲動條或拖到邊緣自動捲動。
  let press = null; // {pid, el, i, x0, y0, st0, drag, over, lastY}
  list.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.th');
    if (!el || press) return;
    press = { pid: e.pointerId, el, i: +el.dataset.i, x0: e.clientX, y0: e.clientY, st0: list.scrollTop, drag: false, over: +el.dataset.i, lastY: e.clientY };
    try { list.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  function startDrag() {
    press.drag = true;
    press.el.classList.add('dragging');
    list.classList.add('sorting');
    navigator.vibrate?.(10);
  }
  function dragTo(y) {
    press.lastY = y;
    press.el.style.transform = `translateY(${y - press.y0 + list.scrollTop - press.st0}px)`;
    // 找出放下的位置
    const items = [...list.children];
    let to = items.length - 1;
    for (let i = 0; i < items.length; i++) {
      if (items[i] === press.el) continue;
      const r = items[i].getBoundingClientRect();
      if (y < r.top + r.height / 2) { to = i > press.i ? i - 1 : i; break; }
    }
    press.over = to;
    items.forEach((it, i) => it.classList.toggle('drop-before', press.over < press.i ? i === press.over : false));
    items.forEach((it, i) => it.classList.toggle('drop-after', press.over > press.i ? i === press.over : false));
  }
  list.addEventListener('pointermove', (e) => {
    if (!press || e.pointerId !== press.pid) return;
    if (!press.drag) {
      if (Math.hypot(e.clientX - press.x0, e.clientY - press.y0) < 6) return;
      startDrag();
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
    cancelAnimationFrame(scrollT);
    const p = press; press = null;
    if (p.drag) {
      p.el.classList.remove('dragging'); p.el.style.transform = '';
      list.classList.remove('sorting');
      for (const it of list.children) it.classList.remove('drop-before', 'drop-after');
      if (!cancel && p.over !== p.i) o.move(p.i, p.over);
    } else if (!cancel) {
      o.go(p.el.dataset.id);
    }
  }
  list.addEventListener('pointerup', (e) => endPress(e, false));
  list.addEventListener('pointercancel', (e) => endPress(e, true));
  list.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
  list.addEventListener('contextmenu', (e) => e.preventDefault());

  // ---------- 捲動條（手指拖動縮圖是排序，捲動改用這條） ----------
  const track = document.createElement('div');
  track.className = 'th-track';
  track.innerHTML = '<div class="th-knob"></div>';
  list.after(track);
  const knob = track.firstChild;
  function placeKnob() {
    const ch = list.clientHeight, sh = list.scrollHeight;
    track.hidden = sh <= ch + 2;
    if (track.hidden) return;
    const th = track.clientHeight, kh = Math.max(44, th * ch / sh);
    knob.style.height = kh + 'px';
    knob.style.transform = `translateY(${(th - kh) * list.scrollTop / (sh - ch)}px)`;
  }
  list.addEventListener('scroll', placeKnob, { passive: true });
  const ro = new ResizeObserver(placeKnob); ro.observe(list);
  let bar = null; // {pid, y0, st0}
  track.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const ch = list.clientHeight, sh = list.scrollHeight, th = track.clientHeight, kh = knob.offsetHeight;
    const r = knob.getBoundingClientRect();
    // 點在捲動條空白處：先跳過去，讓把手中心對準手指
    if (e.clientY < r.top || e.clientY > r.bottom) {
      const tr = track.getBoundingClientRect();
      list.scrollTop = ((e.clientY - tr.top - kh / 2) / (th - kh)) * (sh - ch);
    }
    bar = { pid: e.pointerId, y0: e.clientY, st0: list.scrollTop, ratio: (sh - ch) / Math.max(1, th - kh) };
    track.classList.add('on');
    try { track.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  track.addEventListener('pointermove', (e) => { if (bar && e.pointerId === bar.pid) list.scrollTop = bar.st0 + (e.clientY - bar.y0) * bar.ratio; });
  const endBar = (e) => { if (bar && e.pointerId === bar.pid) { bar = null; track.classList.remove('on'); } };
  track.addEventListener('pointerup', endBar);
  track.addEventListener('pointercancel', endBar);
  track.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });

  return {
    render, setCurrent, invalidate,
    show() { o.root.hidden = false; render(); setCurrent(o.current()); placeKnob(); },
    hide() { o.root.hidden = true; },
    destroy() { closed = true; io.disconnect(); ro.disconnect(); for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear(); },
  };
}
