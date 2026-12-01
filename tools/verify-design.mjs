#!/usr/bin/env node
/*
 * Design checks for GetThere that need no browser (run after any visual change):
 *
 *   node tools/verify-design.mjs [--skills <dir with the skill files>] [--snapshot <dir>] [--manifest <changes.json>]
 *   node tools/verify-design.mjs --selftest      breaks each check on purpose and shows it go red
 *
 * The checks that need a rendered page (contrast as drawn, hit areas, radii, motion) are in tools/ui-audit.js.
 * Every check reports how many things it looked at. A check that looked at nothing is a failure, not a pass:
 * "ran and found nothing wrong" and "did not run" must never look the same.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAIN = path.join(ROOT, 'android', 'app', 'src', 'main');
const WEB = path.join(MAIN, 'assets', 'web');
const RES = path.join(MAIN, 'res');
const KT = path.join(MAIN, 'java', 'com', 'getthere', 'app');

const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const read = p => fs.readFileSync(p, 'utf8');
const dirFiles = (d, ext) => Object.fromEntries(fs.readdirSync(d).filter(f => f.endsWith(ext)).map(f => [f, read(path.join(d, f))]));

// the design's own numbers (DESIGN.md): checks compare the code against these
export const SCALE = [12, 14, 17, 20, 24, 29, 35, 42];
const MOTION_OK = ['transform', 'opacity', 'visibility'];

// ---- the files the checks read (loaded once, so the self-test can swap in broken copies) ------------------------
function loadSources() {
  return {
    appCss: read(path.join(WEB, 'css', 'app.css')),
    widgetCss: read(path.join(WEB, 'css', 'widget.css')),
    indexHtml: read(path.join(WEB, 'index.html')),
    widgetHtml: read(path.join(WEB, 'widget.html')),
    js: dirFiles(path.join(WEB, 'js'), '.js'),
    trackKt: read(path.join(KT, 'widget', 'Track.kt')),
    mainKt: read(path.join(KT, 'MainActivity.kt')),
    setupKt: read(path.join(KT, 'widget', 'WidgetSetupActivity.kt')),
    bgDark: read(path.join(RES, 'drawable', 'widget_bg_dark.xml')),
    bgLight: read(path.join(RES, 'drawable', 'widget_bg_light.xml')),
    drawables: dirFiles(path.join(RES, 'drawable'), '.xml'),
    layouts: dirFiles(path.join(RES, 'layout'), '.xml'),
    colorsDay: read(path.join(RES, 'values', 'colors.xml')),
    colorsNight: read(path.join(RES, 'values-night', 'colors.xml')),
    rail: read(path.join(WEB, 'data', 'rail.json')),
    designMd: fs.existsSync(path.join(ROOT, 'DESIGN.md')) ? read(path.join(ROOT, 'DESIGN.md')) : '',
  };
}

// ---- helpers ------------------------------------------------------------------------------------------------------
/** Custom properties defined in each top-level rule whose selector mentions :root, keyed by selector text. */
function tokenBlocks(css) {
  const out = [];
  const re = /([^{}]*:root[^{}]*)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css))) {
    const vars = {};
    for (const d of m[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) vars[d[1]] = d[2].trim();
    out.push({ selector: m[1].trim().replace(/\s+/g, ' '), vars });
  }
  return out;
}
/** Resolved token values for one theme ('dark' | 'light'), base values included. */
function themeTokens(css, which) {
  const t = {};
  for (const b of tokenBlocks(css)) {
    const isLight = /data-theme="light"/.test(b.selector);
    const isDark = /data-theme="dark"/.test(b.selector) || /^:root\s*,/.test(b.selector);
    if (!isLight && !isDark) Object.assign(t, b.vars);
    else if ((which === 'light') === isLight) Object.assign(t, b.vars);
  }
  return t;
}
function hexToRgb(h) {
  const s = h.replace('#', '');
  const full = s.length === 3 ? s.split('').map(c => c + c).join('') : s.length === 8 ? s.slice(2) : s.slice(0, 6);
  return [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16));
}
function luminance([r, g, b]) {
  const f = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
export function contrast(a, b) {
  const [l1, l2] = [luminance(hexToRgb(a)), luminance(hexToRgb(b))].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}
const inkOn = c => (contrast(c, '#FFFFFF') >= contrast(c, '#121212') ? '#FFFFFF' : '#121212');
const lineOf = (text, i) => text.slice(0, i).split('\n').length;
/** CSS declarations "prop: value" with the selector of their rule, comments removed. */
function declarations(css, prop) {
  const out = [];
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '));
  for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const d of m[2].matchAll(new RegExp(`(?:^|;|\\s)(${prop})\\s*:\\s*([^;]+)`, 'g'))) {
      out.push({ selector: m[1].trim().split('\n').pop().trim(), value: d[2].trim(), line: lineOf(clean, m.index + m[0].indexOf(d[0])) });
    }
  }
  return out;
}
/** The text-producing parts of a source file: JS strings/templates, HTML text, Kotlin strings, XML text attrs. */
function uiStrings(name, text) {
  if (name.endsWith('.js')) return [...text.matchAll(/(`(?:[^`\\]|\\.)*`|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")/g)].map(m => [m[0], lineOf(text, m.index)]);
  if (name.endsWith('.kt')) return [...text.matchAll(/"(?:[^"\\\n]|\\.)*"/g)].map(m => [m[0], lineOf(text, m.index)]);
  if (name.endsWith('.xml')) return [...text.matchAll(/android:(?:text|label|description|contentDescription)="[^"]*"|<string[^>]*>[^<]*<\/string>/g)].map(m => [m[0], lineOf(text, m.index)]);
  return [...text.replace(/<svg[\s\S]*?<\/svg>/g, s => s.replace(/[^\n]/g, ' ')).matchAll(/>[^<]+</g)].map(m => [m[0], lineOf(text, m.index)]);
}

// ---- checks ---------------------------------------------------------------------------------------------------------
// Each returns { checked: n, failures: [strings] }.

/** Every var(--x) used in CSS, HTML and JS resolves in both themes; both themes define the same theme tokens. */
function checkTokens(S) {
  const blocks = [...tokenBlocks(S.appCss), ...tokenBlocks(S.widgetCss)];
  const dark = {}, light = {}, base = {};
  for (const b of blocks) {
    const isLight = /data-theme="light"/.test(b.selector);
    const isDark = /data-theme="dark"/.test(b.selector) || /^:root\s*,/.test(b.selector);
    if (isLight) Object.assign(light, b.vars);
    else if (isDark) Object.assign(dark, b.vars);
    else Object.assign(base, b.vars);
  }
  const failures = [];
  const used = new Set();
  const sources = { 'app.css': S.appCss, 'widget.css': S.widgetCss, 'index.html': S.indexHtml, 'widget.html': S.widgetHtml, ...S.js };
  // Properties a template sets on the element itself (style="--c:#C60C30") are defined where they are used.
  const inline = new Set();
  for (const text of Object.values(sources)) for (const m of text.matchAll(/style="[^"]*?(--[\w-]+)\s*:/g)) inline.add(m[1]);
  for (const text of Object.values(sources)) for (const m of text.matchAll(/style="--[\w-]+:[^"]*;(--[\w-]+)\s*:/g)) inline.add(m[1]);
  for (const [name, text] of Object.entries(sources)) {
    for (const m of text.matchAll(/var\((--[\w-]+)(\s*,[^)]*)?\)/g)) {
      used.add(m[1]);
      if (inline.has(m[1])) continue;
      const fallback = !!m[2];
      // set at runtime (safe-area insets from the Android shell, sheet height) are allowed with a fallback
      const runtime = /^--(safe-[tblr]|sheet-h)$/.test(m[1]);
      const inDark = m[1] in base || m[1] in dark;
      const inLight = m[1] in base || m[1] in light;
      if (!(inDark && inLight) && !(runtime && (fallback || m[1] in base))) failures.push(`${name}: var(${m[1]}) is not defined for ${!inDark ? 'dark' : 'light'}`);
    }
  }
  for (const k of Object.keys(dark)) if (!(k in light) && !(k in base)) failures.push(`token ${k} is set for dark but not light`);
  for (const k of Object.keys(light)) if (!(k in dark) && !(k in base)) failures.push(`token ${k} is set for light but not dark`);
  return { checked: used.size, failures: [...new Set(failures)] };
}

/** Every icon a page uses exists exactly once in that page's sprite. */
function checkIcons(S) {
  const failures = [];
  let checked = 0;
  const sprite = html => {
    const ids = [...html.matchAll(/<symbol id="(i-[\w-]+)"/g)].map(m => m[1]);
    const dup = ids.filter((x, i) => ids.indexOf(x) !== i);
    return { set: new Set(ids), dup };
  };
  const pages = [
    { name: 'index.html', html: S.indexHtml, js: ['main.js', 'screens.js', 'ui.js', 'map.js', 'trippage.js', 'tripview.js', 'places.js'] },
    { name: 'widget.html', html: S.widgetHtml, js: ['widget.js', 'tripview.js', 'places.js'] },
  ];
  for (const p of pages) {
    const { set, dup } = sprite(p.html);
    for (const d of dup) failures.push(`${p.name}: symbol ${d} is defined more than once`);
    const refs = new Set([...p.html.matchAll(/href="#(i-[\w-]+)"/g)].map(m => m[1]));
    for (const f of p.js) for (const m of (S.js[f] || '').matchAll(/icon\('([\w-]+)'/g)) refs.add('i-' + m[1]);
    // icon names kept in a table (places.js: const ICONS = { here: 'locate', ... })
    for (const f of p.js) for (const m of (S.js[f] || '').matchAll(/ICONS\s*=\s*\{([^}]*)\}/g)) for (const v of m[1].matchAll(/'([\w-]+)'/g)) refs.add('i-' + v[1]);
    for (const r of refs) { checked++; if (!set.has(r)) failures.push(`${p.name}: icon ${r} is used but has no <symbol>`); }
  }
  return { checked, failures };
}

/** Token pairs meet WCAG AA in both themes (4.5:1 text, 3:1 control edges); ink on every line colour reaches 4.5:1. */
function checkContrast(S) {
  const pairs = [
    // [foreground token, background token, minimum]
    ['--text', '--bg', 4.5], ['--text', '--surface', 4.5], ['--text', '--surface-2', 4.5], ['--text', '--surface-3', 4.5],
    ['--text-2', '--bg', 4.5], ['--text-2', '--surface', 4.5], ['--text-2', '--surface-2', 4.5], ['--text-2', '--surface-3', 4.5],
    ['--text-3', '--bg', 4.5], ['--text-3', '--surface', 4.5], ['--text-3', '--surface-2', 4.5],
    ['--ink-on-solid', '--solid', 4.5], ['--bus-ink', '--bus-bg', 4.5],
    ['--warn', '--surface', 4.5], ['--danger', '--surface', 4.5], ['--danger', '--bg', 4.5],
    ['--border-2', '--bg', 3], ['--border-2', '--surface', 3], ['--border-2', '--surface-2', 3],
  ];
  const failures = [];
  let checked = 0;
  for (const which of ['dark', 'light']) {
    const t = themeTokens(S.appCss, which);
    for (const [fg, bg, min] of pairs) {
      const a = t[fg], b = t[bg];
      if (!a || !b || !/^#[0-9a-f]{6}$/i.test(a) || !/^#[0-9a-f]{6}$/i.test(b)) { failures.push(`${which}: ${fg} on ${bg} is not a plain #rrggbb pair (${a} / ${b})`); continue; }
      checked++;
      const c = contrast(a, b);
      if (c < min) failures.push(`${which}: ${fg} ${a} on ${bg} ${b} is ${c.toFixed(2)}:1, needs ${min}:1`);
    }
  }
  // the line colours (day from rail.json, night shades from map.js) with the ink the app puts on them
  let lines = [];
  try { lines = JSON.parse(S.rail).lines; } catch { failures.push('rail.json: no line colours'); }
  const night = {}; for (const m of (/NIGHT_SHADE = \{([^}]*)\}/.exec(S.js['map.js'] || '') || [, ''])[1].matchAll(/(\w+): '(#[0-9A-Fa-f]{6})'/g)) night[m[1]] = m[2];
  for (const l of lines) for (const c of [l.color, night[l.id]].filter(Boolean)) {
    checked++;
    const r = contrast(c, inkOn(c));
    if (r < 4.5) failures.push(`${l.id} ${c}: best ink only ${r.toFixed(2)}:1`);
  }
  // widget picture: text and secondary text on the widget card
  for (const m of S.trackKt.matchAll(/val (text|sub) = if \(dark\) 0x([0-9A-Fa-f]{8})\.toInt\(\) else 0x([0-9A-Fa-f]{8})/g)) {
    const card = /val card = if \(dark\) 0x([0-9A-Fa-f]{8})\.toInt\(\) else 0x([0-9A-Fa-f]{8})/.exec(S.trackKt);
    if (!card) { failures.push('Track.kt: card colour not found'); break; }
    for (const [i, which] of [[2, 'dark'], [3, 'light']]) {
      checked++;
      const c = contrast('#' + m[i].slice(2), '#' + card[i - 1].slice(2));
      if (c < 4.5) failures.push(`widget ${which}: ${m[1]} on card is ${c.toFixed(2)}:1, needs 4.5:1`);
    }
  }
  return { checked, failures };
}

/** The widget picture's card colour is the widget background's colour (else stop "holes" show as rings). */
function checkWidgetCard(S) {
  const card = /val card = if \(dark\) 0x([0-9A-Fa-f]{8})\.toInt\(\) else 0x([0-9A-Fa-f]{8})/.exec(S.trackKt);
  const solid = x => (/<solid android:color="#([0-9A-Fa-f]{8})"/.exec(x) || [])[1];
  const d = solid(S.bgDark), l = solid(S.bgLight);
  if (!card || !d || !l) return { checked: 0, failures: ['could not read the colours'] };
  const failures = [];
  if (card[1].toUpperCase() !== d.toUpperCase()) failures.push(`dark: Track.kt card ${card[1]} vs widget_bg_dark ${d}`);
  if (card[2].toUpperCase() !== l.toUpperCase()) failures.push(`light: Track.kt card ${card[2]} vs widget_bg_light ${l}`);
  return { checked: 2, failures };
}

/** B5 one closed set: the same role has the same value in the web screens, the widgets and the native shell. */
function checkSharedValues(S) {
  const failures = []; let checked = 0;
  const same = (what, a, b) => { checked++; if (!a || !b || a.toUpperCase() !== b.toUpperCase()) failures.push(`${what}: ${a} vs ${b}`); };
  const kt = (name) => { const m = new RegExp(`val ${name} = if \\(dark\\) 0x([0-9A-Fa-f]{8})\\.toInt\\(\\) else 0x([0-9A-Fa-f]{8})`).exec(S.trackKt); return m ? ['#' + m[1].slice(2), '#' + m[2].slice(2)] : [null, null]; };
  const roles = { card: '--surface', text: '--text', sub: '--text-2', chip: '--surface-3' };
  const D = themeTokens(S.appCss, 'dark'), L = themeTokens(S.appCss, 'light');
  for (const [k, token] of Object.entries(roles)) { const [d, l] = kt(k); same(`widget ${k} (dark) = ${token}`, d, D[token]); same(`widget ${k} (light) = ${token}`, l, L[token]); }
  // night shades: map.js and Track.kt
  const nightJs = Object.fromEntries([...((/NIGHT_SHADE = \{([^}]*)\}/.exec(S.js['map.js'] || '') || [, ''])[1]).matchAll(/(\w+): '(#[0-9A-Fa-f]{6})'/g)].map(m => [m[1], m[2]]));
  const nightKt = Object.fromEntries([...((/NIGHT = mapOf\(([^)]*)\)/.exec(S.trackKt) || [, ''])[1]).matchAll(/"(\w+)" to "(#[0-9A-Fa-f]{6})"/g)].map(m => [m[1], m[2]]));
  for (const k of new Set([...Object.keys(nightJs), ...Object.keys(nightKt)])) same(`night ${k}: map.js vs Track.kt`, nightJs[k], nightKt[k]);
  // day line colours: rail.json vs Track.kt
  let lines = []; try { lines = JSON.parse(S.rail).lines; } catch { /* reported by contrast */ }
  const linesKt = Object.fromEntries([...((/LINES = mapOf\(([\s\S]*?)\)\n/.exec(S.trackKt) || [, ''])[1]).matchAll(/"(\w+)" to "(#[0-9A-Fa-f]{6})"/g)].map(m => [m[1], m[2]]));
  for (const l of lines) same(`${l.id}: rail.json vs Track.kt`, l.color, linesKt[l.id]);
  // window backgrounds: native shell vs --bg
  const hex = (re, t) => (re.exec(t) || [])[1];
  same('MainActivity dark bg', hex(/DARK_BG = Color\.parseColor\("(#[0-9A-Fa-f]{6})"\)/, S.mainKt), D['--bg']);
  same('MainActivity light bg', hex(/LIGHT_BG = Color\.parseColor\("(#[0-9A-Fa-f]{6})"\)/, S.mainKt), L['--bg']);
  same('setup screen dark bg', hex(/if \(dark\) "(#[0-9A-Fa-f]{6})"/, S.setupKt), D['--bg']);
  same('setup screen light bg', hex(/else "(#[0-9A-Fa-f]{6})"\)/, S.setupKt), L['--bg']);
  same('values-night window_bg', hex(/name="window_bg">(#[0-9A-Fa-f]{6})</, S.colorsNight), D['--bg']);
  same('values window_bg', hex(/name="window_bg">(#[0-9A-Fa-f]{6})</, S.colorsDay), L['--bg']);
  return { checked, failures };
}

/** D2 one type scale (ratio 1.2 from 14px, at most 8 steps) used by the web screens and the widgets. */
function checkTypeScale(S) {
  const failures = []; let checked = 0;
  const base = themeTokens(S.appCss, 'dark');
  const steps = Object.entries(base).filter(([k]) => /^--fs-\d$/.test(k)).map(([k, v]) => [k, parseFloat(v)]);
  checked++;
  if (steps.length > 8 || steps.length < 4) failures.push(`${steps.length} type sizes defined`);
  const want = [-1, 0, 1, 2, 3, 4, 5, 6].map(k => Math.round(14 * 1.2 ** k));
  for (const [k, v] of steps) { checked++; if (!want.includes(v)) failures.push(`${k} = ${v}px is not a step of 14 x 1.2^n (${want.join(', ')})`); }
  for (const [name, css] of [['app.css', S.appCss], ['widget.css', S.widgetCss]]) {
    for (const d of declarations(css, 'font-size')) {
      checked++;
      if (!/^var\(--fs-\d\)$/.test(d.value) && d.value !== 'inherit') failures.push(`${name}:${d.line} ${d.selector} font-size ${d.value}`);
    }
  }
  for (const [name, xml] of Object.entries(S.layouts)) {
    for (const m of xml.matchAll(/android:textSize="([\d.]+)sp"/g)) { checked++; if (!SCALE.includes(+m[1])) failures.push(`${name}: textSize ${m[1]}sp is not a scale step`); }
  }
  for (const m of S.trackKt.matchAll(/val (tagSize|nameSize) = ([\d.]+)f \* d/g)) { checked++; if (!SCALE.includes(+m[2])) failures.push(`Track.kt ${m[1]} ${m[2]}dp is not a scale step`); }
  return { checked, failures };
}

/** D3 corner radii: two sizes plus round (as tokens), nothing over 16. B1 small labels: no capitals, no tracking. */
function checkShapeAndCase(S) {
  const failures = []; let checked = 0;
  for (const [name, css] of [['app.css', S.appCss], ['widget.css', S.widgetCss]]) {
    for (const d of declarations(css, 'border-radius')) {
      checked++;
      for (const part of d.value.replace(/\s*!important$/, '').split(/\s+/)) {
        if (/^var\(--r-[sl]\)$|^0$|^50%$/.test(part)) continue;
        const v = parseFloat(part);
        if (!/px/.test(part) || v > 16) failures.push(`${name}:${d.line} ${d.selector} radius ${d.value}`);
      }
    }
    for (const d of declarations(css, 'text-transform')) { checked++; if (/uppercase|capitalize/.test(d.value)) failures.push(`${name}:${d.line} ${d.selector} text-transform ${d.value}`); }
    for (const d of declarations(css, 'letter-spacing')) { checked++; const em = /([\d.]+)em/.exec(d.value); if (!em || +em[1] > 0.03) failures.push(`${name}:${d.line} ${d.selector} letter-spacing ${d.value}`); }
  }
  for (const [name, xml] of Object.entries(S.drawables)) {
    for (const m of xml.matchAll(/android:radius="([\d.]+)dp"/g)) { checked++; if (+m[1] > 16) failures.push(`${name}: corner ${m[1]}dp`); }
  }
  // widget tags read like CTA signs: sentence case
  for (const m of S.trackKt.matchAll(/-> "([^"]+)"/g)) { checked++; if (/[A-Z]{2,}/.test(m[1])) failures.push(`Track.kt label in capitals: "${m[1]}"`); }
  return { checked, failures };
}

/** D6 / D7 / B3 motion: transitions move transform or opacity only; nothing loops; reduced motion fades, not zero. */
function checkMotion(S) {
  const failures = []; let checked = 0;
  for (const [name, css] of [['app.css', S.appCss], ['widget.css', S.widgetCss]]) {
    for (const d of declarations(css, 'transition')) {
      if (d.value === 'none') continue;
      for (const part of d.value.split(/,(?![^(]*\))/)) {
        checked++;
        const prop = part.trim().split(/\s+/)[0];
        if (!MOTION_OK.includes(prop)) failures.push(`${name}:${d.line} ${d.selector} transitions ${prop}`);
      }
    }
    for (const d of declarations(css, 'animation')) { checked++; if (/infinite/.test(d.value)) failures.push(`${name}:${d.line} ${d.selector} animates forever`); }
    // F5: a pressed control shrinks to exactly 0.96
    for (const d of declarations(css, 'transform')) {
      if (!/:active/.test(d.selector)) continue;
      for (const m of d.value.matchAll(/scale\(([\d.]+)\)/g)) { checked++; if (+m[1] !== 0.96) failures.push(`${name}:${d.line} ${d.selector} presses to ${m[1]}`); }
    }
    for (const m of css.matchAll(/@keyframes\s+([\w-]+)/g)) { checked++; if (!new RegExp(`animation[^;]*\\b${m[1]}\\b`).test(css)) failures.push(`${name}: @keyframes ${m[1]} is never used`); }
    const rm = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}/.exec(css);
    if (name === 'app.css') {
      checked++;
      if (!rm) failures.push('app.css: no prefers-reduced-motion block');
      else {
        if (/\*[^{]*\{[^}]*(animation|transition)-duration:[^}]*!important/.test(rm[1])) failures.push('reduced motion is a blanket zero-duration rule');
        if (!/\.sheet[^{]*\{[^}]*opacity/.test(rm[1])) failures.push('reduced motion: the sheet does not fade');
      }
    }
  }
  return { checked, failures };
}

/** The AI-default patterns the skills list, counted everywhere they could hide. */
export const SLOP = [
  { id: 'glass blur', re: /backdrop-filter/ },
  { id: 'gradient fill', re: /(linear|radial|conic)-gradient\(/ },
  { id: 'gradient in SVG or drawable', re: /<(gradient|linearGradient|radialGradient)\b/ },
  { id: 'system font as the face', re: /font-family:\s*(var\(--font\)|system-ui|-apple-system)[^;]*;/ },
  { id: 'bullet dot as an icon', re: /●/ },
  { id: 'emoji', re: /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}]/u },
  { id: 'pulsing glow ring', re: /@keyframes\s+(ping|pulse|glow)/ },
  { id: 'framework default colour', re: /#(3B82F6|2563EB|1D4ED8|60A5FA|111827|1F2937|374151|4B5563|6B7280|9CA3AF|0F172A|1E293B|334155|475569|64748B|94A3B8|6366F1|8B5CF6|A855F7|10B981|22C55E|14B8A6|06B6D4)\b|rgba?\(\s*(59,\s*130,\s*246|17,\s*24,\s*39|15,\s*23,\s*42)/i },
];
function checkSlop(S) {
  const files = {
    'app.css': S.appCss, 'widget.css': S.widgetCss, 'index.html': S.indexHtml, 'widget.html': S.widgetHtml,
    ...S.js, 'Track.kt': S.trackKt, ...S.drawables, ...S.layouts, ...(S.extra || {}),
  };
  const failures = [];
  let checked = 0;
  for (const [name, text] of Object.entries(files)) {
    if (!text.trim()) continue;                       // an empty file is not a file that passed
    const lines = text.split('\n');
    checked += lines.length;                           // lines scanned, each against every pattern
    for (const p of SLOP) lines.forEach((ln, i) => { if (p.re.test(ln)) failures.push(`${name}:${i + 1} ${p.id}: ${ln.trim().slice(0, 90)}`); });
  }
  return { checked, failures };
}

/** B2 / D8 copy: no text joined by middle dots, no arrows or symbols standing in for icons, in anything shown. */
function checkCopy(S) {
  const failures = []; let checked = 0;
  const files = { 'index.html': S.indexHtml, 'widget.html': S.widgetHtml, ...S.js, 'Track.kt': S.trackKt, 'WidgetViews.kt': S.extraViews || '', ...S.layouts };
  for (const [name, text] of Object.entries(files)) {
    for (const [s, line] of uiStrings(name, text)) {
      checked++;
      if (/·/.test(s)) failures.push(`${name}:${line} middle dot: ${s.slice(0, 60)}`);
      if (SYMBOL_ICON.test(s)) failures.push(`${name}:${line} symbol as icon: ${s.slice(0, 60)}`);
    }
  }
  return { checked, failures };
}

/** B5: markup sets no inline layout or type; inline style only passes data (a colour) through custom properties. */
function checkInlineStyles(S) {
  const failures = []; let checked = 0;
  const sprite = html => html.replace(/<svg class="sprite"[\s\S]*?<\/svg>/, s => s.replace(/[^\n]/g, ' '));
  const files = { 'index.html': sprite(S.indexHtml), 'widget.html': sprite(S.widgetHtml), ...S.js };
  for (const [name, text] of Object.entries(files)) {
    for (const m of text.matchAll(/style="([^"]*)"/g)) {
      checked++;
      const decls = m[1].split(';').map(x => x.trim()).filter(Boolean);
      for (const d of decls) if (!/^--[\w-]+\s*:/.test(d)) failures.push(`${name}:${lineOf(text, m.index)} inline ${d}`);
    }
  }
  return { checked, failures };
}

/** D9 focus rings, D10 labels, D11 empty states, B9 widget targets and text size. */
function checkAccess(S) {
  const failures = []; let checked = 0;
  checked++; if (!/:focus-visible\s*\{[^}]*outline:\s*2px solid/.test(S.appCss)) failures.push('no visible focus ring rule');
  // outline removed only where something else shows focus
  const allowed = ['#q', '.maplibregl-canvas:focus', '.field input', '.keybox input', '.field-search input', '.pf-box input'];
  for (const [name, css] of [['app.css', S.appCss], ['widget.css', S.widgetCss]]) for (const d of declarations(css, 'outline')) {
    if (!/^(none|0)$/.test(d.value)) continue;
    checked++;
    if (!allowed.includes(d.selector)) failures.push(`${name}:${d.line} ${d.selector} removes the focus outline`);
  }
  // inputs with a <label for> (the map's search bar is the one listed exception, DESIGN.md)
  const labelled = html => new Set([...html.matchAll(/<label[^>]*for="([^"]+)"/g)].map(m => m[1]));
  const L = new Set([...labelled(S.widgetHtml), ...labelled(S.indexHtml), ...[...(S.js['screens.js'] || '').matchAll(/<label for="\$\{kind\}-key"/g)].map(() => '${kind}-key')]);
  for (const [name, html] of [['widget.html', S.widgetHtml], ['index.html', S.indexHtml], ['screens.js', S.js['screens.js'] || '']]) {
    for (const m of html.matchAll(/<input[^>]*id="([^"]+)"/g)) {
      checked++;
      if (name === 'index.html' && m[1] === 'q') continue;
      if (!L.has(m[1])) failures.push(`${name}: input #${m[1]} has no <label for>`);
    }
  }
  // empty states carry a next step (a button) in the same template
  for (const [name, js] of Object.entries(S.js)) {
    for (const m of js.matchAll(/`<div class="(empty-state|empty)">[\s\S]*?`;/g)) {
      checked++;
      if (!/<button/.test(m[0])) failures.push(`${name}:${lineOf(js, m.index)} ${m[1]} without a next step`);
    }
  }
  // widget: the refresh control is a full 48dp target in every layout that has one
  for (const [name, xml] of Object.entries(S.layouts)) {
    const r = /<ImageView\s+android:id="@\+id\/refresh"([\s\S]*?)\/>/.exec(xml);
    if (!r) continue;
    checked++;
    if (!/layout_width="48dp"/.test(r[1]) || !/layout_height="48dp"/.test(r[1])) failures.push(`${name}: refresh target is not 48dp`);
  }
  // text follows the phone's setting: both WebViews pass the font scale on, up to 200%
  checked++; if (!/coerceIn\(85, 200\)/.test(S.mainKt)) failures.push('MainActivity: text zoom does not follow the font scale up to 200%');
  checked++; if (!/textZoom = .*fontScale/.test(S.setupKt)) failures.push('WidgetSetupActivity: text zoom ignores the font scale');
  checked++; if (!/fontScale\.coerceIn\(1f, 2f\)/.test(S.trackKt)) failures.push('Track.kt: widget picture caps the font scale below 2');
  return { checked, failures };
}

/** L1-L5 the mark: one stroke weight in every variant, ring as thick as the line, 60-70% of the tile, in the safe zone. */
function checkLogo(S) {
  const failures = []; let checked = 0;
  const cssW = sel => +((new RegExp(`\\.logo \\.${sel} \\{[^}]*stroke-width:\\s*([\\d.]+)`).exec(S.appCss) || [])[1]);
  const web = [cssW('mark'), cssW('stop')];
  checked++; if (!(web[0] > 0) || web[0] !== web[1]) failures.push(`in-app logo strokes ${web.join(' / ')}`);
  const W = web[0];
  for (const f of ['ic_launcher_foreground.xml', 'ic_logo_small.xml']) {
    const x = S.drawables[f] || '';
    const widths = [...x.matchAll(/android:strokeWidth="([\d.]+)"/g)].map(m => +m[1]);
    checked++; if (widths.length !== 2 || widths.some(w => w !== W)) failures.push(`${f}: strokes ${widths.join(' / ')}, in-app ${W}`);
  }
  const mono = S.drawables['ic_launcher_monochrome.xml'] || '';
  const line = +((/android:strokeWidth="([\d.]+)"/.exec(mono) || [])[1]);
  const radii = [...mono.matchAll(/a([\d.]+),\1 0 1,[01]/g)].map(m => +m[1]);
  const ring = radii.length >= 2 ? Math.max(...radii) - Math.min(...radii) : NaN;
  checked++; if (line !== W || Math.abs(ring - W) > 0.01) failures.push(`monochrome: line ${line}, ring ${ring}, in-app ${W}`);
  // geometry of the colour icon: bounds of the mark with its stroke, scaled into the 108dp canvas
  const fg = S.drawables['ic_launcher_foreground.xml'] || '';
  const num = re => +((re.exec(fg) || [])[1]);
  const s = num(/android:scaleX="([\d.]+)"/), tx = num(/android:translateX="([\d.]+)"/), ty = num(/android:translateY="([\d.]+)"/);
  const pts = [...(/pathData="M([\d.]+),([\d.]+) L([\d.]+),([\d.]+) L([\d.]+),([\d.]+)"/.exec(fg) || []).slice(1)].map(Number);
  const c = /M([\d.]+),([\d.]+) a([\d.]+),/.exec(fg); // the ring's leftmost point and radius
  if (pts.length !== 6 || !c || !s) { failures.push('could not read the launcher icon geometry'); return { checked, failures }; }
  const r = +c[3], cx = +c[1] + r, cy = +c[2], h = W / 2;
  const box = { l: Math.min(pts[0], pts[2], pts[4]) - h, t: cy - r - h, r: cx + r + h, b: Math.max(pts[1], pts[3], pts[5]) + h };
  const width = (box.r - box.l) * s;
  checked++; if (width / 72 < 0.6 || width / 72 > 0.7) failures.push(`mark is ${(width / 72 * 100).toFixed(1)}% of the 72dp tile`);
  const centre = [tx + (box.l + box.r) / 2 * s, ty + (box.t + box.b) / 2 * s];
  checked++; if (Math.hypot(centre[0] - 54, centre[1] - 54) > 0.5) failures.push(`mark centred at ${centre.map(v => v.toFixed(2))}, not 54,54`);
  const far = Math.max(...[[box.l, box.b], [box.l, box.t + 0], [box.r, cy]].map(([x, y]) => Math.hypot(tx + x * s - 54, ty + y * s - 54)), Math.hypot(tx + cx * s - 54, ty + cy * s - 54) + (r + h) * s);
  checked++; if (far > 33) failures.push(`mark reaches ${far.toFixed(1)}dp from the centre, outside the 66dp safe circle`);
  return { checked, failures, info: `mark ${width.toFixed(1)}dp = ${(width / 72 * 100).toFixed(1)}% of tile, reaches ${far.toFixed(1)}dp of 33` };
}

/** S1-S3 empty-state scenes: one hairline width and colour (set once on .scene), one shadow, short-over-long bars,
 *  at most two accent elements, no gradients or masks. */
function checkScenes(S) {
  const failures = []; let checked = 0;
  const scenes = [...S.indexHtml.matchAll(/<symbol id="(i-scene-[\w-]+)"[^>]*>([\s\S]*?)<\/symbol>/g)];
  checked++; if (!/\.empty-state \.scene \{[^}]*stroke: var\(--il-line\);[^}]*stroke-width: \.5;/.test(S.appCss)) failures.push('.scene does not set the one hairline (var(--il-line), .5)');
  for (const [, id, body] of scenes) {
    checked++;
    for (const m of body.matchAll(/stroke(?:-width)?\s*[:=]\s*"?([^;"]+)/g)) if (m[1].trim() !== 'none') failures.push(`${id}: its own stroke ${m[0]}`);
    const shadows = (body.match(/filter="url\(#il-lift\)"/g) || []).length;
    if (shadows !== 1) failures.push(`${id}: ${shadows} elements carry the shadow`);
    const accents = (body.match(/--il-accent/g) || []).length;
    if (accents > 2) failures.push(`${id}: ${accents} accent elements`);
    if (/Gradient|<mask/.test(body)) failures.push(`${id}: gradient or mask`);
    // bars: fully rounded rects (rx = h/2) in pairs at the same x, the first shorter than the second
    const bars = [...body.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="([\d.]+)" style="fill:var\(--il-fill\)"/g)].map(m => m.slice(1).map(Number));
    for (const b of bars) if (Math.abs(b[4] - b[3] / 2) > 0.01) failures.push(`${id}: bar at ${b[0]},${b[1]} is not fully rounded`);
    const byX = {}; for (const b of bars) (byX[b[0]] = byX[b[0]] || []).push(b);
    for (const list of Object.values(byX)) for (let i = 0; i + 1 < list.length; i += 2) {
      const [a, b] = [list[i], list[i + 1]];
      if (!(a[2] < b[2])) failures.push(`${id}: bars at y ${a[1]}/${b[1]} are not short-over-long (${a[2]} / ${b[2]})`);
    }
  }
  if (!scenes.length) failures.push('no scenes in the sprite');
  return { checked, failures, info: `${scenes.length} scenes` };
}

/** Every quote DESIGN.md attributes to a skill is a literal line fragment of that skill file. */
function checkQuotes(S, skillsDir) {
  if (!skillsDir || !fs.existsSync(skillsDir)) return { checked: 0, failures: ['no skills folder to compare with (--skills)'] };
  const failures = [];
  let checked = 0;
  // format in DESIGN.md:  > “quote” — `file-name.md`
  for (const m of S.designMd.matchAll(/^>\s*“([^”]+)”\s*—\s*`([^`]+)`/gm)) {
    checked++;
    const [quote, file] = [m[1], m[2]];
    const p = path.join(skillsDir, file);
    if (!fs.existsSync(p)) { failures.push(`quote source missing: ${file}`); continue; }
    const lines = read(p).split(/\r?\n/);
    if (!lines.some(l => l.includes(quote))) failures.push(`not found in ${file}: “${quote.slice(0, 70)}…”`);
  }
  return { checked, failures };
}

/** Values DESIGN.md states (colours per theme, type steps, radii) are the values the code uses. */
function checkDesignTokens(S) {
  const failures = [];
  let checked = 0;
  const D = themeTokens(S.appCss, 'dark'), L = themeTokens(S.appCss, 'light');
  // colour rows:  | `--name` | #dark | #light | ...
  for (const m of S.designMd.matchAll(/^\|\s*`(--[\w-]+)`\s*\|\s*(#[0-9A-Fa-f]{6})\s*\|\s*(#[0-9A-Fa-f]{6})\s*\|/gm)) {
    for (const [t, stated] of [[D, m[2]], [L, m[3]]]) {
      checked++;
      const actual = t[m[1]];
      if (!actual || actual.toUpperCase() !== stated.toUpperCase()) failures.push(`DESIGN.md says ${m[1]} = ${stated}, app.css has ${actual}`);
    }
  }
  // size rows:  | `--fs-3` | 17px | ...   and   | `--r-s` | 4px | ...
  for (const m of S.designMd.matchAll(/^\|\s*`(--(?:fs-\d|r-[sl]))`\s*\|\s*([\d.]+px)\s*\|/gm)) {
    checked++;
    if (D[m[1]] !== m[2]) failures.push(`DESIGN.md says ${m[1]} = ${m[2]}, app.css has ${D[m[1]]}`);
  }
  return { checked, failures };
}

// U+FFFD, or the Windows-1252 readings of UTF-8 lead bytes (E2 80 .. for dashes and quotes, C3 .., C2 ..).
// Built from code points so this file never contains the characters it looks for.
const ch = (...c) => String.fromCodePoint(...c);
const MOJIBAKE = new RegExp([
  ch(0xFFFD),
  ch(0xE2, 0x20AC),
  ch(0xC3) + '[' + ch(0x80) + '-' + ch(0xBF) + ch(0x152, 0x153, 0x160, 0x161, 0x178, 0x17D, 0x17E, 0x2C6, 0x2DC) + ch(0x2013) + '-' + ch(0x203A) + ch(0x20AC, 0x2122) + ']',
  ch(0xC2) + '[' + ch(0xA0) + '-' + ch(0xBF) + ']',
].join('|'));
// symbols that stand in for icons: arrows, technical, geometric shapes, dingbats, supplemental arrows A and B
const SYMBOL_ICON = new RegExp('[' + [[0x2190, 0x21FF], [0x2300, 0x23FF], [0x25A0, 0x25FF], [0x2700, 0x27FF], [0x2900, 0x297F], [0x2B00, 0x2BFF]]
  .map(([a, b]) => ch(a) + '-' + ch(b)).join('') + ']', 'u');
/** No text file in the project carries mangled characters (UTF-8 read as Windows-1252, or U+FFFD). */
function checkEncoding(files) {
  const failures = [];
  let checked = 0;
  for (const [name, text] of files) {
    checked++;
    const lines = text.split('\n');
    lines.forEach((ln, i) => { if (MOJIBAKE.test(ln)) failures.push(`${name}:${i + 1}: ${ln.trim().slice(0, 80)}`); });
  }
  return { checked, failures };
}

function projectTextFiles() {
  const out = [];
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!/^(build|\.gradle|\.kotlin|node_modules|lib)$/.test(e.name)) walk(p); continue; }
      if (/\.(js|mjs|css|html|kt|xml|md|json|gradle|ps1|txt|properties)$/.test(e.name) && !/^(keystore\.properties)$/.test(e.name)) {
        const stat = fs.statSync(p);
        if (stat.size < 2_000_000) out.push([path.relative(ROOT, p), read(p)]);
      }
    }
  };
  walk(ROOT);
  return out;
}

/** Every file that differs from the snapshot taken before the redesign is listed (with a reason) in changes.json,
 *  and every file listed there really changed. */
function checkChanges(snapshotDir, manifestPath) {
  if (!snapshotDir || !fs.existsSync(snapshotDir) || !manifestPath || !fs.existsSync(manifestPath)) {
    return { checked: 0, failures: ['need --snapshot and --manifest'] };
  }
  const hash = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  const list = (dir) => {
    const out = new Map();
    const walk = d => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) { if (!/^(build|\.gradle|\.kotlin|node_modules)$/.test(e.name)) walk(p); continue; }
        if (e.name === 'Transit.apk' || e.name === 'keystore.properties' || e.name.endsWith('.jks')) continue;
        out.set(path.relative(dir, p).replace(/\\/g, '/'), hash(p));
      }
    };
    walk(dir);
    return out;
  };
  const before = list(snapshotDir), after = list(ROOT);
  const changed = new Set();
  for (const [p, h] of after) if (before.get(p) !== h) changed.add(p);
  for (const p of before.keys()) if (!after.has(p)) changed.add(p);
  const manifest = JSON.parse(read(manifestPath));
  const declared = new Map(Object.entries(manifest.files));
  const failures = [];
  for (const p of changed) if (!declared.has(p)) failures.push(`changed but not declared: ${p}`);
  for (const [p, why] of declared) {
    if (!changed.has(p)) failures.push(`declared but unchanged: ${p}`);
    if (!why || why.length < 8) failures.push(`no reason given for ${p}`);
  }
  // the join key must be unique: paths differing only in case would collide on Windows
  const lower = [...after.keys()].map(p => p.toLowerCase());
  const collisions = lower.length - new Set(lower).size;
  if (collisions) failures.push(`${collisions} path(s) collide ignoring case`);
  const dkeys = [...declared.keys()].map(p => p.toLowerCase());
  const dcoll = dkeys.length - new Set(dkeys).size;
  if (dcoll) failures.push(`${dcoll} manifest key(s) collide ignoring case`);
  return { checked: changed.size, failures, info: `changed ${changed.size}, declared ${declared.size}, case collisions ${collisions}/${dcoll}` };
}

// ---- runner -----------------------------------------------------------------------------------------------------
function runAll(S, opts) {
  return {
    tokens: checkTokens(S),
    icons: checkIcons(S),
    contrast: checkContrast(S),
    widgetCard: checkWidgetCard(S),
    sharedValues: checkSharedValues(S),
    typeScale: checkTypeScale(S),
    shapeAndCase: checkShapeAndCase(S),
    motion: checkMotion(S),
    slop: checkSlop(S),
    copy: checkCopy(S),
    inlineStyles: checkInlineStyles(S),
    access: checkAccess(S),
    logo: checkLogo(S),
    scenes: checkScenes(S),
    quotes: checkQuotes(S, opts.skills),
    designTokens: checkDesignTokens(S),
    encoding: checkEncoding(opts.textFiles || projectTextFiles()),
    changes: opts.selftest ? { checked: 1, failures: [] } : checkChanges(opts.snapshot, opts.manifest),
  };
}

function report(results) {
  let bad = 0;
  for (const [name, r] of Object.entries(results)) {
    const ok = r.checked > 0 && r.failures.length === 0;
    if (!ok) bad++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(13)} checked ${String(r.checked).padStart(4)}  problems ${r.failures.length}${r.info ? '  (' + r.info + ')' : ''}${r.checked === 0 ? '  <- looked at nothing: did not really run' : ''}`);
    for (const f of r.failures.slice(0, 12)) console.log('        ' + f);
    if (r.failures.length > 12) console.log(`        … ${r.failures.length - 12} more`);
  }
  return bad;
}

// ---- self-test: each check must go red on the breakage it exists to catch ----------------------------------------
function selftest(opts) {
  const base = loadSources();
  const cases = [
    ['tokens', 'an undefined token', S => { S.appCss += '\n.x { color: var(--nope); }'; }],
    ['tokens', 'a dark-only token', S => { S.appCss = S.appCss.replace(/(:root\[data-theme="dark"\][^{]*\{)/, '$1 --only-dark: #000000;'); }],
    ['icons', 'an icon with no symbol', S => { S.js['screens.js'] += "\nicon('no-such-icon')"; }],
    ['icons', 'a duplicated symbol', S => { S.indexHtml = S.indexHtml.replace('<symbol id="i-x"', '<symbol id="i-x" viewBox="0 0 24 24"></symbol><symbol id="i-x"'); }],
    ['contrast', 'grey text on grey', S => { S.appCss = S.appCss.replace(/(--text-2:\s*)#[0-9A-Fa-f]{6}/, '$1#555555'); }],
    ['contrast', 'a faint control edge', S => { S.appCss = S.appCss.replace(/(--border-2:\s*)#[0-9A-Fa-f]{6}/, '$1#2A2A2E'); }],
    ['contrast', 'a night shade no ink can read', S => { S.js['map.js'] = S.js['map.js'].replace(/purple: '#[0-9A-Fa-f]{6}'/, "purple: '#7A7A7A'"); }],
    ['widgetCard', 'card colour drift', S => { S.bgDark = S.bgDark.replace(/<solid android:color="#[0-9A-Fa-f]{8}"/, '<solid android:color="#FF123456"'); }],
    ['sharedValues', 'widget text drifting from --text', S => { S.trackKt = S.trackKt.replace(/val text = if \(dark\) 0xFF[0-9A-Fa-f]{6}/, 'val text = if (dark) 0xFFEEEEEE'); }],
    ['sharedValues', 'night shades out of step', S => { S.trackKt = S.trackKt.replace(/"blue" to "#1AB2F0"/, '"blue" to "#1AB2F1"'); }],
    ['typeScale', 'a stray font size', S => { S.appCss += '\n.q { font-size: 15.5px; }'; }],
    ['typeScale', 'a widget text off the scale', S => { S.layouts['widget_approach.xml'] = S.layouts['widget_approach.xml'].replace('android:textSize="20sp"', 'android:textSize="21sp"'); }],
    ['shapeAndCase', 'a blob radius', S => { S.widgetCss += '\n.r { border-radius: 22px; }'; }],
    ['shapeAndCase', 'tracked capitals', S => { S.appCss += '\n.u { text-transform: uppercase; letter-spacing: .08em; }'; }],
    ['shapeAndCase', 'a shouting widget tag', S => { S.trackKt = S.trackKt.replace('-> "Due"', '-> "DUE"'); }],
    ['motion', 'an endless pulse', S => { S.appCss += '\n.p { animation: blink 2s infinite; }\n@keyframes blink { 50% { opacity: .2 } }'; }],
    ['motion', 'a layout transition', S => { S.appCss += '\n.t { transition: bottom .3s ease; }'; }],
    ['motion', 'a deep press', S => { S.appCss = S.appCss.replace('.btn:active { transform: scale(.96); }', '.btn:active { transform: scale(.9); }'); }],
    ['motion', 'a blanket reduced-motion zero', S => { S.appCss = S.appCss.replace('@media (prefers-reduced-motion: reduce) {', '@media (prefers-reduced-motion: reduce) {\n  *, *::before { animation-duration: .01ms !important; }'); }],
    ['slop', 'a glass blur', S => { S.appCss += '\n.y { backdrop-filter: blur(8px); }'; }],
    ['slop', 'a gradient button', S => { S.widgetCss += '\n.z { background: linear-gradient(135deg, #000, #fff); }'; }],
    ['slop', 'a framework blue', S => { S.js['map.js'] += "\nconst me = '#3B82F6';"; }],
    ['copy', 'a middle-dot meta line', S => { S.js['screens.js'] += "\nconst s = `${a} · ${b}`;"; }],
    ['copy', 'an arrow glyph as an icon', S => { S.js['screens.js'] += "\nconst t = 'tap ⟳ to refresh';"; }],
    ['inlineStyles', 'an inline pixel size', S => { S.js['screens.js'] += '\nconst h = `<div style="margin-top:8px">`;'; }],
    ['access', 'an unlabelled input', S => { S.widgetHtml = S.widgetHtml.replace('<label class="row-label" for="buskey">', '<label class="row-label">'); }],
    ['access', 'an empty state with no way out', S => { S.js['screens.js'] += '\nconst e = `<div class="empty-state"><h2>Nothing</h2></div>`;'; }],
    ['access', 'a small widget refresh target', S => { S.layouts['widget_countdown.xml'] = S.layouts['widget_countdown.xml'].replace(/(android:id="@\+id\/refresh"\s+android:layout_width=")48dp/, '$134dp'); }],
    ['access', 'a removed focus ring', S => { S.appCss += '\n.btn { outline: none; }'; }],
    ['logo', 'a thinner ring', S => { S.drawables['ic_logo_small.xml'] = S.drawables['ic_logo_small.xml'].replace(/(android:fillColor="#FF121212"\s+android:strokeColor="#FFFFFFFF"\s+android:strokeWidth=")3"/, '$12.6"'); }],
    ['logo', 'a mark too big for the tile', S => { S.drawables['ic_launcher_foreground.xml'] = S.drawables['ic_launcher_foreground.xml'].replace(/android:scaleX="1\.95"/, 'android:scaleX="2.3"'); }],
    ['scenes', 'a second stroke width', S => { S.indexHtml = S.indexHtml.replace('<rect x="21" y="8" width="118" height="118" rx="10" style="fill:var(--il-panel)"/>', '<rect x="21" y="8" width="118" height="118" rx="10" style="fill:var(--il-panel);stroke-width:1"/>'); }],
    ['scenes', 'equal bars', S => { S.indexHtml = S.indexHtml.replace('<rect x="53" y="60.5" width="28"', '<rect x="53" y="60.5" width="52"'); }],
    ['quotes', 'a misquote', S => { S.designMd = S.designMd.replace(/^(>\s*“)([^”]{3})/m, '$1XYZ'); }],
    ['designTokens', 'a stale colour in DESIGN.md', S => { S.designMd = S.designMd.replace(/^(\|\s*`--[\w-]+`\s*\|\s*)#[0-9A-Fa-f]{6}/m, '$1#010203'); }],
    ['designTokens', 'a stale type step in DESIGN.md', S => { S.designMd = S.designMd.replace(/^(\|\s*`--fs-3`\s*\|\s*)17px/m, '$116px'); }],
    ['encoding', 'mangled characters', S => { S.__text = [['x.js', 'const s = "20' + ch(0xE2, 0x20AC, 0x201C) + '30";']]; }],
    ['encoding', 'a replacement character', S => { S.__text = [['y.css', '.a::after { content: "' + ch(0xFFFD) + '"; }']]; }],
  ];
  let ok = true;
  console.log('Self-test: each check is broken on purpose and must report the NEW problem (not one already there).');
  const clean = runAll(base, { ...opts, selftest: true, textFiles: [['ok.js', 'fine']] });
  const seen = new Set();
  for (const [check, what, breakIt] of cases) {
    seen.add(check);
    const S = JSON.parse(JSON.stringify(base));
    breakIt(S);
    const r = runAll(S, { ...opts, selftest: true, textFiles: S.__text || [['ok.js', 'fine']] })[check];
    const before = new Set(clean[check].failures);
    const fresh = r.failures.filter(f => !before.has(f));
    const red = fresh.length > 0;
    console.log(`  ${red ? 'went red ' : 'STAYED GREEN'}  ${check.padEnd(13)} with ${what}${red ? ` -> ${fresh[0]}` : ` (checked ${r.checked}, nothing new)`}`);
    if (!red) ok = false;
  }
  // every check has at least one breakage case (except changes, which compares against a real snapshot)
  for (const k of Object.keys(clean)) if (k !== 'changes' && !seen.has(k)) { console.log(`  NO CASE      ${k}: nothing proves it can fail`); ok = false; }
  // "did not run" must look different from "ran, found nothing": feed a check nothing at all
  const empty = { appCss: '', widgetCss: '', indexHtml: '', widgetHtml: '', js: {}, trackKt: '', mainKt: '', setupKt: '', bgDark: '', bgLight: '', drawables: {}, layouts: {}, colorsDay: '', colorsNight: '', rail: '', designMd: '' };
  const r0 = runAll(empty, { ...opts, selftest: true, textFiles: [] });
  for (const k of Object.keys(r0)) {
    if (k === 'changes') continue;
    const notRun = r0[k].checked === 0 || r0[k].failures.length > 0;
    console.log(`  ${notRun ? 'reported as not run' : 'LOOKED LIKE A PASS'}  ${k} with empty input (checked ${r0[k].checked})`);
    if (!notRun) ok = false;
  }
  return ok;
}

const opts = { skills: arg('--skills'), snapshot: arg('--snapshot'), manifest: arg('--manifest') };
if (process.argv.includes('--selftest')) {
  process.exit(selftest(opts) ? 0 : 1);
} else {
  const bad = report(runAll(loadSources(), opts));
  console.log(bad ? `\n${bad} check(s) failed` : '\nall checks passed');
  process.exit(bad ? 1 : 0);
}
