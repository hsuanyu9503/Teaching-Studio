// 每頁的備註（只有 iPad 看得到，不投影、不匯出）。
// 資料放在教材的 `note` 圖層（跟著範本、會同步）：每頁一個陣列，裡面最多一筆
//   { id, z, t:'note', s, k:[{ id, u, l }] }   s = 文字備註；k = 網址（u）與顯示名稱（l）
// 面板分「文字」「網址」兩頁。網址頁貼上網址後變成一個按鈕（只顯示名稱，名稱可以改），
// 點一下就打開：投影中在投影端打開（iPad 按「關閉」就回到投影畫面），沒有投影時在 iPad 開新分頁。
// 舊版把網址寫在文字裡：第一次打開時自動整理到網址頁（文字保留不動）。
import { uid, nextZ } from '../lib/ids.js';
import { ICONS } from '../ui/icons.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const URL_RE = /\bhttps?:\/\/[^\s<>"'，。、「」）]+/gi;

/** 合法的 http(s) 網址才算 */
const isUrl = (s) => { try { const u = new URL(s); return /^https?:$/.test(u.protocol) && u.hostname.includes('.'); } catch { return false; } };
/** 網址的預設名稱 */
export function guessLabel(u) {
  try {
    const x = new URL(u), h = x.hostname.replace(/^www\.|^m\./, '');
    if (/(^|\.)youtube\.com$|^youtu\.be$/.test(h)) return 'YouTube 影片';
    if (h === 'docs.google.com') return /\/presentation\//.test(x.pathname) ? 'Google 簡報' : /\/spreadsheets\//.test(x.pathname) ? 'Google 試算表' : /\/forms\//.test(x.pathname) ? 'Google 表單' : 'Google 文件';
    if (h === 'drive.google.com') return '雲端硬碟檔案';
    return h;
  } catch { return '連結'; }
}
export const urlsIn = (s) => [...new Set((s || '').match(URL_RE) || [])].map((u) => u.replace(/[.,;:!?)]+$/, '')).filter(isUrl);
/** 使用者貼的網址：沒有 http 的補上 https:// */
export function normUrl(s) {
  s = (s || '').trim();
  if (!s) return null;
  if (!/^[a-z]+:\/\//i.test(s)) s = 'https://' + s;
  return isUrl(s) ? s : null;
}
/** 這筆備註的網址清單（舊資料沒有 k：從文字裡找出來） */
export const linksOf = (r) => (!r ? [] : Array.isArray(r.k) ? r.k : urlsIn(r.s).map((u) => ({ id: uid(), u, l: guessLabel(u) })));

/**
 * @param {{
 *  root:HTMLElement, btn:HTMLButtonElement,
 *  page:()=>any, pageNo:()=>number, recs:(pid:string)=>any[], save:(pid:string)=>void,
 *  casting:()=>boolean, openLink:(link:{id:string,u:string,l:string,s?:1})=>void,
 * }} o
 */
export function createNotes(o) {
  const panel = document.createElement('div');
  panel.id = 'notes'; panel.className = 'notes'; panel.hidden = true;
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', '備註');
  o.root.append(panel);
  // 面板上的操作不要傳到書寫區
  for (const t of ['pointerdown', 'touchstart']) panel.addEventListener(t, (e) => e.stopPropagation(), { passive: true });

  let tab = 'text';
  try { tab = localStorage.getItem('ts-note-tab') === 'link' ? 'link' : 'text'; } catch { /* ignore */ }
  const noteOf = (pid = o.page().id) => o.recs(pid).find((r) => r.t === 'note');
  /** 寫入這頁的備註（文字或網址），兩樣都空就刪掉 */
  function put(pid, patch) {
    const a = o.recs(pid);
    const i = a.findIndex((r) => r.t === 'note'), old = i >= 0 ? a[i] : null;
    const n = { id: old?.id || uid(), z: nextZ(), t: 'note', s: old?.s || '', k: linksOf(old), ...patch };
    n.s = n.s.slice(0, 5000);
    if (!n.s && !n.k.length) { if (i >= 0) a.splice(i, 1); }
    else if (old) a[i] = n; // 換新物件：同步時以新的為準
    else a.push(n);
    o.save(pid); badge();
  }

  let textT = 0, textPid = null;
  function flushText() {
    clearTimeout(textT);
    const ta = panel.querySelector('.nt-text');
    if (!ta || !textPid) return;
    const s = ta.value.replace(/\s+$/, '');
    if ((noteOf(textPid)?.s || '') === s) return;
    put(textPid, { s });
  }
  let editing = null; // 正在改名稱的網址 id
  function renderLinks() {
    const box = panel.querySelector('.nt-urls'); if (!box) return;
    const ls = linksOf(noteOf());
    const where = o.casting() ? '投影或 iPad' : '';
    box.innerHTML = ls.length ? ls.map((k) => editing === k.id
      ? `<form class="nt-row nt-edit" data-id="${esc(k.id)}"><input class="nt-name" value="${esc(k.l)}" maxlength="60" enterkeyhint="done" aria-label="名稱"><button class="nt-ok">完成</button></form>`
      : `<div class="nt-row" data-id="${esc(k.id)}"><a class="nt-url" href="${esc(k.u)}" target="_blank" rel="noopener" title="${esc(k.u)}"><span>${esc(k.l || guessLabel(k.u))}</span>${where ? `<small>${where}</small>` : ''}${ICONS.open}</a>`
        + `<button class="nt-mode${k.s ? ' sf' : ''}" data-a="mode" aria-label="開啟方式：${k.s ? 'Safari' : 'App 內'}（點一下切換）" title="點一下切換：App 內／Safari">${k.s ? 'Safari' : 'App 內'}</button>`
        + `<button class="nt-ic" data-a="rename" aria-label="改名稱" title="改名稱">${ICONS.pen}</button><button class="nt-ic" data-a="del" aria-label="刪除網址" title="刪除">${ICONS.trash}</button></div>`).join('')
      : '<p class="nt-empty">還沒有網址。在下面貼上網址，就會變成可以點的按鈕。</p>';
    const inp = box.querySelector('.nt-name');
    if (inp) { inp.focus(); inp.select(); }
  }
  function renderPanel() {
    if (panel.hidden) return;
    textPid = o.page().id;
    editing = null;
    // 舊格式（網址寫在文字裡）：整理成網址清單存起來，之後改名稱、刪除才找得到同一筆
    const r0 = noteOf();
    if (r0 && !Array.isArray(r0.k) && urlsIn(r0.s).length) put(textPid, {});
    const r = noteOf(), n = linksOf(r).length;
    panel.innerHTML = `<div class="nt-head"><b>第 ${o.pageNo()} 頁的備註</b><button class="tl-x" data-a="close" aria-label="關閉備註">✕</button></div>
      <div class="seg nt-tabs" role="tablist"><button data-tab="text" class="${tab === 'text' ? 'on' : ''}">文字</button><button data-tab="link" class="${tab === 'link' ? 'on' : ''}">網址${n ? ` (${n})` : ''}</button></div>
      ${tab === 'text'
    ? `<textarea class="nt-text" rows="6" placeholder="寫給自己的提醒、要講的重點…（投影端看不到）">${esc(r?.s || '')}</textarea>`
    : `<div class="nt-urls"></div>
      <form class="nt-add" novalidate><input class="nt-in" type="url" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="貼上網址，例如 YouTube 影片" enterkeyhint="done"><button class="btn btn-main">加入</button></form>`}`;
    if (tab === 'link') renderLinks();
  }
  function saveName(form) {
    const id = form.dataset.id, l = form.querySelector('.nt-name').value.trim();
    if (editing !== id) return; // 已經存過（按 Enter 之後輸入框被移除時的 blur）
    editing = null;
    const ls = linksOf(noteOf()).map((k) => (k.id === id ? { ...k, l: l || guessLabel(k.u) } : k));
    put(o.page().id, { k: ls });
    renderLinks();
  }
  panel.addEventListener('input', (e) => {
    if (!e.target.classList.contains('nt-text')) return;
    clearTimeout(textT); textT = setTimeout(flushText, 400);
  });
  panel.addEventListener('focusout', (e) => {
    if (e.target.classList?.contains('nt-text')) flushText();
    // 改名稱時點到別的地方：直接存（點「完成」由 submit 處理）
    if (editing && e.target.classList?.contains('nt-name') && !e.relatedTarget?.classList?.contains('nt-ok')) { const f = e.target.form; if (f?.isConnected) saveName(f); }
  });
  panel.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.classList.contains('nt-edit')) { saveName(f); return; }
    if (f.classList.contains('nt-add')) {
      const inp = f.querySelector('.nt-in');
      // 一次貼好幾個網址也可以
      const us = urlsIn(inp.value);
      const list = us.length ? us : [normUrl(inp.value)].filter(Boolean);
      if (!list.length) { inp.classList.add('bad'); inp.focus(); return; }
      inp.classList.remove('bad');
      const ls = linksOf(noteOf()), have = new Set(ls.map((k) => k.u));
      for (const u of list) if (!have.has(u)) ls.push({ id: uid(), u, l: guessLabel(u) });
      put(o.page().id, { k: ls });
      inp.value = '';
      renderPanel();
    }
  });
  panel.addEventListener('click', (e) => {
    const a = e.target.closest('a.nt-url');
    // 每個網址可以設定「App 內」（疊一層開，可以直接操作）或「Safari」（不允許內嵌的網站）
    // 沒投影且設成 Safari：讓連結照常開新分頁；其他情況交給編輯器（投影中可選投影端或 iPad）
    if (a) {
      const k = linksOf(noteOf()).find((x) => x.id === a.closest('.nt-row').dataset.id);
      if (!k) return;
      if (k.s && !o.casting()) return;
      e.preventDefault(); o.openLink({ ...k, l: k.l || guessLabel(k.u) }); return;
    }
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.tab) {
      flushText();
      tab = b.dataset.tab;
      try { localStorage.setItem('ts-note-tab', tab); } catch { /* ignore */ }
      renderPanel(); return;
    }
    const id = b.closest('.nt-row')?.dataset.id;
    if (b.dataset.a === 'close') close();
    else if (b.dataset.a === 'mode') { setMode(id, !linksOf(noteOf()).find((k) => k.id === id)?.s); }
    else if (b.dataset.a === 'rename') { editing = id; renderLinks(); }
    else if (b.dataset.a === 'del') { put(o.page().id, { k: linksOf(noteOf()).filter((k) => k.id !== id) }); renderPanel(); }
  });

  /** 設定網址的開啟方式（safari=true：用 Safari 開），跟著備註存檔、同步 */
  function setMode(id, safari) {
    const ls = linksOf(noteOf()).map((k) => {
      if (k.id !== id) return k;
      const { s: _, ...rest } = k;
      return safari ? { ...rest, s: 1 } : rest;
    });
    put(o.page().id, { k: ls });
    renderLinks();
  }
  function badge() { o.btn.classList.toggle('has', !!noteOf()); }
  function open() { panel.hidden = false; o.btn.classList.add('on'); renderPanel(); }
  function close() { flushText(); panel.hidden = true; o.btn.classList.remove('on'); }
  o.btn.onclick = () => (panel.hidden ? open() : close());

  return {
    /** 換頁之後 */
    pageChanged() { flushText(); badge(); renderPanel(); },
    /** 投影開始／停止：網址旁的說明要跟著改 */
    castChanged() { if (!panel.hidden && tab === 'link' && !editing) renderLinks(); },
    flush: flushText,
    close,
    setMode,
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
