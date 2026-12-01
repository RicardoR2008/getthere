// Widget setup (widget.html): choose train or bus, your stop and your direction; see the widget live; add it.
// On the phone, GetThereWidget (WidgetSetupActivity.kt) previews and saves. In a PC browser it runs without them.

import { loadStatic, search, nearbyStations, nearbyStops, LINE_NAMES, DIR_NAMES } from './data.js';
import { $, esc, icon, fmtDist, toast, inkOn } from './ui.js';
import { PlaceField } from './places.js';
import { planTrip, firstCtaRide, stationsAhead, routeText, ctaRides, TRANSITOUS_SOURCES } from './trip.js';
import { cardHtml, chip as chipOf } from './tripview.js';

const W = window.GetThereWidget || null;
const STORE = 'getthere:v1';
const params = new URLSearchParams(location.search);
const info = (() => {
  try { if (W) return JSON.parse(W.info()); } catch { /* fall through */ }
  const light = window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches;
  return { id: 0, type: params.get('type') || 'approach', theme: light ? 'light' : 'dark', transit: false, config: null };
})();

const state = { kind: 'train', place: null, option: null, theme: 'auto', tap: info.transit ? 'transit' : 'app', off: null, note: '', trip: null };
let data = null, dirs = {}, busPat = {};
let previewToken = 0, previewTimer = 0;

document.documentElement.dataset.theme = info.theme === 'light' ? 'light' : 'dark';

function appState() { try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch { return {}; } }
function saveAppState(patch) { try { localStorage.setItem(STORE, JSON.stringify({ ...appState(), ...patch })); } catch { /* storage off */ } }
const busKey = () => String(appState().busKey || '').trim();

/** Scrolls el up to just under the sticky header (scrollIntoView would tuck it beneath). */
function reveal(el) {
  const top = el.getBoundingClientRect().top - $('.setup-head').getBoundingClientRect().bottom - 8;
  window.scrollBy({ top, behavior: 'smooth' });
}

// ---- options for a stop ------------------------------------------------------------------------------------------
function optionsFor(place) {
  if (!place) return [];
  if (place.kind === 'station') {
    return (dirs[place.id] || []).map(o => ({ kind: 'train', key: `${o.line}|${o.seq[1] ? o.seq[1][0] : ''}`, ...o }));
  }
  const out = [];
  for (const rt of place.routes) {
    for (const p of busPat[rt] || []) {
      const j = p.s.indexOf(place.id);
      if (j > 0) out.push({ kind: 'bus', key: `${rt}|${p.d}`, route: rt, p, j });
    }
  }
  return out;
}

function optionHtml(o, on) {
  if (o.kind === 'train') {
    const line = data.lines.get(o.line);
    const from = o.seq[1] ? data.stations.get(o.seq[1][0]) : null;
    return `<button class="opt ${on ? 'on' : ''}" data-opt="${esc(o.key)}" aria-pressed="${on}">
      <span class="swatch" style="--c:${line.color}"></span>
      <span class="grow"><div class="t">${LINE_NAMES[o.line]} Line to ${esc(o.to.join(' & '))}</div>
      <div class="s">${from ? `Comes in from ${esc(from.name)}` : ''}</div></span>
      <span class="mark">${on ? icon('check') : ''}</span></button>`;
  }
  const r = data.routes.get(o.route);
  const prev = data.stops.get(o.p.s[o.j - 1]);
  return `<button class="opt ${on ? 'on' : ''}" data-opt="${esc(o.key)}" aria-pressed="${on}">
    <span class="route-chip">${esc(o.route)}</span>
    <span class="grow"><div class="t">${esc(o.p.d)}bound to ${esc(o.p.to)}</div>
    <div class="s">${prev ? `Comes in from ${esc(prev.name)}` : esc(r ? r.name : '')}</div></span>
    <span class="mark">${on ? icon('check') : ''}</span></button>`;
}

/** Selected state for segmented buttons and options: the look (.on) and what a screen reader hears (aria-pressed). */
function setOn(b, on) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }

// ---- the config the widget stores (WidgetConfig.kt) ---------------------------------------------------------------
/** Where you get off, your note, and the trip it came from: what a trip adds to a widget. */
function extras() {
  const off = state.off ? { id: state.off.id, name: state.off.name, lat: state.off.lat, lon: state.off.lon, m: state.off.m } : null;
  return { off, note: state.note.trim().slice(0, 60), tripFrom: state.trip ? state.trip.from : '', tripTo: state.trip ? state.trip.to : '' };
}

function buildConfig() {
  const o = state.option, pl = state.place;
  if (!o || !pl) return null;
  const stop = { id: pl.id, name: pl.name, lat: pl.lat, lon: pl.lon, m: 0 };
  if (o.kind === 'train') {
    const approach = o.seq.slice(1).map(([id, m]) => {
      const s = data.stations.get(id);
      return s && { id, name: s.name, lat: s.lat, lon: s.lon, m };
    }).filter(Boolean);
    return {
      kind: 'train', line: o.line, lineName: `${LINE_NAMES[o.line]} Line`, color: data.lines.get(o.line).color,
      to: o.to.join(' & '), toNames: o.to, dir: '', stop, approach, tap: state.tap, theme: state.theme, ...extras(),
    };
  }
  const { p, j } = o;
  const approach = [];
  for (let k = j - 1; k >= 0 && approach.length < 30; k--) {
    const m = Math.round((p.f[j] - p.f[k]) * 0.3048);
    if (m > 6500) break;
    const s = data.stops.get(p.s[k]);
    if (s) approach.push({ id: s.id, name: s.name, lat: s.lat, lon: s.lon, m });
  }
  const r = data.routes.get(o.route);
  const dir = p.d ? `${p.d}bound` : '';
  return {
    kind: 'bus', line: o.route, lineName: `${o.route} ${r ? r.name : ''}`.trim(), color: '',
    to: `${dir} to ${p.to}`.trim(), toNames: [p.to], dir, stop, approach, tap: state.tap, theme: state.theme, ...extras(),
  };
}

// ---- rendering ---------------------------------------------------------------------------------------------------
function renderKind() {
  for (const b of document.querySelectorAll('#kind button')) setOn(b, b.dataset.kind === state.kind);
  $('#q-label').textContent = state.kind === 'train' ? "'L' station name" : 'Bus stop, by its cross streets';
  $('#q').placeholder = state.kind === 'train' ? 'Belmont, Clark/Lake' : 'Clark & Division';
  $('#keybox').hidden = !(state.kind === 'bus' && !busKey());
}

function renderPicked() {
  const pl = state.place;
  $('#picked').hidden = !pl;
  $('#finder').hidden = !!pl;
  if (pl) {
    const sub = pl.kind === 'station'
      ? pl.lines.map(l => { const c = data.lines.get(l).color; return `<span class="line-chip" style="--c:${c};--ink:${inkOn(c)}">${LINE_NAMES[l]}</span>`; }).join('')
      : `${esc(DIR_NAMES[pl.dir] || 'Bus stop')}, routes ${pl.routes.map(esc).join(', ')}`;
    $('#picked').innerHTML = `<span class="ico">${icon(pl.kind === 'station' ? 'train' : 'bus')}</span>
      <div class="grow"><div class="t">${esc(pl.name)}</div><div class="s">${sub}</div></div>
      <button class="btn small" id="change">Change</button>`;
    $('#change').onclick = () => { state.place = null; state.option = null; state.off = null; renderAll(); $('#q').focus(); };
  }
  const opts = optionsFor(pl);
  $('#step-dir').hidden = !pl;
  if (pl) {
    $('#dirs').innerHTML = opts.length
      ? opts.map(o => optionHtml(o, state.option && state.option.key === o.key)).join('')
      : `<div class="empty-note">No ${pl.kind === 'station' ? 'trains' : 'buses'} are scheduled to stop here.</div>`;
    for (const b of document.querySelectorAll('#dirs .opt')) {
      b.onclick = () => { state.option = opts.find(o => o.key === b.dataset.opt); renderAll(); };
    }
  }
}

function listPlaces(items, note = '') {
  const box = $('#found');
  if (!items.length) { box.innerHTML = note ? `<div class="empty-note">${esc(note)}</div>` : ''; return; }
  box.innerHTML = items.map(({ s, d, tag }) => `<button class="opt" data-kind="${s.kind}" data-id="${s.id}">
      <span class="ico">${icon(s.kind === 'station' ? 'train' : 'bus')}</span>
      <span class="grow"><div class="t">${esc(s.name)}</div><div class="s">${s.kind === 'station' ? s.lines.map(l => LINE_NAMES[l]).join(', ') : esc([DIR_NAMES[s.dir], s.routes.length ? `routes ${s.routes.slice(0, 6).join(', ')}` : ''].filter(Boolean).join(', '))}</div></span>
      ${d != null ? `<span class="dist">${fmtDist(d)}</span>` : tag ? `<span class="dist">${esc(tag)}</span>` : ''}</button>`).join('');
  for (const b of box.querySelectorAll('.opt')) {
    b.onclick = () => {
      const id = +b.dataset.id;
      state.place = b.dataset.kind === 'station' ? data.stations.get(id) : data.stops.get(id);
      const opts = optionsFor(state.place);
      state.option = opts.length === 1 ? opts[0] : null;
      state.off = null;
      $('#q').value = '';
      renderAll();
      if (!state.option) reveal($('#step-dir'));
    };
  }
}

/** Starting list: your saved stops from the GetThere map, of the kind being set up. */
function listSaved() {
  const saved = (appState().saved || [])
    .map(x => (x.kind === 'station' ? data.stations.get(x.id) : data.stops.get(x.id)))
    .filter(s => s && (state.kind === 'train' ? s.kind === 'station' : s.kind === 'stop'));
  listPlaces(saved.map(s => ({ s, tag: 'Saved' })));
}

function renderSearch() {
  const q = $('#q').value.trim();
  if (!q) return listSaved();
  const res = search(data, q);
  const items = state.kind === 'train' ? res.stations : res.stops;
  listPlaces(items.map(s => ({ s })), `Nothing matches “${q}”.`);
}

function renderLook() {
  for (const b of document.querySelectorAll('#theme button')) setOn(b, b.dataset.theme === state.theme);
  for (const b of document.querySelectorAll('#tap button')) setOn(b, b.dataset.tap === state.tap);
}

function renderAll() {
  renderKind();
  renderPicked();
  renderOff();
  renderLook();
  const ready = !!buildConfig();
  $('#save').disabled = !ready;
  $('#save').textContent = info.config ? 'Save changes' : 'Add widget';
  // a disabled button says why
  $('#save-why').hidden = ready;
  $('#save-why').textContent = ready ? '' : state.place ? 'Pick which way you’re going first.' : 'Pick your stop first.';
  schedulePreview();
}

// ---- live preview ------------------------------------------------------------------------------------------------
function schedulePreview() {
  clearTimeout(previewTimer);
  const cfg = buildConfig();
  const box = $('#preview');
  box.classList.toggle('small', info.type === 'countdown');
  if (!cfg) {
    box.innerHTML = `<span class="hint">${state.place ? 'Now pick which way you’re going' : 'Pick a stop to see your widget'}</span>`;
    $('#preview-note').textContent = '';
    return;
  }
  if (!W) {
    box.innerHTML = `<span class="hint">The live preview shows on your phone</span>`;
    $('#preview-note').textContent = `${cfg.lineName} ${cfg.kind === 'train' ? 'to ' : ''}${cfg.to}: the widget shows the ${cfg.approach.length} stops before ${cfg.stop.name}.`;
    return;
  }
  box.classList.add('loading');
  $('#preview-note').textContent = 'Checking CTA…';
  previewTimer = setTimeout(() => {
    const token = String(++previewToken);
    try { W.preview(JSON.stringify(cfg), token); } catch { /* bridge gone */ }
  }, 250);
}

window.GTW = {
  onPreview(token, png, summaryJson) {
    if (token !== String(previewToken)) return;
    const box = $('#preview');
    box.classList.remove('loading');
    if (png) box.innerHTML = `<img alt="Widget preview" src="${png}">`;
    let s = {};
    try { s = JSON.parse(summaryJson); } catch { /* none */ }
    const one = state.kind === 'train' ? 'train' : 'bus';
    const many = state.kind === 'train' ? 'trains' : 'buses';
    $('#preview-note').textContent = s.error ? s.error
      : s.count ? `Live now: next ${one} ${s.next === 0 ? 'is due' : `in ${s.next} min`}. It updates about every minute.`
        : `No ${many} coming this way right now`;
  },
};

// ---- where you get off ----------------------------------------------------------------------------------------------
/** The stops after yours in the chosen direction, nearest first: where you can get off. */
function aheadOf(place, o) {
  if (!place || !o) return [];
  if (o.kind === 'train') {
    return stationsAhead(dirs, data.stations.values(), place.id, o).map(({ id, m }) => {
      const s = data.stations.get(id);
      return s && { id, name: s.name, lat: s.lat, lon: s.lon, m };
    }).filter(Boolean);
  }
  const { p, j } = o;
  const out = [];
  for (let k = j + 1; k < p.s.length && out.length < 60; k++) {
    const s = data.stops.get(p.s[k]);
    if (s) out.push({ id: s.id, name: s.name, lat: s.lat, lon: s.lon, m: Math.round((p.f[k] - p.f[j]) * 0.3048) });
  }
  return out;
}

function renderOff() {
  const o = state.option, pl = state.place;
  $('#step-off').hidden = !o || !pl;
  if (!o || !pl) return;
  const ahead = aheadOf(pl, o);
  if (state.off && !ahead.some(s => s.id === state.off.id)) state.off = null;
  const row = (s, i) => {
    const on = !!state.off && state.off.id === s.id;
    return `<button class="opt ${on ? 'on' : ''}" data-off="${s.id}" aria-pressed="${on}">
      <span class="grow"><div class="t">${esc(s.name)}</div><div class="s">${i + 1} stop${i ? 's' : ''} after yours</div></span>
      <span class="mark">${on ? icon('check') : ''}</span></button>`;
  };
  const none = `<button class="opt ${state.off ? '' : 'on'}" data-off="" aria-pressed="${!state.off}">
    <span class="grow"><div class="t">Not set</div><div class="s">The widget shows which way instead</div></span>
    <span class="mark">${state.off ? '' : icon('check')}</span></button>`;
  $('#offs').innerHTML = none + ahead.map(row).join('');
  for (const b of document.querySelectorAll('#offs .opt')) {
    b.onclick = () => { state.off = ahead.find(s => String(s.id) === b.dataset.off) || null; renderAll(); };
  }
}

// ---- start from a trip ----------------------------------------------------------------------------------------------
let tripFrom = null, tripTo = null, routes = [];
const colorOf = id => (data.lines.get(id) || {}).color || '#888888';
const chip = leg => chipOf(leg, colorOf);
const hereNow = () => new Promise((res, rej) => {
  if (!navigator.geolocation) return rej(new Error('none'));
  navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lon: p.coords.longitude }), rej, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
});
const credit = `<p class="trip-credit">Routes and addresses by <a class="linkish" href="${TRANSITOUS_SOURCES}">Transitous</a>, from CTA's schedule.</p>`;

function renderSavedTrips() {
  const trips = appState().trips || [];
  const text = t => (t.route ? routeText(t.route) : `${t.from.label} to ${t.to.label}`);
  $('#saved-trips').innerHTML = trips.length ? `<div class="row-label">Your saved routes</div><div class="list">${trips.slice(0, 8).map(t => `<button class="opt" data-trip="${t.id}">
    <span class="ico">${icon('star')}</span><span class="grow"><div class="t">${esc(t.note || `${t.from.label} to ${t.to.label}`)}</div><div class="s">${esc(text(t))}</div></span></button>`).join('')}</div>` : '';
  for (const b of document.querySelectorAll('#saved-trips .opt')) {
    b.onclick = () => { const t = trips.find(x => String(x.id) === b.dataset.trip); if (t) useSaved(t); };
  }
}

/** A saved route makes the widget in one tap (its ride, where you get on and off, its note). A trip saved without
 *  a route looks its routes up again. */
function useSaved(t) {
  tripFrom.set(t.from); tripTo.set(t.to);
  if (t.note && !state.note.trim()) { state.note = t.note; $('#note').value = t.note; }
  const rides = ctaRides(t.route);
  if (rides.length) chooseRide(rides); else findRoutes();
}

async function findRoutes() {
  const a = tripFrom.place, b = tripTo.place;
  if (!a || !b) { toast(!a ? 'Pick where you start from the list' : 'Pick where you are going from the list'); (!a ? $('#t-from') : $('#t-to')).focus(); return; }
  const out = $('#t-out');
  out.innerHTML = `<div class="arr" aria-busy="true" aria-label="Finding routes">${'<div class="sk-row"><i class="sk-chip"></i><i class="sk-text"></i><i class="sk-time"></i></div>'.repeat(3)}</div>`;
  reveal(out); // a saved trip fills the fields up top: bring the routes into view as they load
  try {
    routes = (await planTrip(a, b, {}, data)).filter(it => firstCtaRide(it));
  } catch {
    out.innerHTML = `<div class="empty-note">Couldn't reach the trip planner. Check your connection and try again.</div>`;
    return;
  }
  if (!routes.length) { out.innerHTML = `<div class="empty-note">No route with a CTA train or bus was found for that trip right now.</div>${credit}`; return; }
  out.innerHTML = `<div class="row-label">Pick the route you take</div>${routes.map((it, i) => cardHtml(it, i, colorOf, 'route')).join('')}${credit}`;
  for (const el of out.querySelectorAll('[data-act="route"]')) el.onclick = () => chooseRoute(+el.dataset.i);
}

const chooseRoute = i => chooseRide(routes[i].legs.filter(l => l.kind === 'train' || l.kind === 'bus'));

/** One ride goes straight onto the widget; with a change on the way, you say which ride it shows. */
function chooseRide(rides) {
  if (rides.length === 1) { applyRide(rides[0]); return; }
  const out = $('#t-out');
  out.innerHTML = `<div class="row-label">Which ride should the widget show?</div><div class="list">${rides.map((r, k) => `<button class="opt" data-ride="${k}">${chip(r)}
    <span class="grow"><div class="t">${r.headsign ? `to ${esc(r.headsign)}` : esc(r.name)}</div><div class="s">${esc(r.from.name || '')} to ${esc(r.to.name || '')}</div></span></button>`).join('')}</div>`;
  for (const el of out.querySelectorAll('[data-ride]')) el.onclick = () => applyRide(rides[+el.dataset.ride]);
  reveal(out);
}

/** Fills the steps below from one ride of the trip: train or bus, where you get on, which way, where you get off. */
function applyRide(r) {
  const bus = r.kind === 'bus';
  const place = bus ? data.stops.get(r.from.stop) : data.stations.get(r.from.station);
  if (!place) { toast('That stop isn\u2019t in GetThere\u2019s map data yet'); return; }
  state.kind = bus ? 'bus' : 'train';
  state.place = place;
  const offId = bus ? r.to.stop : r.to.station;
  let option = null, off = null;
  for (const o of optionsFor(place)) {
    if ((bus ? o.route : o.line) !== r.route) continue;
    const hit = aheadOf(place, o).find(s => s.id === offId);
    if (hit) { option = o; off = hit; break; }
    if (!option) option = o;
  }
  state.option = option;
  state.off = off;
  state.trip = { from: tripFrom.place.label, to: tripTo.place.label };
  $('#t-out').innerHTML = `<div class="picked-ride">${chip(r)}<span>The widget will show this ride: get on at ${esc(place.name)}${off ? `, get off at ${esc(off.name)}` : ''}.</span></div>`;
  renderAll();
  renderSearch();
  reveal($('#step-note'));
}

function bindTrip() {
  const near = () => ({ lat: 41.8781, lon: -87.6298 });
  tripFrom = new PlaceField({ input: $('#t-from'), list: $('#t-from-list'), data, near, here: hereNow,
    onPick: (p, why) => { if (why === 'no-location') toast('Location is off for GetThere'); else if (!tripTo.place) $('#t-to').focus(); else { $('#t-from').blur(); findRoutes(); } } });
  tripTo = new PlaceField({ input: $('#t-to'), list: $('#t-to-list'), data, near, here: hereNow,
    onPick: (p, why) => { if (why === 'no-location') toast('Location is off for GetThere'); else if (tripFrom.place) { $('#t-to').blur(); findRoutes(); } else $('#t-from').focus(); } });
  $('#t-go').onclick = findRoutes;
  if (state.trip) { $('#t-from').value = state.trip.from; $('#t-to').value = state.trip.to; }
  renderSavedTrips();
}

// ---- wiring ------------------------------------------------------------------------------------------------------
function bind() {
  for (const b of document.querySelectorAll('#kind button')) {
    b.onclick = () => {
      if (state.kind === b.dataset.kind) return;
      state.kind = b.dataset.kind; state.place = null; state.option = null; state.off = null;
      renderAll(); renderSearch();
    };
  }
  for (const b of document.querySelectorAll('#theme button')) b.onclick = () => { state.theme = b.dataset.theme; renderAll(); };
  for (const b of document.querySelectorAll('#tap button')) {
    b.onclick = () => {
      if (b.dataset.tap === 'transit' && !info.transit && W) toast('Transit isn’t installed, so the GetThere map opens instead');
      state.tap = b.dataset.tap; renderAll();
    };
  }
  $('#q').addEventListener('input', renderSearch);
  bindTrip();
  $('#note').addEventListener('input', () => { state.note = $('#note').value; schedulePreview(); });
  $('#near').onclick = () => {
    if (!navigator.geolocation) return toast('Location isn’t available');
    $('#near').disabled = true;
    toast('Finding stops near you…', 1500);
    navigator.geolocation.getCurrentPosition(pos => {
      $('#near').disabled = false;
      const { latitude: lat, longitude: lon } = pos.coords;
      const items = state.kind === 'train' ? nearbyStations(data, lat, lon, 2500, 6) : nearbyStops(data, lat, lon, 650, 12);
      listPlaces(items.map(x => ({ s: x.s, d: x.d })), state.kind === 'train' ? 'No ’L’ station within 1.5 miles.' : 'No bus stop within a few blocks.');
    }, err => {
      $('#near').disabled = false;
      toast(err.code === 1 ? 'Location permission is off for GetThere' : 'Couldn’t get your location');
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  };
  $('#savekey').onclick = () => {
    const k = $('#buskey').value.trim();
    if (!k) return;
    saveAppState({ busKey: k });
    try { if (W) W.setKeys(k, String(appState().trainKey || '')); } catch { /* bridge gone */ }
    toast('Bus key saved');
    renderAll();
  };
  $('#cancel').onclick = () => { if (W) W.cancel(); else history.back(); };
  $('#save').onclick = () => {
    const cfg = buildConfig();
    if (!cfg) return;
    $('#save').disabled = true;
    $('#save').textContent = 'Adding…';
    if (W) W.save(JSON.stringify(cfg));
    else { window.__lastConfig = JSON.stringify(cfg); toast('Saved (PC preview: nothing to add here)'); $('#save').disabled = false; renderAll(); }
  };
}

async function boot() {
  $('#title').textContent = info.type === 'countdown' ? 'Countdown widget' : 'Train approaching widget';
  $('#subtitle').textContent = info.type === 'countdown' ? 'The next one at your stop, in big numbers' : 'Watch it come down the line to your stop';
  const get = async u => { const r = await fetch(u); if (!r.ok) throw new Error(u); return r.json(); };
  try {
    [data, dirs, busPat] = await Promise.all([loadStatic(), get('data/rail-dirs.json').then(j => j.stations), get('data/bus-patterns.json').then(j => j.routes)]);
  } catch (e) {
    $('#preview').innerHTML = `<span class="hint">Couldn’t load the map data</span>`;
    return;
  }
  // The widgets read the CTA keys natively: hand over whatever the GetThere map has stored.
  try { if (W) W.setKeys(busKey(), String(appState().trainKey || '').trim()); } catch { /* bridge gone */ }

  const c = info.config;
  if (c) {
    state.kind = c.kind === 'bus' ? 'bus' : 'train';
    state.theme = c.theme || 'auto';
    state.tap = c.tap || state.tap;
    state.place = state.kind === 'train' ? data.stations.get(c.stop.id) : data.stops.get(c.stop.id);
    const opts = optionsFor(state.place);
    state.option = opts.find(o => (o.kind === 'train'
      ? o.line === c.line && (!c.approach[0] || (o.seq[1] && o.seq[1][0] === c.approach[0].id))
      : o.route === c.line && `${o.p.d}bound` === c.dir)) || null;
    state.off = c.off || null;
    state.note = c.note || '';
    state.trip = c.tripFrom ? { from: c.tripFrom, to: c.tripTo } : null;
    $('#note').value = state.note;
  }
  bind();
  renderAll();
  renderSearch();
}

boot();
