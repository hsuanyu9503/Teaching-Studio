// 介面字體：芫荽（Iansui，SIL OFL）。整套繁中字型約 1.7 MB，跟著 App 預先快取，離線也能用
import '@fontsource/iansui/chinese-traditional-400.css';
import '@fontsource/iansui/latin-400.css';
import './styles.css';
import { openLibrary } from './library/library.js';
import { openEditor } from './editor/editor.js';
import { openProjector } from './projector/projector.js';
import { toast } from './ui/dialog.js';
import { applyTheme } from './ui/theme.js';
import { getClass } from './lib/store.js';
import { preload } from './sync/auth.js';
import { sync } from './sync/sync.js';
import { token } from './sync/auth.js';

applyTheme();
const app = document.getElementById('app');
let closeCurrent = null;
let routing = Promise.resolve();

// 路由：#m-<id> 開啟教材，其餘顯示教材庫（用單純的 #name，方便內嵌環境）
function route() {
  routing = routing.then(async () => {
    if (closeCurrent) { const c = closeCurrent; closeCurrent = null; await c(); }
    // #m-<教材id> 備課；#m-<教材id>/c-<班級id> 上課
    const mt = /^#m-([^/]+)(?:\/c-(.+))?$/.exec(location.hash);
    const id = mt ? decodeURIComponent(mt[1]) : null;
    const classId = mt?.[2] ? decodeURIComponent(mt[2]) : null;
    const href = (mid, cid) => 'm-' + encodeURIComponent(mid) + (cid ? '/c-' + encodeURIComponent(cid) : '');
    try {
      if (location.hash === '#projector') closeCurrent = await openProjector(app);
      else if (id) {
        setLastCtx(id, classId);
        closeCurrent = await openEditor(app, id, { onExit: () => go(''), onSwitch: (cid) => go(href(id, cid)) }, { classId });
      }
      else closeCurrent = await openLibrary(app, { open: async (mid, cid) => go(href(mid, cid === 'last' ? await lastCtx(mid) : cid)) });
    } catch (e) {
      console.error(e);
      toast(e?.message || String(e), 5000);
      if (id) go('');
    }
  });
}
// 每份教材上次是用備課還是哪個班（這台裝置自己記）：從教材庫點卡片時直接回到那裡
const CTX_KEY = 'ts-last-ctx';
function setLastCtx(mid, cid) {
  try { const o = JSON.parse(localStorage.getItem(CTX_KEY) || '{}'); o[mid] = cid || ''; localStorage.setItem(CTX_KEY, JSON.stringify(o)); } catch { /* ignore */ }
}
async function lastCtx(mid) {
  let cid = '';
  try { cid = JSON.parse(localStorage.getItem(CTX_KEY) || '{}')[mid] || ''; } catch { /* ignore */ }
  return cid && (await getClass(cid)) ? cid : null; // 班級被刪掉了就回到備課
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
  // 投影電腦把 App 安裝成應用程式後，從桌面圖示打開直接進投影畫面
  try {
    if (!location.hash && localStorage.getItem('ts-device') === 'projector' && matchMedia('(display-mode: standalone)').matches) history.replaceState(null, '', '#projector');
  } catch { /* ignore */ }
  route();
  // 雲端同步：先載入 Google 登入元件（登入要在點擊當下開視窗，不能等下載）
  preload();
  addEventListener('online', () => { if (token()) sync(); });
}

// PWA：註冊 Service Worker（內嵌預覽等不支援的環境會略過）
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  import('virtual:pwa-register').then(({ registerSW }) => {
    // 不自動重新載入：避免上課書寫到一半畫面被刷新。
    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        // 投影端沒有人在書寫，而且提示訊息被隱藏（學生看得到）：直接更新
        // 但投影中不要重新載入（會失去全螢幕和影片的聲音權限）：等老師停止投影再更新
        if (location.hash === '#projector') {
          const later = () => { if (document.body.dataset.pjLive === '1') setTimeout(later, 60 * 1000); else updateSW(true); };
          later(); return;
        }
        toast('有新版本可用，點這裡更新（筆跡都已儲存）', 0);
        const t = document.getElementById('toast');
        t.onclick = () => { t.classList.add('hide'); updateSW(true); };
      },
      onOfflineReady() { toast('已可離線使用'); },
      // 投影電腦、iPad 常常整天開著：每 30 分鐘檢查一次有沒有新版
      onRegisteredSW(_url, reg) { if (reg) setInterval(() => { if (navigator.onLine) reg.update().catch(() => {}); }, 30 * 60 * 1000); },
    });
  }).catch(() => { /* 不支援 */ });
}
