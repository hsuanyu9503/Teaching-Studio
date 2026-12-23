// 外觀：淺色／深色／系統（這台裝置自己記）。
// 顏色都寫成 CSS 的 light-dark()，只要切換 color-scheme 就會整個換過去；書寫的紙面一律維持白色。
const KEY = 'ts-theme';
const dark = matchMedia('(prefers-color-scheme: dark)');

/** @returns {'light'|'dark'|'auto'} */
export function getTheme() {
  try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'auto'; } catch { return 'auto'; }
}
export function setTheme(v) {
  try { if (v === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, v); } catch { /* ignore */ }
  applyTheme();
}
/** 目前實際是不是暗色 */
export const isDark = () => (getTheme() === 'auto' ? dark.matches : getTheme() === 'dark');
export function applyTheme() {
  const t = getTheme();
  const root = document.documentElement;
  if (t === 'auto') delete root.dataset.theme; else root.dataset.theme = t;
  // 狀態列／網址列的顏色跟著換
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', isDark() ? '#1f1b1a' : '#f2ece2');
}
dark.addEventListener?.('change', applyTheme);

/** 設定畫面用的三段按鈕 */
export const THEME_OPTS = [['light', '淺色'], ['dark', '深色'], ['auto', '系統']];
