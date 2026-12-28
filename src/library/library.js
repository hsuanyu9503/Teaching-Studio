// 教材庫：列出備課檔、新增教材（PDF 與圖片在書寫畫面的側欄加入）、重新命名、刪除。桌機可把 PDF 拖進來。
import { editRoster } from '../tools/tools.js';
import * as store from '../lib/store.js';
import { makeCover } from '../editor/pagepaint.js';
import { confirmDialog, promptDialog, menuDialog, toast, hideToast, saveFileDialog } from '../ui/dialog.js';
import { closeAll } from '../pdf/pdf.js';
import * as cloud from '../sync/sync.js';
import * as auth from '../sync/auth.js';
import * as fb from '../live/fb.js';
import { getFolders, setFolders } from '../lib/folders.js';
import { ICONS } from '../ui/icons.js';
import { getTheme, setTheme, THEME_OPTS } from '../ui/theme.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtDate = (t) => { const d = new Date(t); return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`; };

/**
 * @param {HTMLElement} root
 * @param {{open:(id:string, classId?:string)=>void}} hooks
 */
export async function openLibrary(root, hooks) {
  root.className = 'library';
  root.innerHTML = `
  <header class="lib-head">
    <h1>教材庫</h1>
    <div class="lib-act">
      <button class="btn cloud" id="l-cloud">${ICONS.cloud}<span>雲端</span></button>
      <button class="btn" id="l-backup">${ICONS.archive}<span>備份</span></button>
      <input id="l-restore" type="file" accept=".zip,application/zip" hidden>
      <button class="btn" id="l-theme" aria-label="外觀：淺色、深色或系統" title="外觀">${ICONS.theme}</button>
      <button class="btn" id="l-classes">${ICONS.users}<span>班級</span></button>
      <button class="btn btn-main" id="l-blank">${ICONS.plus}<span>新增</span></button>
    </div>
  </header>
  <div class="lib-bar">
    <div class="lib-folders" role="tablist" aria-label="資料夾"></div>
    <div class="lib-tools">
      <label class="lib-search">${ICONS.search}<input id="l-q" type="search" placeholder="搜尋教材" autocomplete="off" enterkeyhint="search"></label>
      <select id="l-sort" aria-label="排序"><option value="updated">最近修改</option><option value="title">名稱</option><option value="created">建立日期</option></select>
      <button class="btn icon" id="l-view"></button>
      <button class="btn" id="l-select">${ICONS.check}<span>選取</span></button>
    </div>
  </div>
  <main id="l-grid" class="lib-grid" aria-live="polite"></main>
  <div class="lib-selbar" id="l-selbar" hidden role="toolbar" aria-label="已選取的教材">
    <span id="l-selcount"></span>
    <button class="btn" data-s="all">全選</button>
    <button class="btn" data-s="move">${ICONS.folder}<span>移到資料夾</span></button>
    <button class="btn" data-s="export">${ICONS.archive}<span>匯出</span></button>
    <button class="btn btn-danger" data-s="del">${ICONS.trash}<span>刪除</span></button>
    <button class="btn btn-main" data-s="done">完成</button>
  </div>
  <footer class="lib-foot"><p>教材存在這台裝置的瀏覽器裡，請加到主畫面使用並定期備份。<span id="l-last"></span><span class="sep">·</span><a href="#projector">開啟投影畫面</a><span class="sep">·</span><a href="privacy.html">隱私權政策</a></p><p class="lib-credit">Teaching Studio · Created by 小宇老師</p></footer>`;
  const grid = root.querySelector('#l-grid');
  const urls = [];
  let closed = false;

  // ---------- 管理：資料夾、搜尋、排序、檢視方式、多選 ----------
  // 這些選擇記在這台裝置；資料夾本身是教材上的名稱（m.folder），會跟著同步。
  // 使用者建立的資料夾清單（含空資料夾）在 lib/folders.js，也會跟著同步。
  const PREF = 'ts-lib';
  const loadJ = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
  const saveJ = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };
  const pref = { folder: '*', sort: 'updated', view: 'grid', ...loadJ(PREF, {}) };
  let extraFolders = getFolders();
  let query = '', selecting = false;
  const selected = new Set();
  let all = [], lessonMap = new Map(), classNames = new Map();
  const savePref = () => saveJ(PREF, { folder: pref.folder, sort: pref.sort, view: pref.view });
  const qEl = root.querySelector('#l-q'), sortEl = root.querySelector('#l-sort'), viewBtn = root.querySelector('#l-view');
  const foldersEl = root.querySelector('.lib-folders'), selbar = root.querySelector('#l-selbar');
  sortEl.value = pref.sort;
  const collator = new Intl.Collator('zh-Hant-TW', { numeric: true, sensitivity: 'base' });
  function folderList() {
    const used = new Set(all.map((m) => m.folder).filter(Boolean));
    return [...new Set([...extraFolders, ...used])].sort(collator.compare);
  }
  function visible() {
    let list = all;
    if (pref.folder === '') list = list.filter((m) => !m.folder);
    else if (pref.folder !== '*') list = list.filter((m) => m.folder === pref.folder);
    const q = query.trim().toLowerCase();
    if (q) list = list.filter((m) => m.title.toLowerCase().includes(q) || (m.folder || '').toLowerCase().includes(q));
    const by = { updated: (a, b) => b.updatedAt - a.updatedAt, created: (a, b) => (b.createdAt || 0) - (a.createdAt || 0), title: (a, b) => collator.compare(a.title, b.title) }[pref.sort];
    return [...list].sort(by);
  }
  function renderFolders() {
    const fl = folderList();
    if (pref.folder !== '*' && pref.folder !== '' && !fl.includes(pref.folder)) pref.folder = '*';
    const none = all.filter((m) => !m.folder).length;
    if (pref.folder === '' && (!fl.length || !none)) pref.folder = '*';
    const chip = (v, label, n) => `<button class="chip${pref.folder === v ? ' on' : ''}" role="tab" aria-selected="${pref.folder === v}" data-f="${esc(v)}">${v !== '*' && v !== '' ? ICONS.folder : ''}<span>${esc(label)}</span><small>${n}</small></button>${pref.folder === v && v !== '*' && v !== '' ? `<button class="chip-more" data-fmore aria-label="資料夾「${esc(label)}」的選項">${ICONS.dots}</button>` : ''}`;
    foldersEl.innerHTML = chip('*', '全部', all.length)
      + fl.map((f) => chip(f, f, all.filter((m) => m.folder === f).length)).join('')
      + (fl.length && none ? chip('', '未分類', none) : '')
      + '<button class="chip add" data-fnew>＋ 資料夾</button>';
  }
  function renderSelbar() {
    selbar.hidden = !selecting;
    root.classList.toggle('selecting', selecting);
    root.querySelector('#l-select').classList.toggle('on', selecting);
    root.querySelector('#l-selcount').textContent = selected.size ? `已選 ${selected.size} 份` : '點教材來選取';
    for (const b of selbar.querySelectorAll('[data-s=move],[data-s=export],[data-s=del]')) b.disabled = !selected.size;
    const vis = visible();
    selbar.querySelector('[data-s=all]').textContent = vis.length && vis.every((m) => selected.has(m.id)) ? '取消全選' : '全選';
  }
  const coverUrls = new Map(); // 教材 id → 封面網址（換檢視方式不用重做）
  async function render() {
    const [list, lessons, classes] = await Promise.all([store.listMaterials(), store.listLessons(), store.listClasses()]);
    if (closed) return;
    all = list;
    extraFolders = getFolders(); // 同步後可能多了別台裝置建立的資料夾
    classNames = new Map(classes.map((c) => [c.id, c.name]));
    lessonMap = new Map();
    for (const l of lessons) { if (!lessonMap.has(l.materialId)) lessonMap.set(l.materialId, []); lessonMap.get(l.materialId).push(l.classId); }
    for (const id of [...selected]) if (!all.some((m) => m.id === id)) selected.delete(id);
    for (const u of urls.splice(0)) URL.revokeObjectURL(u);
    coverUrls.clear();
    paint();
  }
  /** 依目前的資料夾、搜尋、排序、檢視方式重畫（不重新讀資料庫） */
  function paint() {
    renderFolders();
    const list = all.length ? visible() : [];
    viewBtn.innerHTML = pref.view === 'list' ? ICONS.grid : ICONS.list;
    viewBtn.setAttribute('aria-label', pref.view === 'list' ? '改成格狀檢視' : '改成列表檢視');
    viewBtn.title = pref.view === 'list' ? '格狀' : '列表';
    grid.classList.toggle('list', pref.view === 'list');
    root.querySelector('.lib-bar').hidden = !all.length;
    renderSelbar();
    if (!all.length) {
      grid.innerHTML = `<div class="lib-empty"><h2>還沒有教材</h2><p>按右上角「新增」建立教材，再用頁面欄的「＋」加入 PDF、圖片或空白頁。</p><p>每一頁都可以直接書寫，原本的 PDF 不會被修改。</p></div>`;
      return;
    }
    if (!list.length) {
      grid.innerHTML = `<div class="lib-empty small"><h2>${query.trim() ? `找不到「${esc(query.trim())}」` : '這個資料夾還沒有教材'}</h2><p>${query.trim() ? '換個關鍵字，或切換到「全部」再找找看。' : '在教材的「…」選「移到資料夾」，或按「選取」一次移好幾份。新增教材時，會放進目前打開的資料夾。'}</p></div>`;
      return;
    }
    const coverOf = (m) => {
      if (!coverUrls.has(m.id) && m.cover) { const u = URL.createObjectURL(m.cover); urls.push(u); coverUrls.set(m.id, u); }
      const u = coverUrls.get(m.id);
      return u ? `<img src="${u}" alt="" draggable="false">` : '';
    };
    // 格狀卡片下方：這份教材已上過的班級（依班級建立順序），點一下接續上課；＋ 選班級上課
    const clsOrder = [...classNames.keys()];
    const classChips = (m) => {
      const ids = [...new Set(lessonMap.get(m.id) || [])].filter((c) => classNames.has(c)).sort((x, y) => clsOrder.indexOf(x) - clsOrder.indexOf(y));
      return `<div class="card-cls" role="group" aria-label="${esc(m.title)} 的上課紀錄">${ids.map((cid) => { const n = classNames.get(cid); return `<button class="cls-chip" data-class="${esc(cid)}" aria-label="上課：${esc(n)}（接續上次）" title="上課：${esc(n)}">${esc(n)}</button>`; }).join('')}<button class="cls-chip cls-add" data-teach aria-label="選班級上課" title="選班級上課">${ICONS.plus}${ids.length ? '' : '<span>班級上課</span>'}</button></div>`;
    };
    const check = (m) => `<span class="card-check${selected.has(m.id) ? ' on' : ''}" aria-hidden="true">${ICONS.check}</span>`;
    if (pref.view === 'list') {
      grid.innerHTML = list.map((m) => {
        const cls = [...new Set(lessonMap.get(m.id) || [])].map((c) => classNames.get(c)).filter(Boolean);
        const meta = [pref.folder === '*' && m.folder ? `${ICONS.folder}${esc(m.folder)}` : '', `${m.pages.length} 頁`, `修改 ${fmtDate(m.updatedAt)}`, cls.length ? `上課：${cls.map(esc).join('、')}` : ''].filter(Boolean);
        return `<article class="card row${selected.has(m.id) ? ' sel' : ''}" data-id="${esc(m.id)}">
          <button class="card-open" aria-label="${selecting ? '選取' : '開啟'} ${esc(m.title)}">${check(m)}<div class="cover thumb">${coverOf(m)}</div>
          <div class="row-text"><h3>${esc(m.title)}</h3><small>${meta.map((x) => `<span>${x}</span>`).join('')}</small></div></button>
          <button class="card-more" aria-label="${esc(m.title)} 的選項">${ICONS.dots}</button>
        </article>`;
      }).join('');
    } else {
      grid.innerHTML = list.map((m) => {
        const p0 = m.pages[0];
        return `<article class="card${selected.has(m.id) ? ' sel' : ''}" data-id="${esc(m.id)}">
          <button class="card-open" aria-label="${selecting ? '選取' : '開啟'} ${esc(m.title)}">${check(m)}<div class="cover" style="aspect-ratio:${p0 ? `${p0.w}/${p0.h}` : '4/3'}">${coverOf(m)}</div></button>
          <div class="card-meta"><div><h3>${esc(m.title)}</h3><small>${pref.folder === '*' && m.folder ? `${esc(m.folder)} · ` : ''}${m.pages.length} 頁 · ${fmtDate(m.updatedAt)}</small></div>
          <button class="card-more" aria-label="${esc(m.title)} 的選項">${ICONS.dots}</button></div>
          ${classChips(m)}
        </article>`;
      }).join('');
    }
    fillCovers(list);
  }
  // 沒有封面的（剛匯入或內容有變）逐一補上
  let coverRun = 0;
  async function fillCovers(list) {
    const run = ++coverRun;
    for (const m of list) {
      if (m.cover || coverUrls.has(m.id) || closed || run !== coverRun) continue;
      try {
        const blob = await makeCover(m);
        if (closed || !blob) continue;
        const u = URL.createObjectURL(blob); urls.push(u); coverUrls.set(m.id, u);
        const box = grid.querySelector(`[data-id="${CSS.escape(m.id)}"] .cover`);
        if (box) box.innerHTML = `<img src="${u}" alt="" draggable="false">`;
      } catch (e) { console.warn('cover', e); }
    }
  }

  // 資料夾
  const cleanName = (t) => (t || '').trim().replace(/\s+/g, ' ').slice(0, 30);
  async function askFolderName(title, value = '') {
    const t = cleanName(await promptDialog({ title, value, placeholder: '例如：數學、五年級', ok: value ? '儲存' : '建立' }));
    if (!t) return null;
    if (t !== value && folderList().includes(t)) { toast(`已經有「${t}」資料夾`); return null; }
    return t;
  }
  async function newFolder() {
    const t = await askFolderName('新增資料夾');
    if (!t) return null;
    extraFolders = [...new Set([...extraFolders, t])]; setFolders(extraFolders); cloud.schedule(1500);
    return t;
  }
  /** 選資料夾（移動教材用）：回傳名稱，'' = 未分類，null = 取消 */
  async function pickFolder(title, current) {
    const fl = folderList();
    const v = await menuDialog({ title, items: [
      ...fl.map((f) => ({ v: 'f:' + f, label: `${f === current ? '✓ ' : ''}${f}` })),
      { v: 'none', label: `${!current ? '✓ ' : ''}未分類` },
      { v: 'new', label: '＋ 新資料夾…' },
    ] });
    if (!v) return null;
    if (v === 'none') return '';
    if (v === 'new') return newFolder();
    return v.slice(2);
  }
  async function moveTo(ids, folder) {
    await store.setMaterialFolder(ids, folder);
    toast(`已移到「${folder || '未分類'}」`);
  }
  foldersEl.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.fnew != null) {
      const t = await newFolder(); if (!t) return;
      pref.folder = t; savePref(); paint();
      toast(`已建立「${t}」。在教材的「…」選「移到資料夾」，或按「選取」一次移好幾份。`, 5000);
      return;
    }
    if (b.dataset.fmore != null) {
      const f = pref.folder, n = all.filter((m) => m.folder === f).length;
      const v = await menuDialog({ title: `資料夾「${f}」`, items: [{ v: 'rename', label: '重新命名' }, { v: 'del', label: '刪除資料夾', danger: true }] });
      if (v === 'rename') {
        const t = await askFolderName('重新命名資料夾', f); if (!t || t === f) return;
        extraFolders = extraFolders.map((x) => (x === f ? t : x)); setFolders(extraFolders); cloud.schedule(1500);
        await store.setMaterialFolder(all.filter((m) => m.folder === f).map((m) => m.id), t);
        pref.folder = t; savePref(); await render();
      }
      if (v === 'del') {
        const ok = await confirmDialog({ title: `刪除資料夾「${f}」？`, body: n ? `裡面的 ${n} 份教材會移到「未分類」，教材本身不會被刪除。` : '這個資料夾是空的。', ok: '刪除資料夾', danger: true });
        if (!ok) return;
        extraFolders = extraFolders.filter((x) => x !== f); setFolders(extraFolders); cloud.schedule(1500);
        await store.setMaterialFolder(all.filter((m) => m.folder === f).map((m) => m.id), '');
        pref.folder = '*'; savePref(); await render();
      }
      return;
    }
    if (b.dataset.f != null) { pref.folder = b.dataset.f; savePref(); paint(); }
  });
  // 搜尋、排序、檢視方式
  let qT = 0;
  qEl.addEventListener('input', () => { clearTimeout(qT); qT = setTimeout(() => { query = qEl.value; paint(); }, 120); });
  qEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') qEl.blur(); if (e.key === 'Escape') { qEl.value = ''; query = ''; paint(); } });
  sortEl.addEventListener('change', () => { pref.sort = sortEl.value; savePref(); paint(); });
  viewBtn.addEventListener('click', () => { pref.view = pref.view === 'list' ? 'grid' : 'list'; savePref(); paint(); });
  // 多選
  function setSelecting(on1) { selecting = on1; if (!on1) selected.clear(); paint(); }
  root.querySelector('#l-select').addEventListener('click', () => setSelecting(!selecting));
  selbar.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const a = b.dataset.s, ids = [...selected];
    if (a === 'done') setSelecting(false);
    if (a === 'all') { const vis = visible(); if (vis.every((m) => selected.has(m.id))) vis.forEach((m) => selected.delete(m.id)); else vis.forEach((m) => selected.add(m.id)); paint(); }
    if (a === 'move' && ids.length) {
      const f = await pickFolder(`把 ${ids.length} 份教材移到`, null); if (f == null) return;
      await moveTo(ids, f); selected.clear(); selecting = false; await render();
    }
    if (a === 'export' && ids.length) { await exportMany(all.filter((m) => selected.has(m.id))); return; }
    if (a === 'del' && ids.length) {
      const names = all.filter((m) => selected.has(m.id)).map((m) => `「${m.title}」`);
      const ok = await confirmDialog({ title: `刪除 ${ids.length} 份教材？`, body: `${names.slice(0, 5).join('、')}${names.length > 5 ? ` 等 ${names.length} 份` : ''}。這些教材的所有頁面與筆跡，包含各班的上課紀錄，都會從這台裝置刪除，無法復原。`, ok: '刪除', danger: true });
      if (!ok) return;
      for (const id of ids) await store.deleteMaterial(id);
      toast(`已刪除 ${ids.length} 份教材`); selected.clear(); selecting = false; await render();
    }
  });
  addEventListener('keydown', onKey);
  function onKey(e) { if (e.key === 'Escape' && selecting && document.activeElement !== qEl && !document.querySelector('.dlg')) setSelecting(false); }

  grid.addEventListener('click', async (e) => {
    const card = e.target.closest('.card'); if (!card) return;
    const id = card.dataset.id;
    if (selecting && e.target.closest('.card-open')) {
      if (selected.has(id)) selected.delete(id); else selected.add(id);
      card.classList.toggle('sel', selected.has(id)); card.querySelector('.card-check')?.classList.toggle('on', selected.has(id));
      renderSelbar(); return;
    }
    if (e.target.closest('.card-open')) { hooks.open(id, 'last'); return; } // 回到上次用的備課或班級
    if (selecting && e.target.closest('.card-cls')) return;
    const chip = e.target.closest('[data-class]');
    if (chip) { hooks.open(id, chip.dataset.class); return; }
    if (e.target.closest('[data-teach]')) {
      const classes = await store.listClasses();
      const v = await menuDialog({ title: '要給哪個班上課？', items: [
        ...classes.map((c) => ({ v: 'c:' + c.id, label: c.name })),
        { v: 'newc', label: '＋ 新增班級' },
      ] });
      if (v?.startsWith('c:')) hooks.open(id, v.slice(2));
      if (v === 'newc') {
        const name = await promptDialog({ title: '新增班級', placeholder: '例如：三年二班', ok: '建立' });
        if (name) { const c = await store.createClass(name); hooks.open(id, c.id); }
      }
      return;
    }
    if (e.target.closest('.card-more')) {
      const m = await store.getMaterial(id); if (!m) return;
      const [classes, lessons] = await Promise.all([store.listClasses(), store.lessonsOfMaterial(id)]);
      const has = new Set(lessons.map((l) => l.classId));
      const v = await menuDialog({ title: m.title, items: [
        { v: 'open', label: '備課（編輯範本）' },
        ...classes.map((c) => ({ v: 'c:' + c.id, label: `上課：${c.name}${has.has(c.id) ? '（接續上次）' : ''}` })),
        { v: 'newc', label: '＋ 新增班級並上課' },
        { v: 'export', label: '匯出 PDF…' },
        ...(lessons.some((l) => classes.some((c) => c.id === l.classId)) ? [{ v: 'dell', label: '刪除某班的上課紀錄…' }] : []),
        { v: 'move', label: `移到資料夾…${m.folder ? `（目前：${m.folder}）` : ''}` },
        { v: 'rename', label: '重新命名' }, { v: 'del', label: '刪除', danger: true },
      ] });
      if (v === 'move') {
        const f = await pickFolder(`把「${m.title}」移到`, m.folder || ''); if (f == null) return;
        if (f !== (m.folder || '')) { await moveTo([id], f); render(); }
      }
      if (v === 'export') {
        const withRec = classes.filter((c) => has.has(c.id));
        let cid = null;
        if (withRec.length) {
          const w = await menuDialog({ title: '匯出哪一份？', items: [
            { v: 'tpl', label: '範本（備課筆跡）' },
            ...withRec.map((c) => ({ v: 'c:' + c.id, label: `${c.name} 的上課紀錄` })),
          ] });
          if (!w) return;
          cid = w === 'tpl' ? null : w.slice(2);
        }
        await exportPdfUI(id, cid);
      }
      if (v === 'open') hooks.open(id);
      if (v === 'dell') {
        const withRec = lessons.map((l) => ({ l, c: classes.find((c) => c.id === l.classId) })).filter((x) => x.c);
        const lid = await menuDialog({ title: '刪除哪個班的上課紀錄？', items: withRec.map((x) => ({ v: x.l.id, label: x.c.name })) });
        const x = withRec.find((y) => y.l.id === lid);
        if (x && await confirmDialog({ title: `刪除「${x.c.name}」在這份教材的上課紀錄？`, body: '這個班在這份教材上寫的筆跡、上課時加的頁面都會刪除；範本、其他班和這個班的其他教材都不受影響。無法復原。', ok: '刪除', danger: true })) {
          await store.deleteLesson(x.l.id); cloud.schedule(); toast('已刪除上課紀錄'); render();
        }
      }
      if (v?.startsWith('c:')) hooks.open(id, v.slice(2));
      if (v === 'newc') {
        const name = await promptDialog({ title: '新增班級', placeholder: '例如：三年二班', ok: '建立' });
        if (name) { const c = await store.createClass(name); hooks.open(id, c.id); }
      }
      if (v === 'rename') {
        const t = await promptDialog({ title: '重新命名', value: m.title });
        if (t) { await store.renameMaterial(id, t); render(); }
      }
      if (v === 'del') {
        const ok = await confirmDialog({ title: `刪除「${m.title}」？`, body: '這份備課檔的所有頁面與筆跡，包含各班的上課紀錄，都會從這台裝置刪除，無法復原。', ok: '刪除', danger: true });
        if (ok) { await store.deleteMaterial(id); toast('已刪除'); render(); }
      }
    }
  });

  /** 多選匯出：PDF（一份就是一個 PDF，多份打包成 zip），或只含這幾份的備份檔 */
  async function exportMany(mats) {
    const n = mats.length;
    const v = await menuDialog({ title: `匯出 ${n} 份教材`, items: [
      { v: 'tpl', label: n > 1 ? 'PDF：範本（打包成一個 zip）' : 'PDF：範本' },
      { v: 'all', label: 'PDF：範本＋各班上課紀錄' + (n > 1 ? '（打包成一個 zip）' : '') },
      { v: 'bk', label: '備份檔（可在其他裝置用「從備份檔還原」匯入）' },
    ] });
    if (!v) return;
    if (v === 'bk') {
      toast('正在產生備份檔…', 0);
      try {
        const bk = await import('../export/backup.js');
        const r = await bk.exportBackup((s) => toast(s, 0), mats.map((m) => m.id));
        hideToast();
        await saveFileDialog({ title: '備份檔已完成', body: `${r.counts.materials} 份教材${r.counts.classes ? `，含 ${r.counts.classes} 個班級的上課紀錄` : ''}。在教材庫按「備份」→「從備份檔還原」就能加回來。`, blob: r.blob, filename: r.filename });
      } catch (e) { console.error(e); toast('匯出失敗：' + (e?.message || e), 6000); }
      return;
    }
    // 要匯出的每一份：[教材, 班級 id 或 null]
    const jobs = [];
    for (const m of mats) {
      jobs.push([m, null]);
      if (v === 'all') {
        const has = new Set((await store.lessonsOfMaterial(m.id)).map((l) => l.classId));
        for (const c of await store.listClasses()) if (has.has(c.id)) jobs.push([m, c.id]);
      }
    }
    if (jobs.length === 1) { await exportPdfUI(jobs[0][0].id, jobs[0][1]); return; }
    try {
      const { exportPdf } = await import('../export/pdfexport.js');
      const entries = [], used = new Set();
      for (let i = 0; i < jobs.length; i++) {
        const [m, cid] = jobs[i];
        const r = await exportPdf(m.id, cid, (d, t) => toast(`正在匯出第 ${i + 1} / ${jobs.length} 份… ${d} / ${t} 頁`, 0));
        let name = r.filename, k = 2;
        while (used.has(name)) name = r.filename.replace(/\.pdf$/, ` (${k++}).pdf`);
        used.add(name);
        entries.push({ name, data: r.blob });
        closeAll(); // 每份做完就釋放 PDF，避免 iPad 記憶體不夠
      }
      toast('正在打包…', 0);
      const { makeZip } = await import('../export/zip.js');
      const blob = await makeZip(entries);
      const d = new Date(), p2 = (x) => String(x).padStart(2, '0');
      hideToast();
      await saveFileDialog({ title: 'PDF 已完成', body: `共 ${entries.length} 個 PDF，打包成一個 zip。在「檔案」App 點一下 zip 就會解開。`, blob, filename: `Teaching Studio PDF ${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}.zip` });
    } catch (e) { console.error(e); toast('匯出失敗：' + (e?.message || e), 6000); }
    finally { closeAll(); }
  }

  async function exportPdfUI(id, cid) {
    toast('正在匯出 PDF…', 0);
    try {
      const { exportPdf } = await import('../export/pdfexport.js');
      const r = await exportPdf(id, cid, (d, n) => toast(`正在匯出 PDF… ${d} / ${n} 頁`, 0));
      hideToast();
      await saveFileDialog({ title: 'PDF 已完成', ...r });
    } catch (e) { console.error(e); toast('匯出失敗：' + (e?.message || e), 6000); }
    finally { closeAll(); }
  }

  function showLast() {
    import('../export/backup.js').then(({ lastBackupAt }) => {
      const t = lastBackupAt(); const el = root.querySelector('#l-last'); if (!el) return;
      el.innerHTML = t ? `上次備份：<b>${fmtDate(t)}</b>` : '<b>還沒有備份過</b>';
    });
  }
  showLast();

  // ---------- 雲端同步 ----------
  const cloudBtn = root.querySelector('#l-cloud');
  const hm = (t) => { const d = new Date(t); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
  let seenRev = cloud.getStatus().rev;
  const offStatus = cloud.onStatus((st) => {
    const txt = { unconfigured: '雲端', off: '連接雲端', auth: '重新連線', syncing: '同步中…', error: '同步失敗', idle: st.lastAt ? `已同步 ${hm(st.lastAt)}` : '雲端' }[st.state];
    cloudBtn.querySelector('span').textContent = txt;
    cloudBtn.dataset.state = st.state;
    cloudBtn.title = st.state === 'syncing' ? st.detail : st.state === 'error' ? st.error : '';
    if (st.rev !== seenRev) { seenRev = st.rev; if (!closed) render(); }
  });
  cloud.refresh();
  if (auth.token()) cloud.sync();
  async function connectAndSync() {
    // 這裡必須在點擊事件內直接呼叫（中間不能 await），Safari 才會開登入視窗
    try { await auth.signIn(); }
    catch (e) { toast(e?.message || String(e), 5000); cloud.refresh(); return; }
    await cloud.sync();
    const st = cloud.getStatus();
    if (st.state === 'idle') toast(`已與 ${st.account?.email || 'Google 雲端硬碟'} 同步`);
    else if (st.state === 'error') toast('同步失敗：' + st.error, 6000);
  }
  cloudBtn.onclick = async () => {
    const st = cloud.getStatus();
    if (st.state === 'unconfigured') { toast('還沒設定 Google 用戶端 ID，請看 docs/GOOGLE_SETUP.md', 5000); return; }
    if (st.state === 'syncing') { toast(st.detail || '同步中…'); return; }
    if (!auth.token()) { connectAndSync(); return; }
    const v = await menuDialog({ title: `${st.account?.email || 'Google 雲端硬碟'}${st.lastAt ? `\n上次同步 ${fmtDate(st.lastAt)} ${hm(st.lastAt)}` : ''}`, items: [
      { v: 'sync', label: '立即同步' },
      { v: 'off', label: '登出', danger: true },
    ] });
    if (v === 'sync') {
      await cloud.sync();
      const s2 = cloud.getStatus();
      toast(s2.state === 'idle' ? '同步完成' : s2.state === 'error' ? '同步失敗：' + s2.error : '需要重新連線', s2.state === 'idle' ? 2000 : 6000);
    }
    if (v === 'off') {
      const ok = await confirmDialog({ title: `登出 ${st.account?.email || 'Google 帳號'}？`, body: '登出後這台裝置不再同步，也不能投影。這台裝置和雲端硬碟上的教材都會保留；之後重新登入會自動合併。', ok: '登出', danger: true });
      if (ok) { await cloud.disconnect(); fb.signOut(); toast('已登出'); }
    }
  };

  // 備份與還原
  const restoreInput = root.querySelector('#l-restore');
  root.querySelector('#l-backup').onclick = async () => {
    const v = await menuDialog({ title: '備份', items: [
      { v: 'out', label: '匯出備份檔（所有教材、班級與筆跡）' },
      { v: 'in', label: '從備份檔還原…' },
    ] });
    if (v === 'in') restoreInput.click();
    if (v !== 'out') return;
    toast('正在產生備份檔…', 0);
    try {
      const bk = await import('../export/backup.js');
      const r = await bk.exportBackup((s) => toast(s, 0));
      hideToast();
      const ok = await saveFileDialog({ title: '備份檔已完成', body: `${r.counts.materials} 份教材、${r.counts.classes} 個班級。請存到「檔案」、iCloud 或 Google 雲端硬碟。`, blob: r.blob, filename: r.filename });
      if (ok) { bk.markBackedUp(); showLast(); }
    } catch (e) { console.error(e); toast('備份失敗：' + (e?.message || e), 6000); }
  };
  restoreInput.onchange = async () => {
    const f = restoreInput.files?.[0]; restoreInput.value = '';
    if (!f) return;
    try {
      toast('正在讀取備份檔…', 0);
      const bk = await import('../export/backup.js');
      const b = await bk.readBackup(f);
      hideToast();
      const s = b.summary;
      const ok = await confirmDialog({
        title: `還原 ${s.materials} 份教材、${s.classes} 個班級？`,
        body: `備份時間：${fmtDate(s.exportedAt)}。備份裡的教材會加入教材庫；這台裝置上原有、備份裡沒有的教材不受影響。${s.overwrite ? `其中 ${s.overwrite} 份已存在，會以備份的內容取代。` : ''}`,
        ok: '還原',
      });
      if (!ok) return;
      toast('正在還原…', 0);
      await b.restore((t) => toast(t, 0));
      toast('還原完成');
      render();
    } catch (e) { console.error(e); toast('無法還原：' + (e?.message || e), 6000); }
  };

  // 班級管理：新增、重新命名、刪除
  root.querySelector('#l-theme').onclick = async () => {
    const cur = getTheme();
    const v = await menuDialog({ title: '外觀', items: THEME_OPTS.map(([k, l]) => ({ v: k, label: `${k === cur ? '✓ ' : ''}${l}` })) });
    if (v) setTheme(v);
  };
  root.querySelector('#l-classes').onclick = async () => {
    const classes = await store.listClasses();
    const v = await menuDialog({ title: classes.length ? '班級' : '還沒有班級', items: [
      ...classes.map((c) => ({ v: c.id, label: c.name })),
      { v: 'new', label: '＋ 新增班級' },
    ] });
    if (!v) return;
    if (v === 'new') {
      const name = await promptDialog({ title: '新增班級', placeholder: '例如：三年二班', ok: '建立' });
      if (name) { await store.createClass(name); toast(`已新增「${name}」`); }
      return;
    }
    const c = classes.find((x) => x.id === v);
    const a = await menuDialog({ title: c.name, items: [{ v: 'roster', label: `學生名單（${(c.roster || []).length} 人）` }, { v: 'rename', label: '重新命名' }, { v: 'del', label: '刪除班級', danger: true }] });
    if (a === 'roster') { await editRoster(c); return; }
    if (a === 'rename') {
      const name = await promptDialog({ title: '班級名稱', value: c.name });
      if (name) await store.renameClass(c.id, name);
    }
    if (a === 'del') {
      const ok = await confirmDialog({ title: `刪除「${c.name}」？`, body: '這個班在所有教材上的上課筆跡與上課時加的頁面都會刪除，無法復原。範本不受影響。', ok: '刪除', danger: true });
      if (ok) { await store.deleteClass(c.id); toast('已刪除班級'); }
    }
  };

  /** 新增的教材放進目前打開的資料夾 */
  const curFolder = () => (pref.folder !== '*' && pref.folder !== '' ? pref.folder : '');
  root.querySelector('#l-blank').onclick = async () => {
    const t = await promptDialog({ title: '新增教材', body: '建立後，用左側頁面欄下方的「＋」加入 PDF、圖片或空白頁。', value: '', placeholder: '例如：第 3 課 分數', ok: '建立', allowEmpty: true });
    if (t == null) return;
    const m = await store.createBlank(t || '未命名教材');
    if (curFolder()) await store.setMaterialFolder([m.id], curFolder());
    hooks.open(m.id);
  };

  async function importFiles(files) {
    const pdfs = [...files].filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    if (!pdfs.length) { toast('請選擇 PDF 檔'); return; }
    let last = null;
    for (const f of pdfs) {
      try {
        toast(`正在匯入「${f.name}」…`, 0);
        last = await store.importPdf(f, (d, n) => toast(`正在匯入「${f.name}」… ${d} / ${n} 頁`, 0));
        if (curFolder()) await store.setMaterialFolder([last.id], curFolder());
      } catch (e) {
        console.error(e);
        const msg = /password/i.test(e?.name + e?.message) ? '這份 PDF 有密碼保護，請先解除密碼再匯入。' : `無法匯入「${f.name}」：${e?.message || e}`;
        toast(msg, 6000);
        return render();
      }
    }
    hideToast();
    if (pdfs.length === 1 && last) hooks.open(last.id);
    else { toast(`已匯入 ${pdfs.length} 份 PDF`); render(); }
  }
  // 桌機可直接拖放
  root.addEventListener('dragover', (e) => { e.preventDefault(); root.classList.add('drop'); });
  root.addEventListener('dragleave', (e) => { if (e.target === root) root.classList.remove('drop'); });
  root.addEventListener('drop', (e) => { e.preventDefault(); root.classList.remove('drop'); if (e.dataTransfer?.files?.length) importFiles(e.dataTransfer.files); });

  await render();
  return function close() {
    closed = true;
    offStatus();
    removeEventListener('keydown', onKey);
    for (const u of urls.splice(0)) URL.revokeObjectURL(u);
    root.innerHTML = '';
  };
}
