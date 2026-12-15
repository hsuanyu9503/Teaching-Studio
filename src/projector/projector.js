// 投影端（#projector）：在教室電腦打開，全螢幕顯示老師 iPad 目前的頁面與筆跡，沒有任何工具列。
// 頁面與筆畫從 Firebase 即時收到；PDF 從老師的 Google 雲端硬碟讀（第一次下載後存在這台電腦）。
import * as fb from '../live/fb.js';
import * as auth from '../sync/auth.js';
import { fetchFile } from '../sync/sync.js';
import { paintLayer, paintLive } from '../ink/stroke.js';
import { paintRuling } from '../editor/pagepaint.js';
import { renderPdf, cancelRender, freeCanvas, closeAll, MAX_AREA } from '../pdf/pdf.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export async function openProjector(root) {
  root.className = 'projector';
  root.innerHTML = `
    <canvas id="pj-base"></canvas><canvas id="pj-ink"></canvas>
    <div id="pj-msg" hidden></div>
    <div id="pj-note" hidden></div>
    <div id="pj-corner"><span id="pj-dot" title=""></span><button id="pj-full" aria-label="全螢幕">全螢幕</button></div>`;
  document.title = 'Teaching Studio 投影';
  document.body.classList.add('pj-on'); // 投影時不顯示 App 的提示訊息（學生看得到）
  const $ = (id) => root.querySelector('#' + id);
  const baseC = $('pj-base'), inkC = $('pj-ink');
  const bctx = baseC.getContext('2d'), ictx = inkC.getContext('2d');
  let W = 0, H = 0, dpr = 1, closed = false;
  let tree = null, conn = null, state = 'idle';
  let bmp = null, job = null, renderT = 0; // PDF 點陣圖 {pageId, rect, canvas}
  let baseDirty = true, inkDirty = true;
  let curFile = null;
  let missing = null; // {fileId, status:'loading'|'auth'|'notfound'|'error', msg}
  let retryT = 0;

  // ---------- 訊息與狀態 ----------
  function msg(html, btn) {
    const el = $('pj-msg');
    if (!html) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.innerHTML = `<div>${html}</div>${btn ? `<button class="btn ${btn.minor ? 'pj-minor' : 'btn-main'}" id="pj-btn">${esc(btn.label)}</button>` : ''}`;
    if (btn) $('pj-btn').onclick = btn.onClick;
  }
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
    if (state === 'denied') return msg(`<h1>Firebase 拒絕讀取</h1><p>請確認 Firebase 資料庫的「規則」已經貼上並按了「發布」<br>（docs/FIREBASE_SETUP.md 第 5 步）。改好後這裡會自動重試。</p><small>${esc(u?.email || '')}</small>`, { label: '換一個 Google 帳號登入', onClick: switchAccount });
    if (!tree?.on || !tree.page) {
      return msg(`<h1>等待老師開始投影</h1><p>在 iPad 的書寫畫面按「投影」按鈕。</p><p class="pj-acct">這台電腦登入的帳號：<b>${esc(u?.email || '（未知）')}</b><br><small>iPad 要用同一個帳號（iPad 投影選單裡看得到）</small></p>${state === 'offline' ? '<p class="pj-warn">連線中斷，重新連線中…</p>' : ''}`, { label: '換一個 Google 帳號登入', onClick: switchAccount, minor: true });
    }
    if (missing?.fileId === tree.page.fileId) {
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
  function relogin() {
    auth.signIn().then(() => { missing = null; baseDirty = true; showMessage(); }, (e) => { missing = { ...missing, status: 'auth', msg: e?.message }; showMessage(); });
  }
  function listen() {
    conn?.close();
    conn = fb.listen((t) => { tree = t; inkDirty = true; baseDirty = true; showMessage(); }, dot);
    showMessage();
  }

  // ---------- 版面 ----------
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    W = innerWidth; H = innerHeight;
    for (const c of [baseC, inkC]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.width = W + 'px'; c.style.height = H + 'px'; }
    baseDirty = inkDirty = true;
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
        bmp = { pageId: pg.id, rect: j.rect, canvas: c, key: j.key }; job = null; baseDirty = true;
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
    paintLayer(c, arr(pg.s));
    const l = tree.live;
    if (l?.p?.length) { const pts = []; for (let i = 0; i + 2 < l.p.length; i += 3) pts.push([l.p[i], l.p[i + 1], l.p[i + 2]]); paintLive(c, l, pts); }
    drawMasks(c, pg);
    c.restore();
  }
  // 遮罩：蓋著是實心色塊（學生看不到底下），掀開時淡出
  const maskA = new Map(); // id -> 目前不透明度
  let maskT = 0;
  function drawMasks(c, pg) {
    const now = performance.now(), dt = maskT ? Math.min(100, now - maskT) : 0;
    maskT = now;
    let moving = false;
    for (const [id, k] of Object.entries(pg.k || {})) {
      if (!k?.r || k.r.length !== 4) continue;
      const target = k.o ? 0 : 1;
      let a = maskA.has(id) ? maskA.get(id) : target; // 第一次看到：直接是目前狀態，不做動畫
      if (a !== target) { a = target > a ? Math.min(1, a + dt / 220) : Math.max(0, a - dt / 380); moving = true; }
      maskA.set(id, a);
      if (a <= 0) continue;
      const [x0, y0, x1, y1] = k.r, w = x1 - x0, h = y1 - y0;
      c.save(); c.globalAlpha = a;
      c.beginPath(); if (c.roundRect) c.roundRect(x0, y0, w, h, Math.min(16, w / 4, h / 4)); else c.rect(x0, y0, w, h);
      c.fillStyle = k.c || '#5a7184'; c.fill();
      if (k.l) {
        const fs = Math.min(h * .5, Math.max(20, Math.min(56, w / Math.max(2, k.l.length) * 1.4)));
        c.font = `600 ${fs}px -apple-system, "PingFang TC", "Microsoft JhengHei", "Noto Sans TC", sans-serif`;
        c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#fff';
        c.fillText(k.l, x0 + w / 2, y0 + h / 2, w * .92);
      }
      c.restore();
    }
    if (moving) inkDirty = true; else maskT = 0;
  }
  function frame() {
    if (closed) return;
    // 畫圖出錯也不能讓迴圈停掉，否則投影端就不再更新
    try { if (baseDirty) { baseDirty = false; drawBase(); } } catch (e) { console.error(e); }
    try { if (inkDirty) { inkDirty = false; drawInk(); } } catch (e) { console.error(e); }
    requestAnimationFrame(frame);
  }

  // ---------- 全螢幕、游標、螢幕保持開啟 ----------
  let wake = null;
  async function requestWake() { try { wake = await navigator.wakeLock?.request('screen'); } catch { /* 不支援 */ } }
  const onVis = () => { if (document.visibilityState === 'visible' && fb.signedIn()) requestWake(); };
  document.addEventListener('visibilitychange', onVis);
  const full = () => { if (document.fullscreenElement) document.exitFullscreen?.(); else document.documentElement.requestFullscreen?.().catch(() => {}); };
  $('pj-full').onclick = full;
  root.addEventListener('dblclick', full);
  let idleT = 0;
  const wake2 = () => { root.classList.remove('idle'); clearTimeout(idleT); idleT = setTimeout(() => root.classList.add('idle'), 2500); };
  root.addEventListener('pointermove', wake2);
  wake2();
  addEventListener('resize', resize);

  resize();
  requestAnimationFrame(frame);
  auth.preload();
  if (fb.configured() && fb.signedIn()) { listen(); requestWake(); } else showMessage();

  return function close() {
    closed = true;
    conn?.close();
    clearTimeout(renderT); clearTimeout(retryT); clearTimeout(idleT);
    cancelRender(job); if (bmp) freeCanvas(bmp.canvas);
    freeCanvas(baseC); freeCanvas(inkC);
    removeEventListener('resize', resize);
    document.removeEventListener('visibilitychange', onVis);
    wake?.release?.().catch?.(() => {});
    document.title = 'Teaching Studio';
    document.body.classList.remove('pj-on');
    root.className = ''; root.innerHTML = '';
    closeAll();
  };
}
