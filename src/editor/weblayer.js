// 在 iPad 上直接開網頁：疊在白板上面的一層（iframe），可以直接點按、操作。
// 投影中要讓學生看到，用 iPad 的螢幕鏡像（AirPlay／HDMI）；也可以投影端和 iPad 各開一份（各自操作）。
// 有些網站不允許被內嵌（畫面空白或顯示拒絕連線），而且偵測不到：頂端一直有「在 Safari 開啟」，
// 下面一行小字提示可以「以後都用 Safari 開」（記在這個網址上）。
import { ICONS } from '../ui/icons.js';
import { embedUrl } from './notes.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** @param {HTMLElement} root @param {{onClose?:()=>void, onPjClose?:()=>void, preferSafari?:(link:any)=>void}} [o] */
export function createWebLayer(root, o = {}) {
  const el = document.createElement('div');
  el.id = 'web-layer'; el.hidden = true;
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
  el.innerHTML = `<div class="wl-bar">
      <button class="wl-btn" data-w="close" aria-label="關閉網頁，回到白板">${ICONS.close}<span>回到白板</span></button>
      <b class="wl-title"></b>
      <button class="wl-btn wl-pj" data-w="pjclose" hidden aria-label="關閉投影端的網頁">${ICONS.close}<span>關閉投影端</span></button>
      <button class="wl-btn" data-w="reload" aria-label="重新載入" title="重新載入">${ICONS.reload}</button>
      <a class="wl-btn wl-safari" target="_blank" rel="noopener">${ICONS.open}<span>在 Safari 開啟</span></a>
    </div>
    <p class="wl-pjnote" hidden>投影端也開著這個網頁。iPad 和投影端各自操作、不會同步；要讓學生看到你的操作，請用 iPad 的螢幕鏡像。</p>
    <p class="wl-hint">畫面空白或顯示「拒絕連線」？<a class="wl-always" target="_blank" rel="noopener">以後都用 Safari 開</a></p>
    <iframe allow="autoplay; fullscreen; encrypted-media; picture-in-picture; clipboard-write; microphone; camera" referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  root.append(el);
  const fr = el.querySelector('iframe');
  let cur = null;

  /** @param {{pj?:boolean}} [opt] pj：投影端也開著同一個網頁 */
  function open(link, opt = {}) {
    cur = link;
    setPj(!!opt.pj);
    el.querySelector('.wl-title').textContent = link.l || link.u;
    el.querySelector('.wl-safari').href = link.u;
    el.querySelector('.wl-always').href = link.u;
    fr.src = embedUrl(link.u);
    el.hidden = false;
  }
  function setPj(on1) {
    el.querySelector('.wl-pj').hidden = !on1;
    el.querySelector('.wl-pjnote').hidden = !on1;
  }
  function close() {
    if (el.hidden) return;
    el.hidden = true; cur = null;
    fr.src = 'about:blank'; // 換成空白才會停止影片聲音
    o.onClose?.();
  }
  el.addEventListener('click', (e) => {
    const b = e.target.closest("[data-w]"); if (!b) return;
    if (b.dataset.w === 'close') close();
    if (b.dataset.w === 'pjclose') { setPj(false); o.onPjClose?.(); }
    if (b.dataset.w === 'reload' && cur) { const u = fr.src; fr.src = 'about:blank'; setTimeout(() => { fr.src = u; }, 50); }
  });
  // 在 Safari 開啟之後，這一層就不需要了
  el.querySelector('.wl-safari').addEventListener('click', () => setTimeout(close, 300));
  // 「以後都用 Safari 開」：一樣打開 Safari，並把這個網址記成用 Safari 開
  el.querySelector('.wl-always').addEventListener('click', () => { const l = cur; o.preferSafari?.(l); setTimeout(close, 300); });
  const onKey = (e) => { if (e.key === 'Escape' && !el.hidden) { e.stopPropagation(); close(); } };
  addEventListener('keydown', onKey, true);
  // 書寫用的手勢不要穿過這一層
  for (const t of ['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'touchmove', 'wheel']) el.addEventListener(t, (e) => e.stopPropagation());

  return {
    open, close, setPj,
    get isOpen() { return !el.hidden; },
    destroy() { close(); removeEventListener('keydown', onKey, true); el.remove(); },
  };
}
