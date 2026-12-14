// 教材庫：列出備課檔、匯入 PDF、新增空白筆記、重新命名、刪除。
import * as store from '../lib/store.js';
import { makeCover } from '../editor/pagepaint.js';
import { confirmDialog, promptDialog, menuDialog, toast, hideToast } from '../ui/dialog.js';
import { ICONS } from '../ui/icons.js';
import { pickClass, manageClasses } from '../lessons/classpick.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtDate = (t) => { const d = new Date(t); return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`; };

/**
 * @param {HTMLElement} root
 * @param {{open:(id:string)=>void, openLesson:(lessonId:string)=>void, openClass:(materialId:string, classId:string)=>void}} hooks
 */
export async function openLibrary(root, hooks) {
  root.className = 'library';
  root.innerHTML = `
  <header class="lib-head">
    <h1>教材庫</h1>
    <div class="lib-act">
      <button class="btn" id="l-classes">${ICONS.class}<span>班級</span></button>
      <button class="btn" id="l-blank">${ICONS.plus}<span>空白筆記</span></button>
      <button class="btn btn-main" id="l-import">${ICONS.file}<span>匯入 PDF</span></button>
      <input id="l-file" type="file" accept="application/pdf,.pdf" multiple hidden>
    </div>
  </header>
  <main id="l-grid" class="lib-grid" aria-live="polite"></main>
  <p class="lib-foot">備課檔存在這台裝置的瀏覽器裡。請把 Teaching Studio 加到主畫面使用，資料才不會被 Safari 自動清除。</p>`;
  const grid = root.querySelector('#l-grid');
  const urls = [];
  let closed = false;

  async function render() {
    const [list, classes, lessons] = await Promise.all([store.listMaterials(), store.listClasses(), store.listAllLessons()]);
    if (closed) return;
    // 每份教材已經上過的班級（依班級名稱排序）
    const order = new Map(classes.map((c, i) => [c.id, i]));
    const byMat = new Map();
    for (const l of lessons) {
      if (!order.has(l.classId)) continue;
      let a = byMat.get(l.materialId); if (!a) byMat.set(l.materialId, (a = []));
      a.push(l);
    }
    for (const a of byMat.values()) a.sort((x, y) => order.get(x.classId) - order.get(y.classId));
    const nameOf = (cid) => classes[order.get(cid)]?.name || '';
    for (const u of urls.splice(0)) URL.revokeObjectURL(u);
    if (!list.length) {
      grid.innerHTML = `<div class="lib-empty"><h2>還沒有教材</h2><p>按右上角「匯入 PDF」把講義或課本放進來，每一頁都可以直接書寫；原本的 PDF 不會被修改。</p></div>`;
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
        <div class="card-cls" role="group" aria-label="上課紀錄">${(byMat.get(m.id) || []).map((l) => `<button class="chip" data-lesson="${esc(l.id)}" title="開啟 ${esc(nameOf(l.classId))} 的上課紀錄">${esc(nameOf(l.classId))}</button>`).join('')}<button class="chip chip-add" data-teach aria-label="選班級上課">${ICONS.plus}<span>${byMat.has(m.id) ? '' : '班級上課'}</span></button></div>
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
    if (e.target.closest('.card-open')) { hooks.open(id); return; }
    const chip = e.target.closest('[data-lesson]');
    if (chip) { hooks.openLesson(chip.dataset.lesson); return; }
    if (e.target.closest('[data-teach]')) { teach(id); return; }
    if (e.target.closest('.card-more')) {
      const m = await store.getMaterial(id); if (!m) return;
      const lessons = await store.listLessonsOf(id);
      const v = await menuDialog({ title: m.title, items: [
        { v: 'open', label: '開啟備課範本' },
        { v: 'teach', label: '選班級上課' },
        ...(lessons.length ? [{ v: 'lessons', label: '刪除某班的上課紀錄' }] : []),
        { v: 'rename', label: '重新命名' },
        { v: 'del', label: '刪除', danger: true },
      ] });
      if (v === 'open') hooks.open(id);
      if (v === 'teach') teach(id);
      if (v === 'lessons') {
        const classes = await store.listClasses();
        const name = (l) => classes.find((c) => c.id === l.classId)?.name || '（已刪除的班級）';
        const lid = await menuDialog({ title: '刪除哪個班的上課紀錄？', items: lessons.map((l) => ({ v: l.id, label: name(l) })) });
        const l = lessons.find((x) => x.id === lid);
        if (l && await confirmDialog({ title: `刪除「${name(l)}」在這份教材的上課紀錄？`, body: '這個班在這份教材上寫的筆跡都會刪除，備課範本與其他班不受影響。無法復原。', ok: '刪除', danger: true })) {
          await store.deleteLesson(l.id); toast('已刪除上課紀錄'); render();
        }
      }
      if (v === 'rename') {
        const t = await promptDialog({ title: '重新命名', value: m.title });
        if (t) { await store.renameMaterial(id, t); render(); }
      }
      if (v === 'del') {
        const ok = await confirmDialog({ title: `刪除「${m.title}」？`, body: '這份備課檔的所有頁面與筆跡（包含各班的上課紀錄）都會從這台裝置刪除，無法復原。', ok: '刪除', danger: true });
        if (ok) { await store.deleteMaterial(id); toast('已刪除'); render(); }
      }
    }
  });

  async function teach(materialId) {
    const cid = await pickClass({ title: '要給哪個班上課？' });
    if (cid && !closed) hooks.openClass(materialId, cid);
  }
  root.querySelector('#l-classes').onclick = async () => { await manageClasses(); if (!closed) render(); };

  root.querySelector('#l-blank').onclick = async () => {
    const t = await promptDialog({ title: '新增空白筆記', value: '空白筆記', ok: '建立' });
    if (!t) return;
    const m = await store.createBlank(t);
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
  const input = root.querySelector('#l-file');
  root.querySelector('#l-import').onclick = () => input.click();
  input.onchange = () => { const fs = input.files; if (fs?.length) importFiles(fs); input.value = ''; };
  // 桌機可直接拖放
  root.addEventListener('dragover', (e) => { e.preventDefault(); root.classList.add('drop'); });
  root.addEventListener('dragleave', (e) => { if (e.target === root) root.classList.remove('drop'); });
  root.addEventListener('drop', (e) => { e.preventDefault(); root.classList.remove('drop'); if (e.dataTransfer?.files?.length) importFiles(e.dataTransfer.files); });

  await render();
  return function close() {
    closed = true;
    for (const u of urls.splice(0)) URL.revokeObjectURL(u);
    root.innerHTML = '';
  };
}
