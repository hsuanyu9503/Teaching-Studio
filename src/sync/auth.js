// Google 登入（Google Identity Services 的 token 模式）。
// 只要求 drive.appdata：只能讀寫這個 App 自己在雲端硬碟的隱藏資料夾，看不到老師的其他檔案。
// 存取權杖一小時後失效；網頁無法在背景自動續期（需要使用者點一下），
// 所以失效後教材庫的雲端按鈕會變成「點一下重新連線」。
import { GOOGLE_CLIENT_ID } from './config.js';

export const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
// openid email：投影用的 Firebase 登入需要知道是哪個 Google 帳號（不是敏感權限）
const SCOPES = `${SCOPE} openid email`;
const TK = 'ts-gtoken';   // { token, exp }
const AK = 'ts-google';   // { email, name }：連接過的帳號（中斷連線才清除）
const GIS = 'https://accounts.google.com/gsi/client';

const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const write = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };

/** 測試用：localStorage 'ts-google-client' 可以覆寫用戶端 ID */
export const clientId = () => { try { return localStorage.getItem('ts-google-client') || GOOGLE_CLIENT_ID; } catch { return GOOGLE_CLIENT_ID; } };
export const configured = () => !!clientId();
export function token() {
  const t = read(TK);
  return t && t.exp > Date.now() + 60_000 ? t.token : null;
}
export const account = () => read(AK);
export const setAccount = (a) => write(AK, a);
export const connected = () => !!read(AK);
export function expire() { write(TK, null); }

let client = null;
let loading = null;
/** @type {{res:()=>void, rej:(e:Error)=>void}|null} */
let pending = null;

/** 預先載入 Google 登入元件。登入必須在使用者點擊的當下呼叫，那時不能再等下載。 */
export function preload() {
  if (!configured()) return Promise.resolve(false);
  if (client) return Promise.resolve(true);
  if (!loading) {
    loading = new Promise((resolve) => {
      const ok = () => { try { init(); resolve(true); } catch (e) { console.warn(e); resolve(false); } };
      if (window.google?.accounts?.oauth2) return ok();
      const s = document.createElement('script');
      s.src = GIS; s.async = true;
      s.onload = ok;
      s.onerror = () => { loading = null; resolve(false); };
      document.head.append(s);
    });
  }
  return loading;
}
function init() {
  client = window.google.accounts.oauth2.initTokenClient({
    client_id: clientId(),
    scope: SCOPES,
    callback: (r) => {
      const p = pending; pending = null;
      if (!p) return;
      if (r.error) return p.rej(new Error(r.error_description || r.error));
      if (!window.google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) {
        return p.rej(new Error('需要勾選「查看、建立及刪除 Google 雲端硬碟中的這個應用程式設定資料」才能同步'));
      }
      write(TK, { token: r.access_token, exp: Date.now() + (+r.expires_in || 3600) * 1000 });
      p.res();
    },
    error_callback: (e) => {
      const p = pending; pending = null;
      p?.rej(new Error(e?.type === 'popup_closed' ? '登入視窗已關閉' : e?.type === 'popup_failed_to_open' ? '無法開啟登入視窗，請允許彈出式視窗' : (e?.message || '登入失敗')));
    },
  });
}

/** 登入或重新取得權杖。一定要在點擊事件裡「同步」呼叫（中間不能 await），否則 Safari 會擋掉登入視窗。 */
/** @param {{select?: boolean}} [opt] select：顯示帳號選擇畫面（換帳號） */
export function signIn(opt = {}) {
  if (!client) { preload(); return Promise.reject(new Error('Google 登入元件還在載入，請稍候再按一次')); }
  return new Promise((res, rej) => {
    pending?.rej(new Error('已取消'));
    pending = { res, rej };
    const a = account();
    client.requestAccessToken(opt.select ? { prompt: 'select_account' } : { prompt: a ? '' : 'consent', login_hint: a?.email || undefined });
  });
}

export function signOut() {
  const t = read(TK)?.token;
  if (t) try { window.google?.accounts?.oauth2?.revoke(t, () => {}); } catch { /* ignore */ }
  write(TK, null); write(AK, null);
}
