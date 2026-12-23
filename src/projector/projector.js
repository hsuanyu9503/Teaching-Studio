// 投影端（#projector）：在教室電腦打開，全螢幕顯示老師 iPad 目前的頁面與筆跡，沒有任何工具列。
// 例外：老師在 iPad 拉出「學生書寫區」時，學生可以在這個範圍裡用觸控螢幕書寫（只有幾種顏色的筆和只擦學生筆跡的橡皮擦）。
// 頁面與筆畫從 Firebase 即時收到；PDF 從老師的 Google 雲端硬碟讀（第一次下載後存在這台電腦）。
import * as fb from '../live/fb.js';
import * as auth from '../sync/auth.js';
import { fetchFile } from '../sync/sync.js';
import { paintLayer, paintLive, SIZES, ptSeg, segSeg } from '../ink/stroke.js';
import { uid, nextZ } from '../lib/ids.js';
import { paintRuling } from '../editor/pagepaint.js';
import { fmt } from '../tools/tools.js';
import { embedUrl } from '../editor/notes.js';
import { laserTrail, laserAlive, paintLaser } from '../ink/laser.js';
import { renderPdf, cancelRender, freeCanvas, closeAll, MAX_AREA } from '../pdf/pdf.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export async function openProjector(root) {
  root.className = 'projector';
  try { localStorage.setItem('ts-device', 'projector'); } catch { /* ignore */ } // 安裝成應用程式後，從桌面圖示打開直接進投影畫面
  root.innerHTML = `
    <canvas id="pj-base"></canvas><canvas id="pj-ink"></canvas><canvas id="pj-laser"></canvas>
    <div id="pj-msg" hidden></div>
    <div id="pj-note" hidden></div>
    <div id="pj-timer" hidden></div>
    <div id="pj-show" hidden></div>
    <div id="pj-win" hidden><div class="pj-wincard"><b></b><p></p><button class="btn btn-main">開啟網頁</button></div></div>
    <div id="pj-web" hidden><div class="pj-webbar"><span></span><a target="_blank" rel="noopener">網頁沒出現？點這裡在新分頁開啟</a></div><iframe allow="autoplay; fullscreen; encrypted-media; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin"></iframe></div>
    <div id="pj-stu" hidden role="toolbar" aria-label="學生書寫工具"></div>
    <div id="pj-corner"><span id="pj-dot" title=""></span><button id="pj-full" aria-label="全螢幕">全螢幕</button></div>`;
  document.title = 'Teaching Studio 投影';
  document.body.classList.add('pj-on'); // 投影時不顯示 App 的提示訊息（學生看得到）
  const $ = (id) => root.querySelector('#' + id);
  const baseC = $('pj-base'), inkC = $('pj-ink'), laserC = $('pj-laser');
  const bctx = baseC.getContext('2d'), ictx = inkC.getContext('2d'), lctx = laserC.getContext('2d');
  let W = 0, H = 0, dpr = 1, closed = false;
  let tree = null, conn = null, state = 'idle';
  let bmp = null, job = null, renderT = 0; // PDF 點陣圖 {pageId, rect, canvas}
  let baseDirty = true, inkDirty = true;
  let curFile = null;
  let missing = null; // {fileId, status:'loading'|'auth'|'notfound'|'error', msg}
  let retryT = 0;

  // ---------- 訊息與狀態 ----------
  function msg(html, btn, btn2) {
    const el = $('pj-msg');
    if (!html) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    const b = (x, id) => `<button class="btn ${x.minor ? 'pj-minor' : 'btn-main'}" id="${id}">${esc(x.label)}</button>`;
    el.innerHTML = `<div>${html}</div>${btn ? (btn2 ? `<div class="pj-btns">${b(btn, 'pj-btn')}${b(btn2, 'pj-btn2')}</div>` : b(btn, 'pj-btn')) : ''}`;
    if (btn) $('pj-btn').onclick = btn.onClick;
    if (btn2) $('pj-btn2').onclick = btn2.onClick;
  }
  const LOGOUT = { label: '登出', onClick: () => logout(), minor: true };
  // 不擋住畫面的小提示（PDF 還在下載等）：筆跡照樣看得到
  function note(html, btn) {
    const el = $('pj-note');
    if (!html) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.innerHTML = `<span>${html}</span>${btn ? `<button class="btn" id="pj-nbtn">${esc(btn.label)}</button>` : ''}`;
    if (btn) $('pj-nbtn').onclick = btn.onClick;
  }
  function dot(s) {
    state = s;
    const d = $('pj-dot');
    d.dataset.s = s;
    d.title = { live: '已連線', offline: '連線中斷，重新連線中…', login: '需要登入', denied: '沒有權限' }[s] || '';
    showMessage();
  }
  function showMessage() {
    if (!fb.configured()) return msg('還沒設定投影用的 Firebase。<br><small>請看 docs/FIREBASE_SETUP.md</small>');
    if (!fb.signedIn() || state === 'login') {
      return msg('<h1>Teaching Studio 投影</h1><p>請用和老師 iPad 相同的 Google 帳號登入。<br>登入一次後，這台電腦之後打開就會自動連線。</p>', { label: '用 Google 帳號登入', onClick: login });
    }
    const u = fb.user();
    note(null);
    if (state === 'denied') return msg(`<h1>Firebase 拒絕讀取</h1><p>請確認 Firebase 資料庫的「規則」已經貼上並按了「發布」<br>（docs/FIREBASE_SETUP.md 第 5 步）。改好後這裡會自動重試。</p><small>${esc(u?.email || '')}</small>`, { label: '換一個 Google 帳號登入', onClick: switchAccount }, LOGOUT);
    if (!tree?.on || !tree.page) {
      return msg(`<h1>等待老師開始投影</h1><p>在 iPad 的書寫畫面按「投影」按鈕。開始投影後，按右上角的「全螢幕」。</p><p class="pj-acct">這台電腦登入的帳號：<b>${esc(u?.email || '（未知）')}</b><br><small>iPad 要用同一個帳號（iPad 投影選單裡看得到）</small></p>${standalone() ? '' : '<p class="pj-tip">建議：把這個網頁安裝成應用程式（Chrome 網址列右側的「安裝」圖示）。<br>安裝後影片會自動有聲音播放，之後從桌面圖示打開就是投影畫面。</p>'}${state === 'offline' ? '<p class="pj-warn">連線中斷，重新連線中…</p>' : ''}`, { label: '換一個 Google 帳號登入', onClick: switchAccount, minor: true }, LOGOUT);
    }
    if (missing && tree.page.type === 'pdf' && missing.fileId === tree.page.fileId) {
      msg(null);
      if (missing.status === 'auth') return note('要重新連線 Google 雲端硬碟才能顯示 PDF', { label: '重新連線', onClick: relogin });
      if (missing.status === 'loading') return note('正在從雲端硬碟下載 PDF…');
      if (missing.status === 'notfound') return note('PDF 還沒上傳到雲端硬碟：請在 iPad 教材庫按雲端按鈕同步一次（這裡會自動重試）');
      return note(`無法讀取 PDF：${esc(missing.msg || '')}`, { label: '重試', onClick: () => { missing = null; baseDirty = true; showMessage(); } });
    }
    msg(null);
  }

  // ---------- 登入與連線 ----------
  function login() {
    // 必須在點擊當下呼叫
    const needGoogle = !auth.token();
    (needGoogle ? auth.signIn() : Promise.resolve())
      .then(() => fb.signInWithGoogle())
      .then(() => { state = 'idle'; listen(); requestWake(); })
      .catch((e) => msg(`<p>${esc(e?.message || String(e))}</p>`, { label: '再試一次', onClick: login }));
  }
  function switchAccount() {
    // 換帳號：清掉這台電腦的登入，再用 Google 帳號選擇畫面登入（必須在點擊當下）
    auth.signIn({ select: true })
      .then(() => { conn?.close(); conn = null; tree = null; fb.signOut(); inkDirty = baseDirty = true; return fb.signInWithGoogle(); })
      .then(() => { state = 'idle'; listen(); }, (e) => { if (!/取消|關閉/.test(e?.message || '')) msg(`<p>${esc(e?.message || String(e))}</p>`, { label: '再試一次', onClick: login }); else showMessage(); });
  }
  /** 登出這台電腦（共用的教室電腦用完可以登出）：停止接收投影、清掉 Google 與 Firebase 的登入 */
  function logout() {
    conn?.close(); conn = null; tree = null; winClose();
    auth.signOut(); fb.signOut();
    state = 'login'; inkDirty = baseDirty = true;
    showMessage();
  }
  function relogin() {
    auth.signIn().then(() => { missing = null; baseDirty = true; showMessage(); }, (e) => { missing = { ...missing, status: 'auth', msg: e?.message }; showMessage(); });
  }
  function listen() {
    conn?.close();
    conn = fb.listen((t) => { tree = t; inkDirty = true; baseDirty = true; laserSync(); showMessage(); showTool(); showLink(); fullState(); stuSync(); }, dot);
    showMessage();
  }

  // ---------- 老師打開的連結：整個畫面內嵌顯示（YouTube 等轉成內嵌播放） ----------
  let linkId = null, cmdN = null, qN = 0;
  let pjW = null; // 投影端寫回資料庫（學生筆跡、影片狀態）
  const pjWrite = (map) => (pjW ||= fb.createWriter()).update(map);
  function showLink() {
    const l = (tree?.on && tree.link) || null;
    const we = $('pj-web'), fr = we.querySelector('iframe');
    if (!l || !/^https?:/i.test(l.u || '')) {
      if (linkId) { linkId = null; we.hidden = true; fr.src = 'about:blank'; ytReset(); winClose(); } // 換成空白才會停止影片聲音
      return;
    }
    if (l.id === linkId) {
      // iPad 按了暫停／播放（舊版只有 cmd）
      const c = l.cmd;
      if (c && c.id === linkId && c.n !== cmdN) { cmdN = c.n; ytDo(fr, c); }
      // iPad 的影片遙控：link/q/<n> 依序執行
      const q = l.q || {};
      for (const n of Object.keys(q).map(Number).filter((n) => n > qN).sort((a, b) => a - b)) { qN = n; ytDo(fr, q[n]); }
      return;
    }
    linkId = l.id; cmdN = l.cmd?.n ?? null;
    winClose();
    if (l.w) { we.hidden = true; fr.src = 'about:blank'; ytReset(); winOpen(l); return; } // 不允許內嵌的網站：開新視窗
    qN = Math.max(0, ...Object.keys(l.q || {}).map(Number)); // 開啟前就有的指令不重做
    we.querySelector('span').textContent = l.l || l.u;
    we.querySelector('a').href = l.u;
    ytReset();
    fr.src = embedUrl(l.u);
    we.hidden = false;
    if (/youtube-nocookie\.com\/embed\//.test(fr.src)) ytWatch(fr);
  }
  // ---------- 不允許內嵌的網站：在新視窗開（iPad 按「關閉」時一起關掉） ----------
  // 瀏覽器預設會擋「不是點擊產生的」新視窗：第一次要在網址列允許這個網站的彈出式視窗。
  // 被擋住時畫面中間顯示說明和「開啟網頁」按鈕（在這台電腦點一下也能開）。
  let win = null, winLink = null;
  function winOpen(l) {
    winLink = l;
    const box = $('pj-win');
    let w = null;
    try {
      // 不切斷 opener（w.opener = null 之後就沒辦法從這裡關掉視窗）；網址是老師自己加的
      w = window.open(l.u, 'ts-link');
    } catch { w = null; }
    win = w;
    box.querySelector('b').textContent = l.l || l.u;
    box.querySelector('p').innerHTML = w
      ? '已在新視窗開啟。老師在 iPad 按「關閉，回到白板」時，這個視窗會自動關閉。'
      : '瀏覽器擋住了新視窗。請按網址列右側的圖示，選「一律允許彈出式視窗」，下次就會自動開啟。<br>現在可以先按下面的按鈕開啟。';
    box.hidden = false;
  }
  function winClose() {
    if (win) { try { win.close(); } catch { /* ignore */ } }
    win = null; winLink = null; $('pj-win').hidden = true;
  }
  $('pj-win').querySelector('button').onclick = () => {
    if (!winLink) return;
    const w = window.open(winLink.u, 'ts-link');
    if (w) { win = w; $('pj-win').querySelector('p').textContent = '已在新視窗開啟。老師在 iPad 按「關閉，回到白板」時，這個視窗會自動關閉。'; }
  };

  // YouTube 自動播放：Chrome 要這個頁面被點過一次，才允許「有聲音」的自動播放。
  // 開影片後幾秒還沒開始播：改成靜音播放（一定可以），不顯示提示；要聲音就在影片上點喇叭。
  let ytState = -1, ytT = 0, ytPing = 0;
  function ytReset() { clearTimeout(ytT); clearInterval(ytPing); clearTimeout(ytStT); ytState = -1; yt = {}; ytSent = null; }
  const ytSend = (fr, func, args = []) => fr.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
  function ytWatch(fr) {
    // 請播放器回報狀態（載入前送的會被忽略，所以重複送幾次）
    let n = 0;
    ytPing = setInterval(() => { fr.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 'pj' }), '*'); if (++n > 60 || yt.d != null) clearInterval(ytPing); }, 250);
    ytT = setTimeout(() => {
      if (ytState === 1 || ytState === 3) return; // 播放中／緩衝中
      ytSend(fr, 'mute'); ytSend(fr, 'playVideo');
    }, 3500);
  }
  /** 執行 iPad 送來的影片指令 {a, v} */
  function ytDo(fr, c) {
    if (!c) return;
    const v = +c.v || 0;
    if (c.a === 'play') ytSend(fr, 'playVideo');
    else if (c.a === 'pause') ytSend(fr, 'pauseVideo');
    else if (c.a === 'seek') { ytSend(fr, 'seekTo', [Math.max(0, v), true]); yt.t = Math.max(0, v); }
    else if (c.a === 'restart') { ytSend(fr, 'seekTo', [0, true]); ytSend(fr, 'playVideo'); yt.t = 0; }
    else if (c.a === 'mute') { ytSend(fr, 'mute'); yt.m = true; }
    else if (c.a === 'unmute') { ytSend(fr, 'unMute'); yt.m = false; }
    else if (c.a === 'vol') { ytSend(fr, 'setVolume', [Math.max(0, Math.min(100, Math.round(v)))]); if (v > 0) ytSend(fr, 'unMute'); }
    clearTimeout(ytStT); ytStT = setTimeout(() => ytReport(true), 500); // 讓 iPad 盡快看到結果
  }
  // 播放器回報的狀態 → 寫到 link/st 給 iPad 顯示進度（狀態改變或時間跳動才寫，播放中最多每 10 秒一次）
  let yt = {}, ytSent = null, ytStT = 0;
  function ytReport(force) {
    if (!linkId || yt.d == null) return;
    const st = { id: linkId, q: qN, t: +(yt.t || 0).toFixed(1), d: +(+yt.d).toFixed(1), p: ytState === 1 || ytState === 3 ? 1 : 0, m: yt.m ? 1 : 0, v: Math.round(yt.v ?? 100) };
    const o = ytSent;
    const now = performance.now();
    if (!force && o && o.q === st.q && o.p === st.p && o.m === st.m && o.v === st.v && o.d === st.d) {
      const expect = o.t + (o.p ? (now - o.at) / 1000 : 0);
      if (Math.abs(expect - st.t) < 1.5 && now - o.at < 10000) return;
    }
    ytSent = { ...st, at: now };
    pjWrite({ 'link/st': st });
  }
  function onYtMsg(e) {
    if (!/^https:\/\/www\.youtube(-nocookie)?\.com$/.test(e.origin)) return;
    let d; try { d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch { return; }
    const st = d?.event === 'onStateChange' ? d.info : d?.info?.playerState;
    if (typeof st === 'number') ytState = st;
    const i = d?.info;
    if (i && typeof i === 'object') {
      if (typeof i.currentTime === 'number') yt.t = i.currentTime;
      if (typeof i.duration === 'number' && i.duration > 0) yt.d = i.duration;
      if (typeof i.muted === 'boolean') yt.m = i.muted;
      if (typeof i.volume === 'number') yt.v = i.volume;
    }
    ytReport(false);
  }
  addEventListener('message', onYtMsg);
  // 全螢幕只用右上角的按鈕手動切換（瀏覽器規定要在這台電腦上點，iPad 沒辦法遠端切換）。
  const standalone = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches;
  const isLive = () => !!(tree?.on && tree.page);
  function fullState() {
    document.body.dataset.pjLive = isLive() ? '1' : ''; // 投影中不要自動更新重新載入（會失去全螢幕）
  }

  // ---------- 課堂工具：計時器、抽籤、分組 ----------
  let timerBase = null, timerKey = '', timerT = 0, showId = null, spinT = 0;
  function showTool() {
    const t = (tree?.on && tree.tool) || {};
    // 計時器：收到時記下本機時間，之後在本機往下數（不受兩台裝置時鐘不同影響）
    const tm = t.timer || null;
    const key = tm ? JSON.stringify(tm) : '';
    if (key !== timerKey) { timerKey = key; timerBase = tm ? { ...tm, at: performance.now() } : null; }
    const te = $('pj-timer');
    te.hidden = !timerBase;
    clearInterval(timerT);
    if (timerBase) { drawTimer(); if (timerBase.run) timerT = setInterval(drawTimer, 200); }
    // 抽籤／分組結果
    const sh = t.show || null;
    const se = $('pj-show');
    if (!sh) { se.hidden = true; showId = null; clearTimeout(spinT); return; }
    if (sh.id === showId) return;
    showId = sh.id; clearTimeout(spinT); se.hidden = false;
    if (sh.k === 'pick') {
      se.className = 'pj-pick';
      se.innerHTML = '<div class="pj-card"><div class="pj-who"></div></div>';
      const who = se.querySelector('.pj-who');
      const pool = Array.isArray(sh.pool) && sh.pool.length ? sh.pool : [sh.who];
      // 名字快速跳動、慢慢停下來，最後停在抽到的人
      let i = 0, delay = 50, t0 = performance.now();
      const step = () => {
        if (showId !== sh.id) return;
        if (performance.now() - t0 > 1700) { who.textContent = sh.who; who.parentElement.classList.add('pop'); return; }
        who.textContent = pool[i++ % pool.length]; delay *= 1.12; spinT = setTimeout(step, delay);
      };
      step();
    } else if (sh.k === 'groups') {
      se.className = 'pj-groups';
      const gs = Array.isArray(sh.groups) ? sh.groups : [];
      se.innerHTML = `<div class="pj-grid" style="--cols:${Math.min(gs.length, gs.length > 6 ? 4 : 3)}">${gs.map((g, i) => `<div class="pj-g"><b>第 ${i + 1} 組</b><span>${(g || []).map(esc).join('<br>')}</span></div>`).join('')}</div>`;
    }
  }
  function drawTimer() {
    const b = timerBase; if (!b) return;
    const d = b.run ? performance.now() - b.at : 0;
    const ms = Math.max(0, b.ms - d);
    const te = $('pj-timer');
    const done = b.done || (b.run && ms <= 0);
    te.textContent = done ? '時間到' : fmt(ms);
    te.classList.toggle('done', done);
    te.classList.toggle('soon', !done && ms <= 10000);
    te.classList.toggle('paused', !b.run && !done);
  }

  // ---------- 版面 ----------
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    W = innerWidth; H = innerHeight;
    for (const c of [baseC, inkC, laserC]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.width = W + 'px'; c.style.height = H + 'px'; }
    baseDirty = inkDirty = true;
    if (tree) placeStu();
  }
  function fitOf(pg) {
    const r = tree.view && tree.view.length === 4 ? tree.view : [0, 0, pg.w, pg.h];
    const rw = Math.max(1, r[2] - r[0]), rh = Math.max(1, r[3] - r[1]);
    const k = Math.min(W / rw, H / rh);
    return { k, x: (W - rw * k) / 2 - r[0] * k, y: (H - rh * k) / 2 - r[1] * k };
  }
  const setT = (c, v) => c.setTransform(dpr * v.k, 0, 0, dpr * v.k, dpr * v.x, dpr * v.y);

  // ---------- PDF ----------
  function wantBitmap(pg, v) {
    const vis = [Math.max(0, -v.x / v.k), Math.max(0, -v.y / v.k), Math.min(pg.w, (W - v.x) / v.k), Math.min(pg.h, (H - v.y) / v.k)];
    let dpw = v.k * dpr;
    const area = (vis[2] - vis[0]) * (vis[3] - vis[1]) * dpw * dpw;
    if (area > MAX_AREA) dpw *= Math.sqrt(MAX_AREA / area) * .98;
    return { vis, dpw, key: `${pg.id}|${vis.map((x) => x.toFixed(1)).join(',')}|${dpw.toFixed(3)}` };
  }
  function requestBitmap(pg, v) {
    if (pg.type !== 'pdf') return;
    if (missing && missing.fileId === pg.fileId) return;
    const want = wantBitmap(pg, v);
    if (bmp?.key === want.key || job?.key === want.key) return;
    clearTimeout(renderT);
    // 同一頁的範圍改變（老師在縮放）：先用舊的放大縮小頂著，停一下再重畫
    renderT = setTimeout(async () => {
      if (pg.fileId !== curFile) { curFile = pg.fileId; await closeAll(); }
      cancelRender(job);
      const j = renderPdf(pg, want.dpw, want.vis); j.key = want.key; job = j;
      j.promise.then((c) => {
        if (closed || job !== j) { freeCanvas(c); return; }
        if (bmp) freeCanvas(bmp.canvas);
        bmp = { pageId: pg.id, rect: j.rect, canvas: c, key: j.key }; job = null; baseDirty = true; inkDirty = true; // 遮罩取紙面顏色要用新的點陣圖
      }).catch((e) => {
        if (job !== j) return;
        job = null;
        if (/找不到 PDF 原檔/.test(e?.message || '')) loadFile(pg.fileId);
        else if (!j.cancelled) { missing = { fileId: pg.fileId, status: 'error', msg: e?.message }; showMessage(); }
      });
    }, bmp?.pageId === pg.id ? 150 : 0);
  }
  async function loadFile(fileId) {
    clearTimeout(retryT);
    missing = { fileId, status: auth.token() ? 'loading' : 'auth' };
    showMessage();
    if (!auth.token()) return;
    try {
      const ok = await fetchFile(fileId);
      if (ok) { missing = null; baseDirty = true; }
      else { missing = { fileId, status: 'notfound' }; retryT = setTimeout(() => loadFile(fileId), 8000); }
    } catch (e) {
      missing = { fileId, status: auth.token() ? 'error' : 'auth', msg: e?.message };
    }
    showMessage();
  }

  // ---------- 繪製 ----------
  const arr = (o) => (o ? Object.values(o).sort((a, b) => a.z - b.z) : []);
  function drawBase() {
    const c = bctx; c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#000'; c.fillRect(0, 0, baseC.width, baseC.height);
    const pg = tree?.on && tree.page;
    if (!pg) { if (bmp) { freeCanvas(bmp.canvas); bmp = null; } return; }
    const v = fitOf(pg);
    setT(c, v);
    c.fillStyle = '#fff'; c.fillRect(0, 0, pg.w, pg.h);
    c.save(); c.beginPath(); c.rect(0, 0, pg.w, pg.h); c.clip();
    paintRuling(c, pg);
    if (pg.type === 'pdf' && bmp?.pageId === pg.id) { const r = bmp.rect; c.drawImage(bmp.canvas, r[0], r[1], r[2] - r[0], r[3] - r[1]); }
    c.restore();
    requestBitmap(pg, v);
  }
  function drawInk() {
    const c = ictx; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, inkC.width, inkC.height);
    const pg = tree?.on && tree.page;
    if (!pg) return;
    setT(c, fitOf(pg));
    c.save(); c.beginPath(); c.rect(0, 0, pg.w, pg.h); c.clip();
    paintLayer(c, arr(pg.b));
    paintLayer(c, erased.size ? arr(pg.s).filter((s) => !erased.has(s.id)) : arr(pg.s));
    // 學生剛寫完、iPad 還沒收進去的筆畫
    const mine = [...local.values()].filter((s) => s.pid === pg.id && !pg.s?.[s.id]);
    if (mine.length) paintLayer(c, mine);
    const l = tree.live;
    if (l?.p?.length) { const pts = []; for (let i = 0; i + 2 < l.p.length; i += 3) pts.push([l.p[i], l.p[i + 1], l.p[i + 2]]); paintLive(c, l, pts); }
    for (const a of stuAct.values()) if (a.st && a.pts.length) paintLive(c, a.st, a.pts);
    drawMasks(c, pg);
    drawArea(c, pg);
    c.restore();
  }
  // ---------- 雷射筆 ----------
  // iPad 每 25ms 左右送一批最近 0.4 秒的點（t 是 iPad 的時間），網路上又會慢一點、快一點地到。
  // 收到一批就畫出來會一跳一跳的，所以這裡稍微延後播放：每個點照 iPad 上畫的節奏排到
  // 「t + 時鐘差 + 緩衝」播放。緩衝盡量短（大多數批次來得及就好，上限 0.3 秒），
  // 點還沒到時筆尖照目前的速度往前推一點（最多 80ms），不會停住。
  // 畫在自己的畫布上，每一幀只重畫雷射筆，不重畫整頁筆跡（舊電腦也不會掉幀）。
  let laser = null, laserId = null, laserLast = -Infinity, laserN = -Infinity, laserShown = false;
  let lzOff = null, lzLate = [], lzLastAt = 0, lzDelay = 80;
  function laserSync() {
    const l = (tree?.on && tree.laser) || null, now = performance.now();
    if (!l) { if (laser?.down) { laser.down = false; laser.upAt = Math.max(now, laser.pts.at(-1)?.[2] ?? now); } laserId = null; return; }
    if (l.id !== laserId) { laserId = l.id; laserLast = -Infinity; laserN = -Infinity; laser = laserTrail(l.c, l.m === 'dot' ? 'dot' : 'trail'); laser.ex = 80; lzLastAt = 0; }
    const n = l.n || 0;
    if (n <= laserN) return; // 已經處理過，或是比較晚到的舊資料
    laserN = n;
    // 時鐘差（這台電腦 − iPad）：取最小值，等於「最快到達」那一批的延遲。跨筆畫保留（每一筆重新估計，
    // 前幾批還在變動時會一頓一頓的）；差了 5 秒以上代表 iPad 重新整理過，重新估計
    const off = now - n;
    lzOff = lzOff == null || off - lzOff > 5000 ? off : Math.min(lzOff, off);
    lzLastAt = now;
    // 緩衝：這一批比「最快的那一批」晚到多少。取最近 24 批的第 90 百分位 + 一次送出的間隔，
    // 大多數的點都來得及照節奏播放；偶爾特別慢的那一批不拉長整體延遲（筆尖往前推一點補過去）
    lzLate.push(off - lzOff); if (lzLate.length > 24) lzLate.shift();
    const sorted = [...lzLate].sort((a, b) => a - b);
    const target = Math.min(300, Math.max(30, sorted[Math.floor((sorted.length - 1) * .9)] + 30));
    lzDelay = target > lzDelay ? lzDelay + Math.min(20, target - lzDelay) : lzDelay - Math.min(8, lzDelay - target);
    const p = l.p || [];
    for (let i = 0; i + 2 < p.length; i += 3) {
      const t = p[i + 2];
      if (t <= laserLast) continue;
      laserLast = t;
      // 播放時間不早於前一個點（太晚到的點，時間已經過了，就立刻畫出來）
      const prev = laser.pts.at(-1)?.[2] ?? -Infinity;
      laser.pts.push([p[i], p[i + 1], Math.max(prev, t + lzOff + lzDelay)]);
    }
    laser.known = n + lzOff + lzDelay; // 這個時間之前 iPad 的狀況都知道了（之後還沒收到）
    if (laser.down && !l.d) { laser.down = false; laser.upAt = Math.max(now, laser.pts.at(-1)?.[2] ?? now); }
  }
  function drawLaser() {
    if (!laser && !laserShown) return;
    const c = lctx; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, laserC.width, laserC.height);
    laserShown = false;
    const pg = tree?.on && tree.page;
    if (!laser || !pg) return;
    const now = performance.now();
    // 筆還壓著但很久沒收到新的點（例如 iPad 斷線）：當作放開，免得光點一直停在畫面上
    if (laser.down && now - lzLastAt > 3000) { laser.down = false; laser.upAt = now; }
    if (!laserAlive(laser, now)) { laser = null; return; }
    const v = fitOf(pg);
    setT(c, v);
    c.save(); c.beginPath(); c.rect(0, 0, pg.w, pg.h); c.clip();
    // 大螢幕上的雷射粗一點，教室後面也看得到
    paintLaser(c, laser, now, v.k / Math.max(1, Math.min(2, Math.min(W, H) / 700)));
    c.restore();
    laserShown = true;
  }
  // 遮罩：蓋著時畫成和紙面一樣（學生只看到空白，看不出底下有東西），掀開時答案淡入
  const maskA = new Map(); // id -> 遮罩目前的不透明度（1 = 完全蓋住）
  let maskT = 0;
  const bgCache = new Map(); // `${maskId}|${bitmap key}` -> 顏色
  /** PDF 頁：取遮罩邊緣的紙面顏色（最常見的顏色），有底色的學習單也不會露出白色方塊 */
  function paperColor(pg, id, r) {
    if (!bmp?.canvas || bmp.pageId !== pg.id) return '#fff';
    const key = id + '|' + bmp.key + '|' + r.join(',');
    if (bgCache.has(key)) return bgCache.get(key);
    let col = '#fff';
    try {
      const br = bmp.rect, sc = bmp.canvas.width / (br[2] - br[0]);
      const x0 = Math.max(br[0], r[0]), y0 = Math.max(br[1], r[1]), x1 = Math.min(br[2], r[2]), y1 = Math.min(br[3], r[3]);
      if (x1 - x0 > 2 && y1 - y0 > 2) {
        const N = 24, t = document.createElement('canvas'); t.width = t.height = N;
        const tc = t.getContext('2d', { willReadFrequently: true });
        tc.drawImage(bmp.canvas, (x0 - br[0]) * sc, (y0 - br[1]) * sc, (x1 - x0) * sc, (y1 - y0) * sc, 0, 0, N, N);
        const d = tc.getImageData(0, 0, N, N).data, cnt = new Map();
        for (let i = 0; i < N; i++) for (const [x, y] of [[i, 0], [i, N - 1], [0, i], [N - 1, i]]) {
          const o = (y * N + x) * 4, q = ((d[o] >> 3) << 10) | ((d[o + 1] >> 3) << 5) | (d[o + 2] >> 3);
          const e = cnt.get(q); if (e) e.n++; else cnt.set(q, { n: 1, o });
        }
        let best = null; for (const e of cnt.values()) if (!best || e.n > best.n) best = e;
        if (best) col = `rgb(${d[best.o]},${d[best.o + 1]},${d[best.o + 2]})`;
      }
    } catch { /* 讀不到就用白色 */ }
    if (bgCache.size > 200) bgCache.clear();
    bgCache.set(key, col);
    return col;
  }
  function drawMasks(c, pg) {
    const now = performance.now(), dt = maskT ? Math.min(100, now - maskT) : 0;
    maskT = now;
    let moving = false;
    for (const [id, k] of Object.entries(pg.k || {})) {
      if (!k?.r || k.r.length !== 4) continue;
      const target = k.o ? 0 : 1;
      let a = maskA.has(id) ? maskA.get(id) : target; // 第一次看到：直接是目前狀態，不做動畫
      if (a !== target) { a = target > a ? Math.min(1, a + dt / 200) : Math.max(0, a - dt / 450); moving = true; }
      maskA.set(id, a);
      if (a <= 0) continue;
      const r = [Math.max(0, k.r[0]), Math.max(0, k.r[1]), Math.min(pg.w, k.r[2]), Math.min(pg.h, k.r[3])];
      c.save(); c.globalAlpha = a;
      c.beginPath(); c.rect(r[0], r[1], r[2] - r[0], r[3] - r[1]); c.clip();
      c.fillStyle = pg.type === 'pdf' ? paperColor(pg, id, r) : '#fff'; c.fillRect(r[0], r[1], r[2] - r[0], r[3] - r[1]);
      paintRuling(c, pg); // 空白頁的格線、橫線照常延續
      c.restore();
    }
    if (moving) inkDirty = true; else maskT = 0;
  }
  function frame() {
    if (closed) return;
    // 畫圖出錯也不能讓迴圈停掉，否則投影端就不再更新
    try { if (baseDirty) { baseDirty = false; drawBase(); } } catch (e) { console.error(e); }
    try { drawLaser(); } catch (e) { console.error(e); }
    try { if (inkDirty) { inkDirty = false; drawInk(); } } catch (e) { console.error(e); }
    requestAnimationFrame(frame);
  }

  // ---------- 學生書寫區 ----------
  // 範圍由老師 iPad 決定（tree.area）。學生寫完一筆就寫到 stu/add/<id>，iPad 收進本班的上課紀錄後刪掉這筆，
  // 再隨著頁面筆畫（page.s）送回來；在那之前先用 local 顯示。橡皮擦只擦學生寫的（by:'s'），寫到 stu/del/<id>。
  const STU_COLORS = [['#1a1a1a', '黑'], ['#1f4fd1', '藍'], ['#d62828', '紅'], ['#1b8a3a', '綠']];
  const STU_SIZE = SIZES.pen[1], STU_ERASE = 16;
  const stu = { c: 0, eraser: false };
  const local = new Map(); // id -> 學生筆畫（已送出、page.s 還沒有）
  const erased = new Set(); // 擦掉、等 iPad 確認的 id
  const stuAct = new Map(); // pointerId -> {st, pts} | {erase, last}
  const stuWrite = (map) => pjWrite(map);
  const areaOf = () => {
    const a = tree?.on && tree.area, pg = tree?.on && tree.page;
    return a && pg && a.pid === pg.id && Array.isArray(a.r) && a.r.length === 4 ? a.r : null;
  };
  const toW = (x, y) => { const v = fitOf(tree.page); return [(x - v.x) / v.k, (y - v.y) / v.k]; };
  const inR = (r, w) => w[0] >= r[0] && w[0] <= r[2] && w[1] >= r[1] && w[1] <= r[3];
  const clampR = (r, w) => [Math.max(r[0], Math.min(r[2], w[0])), Math.max(r[1], Math.min(r[3], w[1]))];
  function drawArea(c, pg) {
    const r = areaOf(); if (!r) return;
    const k = fitOf(pg).k;
    c.save();
    c.beginPath(); if (c.roundRect) c.roundRect(r[0], r[1], r[2] - r[0], r[3] - r[1], 10 / k); else c.rect(r[0], r[1], r[2] - r[0], r[3] - r[1]);
    c.fillStyle = 'rgba(27,138,58,.05)'; c.fill();
    c.setLineDash([12 / k, 8 / k]); c.lineWidth = 3 / k; c.strokeStyle = '#1b8a3a'; c.stroke();
    c.restore();
  }
  /** 每次收到資料：整理暫存、更新工具列 */
  function stuSync() {
    const s = tree?.page?.s || {};
    for (const id of [...local.keys()]) if (s[id]) local.delete(id);
    for (const id of [...erased]) if (!s[id]) erased.delete(id);
    if (!areaOf()) stuAct.clear();
    placeStu();
  }
  function renderStu() {
    $('pj-stu').innerHTML = STU_COLORS.map(([c, n], i) => `<button data-c="${i}" class="${!stu.eraser && stu.c === i ? 'on' : ''}" aria-label="${n}色筆"><i style="background:${c}"></i></button>`).join('')
      + `<button data-e class="${stu.eraser ? 'on' : ''}" aria-label="橡皮擦"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 20h11"/><path d="M4.6 14.6l9.2-9.2a2 2 0 012.8 0l3 3a2 2 0 010 2.8L11 19.8a1 1 0 01-.7.2H7.6a1 1 0 01-.7-.3l-2.3-2.3a2 2 0 010-2.8z"/><path d="M9 10.2l5 5"/></svg></button>`;
  }
  function placeStu() {
    const el = $('pj-stu'), r = areaOf();
    if (!r || tree?.link) { el.hidden = true; return; }
    if (el.hidden) { el.hidden = false; renderStu(); }
    const v = fitOf(tree.page);
    const x0 = r[0] * v.k + v.x, y0 = r[1] * v.k + v.y, y1 = r[3] * v.k + v.y;
    const w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = Math.max(8, Math.min(W - w - 8, x0)) + 'px';
    el.style.top = (y1 + h + 14 < H ? y1 + 10 : y0 - h - 10 > 0 ? y0 - h - 10 : y1 - h - 8) + 'px';
  }
  $('pj-stu').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.c != null) { stu.c = +b.dataset.c; stu.eraser = false; } else stu.eraser = true;
    renderStu();
  });
  function stuErase(a, b) {
    const pg = tree.page, cand = [];
    for (const s of Object.values(pg.s || {})) if (s?.by === 's' && !erased.has(s.id)) cand.push(s);
    for (const s of local.values()) if (s.pid === pg.id) cand.push(s);
    let hit = false;
    for (const st of cand) {
      const p = st.p || [], n = p.length / 3, rr = STU_ERASE + st.s / 2;
      let h = n === 1 && ptSeg(p[0], p[1], a[0], a[1], b[0], b[1]) <= rr;
      for (let i = 0; i < n - 1 && !h; i++) h = segSeg([p[i * 3], p[i * 3 + 1]], [p[i * 3 + 3], p[i * 3 + 4]], a, b) <= rr;
      if (!h) continue;
      hit = true;
      if (local.has(st.id)) { local.delete(st.id); stuWrite({ [`stu/add/${st.id}`]: null }); }
      else { erased.add(st.id); stuWrite({ [`stu/del/${st.id}`]: pg.id }); }
    }
    if (hit) inkDirty = true;
  }
  const pressure = (e) => (e.pointerType === 'pen' && e.pressure ? e.pressure : .5);
  function stuDown(e) {
    const r = areaOf();
    if (!r || (e.pointerType === 'mouse' && e.button !== 0) || e.target.closest('#pj-stu,#pj-corner,#pj-web,#pj-msg,#pj-note')) return;
    const w = toW(e.clientX, e.clientY);
    if (!inR(r, w)) return;
    e.preventDefault();
    try { root.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    if (stu.eraser) { stuAct.set(e.pointerId, { erase: true, last: w }); stuErase(w, w); }
    else stuAct.set(e.pointerId, { st: { t: 'pen', c: STU_COLORS[stu.c][0], s: STU_SIZE }, pts: [[+w[0].toFixed(2), +w[1].toFixed(2), pressure(e)]] });
    inkDirty = true;
  }
  function stuMove(e) {
    const a = stuAct.get(e.pointerId), r = areaOf(); if (!a || !r) return;
    const list = (e.getCoalescedEvents && e.getCoalescedEvents()) || [];
    for (const ev of (list.length ? list : [e])) {
      const w = clampR(r, toW(ev.clientX, ev.clientY));
      if (a.erase) { stuErase(a.last, w); a.last = w; continue; }
      const l = a.pts[a.pts.length - 1];
      if (l && Math.abs(l[0] - w[0]) < .05 && Math.abs(l[1] - w[1]) < .05) continue;
      a.pts.push([+w[0].toFixed(2), +w[1].toFixed(2), pressure(ev)]);
    }
    inkDirty = true;
  }
  function stuUp(e) {
    const a = stuAct.get(e.pointerId); if (!a) return;
    stuAct.delete(e.pointerId); inkDirty = true;
    if (a.erase || !a.pts.length || !areaOf()) return;
    const p = []; for (const q of a.pts) p.push(q[0], q[1], q[2]);
    const st = { id: uid(), z: nextZ(), t: 'pen', c: a.st.c, s: a.st.s, p, by: 's', pid: tree.page.id };
    local.set(st.id, st);
    stuWrite({ [`stu/add/${st.id}`]: st });
  }
  root.addEventListener('pointerdown', stuDown);
  root.addEventListener('pointermove', stuMove);
  root.addEventListener('pointerup', stuUp);
  root.addEventListener('pointercancel', stuUp);

  // ---------- 全螢幕、游標、螢幕保持開啟 ----------
  let wake = null;
  async function requestWake() { try { wake = await navigator.wakeLock?.request('screen'); } catch { /* 不支援 */ } }
  const onVis = () => { if (document.visibilityState === 'visible' && fb.signedIn()) requestWake(); };
  document.addEventListener('visibilitychange', onVis);
  const full = () => { if (document.fullscreenElement) document.exitFullscreen?.(); else document.documentElement.requestFullscreen?.().catch(() => {}); };
  $('pj-full').onclick = full;
  let idleT = 0;
  const wake2 = () => { root.classList.remove('idle'); clearTimeout(idleT); idleT = setTimeout(() => root.classList.add('idle'), 2500); };
  root.addEventListener('pointermove', wake2);
  root.addEventListener('pointerdown', wake2); // 觸控螢幕點一下也叫出右上角的全螢幕按鈕
  wake2();
  addEventListener('resize', resize);
  const onFont = () => { inkDirty = true; }; // 文字方塊的字形載入後重畫
  addEventListener('ts-font', onFont);

  resize();
  requestAnimationFrame(frame);
  auth.preload();
  if (fb.configured() && fb.signedIn()) { listen(); requestWake(); } else showMessage();

  return function close() {
    closed = true;
    conn?.close(); pjW?.stop();
    clearTimeout(renderT); clearTimeout(retryT); clearTimeout(idleT); clearInterval(timerT); clearTimeout(spinT);
    cancelRender(job); if (bmp) freeCanvas(bmp.canvas);
    freeCanvas(baseC); freeCanvas(inkC); freeCanvas(laserC);
    removeEventListener('resize', resize); removeEventListener('ts-font', onFont);
    delete document.body.dataset.pjLive;
    removeEventListener('message', onYtMsg); ytReset();
    document.removeEventListener('visibilitychange', onVis);
    wake?.release?.().catch?.(() => {});
    document.title = 'Teaching Studio';
    document.body.classList.remove('pj-on');
    root.className = ''; root.innerHTML = '';
    closeAll();
  };
}
