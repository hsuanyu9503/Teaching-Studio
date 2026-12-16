// 用圖片或 PDF 新增頁面。
// - 圖片：縮到長邊 2400 像素、轉成 JPEG，包成一頁的 PDF 存進 files。之後和一般 PDF 頁完全一樣
//   （同步、投影端從雲端硬碟讀、匯出 PDF、備份都不用另外處理）。
// - PDF：先顯示縮圖讓老師勾選要哪幾頁（預設全部），原檔存進 files，只引用選到的頁。
import * as store from '../lib/store.js';
import { openBytes, destroyDoc, PT, freeCanvas } from '../pdf/pdf.js';
import { uid } from '../lib/ids.js';
import { openDialog, toast, hideToast } from '../ui/dialog.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const MAX_PX = 2400; // 圖片長邊上限（像素）
const LONG_PT = 842; // 圖片頁長邊 = A4 長邊（point）

async function decode(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* 舊瀏覽器 */ }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    return img;
  } finally { URL.revokeObjectURL(url); }
}

/**
 * 圖片 → 一頁 PDF，存進 files。回傳頁面模型（不含 id 以外的位置資訊）。
 * @param {File} file
 */
export async function imagePage(file) {
  const img = await decode(file);
  const iw = img.width, ih = img.height;
  if (!iw || !ih) throw new Error('讀不到圖片內容');
  const s = Math.min(1, MAX_PX / Math.max(iw, ih));
  const c = document.createElement('canvas');
  c.width = Math.round(iw * s); c.height = Math.round(ih * s);
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); // 透明的地方變白紙
  x.drawImage(img, 0, 0, c.width, c.height);
  img.close?.();
  const jpg = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
  freeCanvas(c);
  if (!jpg) throw new Error('圖片轉換失敗');
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setCreator('Teaching Studio'); doc.setProducer('Teaching Studio');
  const k = LONG_PT / Math.max(iw, ih), pw = Math.round(iw * k * 100) / 100, ph = Math.round(ih * k * 100) / 100;
  const page = doc.addPage([pw, ph]);
  page.drawImage(await doc.embedJpg(await jpg.arrayBuffer()), { x: 0, y: 0, width: pw, height: ph });
  const bytes = await doc.save();
  const name = (file.name || '圖片').replace(/\.[a-z0-9]+$/i, '') + '.pdf';
  const fileId = await store.addFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), name, 1);
  return { id: uid(), type: 'pdf', fileId, index: 0, w: pw * PT, h: ph * PT };
}

/**
 * 顯示 PDF 每一頁的縮圖讓老師勾選，回傳選到的頁面模型（取消時 null）。
 * @param {File} file
 */
export async function pickPdfPages(file) {
  const buf = await file.arrayBuffer();
  let doc;
  try { doc = await openBytes(new Uint8Array(buf.slice(0))); }
  catch (e) { throw new Error(/password/i.test(e?.name + e?.message) ? '這份 PDF 有密碼保護，請先解除密碼。' : `無法開啟這份 PDF：${e?.message || e}`); }
  try {
    const n = doc.numPages;
    const sizes = [];
    hideToast();
    const picked = await openDialog(`<h2>選擇要加入的頁面</h2>
      <p class="pk-sub">${esc(file.name)} · 共 ${n} 頁，會插入在目前這頁後面</p>
      <div class="pk-tools"><button class="btn" data-a="all">全選</button><button class="btn" data-a="none">全不選</button></div>
      <div class="pk-grid">${Array.from({ length: n }, (_, i) => `<button class="pk-it on" data-i="${i}" aria-pressed="true" aria-label="第 ${i + 1} 頁"><canvas></canvas><span>${i + 1}</span></button>`).join('')}</div>
      <div class="dlg-act"><button class="btn" data-x>取消</button><button class="btn btn-main" data-ok></button></div>`,
    (w, close) => {
      w.querySelector('.dlg').classList.add('dlg-pick');
      const items = [...w.querySelectorAll('.pk-it')];
      const ok = w.querySelector('[data-ok]');
      const count = () => { const k = items.filter((b) => b.classList.contains('on')).length; ok.textContent = k ? `加入 ${k} 頁` : '加入'; ok.disabled = !k; };
      const set = (b, v) => { b.classList.toggle('on', v); b.setAttribute('aria-pressed', String(v)); };
      items.forEach((b) => (b.onclick = () => { set(b, !b.classList.contains('on')); count(); }));
      w.querySelector('[data-a="all"]').onclick = () => { items.forEach((b) => set(b, true)); count(); };
      w.querySelector('[data-a="none"]').onclick = () => { items.forEach((b) => set(b, false)); count(); };
      w.querySelector('[data-x]').onclick = () => close(null);
      ok.onclick = () => close(items.filter((b) => b.classList.contains('on')).map((b) => +b.dataset.i));
      count();
      // 縮圖：看得到的才算繪，一次一張（頁數多也不會卡）
      const queue = [];
      let busy = false, done = false;
      const pump = async () => {
        if (busy) return; busy = true;
        while (queue.length && !done) {
          const b = queue.shift(), i = +b.dataset.i;
          try {
            const p = await doc.getPage(i + 1);
            const vp0 = p.getViewport({ scale: 1 });
            const s = 240 / Math.max(vp0.width, vp0.height);
            const vp = p.getViewport({ scale: s });
            const c = b.querySelector('canvas');
            c.width = Math.round(vp.width); c.height = Math.round(vp.height);
            const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
            await p.render({ canvas: c, viewport: vp }).promise;
            p.cleanup();
          } catch { /* 單頁畫不出來就留白 */ }
        }
        busy = false;
      };
      const io = new IntersectionObserver((es) => {
        for (const e of es) if (e.isIntersecting) { io.unobserve(e.target); queue.push(e.target); }
        pump();
      }, { root: w.querySelector('.pk-grid'), rootMargin: '200px' });
      items.forEach((b) => io.observe(b));
      // 對話框關掉時停止算繪
      new MutationObserver((_, mo) => { if (!w.isConnected) { done = true; io.disconnect(); mo.disconnect(); } }).observe(document.body, { childList: true });
    });
    if (!picked?.length) return null;
    toast(`正在加入 ${picked.length} 頁…`, 0);
    for (const i of picked) {
      const p = await doc.getPage(i + 1);
      const vp = p.getViewport({ scale: 1 });
      sizes[i] = [Math.round(vp.width * PT * 100) / 100, Math.round(vp.height * PT * 100) / 100];
      p.cleanup();
    }
    const fileId = await store.addFile(buf, file.name || 'document.pdf', n);
    return picked.map((i) => ({ id: uid(), type: 'pdf', fileId, index: i, w: sizes[i][0], h: sizes[i][1] }));
  } finally { destroyDoc(doc); }
}
