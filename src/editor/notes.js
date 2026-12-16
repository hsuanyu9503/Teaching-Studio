// 每頁的備註（只有 iPad 看得到，不投影、不匯出）。
// 資料放在教材的 `note` 圖層（跟著範本、會同步）：每頁一個陣列，裡面最多一筆
//   { id, z, t:'note', s }   備註文字
// 備註裡的網址會列在下方，點一下就打開：投影中在投影端打開（iPad 按「關閉」就回到投影畫面），沒有投影時在 iPad 開新分頁。
import { uid, nextZ } from '../lib/ids.js';
import { ICONS } from '../ui/icons.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const URL_RE = /\bhttps?:\/\/[^\s<>"'，。、「」）]+/gi;

/** 合法的 http(s) 網址才算 */
const isUrl = (s) => { try { const u = new URL(s); return /^https?:$/.test(u.protocol) && u.hostname.includes('.'); } catch { return false; } };
/** 網址的顯示名稱（投影端上方會顯示） */
export function guessLabel(u) {
  try {
    const x = new URL(u), h = x.hostname.replace(/^www\.|^m\./, '');
    if (/(^|\.)youtube\.com$|^youtu\.be$/.test(h)) return 'YouTube 影片';
    if (h === 'docs.google.com') return /\/presentation\//.test(x.pathname) ? 'Google 簡報' : /\/spreadsheets\//.test(x.pathname) ? 'Google 試算表' : /\/forms\//.test(x.pathname) ? 'Google 表單' : 'Google 文件';
    if (h === 'drive.google.com') return '雲端硬碟檔案';
    return h;
  } catch { return '連結'; }
}
const short = (u) => { try { const x = new URL(u); return (x.hostname.replace(/^www\./, '') + x.pathname + x.search).replace(/\/$/, ''); } catch { return u; } };
export const urlsIn = (s) => [...new Set((s || '').match(URL_RE) || [])].map((u) => u.replace(/[.,;:!?)]+$/, '')).filter(isUrl);

/**
 * @param {{
 *  root:HTMLElement, btn:HTMLButtonElement,
 *  page:()=>any, pageNo:()=>number, recs:(pid:string)=>any[], save:(pid:string)=>void,
 *  casting:()=>boolean, project:(link:{u:string,l:string})=>void,
 * }} o
 */
export function createNotes(o) {
  const panel = document.createElement('div');
  panel.id = 'notes'; panel.className = 'notes'; panel.hidden = true;
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', '備註');
  o.root.append(panel);
  // 面板上的操作不要傳到書寫區
  for (const t of ['pointerdown', 'touchstart']) panel.addEventListener(t, (e) => e.stopPropagation(), { passive: true });

  const noteOf = (pid = o.page().id) => o.recs(pid).find((r) => r.t === 'note');

  let textT = 0, textPid = null;
  function flushText() {
    clearTimeout(textT);
    const ta = panel.querySelector('.nt-text');
    if (!ta || !textPid) return;
    const a = o.recs(textPid), s = ta.value.replace(/\s+$/, '');
    const i = a.findIndex((r) => r.t === 'note'), old = i >= 0 ? a[i] : null;
    if ((old?.s || '') === s) return;
    if (!s) a.splice(i, 1);
    else if (old) a[i] = { ...old, s: s.slice(0, 5000), z: nextZ() }; // 換新物件：同步時以新的為準
    else a.push({ id: uid(), z: nextZ(), t: 'note', s: s.slice(0, 5000) });
    o.save(textPid); badge();
  }
  function renderUrls() {
    const box = panel.querySelector('.nt-urls'); if (!box) return;
    const us = urlsIn(panel.querySelector('.nt-text').value);
    // 網址沒變就不要重畫（失去焦點時重畫會吃掉正要按下去的按鈕）
    const key = us.join('\n') + '|' + o.casting();
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    const where = o.casting() ? '在投影端打開' : '在 iPad 打開';
    box.innerHTML = us.map((u) => `<a class="nt-url" href="${esc(u)}" target="_blank" rel="noopener" title="${esc(u)}"><span>${esc(short(u))}</span><small>${where}</small>${ICONS.open}</a>`).join('');
  }
  function renderPanel() {
    if (panel.hidden) return;
    textPid = o.page().id;
    panel.innerHTML = `<div class="nt-head"><b>第 ${o.pageNo()} 頁的備註</b><button class="tl-x" data-a="close" aria-label="關閉備註">✕</button></div>
      <textarea class="nt-text" rows="6" placeholder="寫給自己的提醒、要講的重點、網址…（投影端看不到）">${esc(noteOf()?.s || '')}</textarea>
      <div class="nt-urls"></div>`;
    renderUrls();
  }
  panel.addEventListener('input', (e) => {
    if (!e.target.classList.contains('nt-text')) return;
    clearTimeout(textT); textT = setTimeout(() => { flushText(); renderUrls(); }, 400);
  });
  panel.addEventListener('focusout', (e) => { if (e.target.classList?.contains('nt-text')) { flushText(); renderUrls(); } });
  panel.addEventListener('click', (e) => {
    const a = e.target.closest('a.nt-url');
    // 投影中：不在 iPad 開，改在投影端打開
    if (a) { if (o.casting()) { e.preventDefault(); const u = a.getAttribute('href'); o.project({ u, l: guessLabel(u) }); } return; }
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.a === 'close') close();
  });

  function badge() { o.btn.classList.toggle('has', !!noteOf()); }
  function open() { panel.hidden = false; o.btn.classList.add('on'); renderPanel(); }
  function close() { flushText(); panel.hidden = true; o.btn.classList.remove('on'); }
  o.btn.onclick = () => (panel.hidden ? open() : close());

  return {
    /** 換頁之後 */
    pageChanged() { flushText(); badge(); renderPanel(); },
    /** 投影開始／停止：網址旁的「投影」按鈕要跟著出現或消失 */
    castChanged() { if (!panel.hidden) renderUrls(); },
    flush: flushText,
    close,
    destroy() { flushText(); panel.remove(); },
  };
}

// ---------- 投影端：把連結轉成可以內嵌的網址 ----------
/** YouTube、Google 文件／簡報、雲端硬碟、Vimeo 轉成內嵌播放的網址；其他網站原樣 */
export function embedUrl(u) {
  try {
    const x = new URL(u), h = x.hostname.replace(/^www\.|^m\./, '');
    const t = parseInt(x.searchParams.get('t') || x.searchParams.get('start') || '0', 10) || 0;
    let yt = null;
    if (h === 'youtu.be') yt = x.pathname.slice(1).split('/')[0];
    else if (/(^|\.)youtube\.com$/.test(h)) yt = x.searchParams.get('v') || (x.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]+)/) || [])[1];
    // enablejsapi：投影端要知道影片有沒有開始播放（被瀏覽器擋住有聲自動播放時，改成靜音播放）
    if (yt) return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(yt)}?autoplay=1&rel=0&playsinline=1&enablejsapi=1&origin=${encodeURIComponent(location.origin)}${t ? `&start=${t}` : ''}`;
    if (h === 'docs.google.com') {
      const m = x.pathname.match(/^\/(document|spreadsheets|presentation|forms)\/d\/([\w-]+)/);
      if (m) return m[1] === 'presentation' ? `https://docs.google.com/presentation/d/${m[2]}/embed?start=false&loop=false` : m[1] === 'forms' ? `https://docs.google.com/forms/d/${m[2]}/viewform?embedded=true` : `https://docs.google.com/${m[1]}/d/${m[2]}/preview`;
    }
    if (h === 'drive.google.com') { const m = x.pathname.match(/^\/file\/d\/([\w-]+)/); if (m) return `https://drive.google.com/file/d/${m[1]}/preview`; }
    if (h === 'vimeo.com') { const m = x.pathname.match(/^\/(\d+)/); if (m) return `https://player.vimeo.com/video/${m[1]}?autoplay=1`; }
    return x.href;
  } catch { return u; }
}
