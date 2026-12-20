// 自製對話框與提示。不用 window.confirm/prompt：PWA 與內嵌畫面中常被擋掉，樣式也無法控制。
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** 自訂內容的對話框：onReady(wrap, close) 綁定事件，close(v) 關閉並回傳 v */
export function openDialog(html, onReady) { return open(html, onReady); }
function open(html, onReady) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'dlg-wrap';
    wrap.innerHTML = `<div class="dlg" role="dialog" aria-modal="true">${html}</div>`;
    document.body.append(wrap);
    const close = (v) => { wrap.remove(); removeEventListener('keydown', key, true); resolve(v); };
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(null); } };
    addEventListener('keydown', key, true);
    wrap.addEventListener('pointerdown', (e) => { if (e.target === wrap) close(null); });
    onReady(wrap, close);
  });
}

/** @returns {Promise<boolean>} */
export async function confirmDialog({ title, body = '', ok = '確定', cancel = '取消', danger = false }) {
  const v = await open(`<h2>${esc(title)}</h2>${body ? `<p>${esc(body)}</p>` : ''}
    <div class="dlg-act"><button class="btn" data-v="0">${esc(cancel)}</button><button class="btn ${danger ? 'btn-danger' : 'btn-main'}" data-v="1">${esc(ok)}</button></div>`,
  (w, close) => {
    w.querySelectorAll('[data-v]').forEach((b) => (b.onclick = () => close(b.dataset.v === '1')));
    w.querySelector('[data-v="1"]').focus();
  });
  return !!v;
}

/** @returns {Promise<string|null>} */
export function promptDialog({ title, body = '', value = '', ok = '確定', placeholder = '', allowEmpty = false }) {
  return open(`<h2>${esc(title)}</h2>${body ? `<p>${esc(body)}</p>` : ''}<form><input class="dlg-in" type="text" value="${esc(value)}" placeholder="${esc(placeholder)}" enterkeyhint="done">
    <div class="dlg-act"><button type="button" class="btn" data-x>取消</button><button class="btn btn-main">${esc(ok)}</button></div></form>`,
  (w, close) => {
    const inp = w.querySelector('input');
    w.querySelector('[data-x]').onclick = () => close(null);
    w.querySelector('form').onsubmit = (e) => { e.preventDefault(); const s = inp.value.trim(); close(s || (allowEmpty ? '' : null)); };
    inp.focus(); inp.select();
  });
}

/** 多行文字（例如貼上學生名單） @returns {Promise<string|null>} */
export function textareaDialog({ title, body = '', value = '', ok = '儲存', placeholder = '' }) {
  return open(`<h2>${esc(title)}</h2>${body ? `<p>${esc(body)}</p>` : ''}<form><textarea class="dlg-ta" rows="10" placeholder="${esc(placeholder)}">${esc(value)}</textarea>
    <div class="dlg-act"><button type="button" class="btn" data-x>取消</button><button class="btn btn-main">${esc(ok)}</button></div></form>`,
  (w, close) => {
    w.querySelector('[data-x]').onclick = () => close(null);
    w.querySelector('form').onsubmit = (e) => { e.preventDefault(); close(w.querySelector('textarea').value); };
    w.querySelector('textarea').focus();
  });
}

/** 動作清單（例如教材卡片的選單） @returns {Promise<string|null>} */
export function menuDialog({ title, items }) {
  return open(`<h2>${esc(title)}</h2><div class="dlg-menu">${items.map((it) => `<button class="btn ${it.danger ? 'btn-danger' : ''}" data-v="${esc(it.v)}">${esc(it.label)}</button>`).join('')}
    <button class="btn" data-v="">取消</button></div>`,
  (w, close) => { w.querySelectorAll('[data-v]').forEach((b) => (b.onclick = () => close(b.dataset.v || null))); });
}

let toastT = 0;
export function toast(msg, ms = 2600) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); t.onclick = () => t.classList.add('hide'); }
  t.textContent = msg;
  t.classList.remove('hide');
  clearTimeout(toastT);
  if (ms) toastT = setTimeout(() => t.classList.add('hide'), ms);
}
export function hideToast() { document.getElementById('toast')?.classList.add('hide'); }

/**
 * 產生好的檔案交給使用者。iPad 上要在「使用者的點擊」裡呼叫分享，
 * 所以先顯示一個對話框，等老師按下按鈕才打開分享選單（可存到「檔案」、AirDrop、雲端硬碟等）。
 * 不支援分享檔案的瀏覽器改用下載。
 * @returns {Promise<boolean>} 是否已交出檔案
 */
export function saveFileDialog({ title, body = '', blob, filename }) {
  const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
  const canShare = !!navigator.canShare?.({ files: [file] });
  const mb = blob.size / 1048576;
  const size = mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(blob.size / 1024))} KB`;
  return open(`<h2>${esc(title)}</h2><p>${esc(filename)}（${size}）${body ? `<br>${esc(body)}` : ''}</p>
    <div class="dlg-act"><button class="btn" data-x>取消</button>
    <button class="btn btn-main" data-go>${canShare ? '分享／儲存…' : '下載'}</button></div>`,
  (w, close) => {
    w.querySelector('[data-x]').onclick = () => close(false);
    w.querySelector('[data-go]').onclick = async () => {
      if (canShare) {
        try { await navigator.share({ files: [file], title: filename }); close(true); }
        catch (e) { if (e?.name !== 'AbortError') { console.warn(e); download(); close(true); } }
        return;
      }
      download(); close(true);
    };
    function download() {
      const u = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), { href: u, download: filename });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 60000);
    }
  });
}
