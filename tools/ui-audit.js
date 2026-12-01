// GetThere UI audit: design checks that need a real browser (computed styles, rendered contrast, hit areas).
// Served at /__audit.js by tools/serve.mjs on localhost only; it is not part of the app or the APK.
//
//   const a = await import('/__audit.js');  a.audit('map, dark');  ...  a.summary()
//
// Each check returns { checked, failures }. A check that looked at nothing is reported as "did not run".

export const SCALE = [12, 14, 17, 20, 24, 29, 35, 42];   // DESIGN.md type scale (px at 100% text size)
export const RADII = [4, 12];                            // DESIGN.md: --r-s, --r-l (plus fully round)
const MOTION_OK = ['transform', 'opacity', 'visibility'];
const INTERACTIVE = 'button, a[href], input, select, textarea, [role="button"], [role="switch"], [data-act], [tabindex]:not([tabindex="-1"])';
const LABEL_EXEMPT = ['q@index'];                        // map search bar: platform search-bar pattern (DESIGN.md deviations)

// ---- helpers ------------------------------------------------------------------------------------------------------
const px = v => parseFloat(v) || 0;
export function parseColor(c) {
  const m = /rgba?\(([^)]+)\)/.exec(c || '');
  if (!m) return null;
  const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
}
const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = c => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
export const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const over = (t, u) => ({ r: t.r * t.a + u.r * (1 - t.a), g: t.g * t.a + u.g * (1 - t.a), b: t.b * t.a + u.b * (1 - t.a), a: 1 });
const desc = el => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.classList.length ? '.' + [...el.classList].join('.') : ''}`;
const ownText = el => [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
const page = () => (document.body.classList.contains('setup') ? 'widget' : 'index');

export function isShown(el) {
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return false;
  if (r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) return false;
  for (let p = el; p && p.nodeType === 1; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity < 0.05) return false;
  }
  return true;
}
/** The part of an element its scrolling or clipping ancestors actually show. */
export function visibleRect(el) {
  const r = el.getBoundingClientRect();
  let box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
    const q = p.getBoundingClientRect();
    box = { left: Math.max(box.left, q.left), top: Math.max(box.top, q.top), right: Math.min(box.right, q.right), bottom: Math.min(box.bottom, q.bottom) };
  }
  return { ...box, width: Math.max(0, box.right - box.left), height: Math.max(0, box.bottom - box.top) };
}

/** Not covered by something else at its centre (a page over the map, the sheet over the tabs, ...). */
export function onTop(el) {
  const r = el.getBoundingClientRect();
  const x = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1);
  const y = Math.min(Math.max(r.top + r.height / 2, 0), innerHeight - 1);
  const hit = document.elementFromPoint(x, y);
  return !!hit && (hit === el || el.contains(hit) || hit.contains(el));
}
/** The colour actually behind an element: its own and its ancestors' backgrounds, composited. */
export function backgroundOf(el) {
  const layers = [];
  for (let p = el; p && p.nodeType === 1; p = p.parentElement) {
    const c = parseColor(getComputedStyle(p).backgroundColor);
    if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; }
  }
  let base = parseColor(getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().startsWith('#')
    ? hexToRgbStr(getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()) : 'rgb(0,0,0)');
  if (layers.length && layers[layers.length - 1].a >= 1) base = layers.pop();
  for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
  return base;
}
function hexToRgbStr(h) { const n = parseInt(h.slice(1), 16); return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`; }
function shadows(s) {
  if (!s || s === 'none') return [];
  return s.split(/,(?![^(]*\))/).map(t => {
    const color = parseColor(t) || { r: 0, g: 0, b: 0, a: 1 };
    const nums = t.replace(/rgba?\([^)]*\)/, '').match(/-?[\d.]+px/g) || [];
    const [x, y, blur, spread] = nums.map(px).concat([0, 0, 0, 0]);
    return { inset: /inset/.test(t), x, y, blur, spread, color };
  });
}
const allShown = () => [...document.querySelectorAll('body *')].filter(el => !el.closest('.sprite') && isShown(el));

// ---- checks -------------------------------------------------------------------------------------------------------
function fonts() {
  const f = [];
  let checked = 0;
  for (const [face, weight] of [['Barlow Semi Condensed', 500], ['Barlow Semi Condensed', 600], ['Big Shoulders', 800]]) {
    checked++;
    const ok = [...document.fonts].some(ff => ff.family.replace(/"/g, '') === face && ff.status === 'loaded' && (ff.weight === String(weight) || /\d+ \d+/.test(ff.weight)));
    if (!ok) f.push(`${face} ${weight} not loaded`);
  }
  const first = el => getComputedStyle(el).fontFamily.split(',')[0].replace(/"/g, '').trim();
  checked++; if (first(document.body) !== 'Barlow Semi Condensed') f.push(`body face is ${first(document.body)}`);
  for (const el of document.querySelectorAll('h1, .sh-title, .times .t1, .card-head .t, .empty-state h2')) {
    if (!isShown(el)) continue;
    checked++; if (first(el) !== 'Big Shoulders') f.push(`${desc(el)} face is ${first(el)}`);
  }
  return { checked, failures: f };
}

/** D2 type scale and B1 small labels: every text size is a scale step; small text is not capitals or tracked out. */
function typeScale() {
  const f = []; const sizes = new Set();
  let checked = 0;
  for (const el of allShown()) {
    if (!ownText(el) && el.tagName !== 'INPUT') continue;
    if (el.closest('.maplibregl-ctrl-attrib-inner')) continue;
    const s = getComputedStyle(el);
    const size = px(s.fontSize);
    checked++; sizes.add(size);
    if (!SCALE.some(v => Math.abs(v - size) < 0.05)) f.push(`${desc(el)} "${ownText(el).slice(0, 24)}" is ${size}px, not a scale step`);
    const track = s.letterSpacing === 'normal' ? 0 : px(s.letterSpacing) / size;
    if (size <= 15 && (s.textTransform === 'uppercase' || track > 0.031)) f.push(`${desc(el)} small label in capitals or tracked out`);
  }
  return { checked, failures: f, info: `sizes used: ${[...sizes].sort((a, b) => a - b).join(', ')}` };
}

const CORNERS = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'];
function cornerRadius(el, s, c) {
  const v = s[`border${c}Radius`].split(' ')[0];
  const r = el.getBoundingClientRect();
  const lim = Math.min(r.width, r.height) / 2;
  return Math.min(v.endsWith('%') ? (parseFloat(v) / 100) * Math.min(r.width, r.height) : px(v), lim);
}
const isPill = (rad, el) => { const r = el.getBoundingClientRect(); return rad >= Math.min(r.width, r.height) / 2 - 0.5; };

/** D3 two radii plus round, nothing over 16px; F3 nested corners close together are concentric. */
function radii() {
  const f = []; const used = new Set();
  let checked = 0, nested = 0;
  const els = allShown();
  const cornerOf = (el, c) => { const r = el.getBoundingClientRect(); return { x: c.includes('Left') ? r.left : r.right, y: c.startsWith('Top') ? r.top : r.bottom }; };
  for (const el of els) {
    const s = getComputedStyle(el);
    for (const c of CORNERS) {
      const rad = cornerRadius(el, s, c);
      if (rad <= 0.01 || isPill(rad, el)) continue;
      // a corner that a scrolling ancestor cuts off isn't drawn, so it can't sit near another corner
      const vr = visibleRect(el), er = el.getBoundingClientRect();
      const cx = c.includes('Left') ? 'left' : 'right', cy = c.startsWith('Top') ? 'top' : 'bottom';
      if (Math.abs(vr[cx] - er[cx]) > 0.5 || Math.abs(vr[cy] - er[cy]) > 0.5) continue;
      checked++; used.add(Math.round(rad * 10) / 10);
      if (!RADII.some(v => Math.abs(v - rad) < 0.5)) f.push(`${desc(el)} ${c} radius ${rad}px is not ${RADII.join(' or ')}`);
      if (rad > 16) f.push(`${desc(el)} radius ${rad}px is over 16px`);
      // nearest rounded ancestor at the same corner
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const as = getComputedStyle(a);
        const R = cornerRadius(a, as, c);
        if (R <= 0.01 || isPill(R, a)) continue;
        const p = cornerOf(el, c), q = cornerOf(a, c);
        const dx = Math.abs(p.x - q.x), dy = Math.abs(p.y - q.y);
        if (dx <= 24 && dy <= 24) {
          nested++;
          if (Math.abs(dx - dy) > 1.5 || Math.abs(R - (rad + dx)) > 1.5) f.push(`${desc(el)} in ${desc(a)} at ${c}: outer ${R} vs inner ${rad} + inset ${dx}/${dy}`);
        }
        break;
      }
    }
  }
  // the logo plate is an SVG rect: its corner must be concentric with the search bar's (12 = 4 + 8)
  const logo = document.querySelector('.search .logo svg');
  if (logo && isShown(logo)) {
    const plate = logo.querySelector('.plate');
    const k = logo.getBoundingClientRect().width / 32;
    const rad = +plate.getAttribute('rx') * k;
    const bar = document.querySelector('.search');
    const R = px(getComputedStyle(bar).borderTopLeftRadius);
    const dx = logo.getBoundingClientRect().left - bar.getBoundingClientRect().left, dy = logo.getBoundingClientRect().top - bar.getBoundingClientRect().top;
    nested++; checked++;
    if (Math.abs(R - (rad + dx)) > 0.6 || Math.abs(dx - dy) > 0.6) f.push(`logo plate ${rad.toFixed(2)} + inset ${dx}/${dy} != search ${R}`);
  }
  return { checked, failures: f, info: `radii used ${[...used].sort((a, b) => a - b).join(', ')}; nested corners checked ${nested}` };
}

/** B9 / F1: every control is at least 48x48 CSS px and no two hit areas overlap. */
function targets() {
  const f = [];
  const els = [...document.querySelectorAll(INTERACTIVE)].filter(el => isShown(el) && onTop(el) && getComputedStyle(el).pointerEvents !== 'none'
    && visibleRect(el).height > 0 && !el.closest('.maplibregl-ctrl-attrib-inner') && !el.classList.contains('maplibregl-canvas') && !el.disabled);
  for (const el of els) {
    const r = el.getBoundingClientRect();
    if (r.width < 47.5 || r.height < 47.5) f.push(`${desc(el)} "${(el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 20)}" is ${r.width.toFixed(0)}x${r.height.toFixed(0)}`);
  }
  let overlaps = 0;
  for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
    const a = els[i], b = els[j];
    if (a.contains(b) || b.contains(a)) continue;
    const p = visibleRect(a), q = visibleRect(b);
    const w = Math.min(p.right, q.right) - Math.max(p.left, q.left), h = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
    if (w > 0.5 && h > 0.5) { overlaps++; f.push(`hit areas overlap: ${desc(a)} / ${desc(b)} (${w.toFixed(0)}x${h.toFixed(0)})`); }
  }
  return { checked: els.length, failures: f, info: `overlaps ${overlaps}` };
}

/** B6: rendered text against what is actually behind it, after transparency; placeholders too. */
function contrast() {
  const f = []; let checked = 0, worst = 99;
  for (const el of allShown()) {
    const t = ownText(el);
    if (!t || el.closest('[disabled], .maplibregl-ctrl-attrib-inner, svg') || !onTop(el)) continue;
    const s = getComputedStyle(el);
    const bg = backgroundOf(el);
    let fg = parseColor(s.color);
    if (fg.a < 1) fg = over(fg, bg);
    const size = px(s.fontSize), weight = +s.fontWeight;
    const need = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
    const c = ratio(fg, bg); checked++; worst = Math.min(worst, c);
    if (c < need - 0.005) f.push(`${desc(el)} "${t.slice(0, 24)}" ${c.toFixed(2)}:1 < ${need}`);
  }
  for (const el of document.querySelectorAll('input[placeholder]')) {
    if (!isShown(el) || el.value) continue;
    const bg = backgroundOf(el);
    let fg = parseColor(getComputedStyle(el, '::placeholder').color); if (fg.a < 1) fg = over(fg, bg);
    const c = ratio(fg, bg); checked++; worst = Math.min(worst, c);
    if (c < 4.5) f.push(`placeholder of ${desc(el)} ${c.toFixed(2)}:1`);
  }
  return { checked, failures: f, info: `lowest ${worst.toFixed(2)}:1` };
}

/** B6 non-text: the edges that identify a control (fields, switch track, radio ring, segmented control) reach 3:1. */
function boundaries() {
  const f = []; let checked = 0;
  const test = (el, colour, what) => {
    const bg = backgroundOf(el.parentElement);
    let c = colour; if (!c) return; if (c.a < 1) c = over(c, bg);
    const r = ratio(c, bg); checked++;
    if (r < 3) f.push(`${desc(el)} ${what} ${r.toFixed(2)}:1 < 3`);
  };
  for (const el of document.querySelectorAll('input')) if (isShown(el) && px(getComputedStyle(el).borderTopWidth) >= 1) test(el, parseColor(getComputedStyle(el).borderTopColor), 'border');
  for (const el of document.querySelectorAll('.field-search, .seg, .opt .mark')) if (isShown(el)) {
    const ring = shadows(getComputedStyle(el).boxShadow).find(x => x.inset && x.blur === 0);
    if (ring) test(el, ring.color, 'edge');
  }
  for (const el of document.querySelectorAll('.switch:not(.on)')) if (isShown(el)) {
    const ring = shadows(getComputedStyle(el, '::before').boxShadow).find(x => x.inset);
    test(el, ring && ring.color, 'track edge');
  }
  return { checked, failures: f };
}

/** D8: line icons come in at most three sizes and always draw a 2px line on screen. */
function icons() {
  const f = []; const sizes = new Set(); let checked = 0;
  for (const svg of document.querySelectorAll('svg')) {
    if (!svg.querySelector('use[href^="#i-"]') || svg.classList.contains('scene') || !isShown(svg)) continue;
    const r = svg.getBoundingClientRect();
    const sw = px(getComputedStyle(svg).strokeWidth);
    const drawn = sw * r.width / 24;
    checked++; sizes.add(Math.round(r.width));
    if (Math.abs(r.width - r.height) > 0.5) f.push(`${desc(svg)} not square ${r.width}x${r.height}`);
    if (Math.abs(drawn - 2) > 0.1) f.push(`${svg.querySelector('use').getAttribute('href')} at ${r.width}px draws ${drawn.toFixed(2)}px`);
  }
  if (sizes.size > 3) f.push(`${sizes.size} icon sizes: ${[...sizes].join(', ')}`);
  return { checked, failures: f, info: `icon sizes ${[...sizes].sort((a, b) => a - b).join(', ')}` };
}

/** D4: an edge (border or 1px ring) or a wide soft shadow, never both; D5: no backdrop blur. */
function surfaces() {
  const f = []; let checked = 0;
  for (const el of allShown()) {
    const s = getComputedStyle(el);
    if (s.backdropFilter && s.backdropFilter !== 'none') f.push(`${desc(el)} backdrop-filter ${s.backdropFilter}`);
    const sh = shadows(s.boxShadow);
    if (!sh.length && s.borderTopStyle === 'none') continue;
    checked++;
    const border = ['Top', 'Right', 'Bottom', 'Left'].some(k => px(s[`border${k}Width`]) >= 1 && s[`border${k}Style`] !== 'none');
    const ring = sh.some(x => x.blur === 0 && x.spread >= 1);
    const wide = sh.some(x => !x.inset && x.blur >= 12);
    if ((border || ring) && wide) f.push(`${desc(el)} has an edge and a wide shadow`);
  }
  return { checked, failures: f };
}

/** D6 / B3: transitions only move transform or opacity; nothing loops forever. */
function motion() {
  const f = []; let checked = 0;
  for (const el of document.querySelectorAll('body *')) {
    for (const pseudo of [null, '::before', '::after']) {
      const s = getComputedStyle(el, pseudo);
      const props = s.transitionProperty.split(',').map(x => x.trim());
      const durs = s.transitionDuration.split(',').map(x => px(x));
      props.forEach((p, i) => {
        const d = durs[i % durs.length];
        if (d <= 0) return;
        checked++;
        if (!MOTION_OK.includes(p)) f.push(`${desc(el)}${pseudo || ''} transitions ${p}`);
      });
    }
  }
  const anims = document.getAnimations();
  for (const a of anims) {
    checked++;
    const t = a.effect && a.effect.getTiming();
    if (t && t.iterations === Infinity) f.push(`endless animation on ${a.effect.target ? desc(a.effect.target) : '?'} (${a.animationName || a.transitionProperty || ''})`);
  }
  return { checked, failures: f, info: `running animations ${anims.length}` };
}

/** F9 wrapping, F4 tabular figures. */
function textRules() {
  const f = []; let checked = 0;
  const wrap = el => { const s = getComputedStyle(el); return s.textWrapStyle || s.textWrap || ''; };
  for (const el of document.querySelectorAll('h1, h2, .sh-title')) if (isShown(el)) { checked++; if (!/balance/.test(wrap(el))) f.push(`${desc(el)} wraps ${wrap(el)}`); }
  for (const el of document.querySelectorAll('p')) if (isShown(el)) { checked++; if (!/pretty/.test(wrap(el))) f.push(`${desc(el)} wraps ${wrap(el)}`); }
  checked++; if (!/tabular-nums/.test(getComputedStyle(document.body).fontVariantNumeric)) f.push('body figures are not tabular');
  return { checked, failures: f };
}

/** D9: every control has a pressed style (some :active rule matches it) and states are announced. */
function states() {
  const f = []; let checked = 0;
  const activeBases = [];
  for (const sheet of document.styleSheets) {
    let rules; try { rules = sheet.cssRules; } catch { continue; }
    const walk = list => { for (const r of list) { if (r.cssRules && !r.selectorText) walk(r.cssRules); else if (r.selectorText && r.selectorText.includes(':active')) {
      for (const sel of r.selectorText.split(',')) { const i = sel.indexOf(':active'); if (i > 0) activeBases.push(sel.slice(0, i).trim()); }
    } } };
    walk(rules);
  }
  const els = [...document.querySelectorAll(INTERACTIVE)].filter(el => isShown(el) && !el.classList.contains('maplibregl-canvas') && el.tagName !== 'INPUT' && !el.closest('.maplibregl-ctrl'));
  for (const el of els) {
    checked++;
    if (!activeBases.some(b => { try { return el.matches(b); } catch { return false; } })) f.push(`${desc(el)} has no pressed state`);
  }
  for (const el of document.querySelectorAll('.on')) {
    if (!isShown(el)) continue;
    checked++;
    const ok = ['aria-pressed', 'aria-checked', 'aria-selected'].some(a => el.getAttribute(a) === 'true') || el.hasAttribute('aria-current');
    if (!ok) f.push(`${desc(el)} looks selected but says nothing to a screen reader`);
  }
  for (const el of document.querySelectorAll('button[disabled]')) {
    if (!isShown(el)) continue;
    checked++;
    const why = el.getAttribute('aria-describedby') && document.getElementById(el.getAttribute('aria-describedby'));
    if (!why || !why.textContent.trim() || !isShown(why)) f.push(`${desc(el)} is disabled without a visible reason`);
  }
  return { checked, failures: f };
}

/** D10 visible labels; D11 empty states offer a next step; B2/B7 copy. */
function content() {
  const f = []; let checked = 0;
  for (const el of document.querySelectorAll('input')) {
    if (!isShown(el)) continue;
    checked++;
    if (LABEL_EXEMPT.includes(`${el.id}@${page()}`)) continue;
    // visible = rendered (not display:none, hidden or clipped to nothing); it may be scrolled just out of view
    const rendered = l => { const r = l.getBoundingClientRect(); const s = getComputedStyle(l); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && !l.closest('.vh') && !l.closest('[hidden]'); };
    const lab = [...el.labels].find(rendered);
    if (!lab) f.push(`${desc(el)} has no visible label`);
  }
  for (const el of document.querySelectorAll('.empty-state, .results .empty')) {
    if (!isShown(el)) continue;
    checked++;
    if (!el.querySelector('button')) f.push(`${desc(el)} "${el.innerText.slice(0, 30)}" offers no next step`);
  }
  const regions = [...document.querySelectorAll('#sheet-body, .page:not([hidden]) .page-body, #banner, #results, .setup-body, .setup-foot, .top, .tabs')].filter(isShown);
  for (const r of regions) {
    checked++;
    const text = r.innerText;
    if (/·/.test(text)) f.push(`${desc(r)} joins text with middle dots`);
    // copy is sentences (they end in . ! or ?); names in lists may repeat (one stop, two directions)
    const sentences = text.split(/(?<=[.!?])\s+|\n+/).map(x => x.trim().toLowerCase()).filter(x => x.length > 12 && /[.!?]$/.test(x));
    const dup = sentences.filter((x, i) => sentences.indexOf(x) !== i);
    if (dup.length) f.push(`${desc(r)} says the same thing twice: "${dup[0].slice(0, 40)}"`);
    const keyMentions = (text.match(/Bus Tracker key/g) || []).length;
    if (keyMentions > 1) f.push(`${desc(r)} mentions the Bus Tracker key ${keyMentions} times`);
  }
  return { checked, failures: f, info: `regions ${regions.length}` };
}

/** List rows span their list: a row that shrinks to its text leaves the time or chevron floating mid-row. */
function rows() {
  const f = []; let checked = 0;
  for (const el of document.querySelectorAll('.arr-row, .stop-row, .res, .card-head, .opt, .toggle-row, .sk-row, .field, .note-card')) {
    if (!isShown(el)) continue;
    checked++;
    // the list's content width: its box minus its own padding (rows may run wider with negative margins)
    const ps = getComputedStyle(el.parentElement);
    const inner = el.parentElement.getBoundingClientRect().width - px(ps.paddingLeft) - px(ps.paddingRight) - px(ps.borderLeftWidth) - px(ps.borderRightWidth);
    const r = el.getBoundingClientRect();
    // a row sharing its line with a button (a saved route and its remove button) spans the line up to that button
    const inLine = ps.display.includes('flex') && !ps.flexDirection.startsWith('column');
    const sibs = inLine ? [...el.parentElement.children].filter(c => c !== el && isShown(c)) : [];
    const taken = sibs.reduce((s, c) => s + c.getBoundingClientRect().width, 0) + sibs.length * (px(ps.columnGap) || 0);
    if (r.width + taken + 0.5 < inner) f.push(`${desc(el)} is ${Math.round(r.width)}px wide in a ${Math.round(inner)}px list`);
  }
  return { checked, failures: f };
}

/** L1: the logo rendered at 16px keeps a visible hole in the ring (>= 2px) and strokes of at least 1px. */
export async function logo16() {
  const src = document.querySelector('.logo svg');
  if (!src) return { checked: 0, failures: ['no logo on this page'] };
  const clone = src.cloneNode(true);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); clone.setAttribute('width', '16'); clone.setAttribute('height', '16');
  const pick = (sel, el) => { const s = getComputedStyle(src.querySelector(sel)); el.setAttribute('fill', s.fill); el.setAttribute('stroke', s.stroke); el.setAttribute('stroke-width', s.strokeWidth); el.setAttribute('stroke-linecap', s.strokeLinecap); };
  pick('.plate', clone.querySelector('.plate')); pick('.mark', clone.querySelector('.mark')); pick('.stop', clone.querySelector('.stop'));
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(clone.outerHTML);
  await img.decode();
  const cv = document.createElement('canvas'); cv.width = 16; cv.height = 16;
  const g = cv.getContext('2d'); g.drawImage(img, 0, 0, 16, 16);
  const d = g.getImageData(0, 0, 16, 16).data;
  const plate = parseColor(getComputedStyle(src.querySelector('.plate')).fill), ink = parseColor(getComputedStyle(src.querySelector('.mark')).stroke);
  const t = (x, y) => { const i = (y * 16 + x) * 4; const L = lum({ r: d[i], g: d[i + 1], b: d[i + 2] }); return (L - lum(ink)) / (lum(plate) - lum(ink)); };
  // the ring's rows (centre y 13.5/32*16 = 6.75): how much plate shows between its two sides, in pixels of
  // coverage (a pixel half covered counts 0.5), so a 1.2px hole can't pass as 2 whole pixels
  let hole = 0;
  for (const y of [6, 7]) {
    const row = Array.from({ length: 16 }, (_, x) => Math.min(1, Math.max(0, t(x, y))));
    const ink = row.map((v, x) => (v < 0.5 ? x : -1)).filter(x => x >= 8);
    if (ink.length < 2) continue;
    // the gap between the left stroke run and the right stroke run
    let l = ink[0]; while (ink.includes(l + 1)) l++;
    const r = ink.find(x => x > l + 1);
    if (r == null) continue;
    let sum = 0; for (let x = l; x <= r; x++) sum += row[x];
    hole = Math.max(hole, sum);
  }
  hole = Math.round(hole * 10) / 10;
  let line = 0; for (let y = 8; y < 15; y++) if (t(5, y) <= 0.5) line++; // the level part of the line at x 10/32
  const f = [];
  if (hole < 2) f.push(`ring opening at 16px is ${hole}px`);
  if (line < 1) f.push(`line at 16px is ${line}px`);
  return { checked: 2, failures: f, info: `16px: ring opening ${hole}px, line ${line}px` };
}

// ---- runner -------------------------------------------------------------------------------------------------------
const CHECKS = { fonts, typeScale, radii, targets, contrast, boundaries, icons, surfaces, textRules, states, content, rows };
const wait = ms => new Promise(r => setTimeout(r, ms));
/** Lets finite transitions end (a hidden preview pane doesn't advance them on its own). Endless ones are left
 *  running so the motion check, which runs first, can see them. */
function settle() {
  for (const a of document.getAnimations()) {
    try { if (a.effect.getTiming().iterations !== Infinity) a.finish(); } catch { /* already gone */ }
  }
}
export function audit(label) {
  const out = {};
  try { out.motion = motion(); } catch (e) { out.motion = { checked: 0, failures: [`threw: ${e.message}`] }; }
  settle();
  for (const [k, fn] of Object.entries(CHECKS)) {
    try { out[k] = fn(); } catch (e) { out[k] = { checked: 0, failures: [`threw: ${e.message}`] }; }
  }
  (window.__audit = window.__audit || []).push({ label, out });
  return Object.fromEntries(Object.entries(out).map(([k, r]) => [k, `${r.checked > 0 && !r.failures.length ? 'PASS' : r.checked === 0 ? 'NOT RUN' : 'FAIL'} ${r.checked}${r.info ? ' (' + r.info + ')' : ''}${r.failures.length ? ': ' + r.failures.slice(0, 4).join(' | ') : ''}`]));
}
// ---- a tour of the map app's screens (index.html), auditing each ----------------------------------------------------
const $ = s => document.querySelector(s);
function typeInto(input, text) { input.focus(); input.value = text; input.dispatchEvent(new Event('input', { bubbles: true })); }
/** Records that a screen the tour meant to audit never appeared: that is "did not run", never a pass. */
function missed(label, why) {
  (window.__audit = window.__audit || []).push({ label, out: { screens: { checked: 0, failures: [`did not open: ${why}`] } } });
}
const sheetTitle = () => (document.querySelector('#sheet.open .sh-title') || {}).textContent || '';
const STOP = 1908;            // Clark & Dickens, northbound (routes 22, 36)
const STATION = 40380;        // Clark/Lake

export async function tour(theme) {
  const gt = window.__gt;
  if (!gt) throw new Error('window.__gt is only set on localhost');
  const done = [];
  // open a screen, prove it is the one meant, audit it, then scroll what scrolls a screen at a time and audit again
  const step = async (name, fn, expect, ms = 1500) => {
    await fn(); await wait(ms);
    if (!expect()) { missed(`${name}, ${theme}`, name); return; }
    audit(`${name}, ${theme}`); done.push(name);
    const sc = [...document.querySelectorAll('#sheet-body, .page:not([hidden]) .page-body, #results')].find(el => isShown(el) && el.scrollHeight > el.clientHeight + 4);
    if (!sc) return;
    for (let i = 1; i <= 8 && sc.scrollTop + sc.clientHeight < sc.scrollHeight - 2; i++) {
      sc.scrollTop += sc.clientHeight * 0.8; await wait(150);
      audit(`${name} scrolled ${i}, ${theme}`); done.push(`${name} scrolled ${i}`);
    }
    sc.scrollTop = 0;
  };
  const home = async () => {
    if (!$('#page-settings').hidden) $('#settings-back').click();
    document.querySelector('#tabs [data-tab="map"]').click();
    const close = document.querySelector('#sheet.open [data-act="close"]'); if (close) close.click();
    $('#q').value = ''; $('#q').dispatchEvent(new Event('input', { bubbles: true })); $('#q').blur();
    await wait(300);
  };
  await home();
  gt.tmap.map.jumpTo({ center: [-87.668, 41.872], zoom: 12 });
  await step('map', async () => {}, () => !document.querySelector('#sheet.open') && $('#page-nearby').hidden);
  await step('station sheet', async () => gt.actions.openStation(STATION, { fly: false }), () => sheetTitle() === 'Clark/Lake');
  await step('bus stop sheet', async () => gt.actions.openStop(STOP, { fly: false }), () => sheetTitle() === 'Clark & Dickens');
  const train = [...gt.fleet.v.keys()].find(k => k.startsWith('T-'));
  await step('vehicle sheet', async () => train && gt.actions.selectVehicle(train, { fly: false }), () => !!document.querySelector('#sheet.open .vehicle-badge'), 3000);
  await step('layers sheet', async () => { $('#btn-layers').click(); }, () => sheetTitle() === 'On the map');
  // a switch in its off state (then back on)
  const sw = document.querySelector('#sheet-body .switch.on[data-act="busNearby"]');
  await step('layers sheet, a switch off', async () => sw && sw.click(), () => !!document.querySelector('#sheet-body .switch:not(.on)'), 600);
  const back = document.querySelector('#sheet-body .switch:not(.on)[data-act="busNearby"]'); if (back) back.click();
  await home();
  await step('search results', async () => typeInto($('#q'), 'clark'), () => !!document.querySelector('#results:not([hidden]) .res'));
  await step('search, nothing found', async () => typeInto($('#q'), 'zzqx'), () => !!document.querySelector('#results:not([hidden]) .empty'));
  await home();
  await step('nearby', async () => document.querySelector('#tabs [data-tab="nearby"]').click(), () => !$('#page-nearby').hidden && !!document.querySelector('#nearby-body .card'), 4000);
  await step('saved', async () => document.querySelector('#tabs [data-tab="saved"]').click(), () => !$('#page-saved').hidden, 3000);
  await step('settings', async () => $('#btn-settings').click(), () => !$('#page-settings').hidden);
  await home();
  return done;
}
/** The Trip tab: empty, suggestions while typing, routes, one route's steps, the route on the map, saved trips.
 *  Asks Transitous for one route search and a couple of address searches: keep runs few (its usage policy). */
export async function tripTour(theme) {
  const gt = window.__gt;
  const done = [];
  const step = async (name, fn, expect, ms = 1500) => {
    await fn(); await wait(ms);
    if (!expect()) { missed(`${name}, ${theme}`, name); return; }
    audit(`${name}, ${theme}`); done.push(name);
  };
  const pick = async (sel, text, list) => {
    typeInto($(sel), text); await wait(1800);
    const first = document.querySelector(`${list} .sg`); if (first) first.click(); await wait(400);
  };
  document.querySelector('#tabs [data-tab="trip"]').click(); await wait(300);
  await step('trip, start', async () => {}, () => !$('#page-trip').hidden);
  await step('trip, suggestions', async () => typeInto($('#trip-from'), 'Belmont'), () => !$('#trip-from-list').hidden && !!document.querySelector('#trip-from-list .sg'), 2200);
  const first = document.querySelector('#trip-from-list .sg'); if (first) first.click(); await wait(300);
  await step('trip, routes', async () => pick('#trip-to', 'Clark/Lake', '#trip-to-list'), () => !!document.querySelector('#trip-out .itin'), 6000);
  await step('trip, one route', async () => { const c = document.querySelector('#trip-out .itin'); if (c) c.click(); }, () => !!document.querySelector('#trip-out .trip-detail'), 1500);
  await step('trip, save with a note', async () => { const b = document.querySelector('[data-act="trip-save"]'); if (b) b.click(); }, () => !$('#trip-save').hidden, 400);
  await step('trip, on the map', async () => { const b = document.querySelector('[data-act="trip-map"]'); if (b) b.click(); }, () => (document.querySelector('#sheet.open .sh-title') || {}).textContent === 'Your trip', 2500);
  if (gt) { const c = document.querySelector('#sheet.open [data-act="close"]'); if (c) c.click(); }
  return done;
}

/** Nearby with nothing around (the middle of the lake): the empty state. */
export async function emptyNearby(theme) {
  const gt = window.__gt;
  document.querySelector('#tabs [data-tab="map"]').click();
  gt.tmap.map.jumpTo({ center: [-87.3, 41.95], zoom: 12 });
  await wait(300);
  document.querySelector('#tabs [data-tab="nearby"]').click();
  await wait(1500);
  const shown = !!document.querySelector('#nearby-body .empty-state');
  if (!shown) missed(`nearby empty, ${theme}`, 'no empty state'); else audit(`nearby empty, ${theme}`);
  document.querySelector('#tabs [data-tab="map"]').click();
  gt.tmap.map.jumpTo({ center: [-87.668, 41.872], zoom: 12 });
  return shown;
}
async function setBusKey(key) {
  $('#btn-settings').click(); await wait(400);
  const input = $('#bus-key'); input.value = key;
  document.querySelector('[data-act="saveKey"][data-kind="bus"]').click(); await wait(1500);
  $('#settings-back').click(); await wait(300);
}
/** B8: with the network slow, a loading region shows placeholder rows the height of real rows. */
export async function slowLoading() {
  const gt = window.__gt;
  await setBusKey('DEMO'); // the dev server answers the DEMO key with sample Bus Tracker data, over the network
  const real = window.fetch;
  let calls = 0;
  // the app asks for 'api/...' relative to the page
  window.fetch = (u, o) => (/(^|\/)api\//.test(String(u)) ? (calls++, wait(4000).then(() => real(u, o))) : real(u, o));
  try {
    gt.actions.openStop(STOP, { fly: false });
    await wait(600); settle();
    if (sheetTitle() !== 'Clark & Dickens') return { checked: 0, failures: ['the stop sheet did not open'] };
    const rows = [...document.querySelectorAll('#sheet-body .sk-row')];
    const heights = rows.map(r => Math.round(r.getBoundingClientRect().height));
    const f = [];
    if (!calls) f.push('no network request was made, so nothing was slow');
    if (!rows.length) f.push('no placeholder rows while loading');
    for (const h of heights) if (h < 48) f.push(`placeholder row only ${h}px tall`);
    return { checked: rows.length, failures: f, info: `requests held ${calls}; placeholder rows ${heights.join(', ')}px` };
  } finally { window.fetch = real; }
}
/** The bus screens with sample data (DEMO key): stop arrivals, a bus's own sheet, Nearby bus stops. */
export async function busTour(theme) {
  const gt = window.__gt;
  if (!String((JSON.parse(localStorage.getItem('getthere:v1') || '{}').busKey) || '').trim()) await setBusKey('DEMO');
  const done = [];
  gt.actions.openStop(STOP, { fly: false }); await wait(2500);
  if (sheetTitle() === 'Clark & Dickens' && document.querySelector('#sheet-body .arr-row')) { audit(`bus stop arrivals (demo), ${theme}`); done.push('stop'); } else missed(`bus stop arrivals (demo), ${theme}`, 'no arrival rows');
  // demo buses appear once the bus poller has asked for the routes on screen (zoomed in on Clark Street)
  gt.tmap.map.jumpTo({ center: [-87.6313, 41.9085], zoom: 15.5 });
  for (let i = 0; i < 40 && ![...gt.fleet.v.keys()].some(k => k.startsWith('B-')); i++) await wait(500);
  const bus = [...gt.fleet.v.keys()].find(k => k.startsWith('B-'));
  if (bus) { gt.actions.selectVehicle(bus, { fly: false }); await wait(2500); }
  if (document.querySelector('#sheet.open .vehicle-badge')) { audit(`bus sheet (demo), ${theme}`); done.push('bus'); } else missed(`bus sheet (demo), ${theme}`, 'no demo bus reached the map in 20 s');
  gt.tmap.map.jumpTo({ center: [-87.6313, 41.9085], zoom: 15 }); // Clark & Division: bus stops all around
  document.querySelector('#tabs [data-tab="nearby"]').click(); await wait(4000);
  if (document.querySelector('#nearby-body .route-chip')) { audit(`nearby with bus times (demo), ${theme}`); done.push('nearby'); } else missed(`nearby with bus times (demo), ${theme}`, 'no bus stops listed');
  document.querySelector('#tabs [data-tab="map"]').click(); await wait(300);
  return done;
}
export const clearBusKey = () => setBusKey('');

/** Proves each in-page check can fail: breaks the page one way per check, runs that check, expects a NEW failure,
 *  then undoes the breakage. Run it on the map with nothing open (it opens Settings itself for the edge check). */
export async function selftest() {
  const css = text => { const st = document.createElement('style'); st.textContent = text; document.head.appendChild(st); return () => st.remove(); };
  const node = (parent, html) => { const t = document.createElement('template'); t.innerHTML = html; const el = t.content.firstElementChild; parent.appendChild(el); return () => el.remove(); };
  const cases = [
    ['fonts', 'a system font on the body', () => css('body { font-family: system-ui !important; }')],
    ['typeScale', 'an off-scale size', () => css('.live { font-size: 15.5px !important; }')],
    ['typeScale', 'capitals on a small label', () => css('.tabs button span { text-transform: uppercase !important; }')],
    ['radii', 'a third radius', () => css('.fab { border-radius: 9px !important; }')],
    ['radii', 'a search bar corner the logo no longer follows', () => css('.search { border-radius: 16px !important; }')],
    ['targets', 'a 40px button', () => css('#btn-settings { width: 40px !important; height: 40px !important; }')],
    ['contrast', 'grey text', () => css('#live-text { color: #7A7A7A !important; }')],
    ['icons', 'an icon at a fourth size', () => css('.fab svg { width: 30px !important; height: 30px !important; }')],
    ['surfaces', 'an edge plus a wide soft shadow', () => css('.fab { box-shadow: 0 0 0 1px #888, 0 10px 30px rgba(0,0,0,.4) !important; }')],
    ['surfaces', 'a glass blur', () => css('.search { backdrop-filter: blur(8px) !important; }')],
    ['motion', 'a layout transition', () => css('.fab { transition: width .3s !important; }')],
    ['motion', 'an endless pulse', () => css('@keyframes gt-st { 50% { opacity: .5; } } #live-label { animation: gt-st 1s infinite; }')],
    ['textRules', 'proportional figures', () => css('body { font-variant-numeric: normal !important; }')],
    ['states', 'a button with no pressed state', () => node(document.body, '<button class="gt-st" style="position:fixed;top:300px;left:150px;width:60px;height:60px;z-index:99">x</button>')],
    ['states', 'a selected tab screen readers cannot hear', () => { const b = document.querySelector('#tabs button.on'); const v = b.getAttribute('aria-current'); b.removeAttribute('aria-current'); return () => b.setAttribute('aria-current', v); }],
    ['content', 'a middle-dot meta line', () => node(document.querySelector('.top'), '<span style="pointer-events:auto">Live · 93 trains</span>')],
    ['rows', 'a list row that shrinks to its text', () => css('.res, .arr-row, .stop-row, .opt, .card-head { width: 50% !important; } .stops, .arr { display: block !important; }')],
  ];
  const out = [];
  // open something with rows for the rows case
  window.__gt && window.__gt.actions.openStation(40380, { fly: false }); await wait(800); settle();
  for (const [check, what, breakIt] of cases) {
    const base = new Set(CHECKS[check] ? CHECKS[check]().failures : motion().failures);
    const undo = breakIt(); await wait(120);
    const r = check === 'motion' ? motion() : CHECKS[check]();
    undo(); await wait(60);
    const fresh = r.failures.filter(x => !base.has(x));
    out.push(`${fresh.length ? 'went red ' : 'STAYED GREEN'}  ${check} with ${what}${fresh.length ? ' -> ' + fresh[0] : ''}`);
  }
  // control edges and the logo at 16px
  const close = document.querySelector('#sheet.open [data-act="close"]'); if (close) close.click();
  $('#btn-settings').click(); await wait(500);
  const b0 = new Set(boundaries().failures); const undo = css('.seg { box-shadow: inset 0 0 0 1px var(--rule) !important; }'); await wait(100);
  const rb = boundaries(); undo(); const fb = rb.failures.filter(x => !b0.has(x));
  out.push(`${fb.length ? 'went red ' : 'STAYED GREEN'}  boundaries with a faint segmented-control edge${fb.length ? ' -> ' + fb[0] : ''}`);
  $('#settings-back').click(); await wait(300);
  const l0 = (await logo16()).failures.length; const undoL = css('.logo .stop { stroke-width: 6 !important; }'); await wait(100);
  const rl = await logo16(); undoL();
  out.push(`${rl.failures.length > l0 ? 'went red ' : 'STAYED GREEN'}  logo16 with a ring stroke that fills the hole${rl.failures.length > l0 ? ' -> ' + rl.failures[0] : ''}`);
  return out;
}

/** Copies the prefers-reduced-motion rules in unconditionally (the in-app browser can't emulate the setting). */
export function simulateReducedMotion() {
  let n = 0; const css = [];
  for (const sheet of document.styleSheets) {
    let rules; try { rules = sheet.cssRules; } catch { continue; }
    for (const r of rules) if (r.media && /prefers-reduced-motion:\s*reduce/.test(r.media.mediaText)) for (const x of r.cssRules) { css.push(x.cssText); n++; }
  }
  const st = document.createElement('style'); st.id = 'rm-sim'; st.textContent = css.join('\n'); document.head.appendChild(st);
  return n;
}
export function summary() {
  const all = {};
  for (const { label, out } of window.__audit || []) for (const [k, r] of Object.entries(out)) {
    const a = (all[k] = all[k] || { checked: 0, failures: new Set(), screens: 0 });
    a.checked += r.checked; a.screens++;
    for (const x of r.failures) a.failures.add(`[${label}] ${x}`);
  }
  return Object.fromEntries(Object.entries(all).map(([k, a]) => [k, { status: a.checked === 0 ? 'NOT RUN' : a.failures.size ? 'FAIL' : 'PASS', checked: a.checked, screens: a.screens, failures: [...a.failures].slice(0, 30), more: Math.max(0, a.failures.size - 30) }]));
}
