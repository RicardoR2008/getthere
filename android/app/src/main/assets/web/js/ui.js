// Small DOM toolkit: the bottom sheet, toast, live pill, formatting and the native bridge.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const native = window.GetThereNative || null;

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export const icon = (name, cls = '') => `<svg class="${cls}"><use href="#i-${name}"/></svg>`;

// ---- colour ---------------------------------------------------------------------------------------------------
const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
/** WCAG relative luminance of "#RRGGBB". */
export function luminance(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}
export const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** Ink for text sitting on a line colour: white or near-black, whichever has more contrast. Same rule as Palette.inkOn in Track.kt. */
export const inkOn = hex => (contrast(hex, '#FFFFFF') >= contrast(hex, '#121212') ? '#FFFFFF' : '#121212');

export function haptic() { try { native && native.haptic(); } catch { /* no bridge */ } }

export function openExternal(url) {
  try {
    if (native) native.openExternal(url);
    else window.open(url, '_blank', 'noopener');
  } catch { window.open(url, '_blank', 'noopener'); }
}

/** Minutes until `at` (epoch ms), never negative. */
export const minsUntil = at => Math.max(0, Math.round((at - Date.now()) / 60000));

/** Distance in US units: "350 ft", "0.4 mi", "2.1 mi". */
export function fmtDist(m) {
  const ft = m * 3.28084;
  if (ft < 900) return `${Math.max(50, Math.round(ft / 50) * 50)} ft`;
  const mi = m / 1609.344;
  return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
}

export function ago(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : 'a while ago';
}

export function clock(at) {
  try { return new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); } catch { return ''; }
}

// ---- toast ------------------------------------------------------------------------------------------------------
let toastTimer = 0;
export function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// ---- live status ------------------------------------------------------------------------------------------------
/** state: 'ok' shows the word "Live" before the counts; 'warn' / 'err' colour the text; '' is neutral. */
export function setLive(state, text) {
  const el = $('#live');
  el.classList.remove('ok', 'warn', 'err');
  if (state) el.classList.add(state);
  $('#live-label').hidden = state !== 'ok';
  $('#live-text').textContent = text;
}

// ---- bottom sheet -----------------------------------------------------------------------------------------------
// One sheet, many contents. `key` names what it shows ("veh:T-red-839", "station:40380", "layers"),
// so a refresh can re-render in place without resetting the scroll position.
const sheet = {
  el: null, body: null, key: null, onClose: null, onRefresh: null,
};

export function initSheet() {
  sheet.el = $('#sheet');
  sheet.body = $('#sheet-body');
  const grab = $('#grab');
  let startY = 0, dy = 0, dragging = false, fromBody = false;

  const begin = (y, body) => { startY = y; dy = 0; dragging = true; fromBody = body; sheet.el.classList.add('dragging'); };
  const move = y => {
    if (!dragging) return;
    dy = Math.max(0, y - startY);
    sheet.el.style.transform = `translateY(${dy}px)`;
  };
  const end = () => {
    if (!dragging) return;
    dragging = false;
    sheet.el.classList.remove('dragging');
    sheet.el.style.transform = '';
    if (dy > Math.min(140, sheet.el.offsetHeight * 0.3)) closeSheet();
  };

  grab.addEventListener('pointerdown', e => { begin(e.clientY, false); grab.setPointerCapture(e.pointerId); });
  grab.addEventListener('pointermove', e => move(e.clientY));
  grab.addEventListener('pointerup', end);
  grab.addEventListener('pointercancel', end);

  // Pull down from the top of the content also closes it.
  sheet.body.addEventListener('touchstart', e => {
    if (sheet.body.scrollTop <= 0) begin(e.touches[0].clientY, true);
  }, { passive: true });
  sheet.body.addEventListener('touchmove', e => {
    if (!dragging || !fromBody) return;
    const y = e.touches[0].clientY;
    if (y < startY && dy === 0) { dragging = false; sheet.el.classList.remove('dragging'); return; }
    move(y);
  }, { passive: true });
  sheet.body.addEventListener('touchend', end);
  sheet.body.addEventListener('touchcancel', end);

  new ResizeObserver(() => syncSheetHeight()).observe(sheet.el);
}

function syncSheetHeight() {
  const open = sheet.el.classList.contains('open');
  const h = open ? sheet.el.getBoundingClientRect().height : 0;
  document.body.style.setProperty('--sheet-h', `${Math.round(h)}px`);
  document.body.classList.toggle('sheet-tall', open && h > window.innerHeight * 0.62);
}

/** Shows `html` in the sheet. Same key = refresh in place (keeps scroll). */
export function openSheet(key, html, { onClose = null, bind = null } = {}) {
  const same = sheet.key === key && sheet.el.classList.contains('open');
  if (!same && sheet.onClose) { const fn = sheet.onClose; sheet.onClose = null; fn(); }
  const scroll = same ? sheet.body.scrollTop : 0;
  sheet.key = key;
  sheet.body.innerHTML = html;
  sheet.body.scrollTop = scroll;
  if (!same) sheet.onClose = onClose;
  if (bind) bind(sheet.body);
  sheet.el.classList.add('open');
  sheet.el.setAttribute('aria-hidden', 'false');
  document.body.classList.add('sheet-open');
  requestAnimationFrame(syncSheetHeight);
}

export function closeSheet() {
  if (!sheet.el.classList.contains('open')) return false;
  sheet.el.classList.remove('open');
  sheet.el.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('sheet-open', 'sheet-tall');
  document.body.style.setProperty('--sheet-h', '0px');
  const fn = sheet.onClose;
  sheet.onClose = null;
  sheet.key = null;
  if (fn) fn();
  return true;
}

export const sheetKey = () => (sheet.el && sheet.el.classList.contains('open') ? sheet.key : null);
export const sheetBody = () => sheet.body;
