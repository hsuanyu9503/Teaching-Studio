import './styles.css';
import { openLibrary } from './library/library.js';
import { openEditor } from './editor/editor.js';
import { toast } from './ui/dialog.js';
import { lessonFor } from './lib/store.js';

const app = document.getElementById('app');
let closeCurrent = null;
let routing = Promise.resolve();

// 路由：#m-<id> 開啟教材，其餘顯示教材庫（用單純的 #name，方便內嵌環境）
function route() {
  routing = routing.then(async () => {
    if (closeCurrent) { const c = closeCurrent; closeCurrent = null; await c(); }
    const h = location.hash;
    const id = h.startsWith('#m-') ? decodeURIComponent(h.slice(3)) : null;
    const lessonId = h.startsWith('#l-') ? decodeURIComponent(h.slice(3)) : null;
    try {
      if (id || lessonId) closeCurrent = await openEditor(app, id, { lessonId, onExit: () => go(''), openTemplate, openClass });
      else closeCurrent = await openLibrary(app, { open: openTemplate, openLesson, openClass });
    } catch (e) {
      console.error(e);
      toast(e?.message || String(e), 5000);
      if (id || lessonId) go('');
    }
  });
}
// #m-<materialId> 備課範本；#l-<lessonId> 某班的上課紀錄
const openTemplate = (mid) => go('m-' + encodeURIComponent(mid));
const openLesson = (lid) => go('l-' + encodeURIComponent(lid));
async function openClass(mid, classId) {
  try { openLesson((await lessonFor(mid, classId)).id); } catch (e) { console.error(e); toast(e?.message || String(e), 5000); }
}
function go(h) {
  if (location.hash.slice(1) === h) { route(); return; }
  location.hash = h;
}
addEventListener('hashchange', route);

// 避免 iPad 上雙擊放大、雙指縮放整個網頁、長按選單
for (const t of ['gesturestart', 'gesturechange', 'dblclick']) document.addEventListener(t, (e) => e.preventDefault(), { passive: false });
document.addEventListener('contextmenu', (e) => { if (!e.target.closest('input,textarea')) e.preventDefault(); });

if (!('indexedDB' in window)) {
  app.innerHTML = '<p style="padding:24px">這個瀏覽器無法在本機儲存資料（IndexedDB 不可用），請改用 Safari 並關閉無痕瀏覽。</p>';
} else {
  route();
}

// PWA：註冊 Service Worker（內嵌預覽等不支援的環境會略過）
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  import('virtual:pwa-register').then(({ registerSW }) => {
    // 不自動重新載入：避免上課書寫到一半畫面被刷新。
    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        toast('有新版本可用，點這裡更新（筆跡都已儲存）', 0);
        const t = document.getElementById('toast');
        t.onclick = () => { t.classList.add('hide'); updateSW(true); };
      },
      onOfflineReady() { toast('已可離線使用'); },
    });
  }).catch(() => { /* 不支援 */ });
}
