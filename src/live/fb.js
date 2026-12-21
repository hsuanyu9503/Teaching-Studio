// Firebase 的登入與 Realtime Database，直接用 REST，不載入 Firebase SDK。
//
// 登入：用 Google 登入取得的存取權杖換 Firebase 帳號（identitytoolkit signInWithIdp）。
// Firebase 會給一個長期有效的 refresh token，之後 ID token 過期（1 小時）可以在背景自動換新，
// 所以投影電腦登入一次後即時通道就能一直連著，不必每小時重新登入。
// 資料庫：/rooms/<uid> 只有同一個帳號能讀寫（見 docs/FIREBASE_SETUP.md 的安全規則）。
import { FIREBASE } from './config.js';
import { token as googleToken } from '../sync/auth.js';

const SK = 'ts-fb'; // { uid, email, idToken, exp, refresh }
const read = () => { try { return JSON.parse(localStorage.getItem(SK) || 'null'); } catch { return null; } };
const write = (v) => { try { v ? localStorage.setItem(SK, JSON.stringify(v)) : localStorage.removeItem(SK); } catch { /* ignore */ } };

/** 測試用：localStorage 'ts-firebase' 可覆寫設定 */
export function cfg() {
  try { const o = JSON.parse(localStorage.getItem('ts-firebase') || 'null'); if (o) return o; } catch { /* ignore */ }
  return FIREBASE;
}
export const configured = () => !!(cfg().apiKey && cfg().databaseURL);
export const user = () => { const s = read(); return s ? { uid: s.uid, email: s.email } : null; };
export const signedIn = () => !!read()?.refresh;
export function signOut() { write(null); }

export class NeedLogin extends Error {}

async function post(url, body, form) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' },
    body: form ? new URLSearchParams(body) : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = j?.error?.message || `HTTP ${r.status}`;
    const e = new Error(msg);
    e.code = msg;
    throw e;
  }
  return j;
}

/** 用目前的 Google 存取權杖登入 Firebase。需要先 auth.signIn()。 */
export async function signInWithGoogle() {
  const t = googleToken();
  if (!t) throw new NeedLogin('需要先登入 Google');
  const j = await post(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${encodeURIComponent(cfg().apiKey)}`, {
    postBody: `access_token=${encodeURIComponent(t)}&providerId=google.com`,
    requestUri: location.origin,
    returnSecureToken: true,
    returnIdpCredential: true,
  }).catch((e) => {
    if (/OPERATION_NOT_ALLOWED/.test(e.code)) throw new Error('Firebase 還沒啟用 Google 登入（見 docs/FIREBASE_SETUP.md）');
    if (/INVALID_IDP_RESPONSE|INVALID_CREDENTIAL/.test(e.code)) throw new Error('Firebase 不接受這個 Google 登入：Firebase 專案要和 Google 用戶端 ID 是同一個 Google Cloud 專案');
    throw new Error('投影連線登入失敗：' + e.message);
  });
  write({ uid: j.localId, email: j.email || '', idToken: j.idToken, exp: Date.now() + (+j.expiresIn || 3600) * 1000, refresh: j.refreshToken });
  return user();
}

let refreshing = null;
/** 有效的 Firebase ID token；過期就用 refresh token 換新 */
export async function idToken(force = false) {
  const s = read();
  if (!s?.refresh) throw new NeedLogin('需要登入');
  if (!force && s.exp > Date.now() + 120_000) return s.idToken;
  if (!refreshing) {
    refreshing = post(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(cfg().apiKey)}`, { grant_type: 'refresh_token', refresh_token: s.refresh }, true)
      .then((j) => { write({ ...s, uid: j.user_id || s.uid, idToken: j.id_token, refresh: j.refresh_token || s.refresh, exp: Date.now() + (+j.expires_in || 3600) * 1000 }); return j.id_token; })
      .catch((e) => { if (/TOKEN_EXPIRED|USER_DISABLED|USER_NOT_FOUND|INVALID_REFRESH_TOKEN|PROJECT_NUMBER_MISMATCH/.test(e.code || '')) { write(null); throw new NeedLogin('需要重新登入'); } throw e; })
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}

const base = () => cfg().databaseURL.replace(/\/+$/, '');
export const roomPath = () => `rooms/${read()?.uid}`;

/**
 * 寫入佇列：同時只送一個請求，等待中的更新合併成一次 multi-path PATCH。
 * 順序有保證，網路慢時也不會塞車（中間狀態會被合併掉）。
 */
export function createWriter() {
  let pending = null; // path -> value（相對於 room）
  let busy = false, timer = 0, stopped = false;
  function add(path, value) {
    if (!pending) pending = {};
    // 新的路徑蓋掉它底下的舊路徑
    for (const k of Object.keys(pending)) if (k.startsWith(path + '/')) delete pending[k];
    // 已經有上層路徑：直接改進上層的物件裡
    const anc = Object.keys(pending).find((k) => path.startsWith(k + '/'));
    if (anc) {
      if (pending[anc] === null || typeof pending[anc] !== 'object') pending[anc] = {};
      const parts = path.slice(anc.length + 1).split('/');
      let o = pending[anc];
      for (let i = 0; i < parts.length - 1; i++) { if (o[parts[i]] == null || typeof o[parts[i]] !== 'object') o[parts[i]] = {}; o = o[parts[i]]; }
      if (value === null) delete o[parts[parts.length - 1]]; else o[parts[parts.length - 1]] = value;
    } else pending[path] = value;
  }
  async function pump() {
    if (busy || !pending || stopped) return;
    busy = true;
    const body = pending; pending = null;
    try {
      let t = await idToken();
      let r = await fetch(`${base()}/${roomPath()}.json?auth=${encodeURIComponent(t)}&print=silent`, { method: 'PATCH', body: JSON.stringify(body) });
      if (r.status === 401) { t = await idToken(true); r = await fetch(`${base()}/${roomPath()}.json?auth=${encodeURIComponent(t)}&print=silent`, { method: 'PATCH', body: JSON.stringify(body) }); }
      if (!r.ok) { const e = new Error(r.status === 401 || r.status === 403 ? 'Firebase 拒絕寫入（安全規則）' : 'HTTP ' + r.status); e.denied = r.status === 401 || r.status === 403; throw e; }
      writer.error = null;
    } catch (e) {
      writer.error = e;
      writer.onError?.(e);
      // 失敗：把這次的內容放回去（較新的更新優先），稍後重試
      const newer = pending; pending = null;
      for (const [k, v] of Object.entries(body)) add(k, v);
      if (newer) for (const [k, v] of Object.entries(newer)) add(k, v);
      if (!(e instanceof NeedLogin)) { clearTimeout(timer); timer = setTimeout(pump, e.denied ? 10000 : 2000); }
    } finally {
      busy = false;
    }
    if (pending) pump();
  }
  const writer = {
    error: null,
    /** @param {Record<string, any>} map 相對於 room 的路徑 → 值（null 刪除） */
    update(map) { for (const [k, v] of Object.entries(map)) add(k, v); pump(); },
    stop() { stopped = true; clearTimeout(timer); },
  };
  return writer;
}

/**
 * 即時讀取 /rooms/<uid>（Server-Sent Events）。onData(tree) 在每次變更後呼叫。
 * 斷線、token 過期會自動重連。sub：只讀 room 底下的某個路徑（例如 iPad 只讀學生筆跡 'stu'）
 */
export function listen(onData, onState, sub = '') {
  let es = null, tree = null, closed = false, retry = 0, timer = 0;
  function setAt(path, data) {
    const parts = path.split('/').filter(Boolean);
    if (!parts.length) { tree = data; return; }
    if (tree == null || typeof tree !== 'object') tree = {};
    let o = tree;
    for (let i = 0; i < parts.length - 1; i++) { if (o[parts[i]] == null || typeof o[parts[i]] !== 'object') o[parts[i]] = {}; o = o[parts[i]]; }
    const last = parts[parts.length - 1];
    if (data === null) delete o[last]; else o[last] = data;
  }
  async function connect() {
    if (closed) return;
    let t;
    try { t = await idToken(); }
    catch (e) { onState?.(e instanceof NeedLogin ? 'login' : 'offline'); if (!(e instanceof NeedLogin)) schedule(); return; }
    es = new EventSource(`${base()}/${roomPath()}${sub ? '/' + sub : ''}.json?auth=${encodeURIComponent(t)}`);
    const handle = (kind) => (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      if (kind === 'put') setAt(msg.path, msg.data);
      else for (const [k, v] of Object.entries(msg.data || {})) setAt(msg.path.replace(/\/$/, '') + '/' + k, v);
      retry = 0;
      onData(tree, msg);
      onState?.('live');
    };
    es.addEventListener('put', handle('put'));
    es.addEventListener('patch', handle('patch'));
    es.addEventListener('auth_revoked', () => { es.close(); idToken(true).then(connect, () => onState?.('login')); });
    es.addEventListener('cancel', () => { es.close(); onState?.('denied'); schedule(); });
    es.onerror = () => {
      if (es.readyState !== EventSource.CLOSED) { onState?.('offline'); return; }
      // 連線被拒：分辨是安全規則不允許（401/403）還是網路問題
      fetch(`${base()}/${roomPath()}.json?auth=${encodeURIComponent(t)}&shallow=true`).then((r) => {
        if (r.status === 401 || r.status === 403) { onState?.('denied'); idToken(true).catch(() => {}); } else onState?.('offline');
      }, () => onState?.('offline')).finally(schedule);
    };
  }
  function schedule() {
    clearTimeout(timer);
    if (closed) return;
    timer = setTimeout(() => { es?.close(); connect(); }, Math.min(30000, 1000 * 2 ** retry++));
  }
  connect();
  return { close() { closed = true; clearTimeout(timer); es?.close(); }, reconnect() { es?.close(); retry = 0; connect(); } };
}

/**
 * 給雷射筆這種「只要最新的」即時資料：不排隊，最多同時送 8 個請求（PUT 整個路徑）。
 * 每次送的內容都包含最近一段時間的點，舊的請求比較晚到也沒關係（投影端用時間去掉重複、忽略舊的）。
 * final()：等送出中的都完成再送，確保「放開」「清除」一定是最後一筆。
 */
export function createFastWriter(path) {
  const inflight = new Set();
  let queued, hasQueued = false, chain = Promise.resolve();
  async function put(value) {
    let t = await idToken();
    const url = (tk) => `${base()}/${roomPath()}/${path}.json?auth=${encodeURIComponent(tk)}&print=silent`;
    let r = await fetch(url(t), { method: 'PUT', body: JSON.stringify(value) });
    if (r.status === 401) { t = await idToken(true); r = await fetch(url(t), { method: 'PUT', body: JSON.stringify(value) }); }
  }
  function go(value) {
    const p = put(value).catch(() => { /* 下一筆會帶著同樣的點再送 */ }).finally(() => {
      inflight.delete(p);
      if (hasQueued && inflight.size < 8) { const v = queued; hasQueued = false; queued = undefined; go(v); }
    });
    inflight.add(p);
  }
  return {
    send(value) { if (inflight.size < 8) go(value); else { queued = value; hasQueued = true; } },
    final(value) {
      hasQueued = false; queued = undefined;
      const wait = Promise.allSettled([...inflight]);
      chain = chain.then(() => wait).then(() => put(value)).catch(() => {});
      return chain;
    },
  };
}

