// The Trip page: from an address (or your location, a station, a stop) to another, the ways to get there by 'L' and
// bus, each step of the one you pick (with live times for your first ride), the route on the map, and saved routes
// with your own note ("Trip from work to home") that a widget can be made from.

import { app } from './app.js';
import { store } from './store.js';
import * as api from './api.js';
import { $, esc, icon, clock, minsUntil, toast, openExternal } from './ui.js';
import { lineColor } from './map.js';
import { arrivalsFromTrains } from './feeds.js';
import { PlaceField } from './places.js';
import { planTrip, durationText, walkText, firstCtaRide, isChange, compactRoute, routeText, TRANSITOUS_SOURCES } from './trip.js';
import { chip as chipOf, cardHtml } from './tripview.js';

const state = { when: 'now', results: null, error: null, loading: false, open: -1, live: '', token: 0, missing: '' };
let from, to;

const near = () => app.me || (() => { const c = app.tmap.map.getCenter(); return { lat: c.lat, lon: c.lng }; })();
const here = () => (app.me ? Promise.resolve(app.me) : new Promise((res, rej) => {
  if (!navigator.geolocation) return rej(new Error('none'));
  navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lon: p.coords.longitude }), rej, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
}));

// ---- pieces -----------------------------------------------------------------------------------------------------
const colorOf = id => lineColor(app.data, id, app.theme);
const chip = leg => chipOf(leg, colorOf);
const card = (it, i) => cardHtml(it, i, colorOf);

function legItem(l, i, legs) {
  if (isChange(l, legs[i - 1], legs[i + 1])) return `<li class="leg change"><span class="t">Change at ${esc(legs[i - 1].to.name || 'the station')}</span></li>`;
  if (l.kind === 'walk') {
    const where = l.to.name ? `to ${esc(l.to.name)}` : 'to your destination';
    return `<li class="leg walk"><span class="t">${icon('walk')}Walk ${walkText(l.meters)} ${where}</span><span class="s">${durationText(l.seconds)}</span></li>`;
  }
  const c = l.kind === 'train' ? lineColor(app.data, l.route, app.theme) : l.kind === 'bus' ? 'var(--text)' : (l.color || 'var(--text-2)');
  const first = l === firstCtaRide({ legs });
  return `<li class="leg ride" style="--c:${c}">
    <span class="ride-head">${chip(l)}<span class="t">${l.headsign ? `to ${esc(l.headsign)}` : esc(l.name)}</span></span>
    <span class="s">Get on at ${esc(l.from.name || 'the stop')}, ${clock(l.from.time)}</span>
    ${first ? `<span class="s leg-live" id="trip-live">${state.live}</span>` : ''}
    <span class="s">${l.stops} stop${l.stops === 1 ? '' : 's'}, ${durationText(l.seconds)}. Get off at ${esc(l.to.name || 'the stop')}</span>
  </li>`;
}

export function detailHtml(it, { actions = true } = {}) {
  return `<div class="itin-top big"><span class="dur">${durationText(it.seconds)}</span><span class="clock">${clock(it.start)}&ndash;${clock(it.end)}</span></div>
    <ol class="legs">${it.legs.map((l, i) => legItem(l, i, it.legs)).join('')}</ol>
    ${it.later.length ? `<p class="sh-note">The same way also leaves at ${it.later.slice(0, 3).map(clock).join(', ')}.</p>` : ''}
    ${actions ? `<div class="sh-row"><button class="btn primary" data-act="trip-map">${icon('map')}Show on map</button><button class="btn" data-act="trip-save">${icon('star')}Save route</button></div>
    <div class="trip-save" id="trip-save" hidden>
      <label class="pf-label" for="trip-note">Note</label>
      <div class="pf-row"><div class="pf-box"><input id="trip-note" maxlength="60" placeholder="Trip from work to home" autocomplete="off"></div><button class="btn primary small" data-act="trip-save-ok">Save</button></div>
      <p class="sh-note">Saved routes are on the Saved tab, and a new widget can be set up from one in a tap.</p>
    </div>` : ''}`;
}

const credit = `<p class="trip-credit">Routes and addresses by <button class="linkish" data-act="ext" data-url="${TRANSITOUS_SOURCES}">Transitous</button>, from CTA's schedule; live times are CTA's.</p>`;

// ---- live times for the first CTA ride --------------------------------------------------------------------------
function matches(dest, headsign) {
  if (!headsign) return true;
  const a = String(dest || '').toLowerCase(), b = headsign.toLowerCase();
  return a.includes(b.split(/[ /]/)[0]) || b.includes(a.split(/[ /]/)[0]);
}
async function liveText(it) {
  const r = firstCtaRide(it);
  if (!r) return '';
  let times = [];
  if (r.kind === 'train' && r.from.station) {
    times = arrivalsFromTrains(r.from.station, app.trains.list).filter(e => e.line === r.route && matches(e.dest, r.headsign)).map(e => (e.due ? 0 : minsUntil(e.at)));
  } else if (r.kind === 'bus' && r.from.stop && store.get().busKey.trim()) {
    try { times = (await api.stopPredictions([r.from.stop])).filter(p => p.route === r.route && matches(p.dest, r.headsign)).map(p => (p.due ? 0 : minsUntil(p.at))); } catch { times = []; }
  }
  times = times.filter(m => m != null).sort((a, b) => a - b).slice(0, 3);
  if (!times.length) return '';
  const what = r.kind === 'bus' ? 'buses' : 'trains';
  return `Live: next ${what} ${times.map(m => (m <= 0 ? 'due' : `in ${m} min`)).join(', ')}`;
}

// ---- rendering ---------------------------------------------------------------------------------------------------
function render() {
  const out = $('#trip-out');
  if (state.loading) { out.innerHTML = `<div class="arr" aria-busy="true" aria-label="Finding routes">${'<div class="sk-row"><i class="sk-chip"></i><i class="sk-text"></i><i class="sk-time"></i></div>'.repeat(3)}</div>`; return; }
  if (state.error) { out.innerHTML = `<div class="page-note"><p>${esc(state.error)}</p><button class="btn small" data-act="trip-go">${icon('refresh')}Try again</button></div>`; return; }
  if (!state.results) { out.innerHTML = savedHtml(); return; }
  if (!state.results.length) { out.innerHTML = `<div class="page-note"><p>No train or bus route found for that trip at that time. Try another time or a nearby address.</p><button class="btn small" data-act="trip-edit">${icon('back')}Change the trip</button></div>${credit}`; return; }
  if (state.open >= 0) {
    out.innerHTML = `<button class="linkish" data-act="trip-back">${icon('back')}All routes</button><div class="trip-detail">${detailHtml(state.results[state.open])}</div>${credit}`;
    return;
  }
  const missing = state.missing ? `<p class="trip-hint">Your saved route, ${esc(state.missing)}, isn't among the routes for this time.</p>` : '';
  out.innerHTML = `<h3 class="trip-h">Routes</h3>${missing}${state.results.map(card).join('')}${credit}`;
}

/** What a saved route or trip says under its note: its rides, or (saved before routes could be) its two ends. */
export const savedText = t => (t.route ? routeText(t.route) : `${t.from.label} to ${t.to.label}`);

function savedHtml() {
  const trips = store.get().trips;
  if (!trips.length) return `<p class="trip-hint">Start typing an address, a place, an 'L' station or a bus stop. Routes you save will show here.</p>`;
  return `<h3 class="trip-h">Saved routes</h3>${trips.map(t => `<button class="res" data-act="trip-load" data-id="${t.id}">${icon('star')}<span class="grow"><span class="t">${esc(t.note || `${t.from.label} to ${t.to.label}`)}</span><span class="s">${esc(savedText(t))}</span></span>${icon('chev')}</button>`).join('')}`;
}

// ---- actions -----------------------------------------------------------------------------------------------------
/** Plans the trip in the From and To fields. Given a saved route, opens that route straight away if it's running. */
async function go(saved = null) {
  const a = from.place, b = to.place;
  if (!a || !b) { toast(!a ? 'Pick where you start from the list' : 'Pick where you are going from the list'); (!a ? $('#trip-from') : $('#trip-to')).focus(); return; }
  const t = $('#trip-time').value;
  const opts = state.when === 'now' || !t ? {} : { time: new Date(t).getTime(), arriveBy: state.when === 'arrive' };
  const token = ++state.token;
  Object.assign(state, { loading: true, error: null, results: null, open: -1, live: '', missing: '' });
  render();
  try {
    const res = await planTrip(a, b, opts, app.data);
    if (token !== state.token) return;
    Object.assign(state, { loading: false, results: res });
    if (saved && saved.route) {
      const i = res.findIndex(x => x.key === saved.route.key);
      if (i >= 0) { openRoute(i); return; }
      state.missing = routeText(saved.route);
    }
  } catch (e) {
    if (token !== state.token) return;
    Object.assign(state, { loading: false, error: e && e.kind === 'network' ? 'Can\'t reach the trip planner right now. Check your connection and try again.' : 'The trip planner sent something unexpected. Try again in a moment.' });
  }
  render();
}

async function openRoute(i) {
  state.open = i;
  state.live = '';
  render();
  const it = state.results[i];
  const text = await liveText(it);
  if (state.open === i && state.results && state.results[i] === it) { state.live = text; const el = $('#trip-live'); if (el) el.textContent = text; }
}

/** Saves the open route with its two ends and your note. Saving the same route again replaces it (new note). */
function saveRoute() {
  const it = state.results && state.results[state.open];
  if (!it) return;
  const note = $('#trip-note').value.trim();
  const keep = p => ({ kind: p.kind, label: p.label, lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6), id: p.id });
  const saved = { id: Date.now(), note, from: keep(from.place), to: keep(to.place), route: compactRoute(it) };
  const same = t => t.route && t.route.key === saved.route.key && t.from.label === saved.from.label && t.to.label === saved.to.label;
  store.set({ trips: [saved, ...store.get().trips.filter(t => !same(t))].slice(0, 30) });
  $('#trip-save').hidden = true;
  toast('Route saved');
}

export function loadTrip(id) {
  const t = store.get().trips.find(x => x.id === +id);
  if (!t) return;
  from.set(t.from); to.set(t.to);
  go(t);
}

/** "Directions to here" from a station or stop sheet: start from your location when it's known. */
export function tripTo(place) {
  to.set(place);
  if (app.me && !from.place) from.set({ kind: 'here', label: 'Your location', lat: app.me.lat, lon: app.me.lon });
  Object.assign(state, { results: null, error: null, open: -1 });
  render();
  if (from.place) go(); else $('#trip-from').focus();
}

/** Called when the Trip tab opens. */
export function showTripPage() {
  if (!from.place && app.me) from.set({ kind: 'here', label: 'Your location', lat: app.me.lat, lon: app.me.lon });
  render();
}

/** The Android back button: from one route back to the list. True if it did something. */
export function tripBack() {
  if (state.open >= 0) { state.open = -1; render(); return true; }
  return false;
}

export function initTripPage() {
  const onChange = () => { if (state.results || state.error) { Object.assign(state, { results: null, error: null, open: -1 }); render(); } };
  from = new PlaceField({ input: $('#trip-from'), list: $('#trip-from-list'), data: app.data, near, here, onChange,
    onPick: (p, why) => { if (why === 'no-location') toast('Location is off for GetThere'); else if (!to.place) $('#trip-to').focus(); else { $('#trip-from').blur(); go(); } } });
  to = new PlaceField({ input: $('#trip-to'), list: $('#trip-to-list'), data: app.data, near, here, onChange,
    onPick: (p, why) => { if (why === 'no-location') toast('Location is off for GetThere'); else if (from.place) { $('#trip-to').blur(); go(); } else $('#trip-from').focus(); } });
  $('#trip-swap').addEventListener('click', () => { const a = from.place, b = to.place; from.set(b); to.set(a); onChange(); });
  for (const b of document.querySelectorAll('#trip-when button')) {
    b.addEventListener('click', () => {
      state.when = b.dataset.when;
      for (const x of document.querySelectorAll('#trip-when button')) { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); }
      $('#trip-time-row').hidden = state.when === 'now';
      if (state.when !== 'now' && !$('#trip-time').value) {
        const d = new Date(Date.now() + 30 * 60000); d.setSeconds(0, 0);
        $('#trip-time').value = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      }
      onChange();
    });
  }
  $('#trip-go').addEventListener('click', () => go());
  $('#trip-out').addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    if (act === 'trip-open') openRoute(+el.dataset.i);
    else if (act === 'trip-back') { state.open = -1; render(); }
    else if (act === 'trip-go') go();
    else if (act === 'trip-edit') { Object.assign(state, { results: null }); render(); $('#trip-from').focus(); }
    else if (act === 'trip-map') app.actions.showTrip(state.results[state.open], detailHtml(state.results[state.open], { actions: false }));
    else if (act === 'trip-save') {
      $('#trip-save').hidden = false;
      $('#trip-note').focus();
      $('#trip-note').onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); saveRoute(); $('#trip-note').blur(); } };
    }
    else if (act === 'trip-save-ok') saveRoute();
    else if (act === 'trip-load') loadTrip(el.dataset.id);
    else if (act === 'ext') openExternal(el.dataset.url);
  });
}
