// 教材庫：列出備課檔、新增教材（PDF 與圖片在書寫畫面的側欄加入）、重新命名、刪除。桌機可把 PDF 拖進來。
import { editRoster } from '../tools/tools.js';
import * as store from '../lib/store.js';
import { makeCover } from '../editor/pagepaint.js';
import { confirmDialog, promptDialog, menuDialog, toast, hideToast, saveFileDialog } from '../ui/dialog.js';
import { closeAll } from '../pdf/pdf.js';
import * as cloud from '../sync/sync.js';
import * as auth from '../sync/auth.js';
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
  <main id="l-grid" class="lib-grid" aria-live="polite"></main>
  <footer class="lib-foot"><p>教材存在這台裝置的瀏覽器裡，請加到主畫面使用並定期備份。<span id="l-last"></span><span class="sep">·</span><a href="#projector">開啟投影畫面</a><span class="sep">·</span><a href="privacy.html">隱私權政策</a></p><p class="lib-credit">Teaching Studio · Created by 小宇老師</p></footer>`;
  const grid = root.querySelector('#l-grid');
  const urls = [];
  let closed = false;

  async function render() {
    const [list, classes, lessons] = await Promise.all([store.listMaterials(), store.listClasses(), store.listAllLessons()]);
    if (closed) return;
    // 每份教材已經上過的班級（依班級建立順序），顯示成卡片下方的捷徑
    const order = new Map(classes.map((c, i) => [c.id, i]));
    const byMat = new Map();
    for (const l of lessons) {
      if (!order.has(l.classId)) continue;
      let a = byMat.get(l.materialId); if (!a) byMat.set(l.materialId, (a = []));
      a.push(l.classId);
    }
    for (const a of byMat.values()) a.sort((x, y) => order.get(x) - order.get(y));
    for (const u of urls.splice(0)) URL.revokeObjectURL(u);
    if (!list.length) {
      grid.innerHTML = `<div class="lib-empty"><h2>還沒有教材</h2><p>按右上角「新增」建立一份教材，再用左側頁面欄下方的「＋」加入 PDF 講義、圖片或空白頁。每一頁都可以直接書寫；原本的 PDF 不會被修改。</p></div>`;
      return;
    }
    grid.innerHTML = list.map((m) => {
      let img = '';
      if (m.cover) { const u = URL.createObjectURL(m.cover); urls.push(u); img = `<img src="${u}" alt="" draggable="false">`; }
      const p0 = m.pages[0];
      return `<article class="card" data-id="${esc(m.id)}">
        <button class="card-open" aria-label="開啟 ${esc(m.title)}"><div class="cover" style="aspect-ratio:${p0 ? `${p0.w}/${p0.h}` : '4/3'}">${img}</div></button>
        <div class="card-meta"><div><h3>${esc(m.title)}</h3><small>${m.pages.length} 頁 · ${fmtDate(m.updatedAt)}</small></div>
        <button class="card-more" aria-label="${esc(m.title)} 的選項">${ICONS.dots}</button></div>
        <div class="card-cls" role="group" aria-label="${esc(m.title)} 的上課紀錄">${(byMat.get(m.id) || []).map((cid) => { const n = classes[order.get(cid)].name; return `<button class="chip" data-class="${esc(cid)}" aria-label="上課：${esc(n)}（接續上次）" title="上課：${esc(n)}">${esc(n)}</button>`; }).join('')}<button class="chip chip-add" data-teach aria-label="選班級上課" title="選班級上課">${ICONS.plus}${byMat.has(m.id) ? '' : '<span>班級上課</span>'}</button></div>
      </article>`;
    }).join('');
    // 沒有封面的（剛匯入或內容有變）逐一補上
    for (const m of list) {
      if (m.cover || closed) continue;
      try {
        const blob = await makeCover(m);
        if (closed || !blob) continue;
        const u = URL.createObjectURL(blob); urls.push(u);
        const box = grid.querySelector(`[data-id="${CSS.escape(m.id)}"] .cover`);
        if (box) box.innerHTML = `<img src="${u}" alt="" draggable="false">`;
      } catch (e) { console.warn('cover', e); }
    }
  }

  grid.addEventListener('click', async (e) => {
    const card = e.target.closest('.card'); if (!card) return;
    const id = card.dataset.id;
    if (e.target.closest('.card-open')) { hooks.open(id, 'last'); return; } // 回到上次用的備課或班級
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
        { v: 'rename', label: '重新命名' }, { v: 'del', label: '刪除', danger: true },
      ] });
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
      { v: 'off', label: '中斷連線（這台裝置）', danger: true },
    ] });
    if (v === 'sync') {
      await cloud.sync();
      const s2 = cloud.getStatus();
      toast(s2.state === 'idle' ? '同步完成' : s2.state === 'error' ? '同步失敗：' + s2.error : '需要重新連線', s2.state === 'idle' ? 2000 : 6000);
    }
    if (v === 'off') {
      const ok = await confirmDialog({ title: '中斷雲端同步？', body: '這台裝置不再同步。這台裝置和雲端硬碟上的資料都會保留；之後重新連線會自動合併。', ok: '中斷連線', danger: true });
      if (ok) { await cloud.disconnect(); toast('已中斷連線'); }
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

  root.querySelector('#l-blank').onclick = async () => {
    const t = await promptDialog({ title: '新增教材', body: '建立後，用左側頁面欄下方的「＋」加入 PDF、圖片或空白頁。', value: '', placeholder: '例如：第 3 課 分數', ok: '建立', allowEmpty: true });
    if (t == null) return;
    const m = await store.createBlank(t || '未命名教材');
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
    for (const u of urls.splice(0)) URL.revokeObjectURL(u);
    root.innerHTML = '';
  };
}
