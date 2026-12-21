// 在 iPad 上直接開網頁：疊在白板上面的一層（iframe），可以直接點按、操作。
// 投影中要讓學生看到，用 iPad 的螢幕鏡像（AirPlay／HDMI）。
// 有些網站不允許被內嵌（畫面空白或顯示拒絕連線），頂端一直有「在 Safari 開啟」。
import { ICONS } from '../ui/icons.js';
import { embedUrl } from './notes.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** @param {HTMLElement} root @param {{onClose?:()=>void}} [o] */
export function createWebLayer(root, o = {}) {
  const el = document.createElement('div');
  el.id = 'web-layer'; el.hidden = true;
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
  el.innerHTML = `<div class="wl-bar">
      <button class="wl-btn" data-w="close" aria-label="關閉網頁，回到白板">${ICONS.close}<span>回到白板</span></button>
      <b class="wl-title"></b>
      <button class="wl-btn" data-w="reload" aria-label="重新載入" title="重新載入">${ICONS.reload}</button>
      <a class="wl-btn wl-safari" target="_blank" rel="noopener">${ICONS.open}<span>在 Safari 開啟</span></a>
    </div>
    <p class="wl-hint">畫面一直空白或顯示「拒絕連線」？這個網站不允許內嵌，請按右上角「在 Safari 開啟」。</p>
    <iframe allow="autoplay; fullscreen; encrypted-media; picture-in-picture; clipboard-write; microphone; camera" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  root.append(el);
  const fr = el.querySelector('iframe'), hint = el.querySelector('.wl-hint');
  let cur = null, hintT = 0;

  function open(link) {
    cur = link;
    el.querySelector('.wl-title').textContent = link.l || link.u;
    el.querySelector('.wl-safari').href = link.u;
    hint.hidden = false; // 先顯示提示，網頁載入後幾秒收起（偵測不到別的網站有沒有被擋，只能這樣提醒）
    clearTimeout(hintT);
    fr.onload = () => { clearTimeout(hintT); hintT = setTimeout(() => { hint.hidden = true; }, 5000); };
    fr.src = embedUrl(link.u);
    el.hidden = false;
  }
  function close() {
    if (el.hidden) return;
    el.hidden = true; cur = null; clearTimeout(hintT);
    fr.onload = null; fr.src = 'about:blank'; // 換成空白才會停止影片聲音
    o.onClose?.();
  }
  el.addEventListener('click', (e) => {
    const b = e.target.closest("[data-w]"); if (!b) return;
    if (b.dataset.w === 'close') close();
    if (b.dataset.w === 'reload' && cur) { const u = fr.src; fr.src = 'about:blank'; setTimeout(() => { fr.src = u; }, 50); }
  });
  // 在 Safari 開啟之後，這一層就不需要了
  el.querySelector('.wl-safari').addEventListener('click', () => setTimeout(close, 300));
  const onKey = (e) => { if (e.key === 'Escape' && !el.hidden) { e.stopPropagation(); close(); } };
  addEventListener('keydown', onKey, true);
  // 書寫用的手勢不要穿過這一層
  for (const t of ['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'touchmove', 'wheel']) el.addEventListener(t, (e) => e.stopPropagation());

  return {
    open, close,
    get isOpen() { return !el.hidden; },
    destroy() { close(); removeEventListener('keydown', onKey, true); el.remove(); },
  };
}
