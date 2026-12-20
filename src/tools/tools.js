// 課堂工具：計時器、抽籤、分組。
// 狀態放在模組裡（換教材、回教材庫時計時器照樣在跑），編輯畫面掛上面板與按鈕。
// 投影中會把狀態送到投影端（room.tool），投影端顯示大字計時與抽籤動畫、分組結果。
import * as store from '../lib/store.js';
import { textareaDialog, toast } from '../ui/dialog.js';
import { ICONS } from '../ui/icons.js';
import { schedule as syncSoon } from '../sync/sync.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// ---------- 偏好（這台裝置） ----------
const PREF = 'ts-tools';
const prefs = (() => {
  const d = { tab: 'timer', pickMode: 'round', groupBy: 'count', groupN: 4, setMs: 5 * 60000, classId: null };
  try { return { ...d, ...JSON.parse(localStorage.getItem(PREF) || '{}') }; } catch { return d; }
})();
/** 存班級（名單、缺席、抽過的人），稍後同步到雲端 */
const saveCls = (c) => store.saveClass(c).then(() => syncSoon());
const savePrefs = () => { try { localStorage.setItem(PREF, JSON.stringify(prefs)); } catch { /* ignore */ } };

// ---------- 名單 ----------
/** 一行一位：行首有數字當座號，否則依序編號 */
export function parseRoster(text) {
  const out = [], used = new Set();
  let next = 1;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/\t/g, ' ').trim();
    if (!line) continue;
    const m = /^(\d{1,3})(?:[\s.、:：,，)）-]+|$)(.*)$/.exec(line);
    let n, name;
    if (m) { n = +m[1]; name = m[2].trim(); } else { while (used.has(next)) next++; n = next; name = line; }
    if (used.has(n)) continue; // 重複的座號：留第一個
    used.add(n); next = Math.max(next, n + 1);
    out.push({ n, name: name.slice(0, 30) });
  }
  return out.sort((a, b) => a.n - b.n);
}
const rosterText = (c) => (c.roster || []).map((s) => `${s.n} ${s.name}`.trim()).join('\n');
export const label = (s) => (s.name ? `${s.n} ${s.name}` : `${s.n} 號`);
const absentOf = (c) => new Set(c.absent?.d === today() ? c.absent.n : []);
const presentOf = (c) => { const a = absentOf(c); return (c.roster || []).filter((s) => !a.has(s.n)); };

/** 編輯名單（教材庫的班級選單也會用） @returns {Promise<boolean>} 是否有存 */
export async function editRoster(c) {
  const v = await textareaDialog({
    title: `${c.name} 的學生名單`,
    body: '一行一位。可以直接從 Excel 複製整欄姓名貼上；行首有數字會當成座號，沒有就依序編號。只寫座號也可以。',
    value: rosterText(c), placeholder: '1 王小明\n2 李小華\n3 陳大文',
  });
  if (v == null) return false;
  c.roster = parseRoster(v);
  const ns = new Set(c.roster.map((s) => s.n));
  c.picked = (c.picked || []).filter((n) => ns.has(n));
  await saveCls(c);
  toast(`已儲存 ${c.roster.length} 位學生`);
  return true;
}

// 公平的亂數
const rnd = (n) => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; };
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }

// ---------- 狀態 ----------
const timer = { run: false, ms: prefs.setMs, set: prefs.setMs, t0: 0, done: false };
let show = null; // 投影端目前顯示的抽籤／分組結果
let lastPick = null; // {who, cls}
let groups = null; // {list:[[label]], cls}
let seq = 0;
const listeners = new Set();
/** 狀態改變時通知（編輯畫面拿來送到投影端） */
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() { const st = castState(); for (const f of listeners) f(st); }

function timerNow() {
  if (!timer.run) return timer.ms;
  return Math.max(0, timer.ms - (performance.now() - timer.t0));
}
/** 已經開始（計時中、暫停中或時間到）；否則面板顯示轉盤 */
const timerActive = () => timer.run || timer.done || timer.ms !== timer.set;
/** 送到投影端的內容 */
export function castState() {
  return {
    timer: timerActive() ? { run: timer.run, ms: Math.round(timerNow()), done: timer.done } : null,
    show,
  };
}
export const fmt = (ms) => {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m).padStart(2, '0')) + ':' + String(x).padStart(2, '0');
};

// 時間到的提示音（iOS 要在點擊時先建立 AudioContext）
let ac = null;
function unlockAudio() { try { ac ||= new (window.AudioContext || window.webkitAudioContext)(); ac.resume?.(); } catch { /* 不支援 */ } }
function beep() {
  if (!ac) return;
  const t = ac.currentTime;
  for (let i = 0; i < 3; i++) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = 'sine'; o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, t + i * 0.35); g.gain.exponentialRampToValueAtTime(0.4, t + i * 0.35 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.35 + 0.25);
    o.connect(g).connect(ac.destination); o.start(t + i * 0.35); o.stop(t + i * 0.35 + 0.3);
  }
}
let tickT = 0;
function tick() {
  if (timer.run && timerNow() <= 0) {
    timer.run = false; timer.ms = 0; timer.done = true;
    beep(); emit();
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  }
  ui?.update();
  if (!timer.run) { clearInterval(tickT); tickT = 0; }
}
function startTick() { if (!tickT) tickT = setInterval(tick, 200); }
function timerToggle() {
  unlockAudio();
  if (timer.run) { timer.ms = timerNow(); timer.run = false; }
  else {
    if (timer.ms <= 0) timer.ms = timer.set;
    if (timer.ms <= 0) return;
    timer.done = false; timer.run = true; timer.t0 = performance.now(); startTick();
  }
  emit(); ui?.update();
}
function timerReset() { timer.run = false; timer.done = false; timer.ms = timer.set; emit(); ui?.update(); }
/** 轉盤或快捷鍵設定時間（只在還沒開始時） */
function timerSet(ms) {
  ms = Math.max(0, Math.min(WMAX * 60000 + 55000, ms));
  timer.set = timer.ms = ms; timer.done = false;
  prefs.setMs = ms; savePrefs();
}

// ---------- 時間轉盤 ----------
const WMAX = 90; // 分鐘最大值
const WSTEP = 5; // 秒的間隔
const ROW = 40; // 每一格高度（與 CSS 一致）
const pad2 = (n) => String(n).padStart(2, '0');
const wheelCol = (col, vals, unit) => `<div class="tl-colw"><div class="tl-col" data-col="${col}" tabindex="0" aria-label="${unit}">${vals.map((v) => `<div class="tl-it" data-v="${v}">${pad2(v)}</div>`).join('')}</div><span class="tl-unit">${unit}</span></div>`;
const wheelHtml = () => `<div class="tl-wheel"><div class="tl-band"></div>${wheelCol('m', Array.from({ length: WMAX + 1 }, (_, i) => i), '分')}${wheelCol('s', Array.from({ length: 60 / WSTEP }, (_, i) => i * WSTEP), '秒')}</div>`;
/** 讓轉盤停在目前設定的時間，並接上滑動事件 */
function bindWheel(el, onSet) {
  const cols = [...el.querySelectorAll('.tl-col')];
  if (!cols.length) return;
  const idx = (c) => Math.max(0, Math.min(c.children.length - 1, Math.round(c.scrollTop / ROW)));
  const shade = (c) => {
    const mid = c.scrollTop / ROW;
    [...c.children].forEach((it, i) => {
      const d = Math.max(-2.6, Math.min(2.6, i - mid));
      it.style.transform = `rotateX(${-d * 22}deg) scale(${1 - Math.abs(d) * 0.06})`;
      it.style.opacity = String(Math.max(0.15, 1 - Math.abs(d) * 0.32));
      it.classList.toggle('sel', Math.abs(d) < 0.5);
    });
  };
  const read = () => { const [m, s] = cols.map((c) => +c.children[idx(c)].dataset.v); return m * 60000 + s * 1000; };
  const place = (ms, smooth) => {
    const m = Math.min(WMAX, Math.floor(ms / 60000)), s = Math.round((ms % 60000) / 1000 / WSTEP);
    cols[0].scrollTo({ top: m * ROW, behavior: smooth ? 'smooth' : 'auto' });
    cols[1].scrollTo({ top: Math.min(s, 60 / WSTEP - 1) * ROW, behavior: smooth ? 'smooth' : 'auto' });
    if (!smooth) cols.forEach(shade);
  };
  for (const c of cols) {
    let raf = 0, t = 0;
    c.addEventListener('scroll', () => {
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; shade(c); });
      clearTimeout(t); t = setTimeout(() => onSet(read()), 120);
    }, { passive: true });
    // 點一格：轉到那一格
    c.addEventListener('click', (e) => { const it = e.target.closest('.tl-it'); if (it) c.scrollTo({ top: [...c.children].indexOf(it) * ROW, behavior: 'smooth' }); });
    c.addEventListener('keydown', (e) => {
      const k = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (!k) return;
      e.preventDefault(); e.stopPropagation(); c.scrollTo({ top: (idx(c) + k) * ROW, behavior: 'smooth' });
    });
  }
  place(timer.set, false);
  return { place };
}

// ---------- 面板 ----------
let ui = null;
/**
 * 在編輯畫面掛上課堂工具。
 * @param {HTMLElement} root 編輯畫面
 * @param {HTMLButtonElement} btn 打開面板的按鈕
 * @param {{classId:string|null}} ctx 上課模式時的班級
 */
export function mount(root, btn, ctx) {
  const el = document.createElement('div');
  el.id = 'tools'; el.className = 'tools'; el.hidden = true;
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', '課堂工具');
  root.append(el);
  let view = 'main'; // 抽籤分頁裡的「缺席」畫面
  let classes = [];
  let spinT = 0;
  const fixed = ctx.classId; // 上課模式：固定本班
  const classId = () => fixed || prefs.classId || classes[0]?.id || null;
  async function cls() {
    const id = classId();
    return id ? store.getClass(id) : null;
  }

  function btnUi() {
    const active = timerActive();
    btn.classList.toggle('tl-run', timer.run);
    btn.classList.toggle('tl-done', timer.done);
    btn.innerHTML = active ? `<span class="tl-mini">${fmt(timerNow())}</span>` : `${ICONS.tools}<span>工具</span>`;
  }

  async function render() {
    if (el.hidden) return;
    classes = await store.listClasses();
    const tab = prefs.tab;
    let h = `<div class="tl-head"><div class="seg tl-tabs">${[['timer', '計時'], ['pick', '抽籤'], ['group', '分組']].map(([v, t]) => `<button data-tab="${v}" class="${tab === v ? 'on' : ''}">${t}</button>`).join('')}</div><button class="tl-x" aria-label="關閉課堂工具">✕</button></div><div class="tl-body">`;
    if (tab === 'timer') {
      if (timerActive()) {
        h += `<div class="tl-time${timer.done ? ' done' : ''}" id="tl-time">${fmt(timerNow())}</div>
          <div class="tl-row"><button class="btn btn-main" id="tl-go">${timer.done ? '再一次' : timer.run ? '暫停' : '繼續'}</button><button class="btn" id="tl-reset">重設</button></div>`;
      } else {
        h += `${wheelHtml()}<div class="tl-chips">${[1, 3, 5, 10].map((m) => `<button data-min="${m}">${m} 分</button>`).join('')}</div>
          <div class="tl-row"><button class="btn btn-main" id="tl-go"${timer.set ? '' : ' disabled'}>開始</button></div>`;
      }
    } else {
      if (!classes.length) {
        h += '<p class="tl-note">還沒有班級。先在班級選單新增班級，再貼上學生名單。</p>';
      } else {
        const c = await cls();
        h += fixed ? `<div class="tl-cls">${esc(c?.name || '')}</div>` : `<select class="tl-sel" id="tl-cls" aria-label="班級">${classes.map((x) => `<option value="${esc(x.id)}"${x.id === c?.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`;
        const roster = c?.roster || [];
        if (!roster.length) {
          h += `<p class="tl-note">「${esc(c?.name || '')}」還沒有學生名單。</p><div class="tl-row"><button class="btn btn-main" data-act="roster">貼上名單</button></div>`;
        } else if (tab === 'pick' && view === 'absent') {
          const a = absentOf(c);
          h += `<p class="tl-note">點選今天缺席的同學（明天會自動清空）</p><div class="tl-absent">${roster.map((s) => `<button data-abs="${s.n}" class="${a.has(s.n) ? 'on' : ''}">${esc(label(s))}</button>`).join('')}</div><div class="tl-row"><button class="btn btn-main" data-act="absent-done">完成</button></div>`;
        } else if (tab === 'pick') {
          const pres = presentOf(c), done = new Set(c.picked || []);
          const left = pres.filter((s) => !done.has(s.n)).length;
          const round = prefs.pickMode === 'round';
          h += `<div class="tl-big" id="tl-big">${esc(lastPick && lastPick.cls === c.id ? lastPick.who : '—')}</div>
            <div class="tl-row"><button class="btn btn-main" data-act="pick">抽一位</button></div>
            <div class="seg tl-mode"><button data-pm="round" class="${round ? 'on' : ''}">輪流抽</button><button data-pm="free" class="${!round ? 'on' : ''}">每次隨機</button></div>
            <p class="tl-note">${round ? `這一輪還有 ${left} / ${pres.length} 人` : `從 ${pres.length} 人中隨機`}${pres.length < roster.length ? `・缺席 ${roster.length - pres.length} 人` : ''}</p>
            <div class="tl-links"><button data-act="absent">缺席…</button><button data-act="roster">編輯名單</button>${round ? '<button data-act="newround">重新一輪</button>' : ''}${show ? '<button data-act="hide">收起投影畫面</button>' : ''}</div>`;
        } else {
          const by = prefs.groupBy, n = prefs.groupN;
          const pres = presentOf(c);
          h += `<div class="seg tl-mode"><button data-gb="count" class="${by === 'count' ? 'on' : ''}">分成幾組</button><button data-gb="size" class="${by === 'size' ? 'on' : ''}">每組幾人</button></div>
            <div class="tl-step"><button data-gn="-1" aria-label="減少">−</button><span>${n} ${by === 'count' ? '組' : '人一組'}</span><button data-gn="1" aria-label="增加">+</button></div>
            <p class="tl-note">${pres.length} 人${pres.length < roster.length ? `（缺席 ${roster.length - pres.length} 人不分組）` : ''}</p>
            <div class="tl-row"><button class="btn btn-main" data-act="group">${groups && groups.cls === c.id ? '重新分組' : '分組'}</button></div>`;
          if (groups && groups.cls === c.id) h += `<div class="tl-groups">${groups.list.map((g, i) => `<div><b>第 ${i + 1} 組</b>${g.map(esc).join('、')}</div>`).join('')}</div>`;
          h += `<div class="tl-links"><button data-act="absent-g">缺席…</button><button data-act="roster">編輯名單</button>${show ? '<button data-act="hide">收起投影畫面</button>' : ''}</div>`;
        }
      }
    }
    el.innerHTML = h + '</div>';
    wheel = bindWheel(el, (ms) => { timerSet(ms); const g = el.querySelector('#tl-go'); if (g) g.disabled = !ms; });
  }
  let wheel = null;

  function update() {
    btnUi();
    const t = el.querySelector('#tl-time');
    if (t) { t.textContent = fmt(timerNow()); t.classList.toggle('done', timer.done); }
  }

  async function doPick() {
    const c = await cls(); if (!c) return;
    const pres = presentOf(c);
    if (!pres.length) { toast('名單是空的，或全部都缺席'); return; }
    let pool = pres;
    if (prefs.pickMode === 'round') {
      const done = new Set(c.picked || []);
      pool = pres.filter((s) => !done.has(s.n));
      if (!pool.length) { c.picked = []; pool = pres; toast('全班都抽過了，開始新的一輪'); }
    }
    const s = pool[rnd(pool.length)];
    if (prefs.pickMode === 'round') c.picked = [...(c.picked || []), s.n];
    saveCls(c).catch(console.error);
    lastPick = { who: label(s), cls: c.id };
    show = { k: 'pick', id: `${Date.now()}-${++seq}`, who: label(s), pool: shuffle(pres).slice(0, 24).map(label) };
    emit();
    await render();
    // 面板上的小動畫
    const big = el.querySelector('#tl-big'); if (!big) return;
    clearInterval(spinT);
    const names = show.pool; let i = 0; const t0 = performance.now();
    spinT = setInterval(() => {
      if (performance.now() - t0 > 700) { clearInterval(spinT); big.textContent = lastPick.who; big.classList.add('pop'); return; }
      big.textContent = names[i++ % names.length];
    }, 60);
  }
  async function doGroup() {
    const c = await cls(); if (!c) return;
    const pres = shuffle(presentOf(c));
    if (pres.length < 2) { toast('人數不夠分組'); return; }
    let k = prefs.groupBy === 'count' ? prefs.groupN : Math.ceil(pres.length / prefs.groupN);
    k = Math.max(1, Math.min(k, pres.length));
    const list = Array.from({ length: k }, () => []);
    pres.forEach((s, i) => list[i % k].push(s));
    groups = { cls: c.id, list: list.map((g) => g.sort((a, b) => a.n - b.n).map(label)) };
    show = { k: 'groups', id: `${Date.now()}-${++seq}`, groups: groups.list };
    emit(); render();
  }

  el.addEventListener('click', async (e) => {
    const b = e.target.closest('button,select'); if (!b || b.tagName === 'SELECT') return;
    const d = b.dataset;
    if (b.classList.contains('tl-x')) { close(); return; }
    if (d.tab) { prefs.tab = d.tab; view = 'main'; savePrefs(); render(); return; }
    if (b.id === 'tl-go') { if (timer.done) timerReset(); timerToggle(); render(); return; }
    if (b.id === 'tl-reset') { timerReset(); render(); return; }
    if (d.min) { timerSet(+d.min * 60000); wheel?.place(timer.set, true); const g = el.querySelector('#tl-go'); if (g) g.disabled = false; return; }
    if (d.pm) { prefs.pickMode = d.pm; savePrefs(); render(); return; }
    if (d.gb) { prefs.groupBy = d.gb; savePrefs(); render(); return; }
    if (d.gn) { prefs.groupN = Math.max(2, Math.min(20, prefs.groupN + +d.gn)); savePrefs(); render(); return; }
    if (d.abs) {
      const c = await cls(); if (!c) return;
      const a = absentOf(c), n = +d.abs;
      if (a.has(n)) a.delete(n); else a.add(n);
      c.absent = { d: today(), n: [...a].sort((x, y) => x - y) };
      await saveCls(c); render(); return;
    }
    switch (d.act) {
      case 'pick': return doPick();
      case 'group': return doGroup();
      case 'roster': { const c = await cls(); if (c && await editRoster(c)) render(); return; }
      case 'absent': view = 'absent'; return render();
      case 'absent-g': prefs.tab = 'pick'; view = 'absent'; return render();
      case 'absent-done': view = 'main'; return render();
      case 'newround': { const c = await cls(); if (!c) return; c.picked = []; await saveCls(c); toast('已開始新的一輪'); return render(); }
      case 'hide': show = null; emit(); return render();
      default:
    }
  });
  el.addEventListener('change', (e) => {
    if (e.target.id === 'tl-cls') { prefs.classId = e.target.value; savePrefs(); view = 'main'; render(); }
  });
  // 面板上的操作不要傳到書寫區
  for (const t of ['pointerdown', 'touchstart']) el.addEventListener(t, (e) => e.stopPropagation(), { passive: true });

  function open() { el.hidden = false; btn.classList.add('on'); render(); }
  function close() { el.hidden = true; view = 'main'; btn.classList.remove('on'); }
  btn.onclick = () => (el.hidden ? open() : close());

  ui = { update };
  btnUi();
  if (timer.run) startTick();
  return {
    close,
    get open() { return !el.hidden; },
    destroy() { clearInterval(spinT); if (ui?.update === update) ui = null; el.remove(); },
  };
}
