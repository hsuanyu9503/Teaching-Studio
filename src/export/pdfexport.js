// 匯出 PDF：原始 PDF 頁面原封不動複製（文字仍是向量、可搜尋），筆跡以向量疊在上面；
// 空白頁重畫格線。上課紀錄匯出時是「範本筆跡 + 本班筆跡」。
import * as db from '../lib/db.js';
import * as store from '../lib/store.js';
import { getPage, PT } from '../pdf/pdf.js';
import { strokeVector, paintText, loadTextFonts } from '../ink/stroke.js';

/** 文字方塊畫成高解析度 PNG（中文字型無法直接嵌進 PDF，用圖片最穩定） */
async function textPng(st) {
  const S = 3, r = st.r, w = r[2] - r[0], h = r[3] - r[1];
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w * S)); c.height = Math.max(1, Math.ceil(h * S));
  const x = c.getContext('2d');
  x.scale(S, S); x.translate(-r[0], -r[1]);
  paintText(x, st, 0);
  const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
  c.width = c.height = 0;
  return new Uint8Array(await blob.arrayBuffer());
}

const hex = (rgb, c) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(c || '');
  const n = m ? parseInt(m[1], 16) : 0;
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};
/** 2D 仿射矩陣反矩陣（PDF 的 [a b c d e f] 表示法） */
function invert([a, b, c, d, e, f]) {
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}
/** 空白頁格線，與畫面上的 paintRuling 相同 */
function rulingD(pg) {
  if (pg.type !== 'blank' || pg.bg === 'blank') return null;
  let d = ''; const g = 40;
  if (pg.bg === 'grid') for (let x = g; x < pg.w; x += g) d += `M${x},0L${x},${pg.h}`;
  for (let y = (pg.bg === 'lines' ? 80 : g); y < pg.h; y += (pg.bg === 'lines' ? 48 : g)) d += `M0,${y}L${pg.w},${y}`;
  return { d, color: pg.bg === 'grid' ? '#e4e9ef' : '#cfdbe6' };
}

/**
 * 匯出一份教材（範本，或某班的上課紀錄）成 PDF。
 * @param {string} materialId
 * @param {string|null} classId
 * @param {(done:number,total:number)=>void} [progress]
 * @returns {Promise<{blob:Blob, filename:string}>}
 */
export async function exportPdf(materialId, classId, progress) {
  const lib = await import('pdf-lib');
  const { PDFDocument, rgb, BlendMode, LineCapStyle, LineJoinStyle, pushGraphicsState, popGraphicsState, concatTransformationMatrix, setLineJoin } = lib;
  const m = await store.getMaterial(materialId);
  if (!m) throw new Error('找不到這份教材');
  const cls = classId ? await store.getClass(classId) : null;
  const lesson = cls ? await store.getLesson(m.id, cls.id, false) : null;
  const pages = store.mergePages(m, lesson);
  const layers = [await store.loadInk(m.id, store.LAYER_TEMPLATE)];
  if (lesson) layers.push(await store.loadInk(m.id, store.lessonLayer(lesson.id)));

  const out = await PDFDocument.create();
  out.setTitle(cls ? `${m.title}（${cls.name}）` : m.title);
  out.setCreator('Teaching Studio');
  out.setProducer('Teaching Studio');
  const srcDocs = new Map(); // fileId -> PDFDocument

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    let page, M;
    if (p.type === 'pdf') {
      let src = srcDocs.get(p.fileId);
      if (!src) {
        const rec = await db.get('files', p.fileId);
        if (!rec) throw new Error('找不到 PDF 原檔');
        src = await PDFDocument.load(await rec.blob.arrayBuffer(), { ignoreEncryption: true, updateMetadata: false });
        srcDocs.set(p.fileId, src);
      }
      const [cp] = await out.copyPages(src, [p.index]);
      page = out.addPage(cp);
      // 畫面座標（PDF.js 的 viewport，含旋轉與裁切）→ PDF 使用者座標
      M = (await getPage(p.fileId, p.index)).getViewport({ scale: 1 }).transform;
    } else {
      const h = p.h / PT;
      page = out.addPage([p.w / PT, h]);
      M = [1, 0, 0, -1, 0, h];
    }
    const [a, b, c, d, e, f] = invert(M);
    // drawSvgPath 會把 y 翻轉，這裡再翻回來並縮成 PDF point：世界座標 (x,y) → M⁻¹(x/PT, y/PT)
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(a / PT, b / PT, -c / PT, -d / PT, e, f), setLineJoin(LineJoinStyle.Round));
    const svg = (path, o) => page.drawSvgPath(path, { x: 0, y: 0, ...o });

    const r = rulingD(p);
    if (r?.d) svg(r.d, { borderColor: hex(rgb, r.color), borderWidth: 1 });
    for (const ink of layers) {
      const strokes = (ink.get(p.id) || []).slice().sort((x, y) => x.z - y.z);
      // 文字方塊在最下面（和畫面相同）；這個座標系的 y 是反的，圖片從 -y1 往上畫到 -y0
      const texts = strokes.filter((st) => st.t === 'text');
      if (texts.length) await loadTextFonts(texts);
      for (const st of texts) {
        const img = await out.embedPng(await textPng(st));
        page.drawImage(img, { x: st.r[0], y: -st.r[3], width: st.r[2] - st.r[0], height: st.r[3] - st.r[1] });
      }
      // 與畫面相同：先畫螢光筆（在下），再畫原子筆
      for (const pass of ['hl', 'pen']) {
        for (const st of strokes) {
          if (st.t === 'text' || (st.t === 'hl') !== (pass === 'hl')) continue;
          const v = strokeVector(st);
          if (st.t === 'hl') {
            svg(v.stroke, { borderColor: hex(rgb, st.c), borderWidth: v.width, borderOpacity: .5, borderLineCap: LineCapStyle.Round, blendMode: BlendMode.Multiply });
          } else if (v.fill) {
            svg(v.fill, { color: hex(rgb, st.c) });
          } else {
            svg(v.stroke, { borderColor: hex(rgb, st.c), borderWidth: v.width, borderLineCap: LineCapStyle.Round });
          }
        }
      }
    }
    page.pushOperators(popGraphicsState());
    progress?.(i + 1, pages.length);
    if (i % 5 === 4) await new Promise((res) => setTimeout(res, 0)); // 讓畫面有機會更新進度
  }
  const bytes = await out.save();
  const safe = (s) => s.replace(/[\\/:*?"<>|]+/g, ' ').trim() || '教材';
  return { blob: new Blob([bytes], { type: 'application/pdf' }), filename: `${safe(m.title)}${cls ? `-${safe(cls.name)}` : ''}.pdf` };
}
