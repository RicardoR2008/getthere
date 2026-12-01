// GetThere: start-up, polling, the animation loop, map taps, and the Android bridge.

import { app } from './app.js';
import { store } from './store.js';
import { loadStatic, routesInBox, stopsInBox } from './data.js';
import { Fleet } from './fleet.js';
import { TransitMap, vehicleIcons, PALETTE, lineColor } from './map.js';
import { initTripPage } from './trippage.js';
import * as api from './api.js';
import * as ui from './ui.js';
import * as screens from './screens.js';

const TRAIN_EVERY = 10000;   // the public train feed refreshes about every 20 s
const TRAIN_EVERY_KEY = 15000;
const BUS_EVERY = 15000;
const BUS_ZOOM = 12.5;       // "buses around you" starts at this zoom
const MAX_NEARBY_ROUTES = 30;

// ---- polling ----------------------------------------------------------------------------------------------------
class Poller {
  constructor(fn, every) { this.fn = fn; this.every = every; this.timer = 0; this.on = false; this.busy = false; this.again = false; }
  start() { if (this.on) return; this.on = true; this.run(); }
  stop() { this.on = false; clearTimeout(this.timer); }
  kick() { if (!this.on) return; if (this.busy) { this.again = true; return; } clearTimeout(this.timer); this.run(); }
  async run() {
    this.busy = true;
    try { await this.fn(); } catch (e) { console.warn(e); }
    this.busy = false;
    if (!this.on) return;
    clearTimeout(this.timer);
    if (this.again) { this.again = false; this.timer = setTimeout(() => this.run(), 50); return; }
    this.timer = setTimeout(() => this.run(), typeof this.every === 'function' ? this.every() : this.every);
  }
}

let dirty = true;
const markDirty = () => { dirty = true; };

async function pollTrains() {
  const s = store.get();
  if (!s.showTrains) { app.fleet.update('train', [], Date.now(), { inScope: () => false }); markDirty(); return; }
  try {
    const { source, trains } = await api.fetchTrains();
    app.trains = { list: trains, source, at: Date.now(), error: null };
    const lines = store.get().lines;
    app.fleet.update('train', trains.filter(t => lines[t.line]), Date.now(), {
      grace: 50000, firstGap: 20000, inScope: v => !!lines[v.data.line],
    });
  } catch (e) {
    app.trains.error = e;
  }
  markDirty();
  updateLive();
  screens.refreshSheet();
}

function wantedBusRoutes() {
  const s = store.get();
  if (!s.busKey.trim()) return [];
  const set = new Set(s.busRoutes);
  const sel = app.fleet.get(app.fleet.selected);
  if (sel && sel.kind === 'bus') set.add(sel.data.route);
  const m = app.tmap.map;
  if (s.busNearby && m.getZoom() >= BUS_ZOOM) {
    const c = m.getCenter();
    const around = routesInBox(app.data, app.tmap.viewBox(0.1));
    // nearest routes to the middle of the screen first
    const near = around.map(id => {
      let best = Infinity;
      for (const line of app.data.routes.get(id).coords) for (const [lon, lat] of line) {
        const d = (lon - c.lng) ** 2 * 0.55 + (lat - c.lat) ** 2;
        if (d < best) best = d;
      }
      return { id, d: best };
    }).sort((a, b) => a.d - b.d);
    for (const { id } of near) { if (set.size >= MAX_NEARBY_ROUTES + s.busRoutes.length) break; set.add(id); }
  }
  return [...set];
}

async function pollBuses() {
  const routes = wantedBusRoutes();
  app.buses.routes = routes;
  const want = new Set(routes);
  if (!routes.length) {
    app.fleet.update('bus', [], Date.now(), { inScope: () => false });
    app.buses.error = null;
  } else {
    try {
      const list = await api.fetchBuses(routes);
      app.fleet.update('bus', list.filter(b => want.has(b.route)), Date.now(), {
        grace: 75000, firstGap: 30000, inScope: v => want.has(v.data.route),
      });
      app.buses.at = Date.now();
      app.buses.error = null;
    } catch (e) {
      app.buses.error = e;
    }
  }
  markDirty();
  updateLive();
  screens.refreshSheet();
}

const trainPoller = new Poller(pollTrains, () => (store.get().trainKey.trim() ? TRAIN_EVERY_KEY : TRAIN_EVERY));
const busPoller = new Poller(pollBuses, BUS_EVERY);

function updateLive() {
  const t = app.trains, nT = app.fleet.count('train'), nB = app.fleet.count('bus');
  const s = store.get();
  if (t.error && !t.at) return ui.setLive('err', 'Can\'t reach CTA, retrying');
  if (t.error && Date.now() - t.at > 60000) return ui.setLive('warn', 'Reconnecting…');
  if (!t.at && s.showTrains) return ui.setLive('', 'Connecting…');
  const parts = [];
  if (s.showTrains) parts.push(`${nT} train${nT === 1 ? '' : 's'}`);
  if (s.busKey.trim()) {
    if (app.buses.error && app.buses.error.kind === 'badkey') parts.push('bus key not accepted');
    else if (app.buses.routes.length) parts.push(`${nB} bus${nB === 1 ? '' : 'es'}`);
    else if (s.busNearby) parts.push('zoom in for buses');
  }
  const warn = app.buses.error && app.buses.error.kind !== 'network' && s.busKey.trim();
  if (!parts.length) return ui.setLive('', 'Nothing shown');
  ui.setLive(warn ? 'warn' : 'ok', parts.join(', '));
}

// ---- animation loop ---------------------------------------------------------------------------------------------
let raf = 0, lastFrame = 0, frameGap = 32, viewBox = null;

function styleOf(v) {
  const s = store.get();
  const show = v.kind === 'train' ? s.showTrains && !!s.lines[v.data.line] : true;
  const ic = vehicleIcons(v, app.data, app.theme, app.tmap.P || PALETTE.dark);
  return { show, body: ic.body, label: ic.label };
}

function frame(ts) {
  raf = requestAnimationFrame(frame);
  if (ts - lastFrame < frameGap) return; // 20-30 frames a second is plenty for vehicles
  lastFrame = ts;
  if (!app.tmap.ready) return;
  // a full-screen page hides the map: nothing to draw
  if (document.body.classList.contains('page-open')) { dirty = true; return; }
  const now = Date.now();
  if (!viewBox || dirty) viewBox = app.tmap.viewBox(0.25);
  const { fc, busy } = app.fleet.frame(now, styleOf, viewBox);
  if (busy || dirty) {
    app.tmap.setData('gt-veh', fc);
    dirty = false;
  }
  frameGap = fc.features.length > 220 ? 48 : 32; // lighter on the phone when the screen is crowded
  const sel = app.fleet.selected && app.fleet.get(app.fleet.selected);
  if (sel) {
    const ph = (now % 1800) / 1800;
    app.tmap.setHalo(15 + ph * 16, 0.3 * (1 - ph));
    if (app.follow === sel.id && !userMoving) {
      const p = app.fleet.position(sel, now);
      app.tmap.map.jumpTo({ center: [p.lon, p.lat] });
    }
  } else if (app.follow) {
    setFollow(null);
  }
}

function startLoop() { if (!raf) raf = requestAnimationFrame(frame); }
function stopLoop() { cancelAnimationFrame(raf); raf = 0; }

// ---- selection & camera -----------------------------------------------------------------------------------------
// Map padding that keeps a target clear of the search bar, the sheet and the tab bar.
function sheetPadding() {
  const h = parseFloat(getComputedStyle(document.body).getPropertyValue('--sheet-h')) || 0;
  const tabs = ui.$('#tabs').getBoundingClientRect().height;
  return { top: 90, bottom: Math.min(h, window.innerHeight * 0.6) + tabs + 20, left: 30, right: 30 };
}

/** A planned trip on the map: rides in their line colours, walks dotted, start and end marked; its steps in the sheet. */
function showTrip(it, html) {
  const P = app.tmap.P || PALETTE.dark;
  const feats = [];
  const all = [];
  for (const l of it.legs) {
    if (l.geometry.length < 2) continue;
    const color = l.kind === 'train' ? lineColor(app.data, l.route, app.theme) : l.kind === 'bus' ? P.busRouteHi : (l.color || P.accent);
    feats.push({ type: 'Feature', properties: { walk: l.kind === 'walk' ? 1 : 0, color }, geometry: { type: 'LineString', coordinates: l.geometry } });
    all.push(...l.geometry);
  }
  const a = it.legs[0].from, b = it.legs[it.legs.length - 1].to;
  for (const p of [a, b]) { feats.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } }); all.push([p.lon, p.lat]); }
  app.tmap.setData('gt-trip', { type: 'FeatureCollection', features: feats });
  screens.showTab('map');
  ui.openSheet('trip', `<div class="sh-head"><div class="grow"><h2 class="sh-title">Your trip</h2></div><div class="sh-actions"><button class="icon-btn" data-act="close" aria-label="Close">${ui.icon('x')}</button></div></div>${html}`,
    { onClose: () => app.tmap.setData('gt-trip', { type: 'FeatureCollection', features: [] }) });
  requestAnimationFrame(() => {
    const xs = all.map(p => p[0]), ys = all.map(p => p[1]);
    app.tmap.map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: sheetPadding(), duration: 800, maxZoom: 16 });
  });
}

function flyTo(lon, lat, zoom) {
  const m = app.tmap.map;
  m.easeTo({ center: [lon, lat], zoom: Math.max(m.getZoom(), zoom), duration: 900, padding: sheetPadding() });
}

/** Pans just enough that a point isn't hidden under the search bar or the sheet. */
function keepVisible(lon, lat) {
  setTimeout(() => {
    const m = app.tmap.map;
    const p = m.project([lon, lat]);
    const pad = sheetPadding();
    if (p.y > pad.top && p.y < window.innerHeight - pad.bottom && p.x > 20 && p.x < window.innerWidth - 20) return;
    m.easeTo({ center: [lon, lat], duration: 600, padding: pad });
  }, 80);
}

function selectVehicle(id, { fly = false } = {}) {
  const v = app.fleet.get(id);
  if (!v) return false;
  if (app.follow && app.follow !== id) setFollow(null);
  app.fleet.selected = id;
  markDirty();
  updateBusRoutes();
  screens.openVehicle(id);
  if (v.kind === 'bus' && !app.buses.routes.includes(v.data.route)) busPoller.kick();
  const p = app.fleet.position(v, Date.now());
  if (fly) requestAnimationFrame(() => flyTo(p.lon, p.lat, 14));
  else keepVisible(p.lon, p.lat);
  return true;
}

function deselect() {
  app.fleet.selected = null;
  setFollow(null);
  markDirty();
  updateBusRoutes();
}

function setFollow(id) {
  app.follow = id;
  const fab = $fabLocate();
  fab.classList.toggle('follow', !!id);
  fab.setAttribute('aria-label', id ? 'Stop following and show my location' : 'Show my location');
}

function toggleFollow(id) {
  if (app.follow === id) { setFollow(null); return; }
  const v = app.fleet.get(id);
  if (!v) return;
  setFollow(id);
  const p = app.fleet.position(v, Date.now());
  const m = app.tmap.map;
  m.easeTo({ center: [p.lon, p.lat], zoom: Math.max(m.getZoom(), 14.5), duration: 700, padding: sheetPadding() });
  ui.toast(v.kind === 'train' ? 'Following this train' : 'Following this bus');
}

function openStation(id, { fly = false } = {}) {
  const s = app.data.stations.get(id);
  if (!s) return;
  if (app.fleet.selected) deselect();
  screens.openStation(id);
  if (fly) requestAnimationFrame(() => flyTo(s.lon, s.lat, 14.5));
}

function openStop(id, { fly = false } = {}) {
  const s = app.data.stops.get(id);
  if (!s) return;
  if (app.fleet.selected) deselect();
  screens.openStop(id);
  if (fly) requestAnimationFrame(() => flyTo(s.lon, s.lat, 16));
}

function showRoute(rt) {
  const r = app.data.routes.get(rt);
  updateBusRoutes();
  busPoller.kick();
  if (!r) return;
  const [w, s, e, n] = r.box;
  app.tmap.map.fitBounds([[w, s], [e, n]], { padding: { top: 100, bottom: 120, left: 40, right: 40 }, duration: 900, maxZoom: 15 });
}

// Pinned routes plus the selected bus's route (highlighted).
function updateBusRoutes() {
  const s = store.get();
  const sel = app.fleet.get(app.fleet.selected);
  const selRoute = sel && sel.kind === 'bus' ? sel.data.route : null;
  const ids = new Set(s.busRoutes);
  if (selRoute) ids.add(selRoute);
  const features = [];
  for (const id of ids) {
    const r = app.data.routes.get(id);
    if (!r) continue;
    for (const coords of r.coords) features.push({ type: 'Feature', properties: { route: id, hl: id === selRoute ? 1 : 0 }, geometry: { type: 'LineString', coordinates: coords } });
  }
  app.tmap.setData('gt-busroutes', { type: 'FeatureCollection', features });
}

function updateStops() {
  const m = app.tmap.map;
  const fc = { type: 'FeatureCollection', features: [] };
  if (m.getZoom() >= 15) {
    for (const s of stopsInBox(app.data, app.tmap.viewBox(0.15), 500)) {
      fc.features.push({ type: 'Feature', properties: { id: s.id }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } });
    }
  }
  app.tmap.setData('gt-stops', fc);
}

// ---- location ---------------------------------------------------------------------------------------------------
let watchId = null;
let wantFly = false;
const $fabLocate = () => ui.$('#btn-locate');

function locate() {
  if (app.follow) { setFollow(null); }
  if (app.me) { flyTo(app.me.lon, app.me.lat, 15); return; }
  if (!('geolocation' in navigator)) { ui.toast('Location isn\'t available here'); return; }
  wantFly = true;
  startWatch();
  ui.toast('Finding you…', 1800);
}

function startWatch() {
  if (watchId != null || !('geolocation' in navigator)) return;
  watchId = navigator.geolocation.watchPosition(pos => {
    const { latitude: lat, longitude: lon, accuracy } = pos.coords;
    app.me = { lat, lon, acc: Math.min(accuracy || 30, 2000) };
    app.tmap.setData('gt-me', { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { acc: app.me.acc }, geometry: { type: 'Point', coordinates: [lon, lat] } }] });
    $fabLocate().classList.add('on');
    $fabLocate().setAttribute('aria-pressed', 'true');
    if (wantFly) {
      wantFly = false;
      const inArea = lat > 41.45 && lat < 42.32 && lon > -88.45 && lon < -87.25;
      if (inArea) flyTo(lon, lat, 15);
      else ui.toast('You\'re outside the CTA area, so the map stays on Chicago', 3500);
    }
  }, err => {
    if (wantFly) ui.toast(err.code === 1 ? 'Location permission is off for GetThere' : 'Couldn\'t get your location');
    wantFly = false;
    stopWatch();
  }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
}

function stopWatch() {
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
}

// ---- theme ------------------------------------------------------------------------------------------------------
let systemTheme = null;

function resolveTheme() {
  const t = store.get().theme;
  if (t === 'dark' || t === 'light') return t;
  if (systemTheme) return systemTheme;
  try { if (ui.native) return ui.native.systemTheme() === 'light' ? 'light' : 'dark'; } catch { /* no bridge */ }
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function applyTheme() {
  const t = resolveTheme();
  const changed = t !== app.theme || !document.documentElement.dataset.themeSet;
  app.theme = t;
  document.documentElement.dataset.theme = t;
  document.documentElement.dataset.themeSet = '1';
  const bg = t === 'dark' ? '#0E0E0F' : '#EFEEEA';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', bg);
  try { if (ui.native) ui.native.setBars(t === 'dark', bg); } catch { /* no bridge */ }
  if (changed && app.tmap) {
    app.tmap.applyTheme(t);
    markDirty();
    screens.refreshSheet();
  }
}

// ---- pause / resume ---------------------------------------------------------------------------------------------
let paused = false;
let booted = false;
function pause() {
  if (paused || !booted) return;
  paused = true;
  trainPoller.stop();
  busPoller.stop();
  stopLoop();
  stopWatch();
}
function resume() {
  if (!paused) return;
  paused = false;
  trainPoller.start();
  busPoller.start();
  startLoop();
  if (app.me) startWatch();
  screens.reloadPage();
}

// ---- boot -------------------------------------------------------------------------------------------------------
let userMoving = false;
let focusQueue = null;

/** The home-screen widgets fetch CTA data natively, so they need the keys the page stores. */
function pushKeys() {
  const s = store.get();
  try { if (ui.native && ui.native.setKeys) ui.native.setKeys(s.busKey.trim(), s.trainKey.trim()); } catch { /* older app */ }
}

/** A widget tap with "opens GetThere map" shows its stop. */
function focus(kind, id) {
  const go = () => {
    screens.closeSettings();
    screens.showTab('map');
    if (kind === 'station') openStation(+id, { fly: true });
    else openStop(+id, { fly: true });
  };
  if (booted && app.tmap && app.tmap.ready) go(); else focusQueue = go;
}

async function boot() {
  app.theme = resolveTheme();
  applyTheme();
  ui.initSheet();
  try {
    app.data = await loadStatic();
  } catch (e) {
    ui.setLive('err', 'Couldn\'t load map data');
    console.error(e);
    return;
  }
  app.fleet = new Fleet(r => {
    if (r.kind === 'train') { const l = app.data.lines.get(r.line); return l ? l.tracks : []; }
    const rt = app.data.routes.get(r.route);
    return rt ? rt.tracks : [];
  });
  const s = store.get();
  // Vehicle badges are drawn once into the map's image cache, so the route-number face must be ready first.
  try {
    await Promise.race([document.fonts.load('800 16px "Big Shoulders"'), new Promise(r => setTimeout(r, 1500))]);
  } catch { /* draw with the fallback face */ }
  app.tmap = new TransitMap(ui.$('#map'), app.data, { theme: app.theme, view: s.view, lines: s.lines });

  Object.assign(app.actions, {
    selectVehicle, deselect, toggleFollow, openStation, openStop, showRoute, locate, applyTheme, showTrip,
    linesChanged() {
      app.tmap.setLines(store.get().lines);
      trainPoller.kick();
      markDirty();
    },
    busesChanged() {
      updateBusRoutes();
      busPoller.kick();
    },
    keysChanged() {
      pushKeys();
      ui.$('#banner').hidden = true;
      screens.renderBanner();
      trainPoller.kick();
      if (!store.get().busKey.trim()) app.fleet.clear('bus');
      busPoller.kick();
      updateLive();
    },
  });

  screens.initScreens();
  initTripPage();
  screens.renderBanner();

  const m = app.tmap.map;
  m.on('click', e => {
    if (document.body.classList.contains('searching')) { screens.closeSearch(); return; }
    const hit = app.tmap.pick(e.point);
    if (!hit) { ui.closeSheet(); return; }
    ui.haptic();
    if (hit.kind === 'vehicle') selectVehicle(hit.id);
    else if (hit.kind === 'station') openStation(hit.id);
    else openStop(hit.id);
  });
  m.on('dragstart', () => { userMoving = true; if (app.follow) { setFollow(null); ui.toast('Stopped following'); } });
  m.on('dragend', () => { userMoving = false; });
  m.on('zoomstart', e => { if (e.originalEvent) userMoving = true; });
  m.on('zoomend', () => { userMoving = false; });
  let moveTimer = 0;
  m.on('move', () => { viewBox = null; dirty = true; }); // vehicles coming into view get drawn
  m.on('moveend', () => {
    viewBox = null;
    markDirty();
    updateStops();
    clearTimeout(moveTimer);
    moveTimer = setTimeout(() => {
      const c = m.getCenter();
      store.set({ view: { lng: +c.lng.toFixed(5), lat: +c.lat.toFixed(5), zoom: +m.getZoom().toFixed(2) } });
      const before = app.buses.routes.join(',');
      const after = wantedBusRoutes().join(',');
      if (before !== after) busPoller.kick();
      updateLive();
    }, 500);
  });

  // Live data starts now; vehicles appear as soon as the map style is in.
  booted = true;
  if (document.hidden) { paused = true; } else {
    trainPoller.start();
    startLoop();
  }
  pushKeys();
  await app.tmap.whenReady();
  updateBusRoutes();
  updateStops();
  if (!paused) busPoller.start(); // needs the map's view to know which routes are on screen
  if (focusQueue) { const f = focusQueue; focusQueue = null; f(); }

  // Keep the location dot up to date if permission was given before (no prompt here).
  try {
    if (navigator.permissions && navigator.permissions.query) {
      const p = await navigator.permissions.query({ name: 'geolocation' });
      if (p.state === 'granted') startWatch();
    }
  } catch { /* not supported */ }
}

document.addEventListener('visibilitychange', () => (document.hidden ? pause() : resume()));
if (window.matchMedia) {
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { if (!ui.native) applyTheme(); });
}

// Called by the Android app (MainActivity).
window.GT = {
  handleBack: () => screens.handleBack(),
  onSystemTheme: t => { systemTheme = t === 'light' ? 'light' : 'dark'; applyTheme(); },
  setInsets: (t, r, b, l) => {
    const st = document.documentElement.style;
    st.setProperty('--safe-t', `${t}px`);
    st.setProperty('--safe-r', `${r}px`);
    st.setProperty('--safe-b', `${b}px`);
    st.setProperty('--safe-l', `${l}px`);
  },
  onPause: pause,
  onResume: resume,
  focus,
};
if (location.hostname === 'localhost') window.__gt = app; // PC testing only (tools/serve.mjs)

boot();
