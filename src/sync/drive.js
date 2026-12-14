// Google Drive API v3（只用 appDataFolder）。直接用 fetch，不載入 Google 的大型 JS 函式庫。
import { token, expire } from './auth.js';

const API = 'https://www.googleapis.com/drive/v3';
const UP = 'https://www.googleapis.com/upload/drive/v3';
const SMALL = 4 * 1024 * 1024; // 這以下用 multipart 一次上傳，以上用可續傳上傳

export class AuthError extends Error {}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function req(url, init = {}, { allow404 = false } = {}) {
  for (let i = 0; ; i++) {
    const t = token();
    if (!t) throw new AuthError('需要重新連線 Google 雲端硬碟');
    let r;
    try {
      r = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: 'Bearer ' + t } });
    } catch (e) {
      if (i < 3) { await sleep(800 * 2 ** i); continue; }
      throw new Error('網路連線失敗');
    }
    if (r.status === 401) { expire(); throw new AuthError('需要重新連線 Google 雲端硬碟'); }
    if (allow404 && r.status === 404) return r;
    if (!r.ok) {
      const txt = await r.text().catch(() => '');
      const retry = r.status === 429 || r.status >= 500 || (r.status === 403 && /rate ?limit/i.test(txt));
      if (retry && i < 4) { await sleep(1000 * 2 ** i + Math.random() * 500); continue; }
      if (r.status === 403 && /storageQuota/i.test(txt)) throw new Error('Google 雲端硬碟空間已滿');
      let msg = txt;
      try { msg = JSON.parse(txt).error.message; } catch { /* keep text */ }
      throw new Error(`雲端硬碟錯誤 ${r.status}：${msg}`.slice(0, 200));
    }
    return r;
  }
}

/** @returns {Promise<{id:string,name:string,version:string,description?:string,size?:string}[]>} */
export async function list() {
  const out = [];
  let pt = '';
  do {
    const u = `${API}/files?spaces=appDataFolder&pageSize=1000&fields=nextPageToken,files(id,name,version,description,size)${pt ? '&pageToken=' + encodeURIComponent(pt) : ''}`;
    const j = await (await req(u)).json();
    out.push(...(j.files || []));
    pt = j.nextPageToken || '';
  } while (pt);
  return out;
}

export async function about() {
  const j = await (await req(`${API}/about?fields=user(emailAddress,displayName)`)).json();
  return { email: j.user?.emailAddress || '', name: j.user?.displayName || '' };
}

export async function download(id) {
  return (await req(`${API}/files/${encodeURIComponent(id)}?alt=media`)).blob();
}

export async function remove(id) {
  await req(`${API}/files/${encodeURIComponent(id)}`, { method: 'DELETE' }, { allow404: true });
}

/**
 * 新增（沒有 id）或更新檔案內容
 * @returns {Promise<{id:string, version:string}>}
 */
export async function upload({ id, name, blob, mimeType, description }) {
  const meta = id ? {} : { name, parents: ['appDataFolder'], mimeType };
  if (description != null) meta.description = description;
  const base = id ? `${UP}/files/${encodeURIComponent(id)}` : `${UP}/files`;
  const method = id ? 'PATCH' : 'POST';
  if (blob.size <= SMALL) {
    const b = 'ts' + Math.random().toString(36).slice(2);
    const body = new Blob([
      `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${mimeType}\r\n\r\n`,
      blob, `\r\n--${b}--`,
    ]);
    const r = await req(`${base}?uploadType=multipart&fields=id,version`, { method, headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body });
    return r.json();
  }
  const r = await req(`${base}?uploadType=resumable&fields=id,version`, {
    method,
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mimeType, 'X-Upload-Content-Length': String(blob.size) },
    body: JSON.stringify(meta),
  });
  const loc = r.headers.get('Location');
  if (!loc) throw new Error('雲端硬碟沒有回傳上傳位址');
  const r2 = await req(loc, { method: 'PUT', headers: { 'Content-Type': mimeType }, body: blob });
  return r2.json();
}
