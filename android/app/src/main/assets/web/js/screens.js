// Everything you read and tap: vehicle / station / stop sheets, map layers, search, Nearby, Saved, Settings.

import { app, VERSION, BUS_KEY_URL, BUS_HELP_URL, TRAIN_KEY_URL } from './app.js';
import { store } from './store.js';
import * as api from './api.js';
import * as ui from './ui.js';
import { $, $$, esc, icon, fmtDist, minsUntil, ago, inkOn } from './ui.js';
import { LINE_IDS, LINE_NAMES, DIR_NAMES, nearbyStations, nearbyStops, search } from './data.js';
import { lineColor } from './map.js';
import { loadText, arrivalsFromTrains } from './feeds.js';
import { showTripPage, loadTrip, tripTo, tripBack } from './trippage.js';

// ---- little pieces ----------------------------------------------------------------------------------------------
const lineInk = id => inkOn(lineColor(app.data, id, app.theme));
const lineChip = id => `<span class="line-chip" style="--c:${lineColor(app.data, id, app.theme)};--ink:${lineInk(id)}">${LINE_NAMES[id]}</span>`;
const routeChip = rt => `<span class="route-chip">${esc(rt)}</span>`;
const routeName = rt => (app.data.routes.get(rt) || {}).name || '';
const hasBusKey = () => !!store.get().busKey.trim();

function whenHtml(e) {
  if (e.due) return `<span class="t1 due">Due</span>`;
  if (e.at == null) return `<span class="t1 sched">—</span>`;
  const m = minsUntil(e.at);
  return m <= 0 ? `<span class="t1 due">Due</span>` : `<span class="t1">${m}<small>min</small></span>`;
}
const shortWhen = e => (e.due || (e.at != null && minsUntil(e.at) <= 0) ? 'Due' : e.at == null ? '' : `${minsUntil(e.at)}`);
const sortKey = e => (e.due ? 0 : e.at ?? Infinity);

function timesHtml(items) {
  const rest = items.slice(1, 3).map(shortWhen).filter(Boolean);
  return `<div class="times">${whenHtml(items[0])}${rest.length ? `<span class="tn">then ${rest.join(', ')}</span>` : ''}</div>`;
}

function errorText(e) {
  if (!e) return '';
  if (e.kind === 'nokey') return 'Add your Bus Tracker key in Settings to see live bus times.';
  if (e.kind === 'badkey') return 'CTA did not accept your key. Check it in Settings.';
  if (e.kind === 'limit') return 'CTA\'s daily request limit for your key is used up. It resets tomorrow.';
  if (e.kind === 'network') return 'Can\'t reach CTA right now. Retrying…';
  return 'CTA sent something unexpected. Retrying…';
}

function groupTrains(list) {
  const groups = new Map();
  for (const e of list) {
    if (e.at == null && !e.due) continue;
    const k = `${e.line}|${e.dest}`;
    if (!groups.has(k)) groups.set(k, { line: e.line, dest: e.dest, items: [] });
    groups.get(k).items.push(e);
  }
  const out = [...groups.values()];
  for (const g of out) g.items.sort((a, b) => sortKey(a) - sortKey(b));
  return out.sort((a, b) => sortKey(a.items[0]) - sortKey(b.items[0]));
}

function groupBuses(list) {
  const groups = new Map();
  for (const p of list) {
    const k = `${p.route}|${p.dest}`;
    if (!groups.has(k)) groups.set(k, { route: p.route, dest: p.dest, dir: p.dir, stop: p.stop, items: [] });
    groups.get(k).items.push(p);
  }
  const out = [...groups.values()];
  for (const g of out) g.items.sort((a, b) => sortKey(a) - sortKey(b));
  return out.sort((a, b) => sortKey(a.items[0]) - sortKey(b.items[0]));
}

function trainRows(groups, max = 99) {
  return groups.slice(0, max).map(g => {
    const first = g.items[0];
    const id = first.trainId || `T-${g.line}-${first.run}`;
    const flags = [first.delayed ? 'Delayed' : '', first.sched ? 'Scheduled' : ''].filter(Boolean).join(', ');
    return `<button class="arr-row" data-act="vehicle" data-id="${esc(id)}">
      ${lineChip(g.line)}
      <div class="grow"><div class="dest">${esc(g.dest || LINE_NAMES[g.line])}</div>${flags ? `<div class="via">${flags}</div>` : ''}</div>
      ${timesHtml(g.items)}</button>`;
  }).join('');
}

function busRows(groups, max = 99) {
  return groups.slice(0, max).map(g => {
    const first = g.items[0];
    return `<button class="arr-row" data-act="vehicle" data-id="B-${esc(first.vid)}" data-route="${esc(g.route)}">
      ${routeChip(g.route)}
      <div class="grow"><div class="dest">${esc(g.dest)}</div><div class="via">${esc(routeName(g.route))}${first.delayed ? '<span class="flag">Delayed</span>' : ''}</div></div>
      ${timesHtml(g.items)}</button>`;
  }).join('');
}

// loading: placeholder rows the same height as the arrival rows they stand in for
const skeleton = (n = 2) => `<div class="arr" aria-busy="true" aria-label="Loading">${'<div class="sk-row"><i class="sk-chip"></i><i class="sk-text"></i><i class="sk-time"></i></div>'.repeat(n)}</div>`;
const keyNote = () => `<div class="page-note"><p>Bus times need your free CTA Bus Tracker key.</p><button class="btn primary small" data-act="settings">${icon('key')}Add bus key</button></div>`;

function saveBtn(kind, id) {
  const on = store.isSaved(kind, id);
  return `<button class="icon-btn ${on ? 'on' : ''}" data-act="save" data-kind="${kind}" data-id="${id}" aria-label="Save" aria-pressed="${on}">${icon('star')}</button>`;
}
const closeBtn = `<button class="icon-btn" data-act="close" aria-label="Close">${icon('x')}</button>`;

// ---- live sheets ------------------------------------------------------------------------------------------------
let live = null;

function startLive(key, { render, fetcher = null, every = 20000, onClose = null }) {
  stopLive();
  const l = { key, render, fetcher, every, st: { loading: !!fetcher, list: null, error: null, at: 0 }, timer: 0 };
  live = l;
  ui.openSheet(key, render(l.st), { onClose: () => { if (live === l) stopLive(); if (onClose) onClose(); } });
  if (fetcher) runLive(l);
}

function stopLive() {
  if (live) clearTimeout(live.timer);
  live = null;
}

async function runLive(l) {
  clearTimeout(l.timer);
  try {
    l.st.list = await l.fetcher();
    l.st.error = null;
    l.st.at = Date.now();
  } catch (e) {
    l.st.error = e;
  }
  l.st.loading = false;
  if (live !== l) return;
  if (ui.sheetKey() === l.key) ui.openSheet(l.key, l.render(l.st));
  l.timer = setTimeout(() => runLive(l), l.every);
}

/** Re-draws the open sheet from current state (after a poll). */
export function refreshSheet() {
  if (live && ui.sheetKey() === live.key) ui.openSheet(live.key, live.render(live.st));
}

// ---- vehicle ----------------------------------------------------------------------------------------------------
export function openVehicle(id) {
  const v0 = app.fleet.get(id);
  if (!v0) return false;
  const kind = v0.kind;
  startLive(`veh:${id}`, {
    every: 20000,
    fetcher: () => {
      const v = app.fleet.get(id);
      if (!v) return Promise.resolve([]);
      return kind === 'train' ? api.trainStops(v.data) : api.busStops(v.data.vid);
    },
    render: st => vehicleHtml(id, st),
    onClose: () => {
      if (app.fleet.selected === id) app.actions.deselect();
    },
  });
  return true;
}

function vehicleHtml(id, st) {
  const v = app.fleet.get(id);
  if (!v) {
    return `<div class="sh-head"><div class="grow"><h2 class="sh-title">Not reporting</h2><div class="sh-sub">This vehicle stopped sending its position.</div></div><div class="sh-actions">${closeBtn}</div></div>`;
  }
  const r = v.data;
  const following = app.follow === id;
  let badge, title, sub, tick;
  if (v.kind === 'train') {
    const c = lineColor(app.data, r.line, app.theme);
    tick = c;
    badge = `<div class="vehicle-badge" style="--c:${c};--ink:${inkOn(c)}">${icon('train')}</div>`;
    title = `to ${esc(r.dest || '…')}`;
    sub = `${LINE_NAMES[r.line]} Line, run ${esc(r.run)}`;
  } else {
    tick = 'var(--text-2)';
    badge = `<div class="vehicle-badge" style="--c:var(--bus-bg);--ink:var(--bus-ink)">${esc(r.route)}</div>`;
    title = `to ${esc(r.dest || '…')}`;
    sub = `${esc(r.route)} ${esc(routeName(r.route))}, bus ${esc(r.vid)}`;
  }
  const pills = [
    r.sched ? `<span class="pill">Scheduled position</span>` : `<span class="pill strong">Live position</span>`,
    r.delayed ? `<span class="pill warn">Delayed</span>` : '',
    v.kind === 'bus' && loadText(r.load) ? `<span class="pill">${loadText(r.load)}</span>` : '',
    `<span class="pill">Updated ${ago(v.kind === 'bus' ? Math.min(r.ts, Date.now()) : v.lastSeen)}</span>`,
  ].join('');

  let stopsHtml;
  const list = (st.list || []).filter(e => (v.kind === 'train' ? e.at != null || e.due : true));
  if (st.loading && !list.length) stopsHtml = skeleton(3);
  else if (st.error && !list.length) stopsHtml = `<div class="sh-empty">${errorText(st.error)}</div>`;
  else if (!list.length) stopsHtml = `<div class="sh-empty">No upcoming stops reported yet.</div>`;
  else {
    stopsHtml = `<div class="stops" style="--tick:${tick}">` + list.slice(0, 12).map(e => {
      const name = v.kind === 'train' ? e.name : e.stopName;
      const w = shortWhen(e);
      const act = v.kind === 'train' ? `data-act="station" data-id="${e.sta}"` : `data-act="stop" data-id="${e.stop}"`;
      return `<button class="stop-row" ${act}><span class="tick"><i></i></span><span class="grow">${esc(name)}</span><span class="when ${w === 'Due' ? 'due' : ''}">${w === 'Due' ? 'Due' : w ? `${w} min` : ''}</span></button>`;
    }).join('') + `</div>`;
  }

  const pinned = v.kind === 'bus' && store.isPinned(r.route);
  return `
    <div class="sh-head">${badge}
      <div class="grow"><h2 class="sh-title">${title}</h2><div class="sh-sub">${sub}</div></div>
      <div class="sh-actions">${closeBtn}</div>
    </div>
    <div class="sh-meta">${pills}</div>
    <div class="sh-row">
      <button class="btn ${following ? 'on' : 'primary'}" data-act="follow" data-id="${esc(id)}" aria-pressed="${following}">${icon('follow')}${following ? 'Following' : 'Follow'}</button>
      ${v.kind === 'bus' ? `<button class="btn ${pinned ? 'on' : ''}" data-act="pin" data-route="${esc(r.route)}" aria-pressed="${pinned}">${icon('pushpin')}${pinned ? 'Route pinned' : 'Pin route'}</button>` : ''}
    </div>
    <div class="sh-section"><h4>Next stops</h4>${stopsHtml}</div>`;
}

// ---- station ----------------------------------------------------------------------------------------------------
export function openStation(id) {
  const s = app.data.stations.get(id);
  if (!s) return;
  startLive(`station:${id}`, {
    every: 20000,
    fetcher: () => api.stationArrivals(id, app.trains.list),
    render: st => stationHtml(s, st),
  });
}

function stationArrivalList(s, st) {
  if (st.list && st.list.source === 'official') return st.list.list;
  return arrivalsFromTrains(s.id, app.trains.list); // freshest trains, every poll
}

function stationHtml(s, st) {
  const list = stationArrivalList(s, st);
  const groups = groupTrains(list);
  const official = st.list && st.list.source === 'official';
  let body;
  if (st.loading && !app.trains.list.length) body = skeleton(3);
  else if (st.error && !groups.length) body = `<div class="sh-empty">${errorText(st.error)}</div>`;
  else if (!groups.length) body = `<div class="sh-empty">No trains heading here in the next few stops.</div>`;
  else body = `<div class="arr">${trainRows(groups)}</div>`;
  return `
    <div class="sh-head">
      <div class="grow"><h2 class="sh-title">${esc(s.name)}</h2>
        <div class="sh-meta">${s.lines.map(lineChip).join('')}${s.ada ? `<span class="pill" title="Accessible">${icon('access')}Accessible</span>` : ''}</div></div>
      <div class="sh-actions">${saveBtn('station', s.id)}${closeBtn}</div>
    </div>
    <div class="sh-row"><button class="btn" data-act="trip-to" data-kind="station" data-id="${s.id}">${icon('trip')}Directions</button></div>
    <div class="sh-section"><h4>Arrivals</h4>${body}</div>
    <div class="sh-note">${official ? 'From CTA Train Tracker.' : 'Trains up to 8 stops away, from CTA Train Tracker.'}</div>`;
}

// ---- bus stop ---------------------------------------------------------------------------------------------------
export function openStop(id) {
  const s = app.data.stops.get(id);
  if (!s) return;
  startLive(`stop:${id}`, {
    every: 20000,
    fetcher: hasBusKey() ? () => api.stopPredictions([id]) : null,
    render: st => stopHtml(s, st),
  });
}

function stopHtml(s, st) {
  let body;
  if (!hasBusKey()) {
    body = `<div class="sh-key"><div class="sh-empty">Live bus times need your free CTA Bus Tracker key.</div>
      <button class="btn primary" data-act="settings">${icon('key')}Add bus key</button></div>`;
  } else if (st.loading) body = skeleton(3);
  else if (st.error && !(st.list || []).length) body = `<div class="sh-empty">${errorText(st.error)}</div>`;
  else {
    const groups = groupBuses(st.list || []);
    body = groups.length ? `<div class="arr">${busRows(groups)}</div>` : `<div class="sh-empty">No buses predicted in the next 30 minutes.</div>`;
  }
  const dir = DIR_NAMES[s.dir] || '';
  return `
    <div class="sh-head">
      <div class="grow"><h2 class="sh-title">${esc(s.name)}</h2><div class="sh-sub">${dir ? `${dir}, stop ${s.id}` : `Stop ${s.id}`}</div>
        <div class="sh-meta">${s.routes.map(routeChip).join('')}</div></div>
      <div class="sh-actions">${saveBtn('stop', s.id)}${closeBtn}</div>
    </div>
    <div class="sh-row"><button class="btn" data-act="trip-to" data-kind="stop" data-id="${s.id}">${icon('trip')}Directions</button></div>
    <div class="sh-section"><h4>Arrivals</h4>${body}</div>`;
}

// ---- layers -----------------------------------------------------------------------------------------------------
export function openLayers() {
  startLive('layers', { render: layersHtml });
}

function layersHtml() {
  const s = store.get();
  const tSource = app.trains.source === 'official' ? 'your Train Tracker key' : 'Train Tracker';
  const nT = app.fleet ? app.fleet.count('train') : 0;
  const nB = app.fleet ? app.fleet.count('bus') : 0;
  const lineBtns = LINE_IDS.map(id => `<button class="line-toggle ${s.lines[id] ? 'on' : ''}" style="--c:${lineColor(app.data, id, app.theme)}" data-act="line" data-line="${id}" aria-pressed="${!!s.lines[id]}"><i></i>${LINE_NAMES[id]}</button>`).join('');
  const pins = s.busRoutes.map(rt => `<span class="chip-x">${routeChip(rt)}<span>${esc(routeName(rt))}</span><button data-act="unpin" data-route="${esc(rt)}" aria-label="Unpin route ${esc(rt)}">${icon('x')}</button></span>`).join('');
  const busOn = hasBusKey();
  return `
    <div class="sh-head"><div class="grow"><h2 class="sh-title">On the map</h2></div><div class="sh-actions">${closeBtn}</div></div>
    <div class="sh-section">
      <div class="toggle-row"><div class="grow"><div class="t">'L' trains</div>${s.showTrains ? `<div class="s">${nT} running, from ${tSource}</div>` : ''}</div>
        <button class="switch ${s.showTrains ? 'on' : ''}" data-act="trains" role="switch" aria-label="Show 'L' trains" aria-checked="${s.showTrains}"></button></div>
      <div class="lines-grid">${lineBtns}</div>
    </div>
    <div class="sh-section"><h4>Buses</h4>
      ${busOn ? '' : `<div class="note-card"><div class="t">Buses are off</div><div class="s">They need your own CTA Bus Tracker key. It's free and takes a few minutes.</div><button class="btn primary small" data-act="settings">${icon('key')}Add bus key</button></div>`}
      <div class="toggle-row"><div class="grow"><div class="t">Buses around you</div><div class="s">Every route on screen once you zoom in</div>${busOn && s.busNearby ? `<div class="s">${nB} showing now</div>` : ''}</div>
        <button class="switch ${s.busNearby ? 'on' : ''}" data-act="busNearby" role="switch" aria-label="Buses around you" aria-checked="${s.busNearby}"></button></div>
      <div class="toggle-row stack"><div class="t">Pinned routes</div><div class="s">Always on the map, at any zoom</div>
        <div class="chips">${pins}<button class="add-chip" data-act="addRoute">${icon('plus')}Add route</button></div></div>
    </div>`;
}

// ---- search -----------------------------------------------------------------------------------------------------
let searchMode = null; // 'route' when adding a pinned route

function renderResults() {
  const box = $('#results');
  const q = $('#q').value.trim();
  $('#q-clear').hidden = !q;
  if (!q) { box.hidden = true; box.innerHTML = ''; return; }
  const res = search(app.data, q);
  if (searchMode === 'route') { res.stations = []; res.stops = []; }
  const parts = [];
  if (res.routes.length) {
    parts.push(`<h3>Bus routes</h3>` + res.routes.map(r => `<button class="res" data-act="route" data-id="${esc(r.id)}">
      ${routeChip(r.id)}
      <span class="grow"><div class="t">${esc(r.name)}</div>${store.isPinned(r.id) ? '<div class="s">Pinned to the map</div>' : ''}</span>${icon('chev')}</button>`).join(''));
  }
  if (res.stations.length) {
    parts.push(`<h3>'L' stations</h3>` + res.stations.map(s => `<button class="res" data-act="station" data-id="${s.id}">
      <span class="res-ico">${icon('train')}</span>
      <span class="grow"><div class="t">${esc(s.name)}</div><div class="s">${s.lines.map(l => LINE_NAMES[l]).join(', ')}</div></span>${icon('chev')}</button>`).join(''));
  }
  if (res.stops.length) {
    parts.push(`<h3>Bus stops</h3>` + res.stops.map(s => `<button class="res" data-act="stop" data-id="${s.id}">
      <span class="res-ico">${icon('bus')}</span>
      <span class="grow"><div class="t">${esc(s.name)}</div><div class="s">${esc([DIR_NAMES[s.dir], s.routes.length ? `routes ${s.routes.slice(0, 6).join(', ')}` : ''].filter(Boolean).join(', '))}</div></span>${icon('chev')}</button>`).join(''));
  }
  const hint = searchMode === 'route' ? 'Try a route number like 22, or a name like Clark.' : 'Try a station name, a cross street such as Clark &amp; Division, or a route number.';
  box.innerHTML = parts.length ? parts.join('') : `<div class="empty"><p>Nothing matches “${esc(q)}”. ${hint}</p><button class="btn small" data-act="clearSearch">${icon('x')}Clear search</button></div>`;
  box.hidden = false;
}

export function closeSearch() {
  const was = document.body.classList.contains('searching') || !$('#results').hidden;
  $('#q').value = '';
  $('#q').blur();
  searchMode = null;
  $('#q').placeholder = 'Search stations, stops, routes';
  renderResults();
  document.body.classList.remove('searching');
  return was;
}

function startRouteSearch() {
  ui.closeSheet();
  searchMode = 'route';
  const q = $('#q');
  q.placeholder = 'Route number or name, e.g. 22';
  q.value = '';
  q.focus();
  document.body.classList.add('searching');
}

// ---- pages: Nearby / Saved ----------------------------------------------------------------------------------------
let pageTimer = 0;
let pageToken = 0;

export function showTab(tab) {
  app.tab = tab;
  $$('#tabs button').forEach(b => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('on', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  $('#page-trip').hidden = tab !== 'trip';
  $('#page-nearby').hidden = tab !== 'nearby';
  $('#page-saved').hidden = tab !== 'saved';
  document.body.classList.toggle('page-open', tab !== 'map');
  clearTimeout(pageTimer);
  if (tab !== 'map') { ui.closeSheet(); closeSearch(); if (tab === 'trip') showTripPage(); else loadPage(); }
}

function placeCard(item, dist, arrivalsHtml) {
  const isStation = item.kind === 'station';
  const sub = isStation
    ? item.lines.map(lineChip).join('')
    : `<span>${esc(DIR_NAMES[item.dir] || 'Bus stop')}</span>${item.routes.slice(0, 7).map(routeChip).join('')}`;
  return `<div class="card">
    <button class="card-head" data-act="${item.kind}" data-id="${item.id}" data-fly="1">
      <span class="res-ico">${icon(isStation ? 'train' : 'bus')}</span>
      <div class="grow"><div class="t">${esc(item.name)}</div><div class="s">${sub}</div></div>
      ${dist != null ? `<div class="dist">${fmtDist(dist)}</div>` : ''}
    </button>
    <div class="arr">${arrivalsHtml}</div>
  </div>`;
}

async function placeArrivals(items) {
  // stations: Train Tracker per station (key) or the train list; stops: one Bus Tracker call per 10 stops
  const out = new Map();
  const stations = items.filter(i => i.kind === 'station');
  const stops = items.filter(i => i.kind === 'stop');
  await Promise.all(stations.map(async s => {
    try {
      const r = await api.stationArrivals(s.id, app.trains.list);
      out.set(`station:${s.id}`, { groups: groupTrains(r.list) });
    } catch (e) { out.set(`station:${s.id}`, { error: e }); }
  }));
  if (stops.length) {
    if (!hasBusKey()) for (const s of stops) out.set(`stop:${s.id}`, { nokey: true });
    else {
      for (let i = 0; i < stops.length; i += 10) {
        const chunk = stops.slice(i, i + 10);
        try {
          const prds = await api.stopPredictions(chunk.map(s => s.id));
          for (const s of chunk) out.set(`stop:${s.id}`, { groups: groupBuses(prds.filter(p => p.stop === s.id)) });
        } catch (e) { for (const s of chunk) out.set(`stop:${s.id}`, { error: e }); }
      }
    }
  }
  return out;
}

function arrivalsFor(item, res) {
  if (!res) return skeleton(2);
  if (res.nokey) return ''; // one note above the bus stops says why (keyNote)
  if (res.error) return `<div class="sh-empty">${errorText(res.error)}</div>`;
  if (!res.groups.length) return `<div class="sh-empty">${item.kind === 'station' ? 'No trains heading here in the next few stops.' : 'No buses in the next 30 minutes.'}</div>`;
  return item.kind === 'station' ? trainRows(res.groups, 4) : busRows(res.groups, 4);
}

function nearbyItems() {
  const here = app.me || (() => { const c = app.tmap.map.getCenter(); return { lat: c.lat, lon: c.lng }; })();
  const st = nearbyStations(app.data, here.lat, here.lon, 1700, 4);
  const sp = nearbyStops(app.data, here.lat, here.lon, 450, 8);
  return { here, stations: st, stops: sp };
}

async function loadPage() {
  const token = ++pageToken;
  const tab = app.tab;
  clearTimeout(pageTimer);
  if (tab === 'nearby') {
    const { stations, stops } = nearbyItems();
    $('#nearby-sub').innerHTML = app.me ? `<span>${icon('locate')}Near you</span>` : `<span>${icon('map')}Near the middle of the map</span><button class="linkish" data-act="locate">Use my location</button>`;
    const items = [...stations.map(x => ({ item: x.s, d: x.d })), ...stops.map(x => ({ item: x.s, d: x.d }))];
    const body = $('#nearby-body');
    const draw = res => {
      if (!items.length) {
        body.innerHTML = `<div class="empty-state">${icon('scene-near', 'scene')}<h2>Nothing close by</h2><p>No 'L' station within a mile and no bus stop within a few blocks of ${app.me ? 'you' : 'the middle of the map'}.</p>${app.me ? `<button class="btn primary" data-act="tab" data-tab="map">${icon('map')}Open the map</button>` : `<button class="btn primary" data-act="locate">${icon('locate')}Use my location</button>`}</div>`;
        return;
      }
      const sHtml = stations.map(x => placeCard(x.s, x.d, arrivalsFor(x.s, res && res.get(`station:${x.s.id}`)))).join('');
      const bHtml = stops.map(x => placeCard(x.s, x.d, arrivalsFor(x.s, res && res.get(`stop:${x.s.id}`)))).join('');
      body.innerHTML = (sHtml ? `<h3>'L' stations</h3>${sHtml}` : '') + (bHtml ? `<h3>Bus stops</h3>${hasBusKey() ? '' : keyNote()}${bHtml}` : '');
    };
    if (!body.dataset.filled || body.dataset.filled !== 'nearby') draw(null);
    body.dataset.filled = 'nearby';
    const res = await placeArrivals(items.map(x => x.item));
    if (token !== pageToken || app.tab !== 'nearby') return;
    draw(res);
  } else if (tab === 'saved') {
    const body = $('#saved-body');
    const s = store.get();
    const items = s.saved.map(x => (x.kind === 'station' ? app.data.stations.get(x.id) : app.data.stops.get(x.id))).filter(Boolean);
    const pins = s.busRoutes;
    const trips = s.trips;
    const tripHtml = trips.length ? `<h3>Trips</h3>${trips.map(t => `<div class="trip-row"><button class="res" data-act="trip-load" data-id="${t.id}"><span class="res-ico">${icon('trip')}</span><span class="grow"><div class="t">${esc(t.note || `${t.from.label} to ${t.to.label}`)}</div><div class="s">${esc(t.from.label)} to ${esc(t.to.label)}</div></span></button><button class="icon-btn" data-act="trip-remove" data-id="${t.id}" aria-label="Remove trip ${esc(t.note || t.to.label)}">${icon('x')}</button></div>`).join('')}` : '';
    const draw = res => {
      if (!items.length && !pins.length && !trips.length) {
        body.innerHTML = `<div class="empty-state">${icon('scene-saved', 'scene')}<h2>Your stops go here</h2><p>Star a station or bus stop, or save a trip, and it shows up on this page.</p><button class="btn primary" data-act="tab" data-tab="nearby">${icon('pin')}Find stops nearby</button></div>`;
        return;
      }
      const cards = items.map(it => placeCard(it, app.me ? distTo(it) : null, arrivalsFor(it, res && res.get(`${it.kind}:${it.id}`)))).join('');
      const pinHtml = pins.length ? `<h3>Pinned bus routes</h3><div class="chips pinned">${pins.map(rt => `<span class="chip-x">${routeChip(rt)}<span>${esc(routeName(rt))}</span><button data-act="unpin" data-route="${esc(rt)}" aria-label="Unpin route ${esc(rt)}">${icon('x')}</button></span>`).join('')}</div>` : '';
      body.innerHTML = tripHtml + (items.length ? `<h3>Stops &amp; stations</h3>${items.some(i => i.kind === 'stop') && !hasBusKey() ? keyNote() : ''}${cards}` : '') + pinHtml;
    };
    // placeholders only the first time; a refresh keeps the last times on screen until new ones arrive
    if (!items.length || body.dataset.filled !== 'saved') draw(null);
    body.dataset.filled = 'saved';
    if (items.length) {
      const res = await placeArrivals(items);
      if (token !== pageToken || app.tab !== 'saved') return;
      draw(res);
    }
  } else return;
  pageTimer = setTimeout(() => { if (token === pageToken) loadPage(); }, 30000);
}

function distTo(it) {
  const a = app.me;
  const dLat = (it.lat - a.lat) * 111320, dLon = (it.lon - a.lon) * 111320 * Math.cos(a.lat * Math.PI / 180);
  return Math.hypot(dLat, dLon);
}

// ---- settings ---------------------------------------------------------------------------------------------------
export function openSettings() {
  closeSearch();
  ui.closeSheet();
  $('#page-settings').hidden = false;
  document.body.classList.add('page-open');
  renderSettings();
}

export function closeSettings() {
  if ($('#page-settings').hidden) return false;
  $('#page-settings').hidden = true;
  document.body.classList.toggle('page-open', app.tab !== 'map');
  return true;
}

const keyStatus = { bus: null, train: null }; // {ok, text}

function keyField(kind) {
  const s = store.get();
  const bus = kind === 'bus';
  const val = bus ? s.busKey : s.trainKey;
  const trouble = api.keyTrouble[kind];
  const st = keyStatus[kind] || (trouble === 'bad' ? { ok: false, text: 'CTA is not accepting this key.' } : trouble === 'limit' ? { ok: false, text: 'Daily limit reached for this key.' } : val ? { ok: true, text: 'Saved on this phone.' } : null);
  return `<div class="field">
    <label for="${kind}-key">${icon(bus ? 'bus' : 'train')}${bus ? 'Bus Tracker key' : 'Train Tracker key (optional)'}</label>
    ${bus
      ? `<p>Needed to see buses and bus times. It's free from CTA:</p>
         <ol class="steps"><li>Open Bus Tracker and sign in (create a free account first if you need one).</li><li>On the <b>Developer API</b> page, request a key.</li><li>Once CTA activates it, paste it here.</li></ol>
         <div class="links"><button class="linkish" data-act="ext" data-url="${BUS_KEY_URL}">Open Bus Tracker${icon('ext')}</button><button class="linkish" data-act="ext" data-url="${BUS_HELP_URL}">CTA's instructions${icon('ext')}</button></div>`
      : `<p>Trains already move without it. With your own key GetThere uses CTA's official train feed, and station boards also list scheduled departures.</p>
         <div class="links"><button class="linkish" data-act="ext" data-url="${TRAIN_KEY_URL}">Apply for a key${icon('ext')}</button></div>`}
    <div class="in-row">
      <input id="${kind}-key" value="${esc(val)}" placeholder="Paste key" autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="text">
      <button class="btn primary small" data-act="saveKey" data-kind="${kind}">Save</button>
    </div>
    ${st ? `<div class="status ${st.ok === true ? 'ok' : st.ok === false ? 'bad' : ''}">${icon(st.ok === false ? 'info' : st.ok ? 'check' : 'refresh')}${esc(st.text)}</div>` : ''}
  </div>`;
}

function renderSettings() {
  const s = store.get();
  const seg = ['auto', 'dark', 'light'].map(t => `<button class="${s.theme === t ? 'on' : ''}" data-act="theme" data-theme="${t}" aria-pressed="${s.theme === t}">${t === 'auto' ? 'Auto' : t === 'dark' ? 'Dark' : 'Light'}</button>`).join('');
  const meta = app.data.meta || {};
  const svc = String(meta.service || '').split('-');
  const svcText = svc.length === 2 ? `${svc[0].slice(4, 6)}/${svc[0].slice(6, 8)}/${svc[0].slice(0, 4)} to ${svc[1].slice(4, 6)}/${svc[1].slice(6, 8)}/${svc[1].slice(0, 4)}` : '';
  $('#settings-body').innerHTML = `
    <div class="brand"><span class="logo">${$('.search .logo').innerHTML}</span><div><b>GetThere</b><div class="sh-sub">Live CTA trains and buses</div></div></div>
    <div class="set-group"><h3>Appearance</h3><div class="seg">${seg}</div></div>
    <div class="set-group"><h3>Home-screen widgets</h3><div class="about">
      <p><b>Train approaching</b> draws your line running into your stop, with each train or bus where it is right now and a live countdown. <b>Countdown</b> is the small one: the next arrival in big numbers.</p>
      <ol class="steps"><li>Touch and hold an empty spot on your home screen, then tap <b>Widgets</b>.</li><li>Find <b>GetThere</b> and drag a widget onto your home screen.</li><li>Pick your stop and the way you're going, then tap <b>Add widget</b>.</li></ol>
      <p>Widgets refresh about every minute while your screen is on (tap the refresh arrow on one to update it now). Tapping a widget opens Transit, or this map if you choose.</p>
    </div></div>
    <div class="set-group"><h3>Live data</h3>${keyField('bus')}${keyField('train')}</div>
    <div class="set-group"><h3>About</h3><div class="about">
      <p>Trains and buses move as CTA reports them (about every 20–30 seconds); between reports GetThere glides each one along its line.</p>
      <p>Lines, stations and stops come from CTA's published schedule${svcText ? ` (service ${svcText})` : ''}.</p>
      <p>Data provided by Chicago Transit Authority. GetThere is not affiliated with or endorsed by CTA. Map © OpenStreetMap contributors, OpenMapTiles, OpenFreeMap.</p>
      <p>Your keys and saved stops stay on this phone.</p>
      <p>Version ${VERSION}</p>
    </div></div>`;
}

async function saveKey(kind) {
  const input = $(`#${kind}-key`);
  const key = input.value.trim();
  store.set(kind === 'bus' ? { busKey: key } : { trainKey: key });
  api.keyTrouble[kind] = null;
  if (!key) { keyStatus[kind] = null; renderSettings(); app.actions.keysChanged(); return; }
  keyStatus[kind] = { ok: null, text: 'Checking with CTA…' };
  renderSettings();
  try {
    await (kind === 'bus' ? api.testBusKey(key) : api.testTrainKey(key));
    keyStatus[kind] = { ok: true, text: kind === 'bus' ? 'Key works. Buses are on.' : 'Key works. Using CTA\'s official train feed.' };
    if (kind === 'bus') store.set({ tipBusKey: false });
  } catch (e) {
    keyStatus[kind] = { ok: false, text: e.kind === 'network' ? 'Saved, but CTA could not be reached to check it.' : (e.message || 'CTA did not accept this key.') };
  }
  if (!$('#page-settings').hidden) renderSettings();
  app.actions.keysChanged();
}

// ---- banner -----------------------------------------------------------------------------------------------------
export function renderBanner() {
  const b = $('#banner');
  const s = store.get();
  if (s.busKey.trim() || !s.tipBusKey) { b.hidden = true; return; }
  b.innerHTML = `<div class="b-title">${icon('bus')}Buses need a key</div>
    <p>It's free from CTA and takes a few minutes. Trains work without one.</p>
    <div class="row"><button class="btn primary small" data-act="settings">${icon('key')}Add bus key</button><button class="btn ghost small" data-act="dismissTip">Not now</button></div>`;
  b.hidden = false;
}

// ---- one click handler for everything ---------------------------------------------------------------------------
async function onAction(el) {
  const act = el.dataset.act;
  const id = el.dataset.id;
  const A = app.actions;
  ui.haptic();
  switch (act) {
    case 'close': ui.closeSheet(); break;
    case 'vehicle': {
      if (!A.selectVehicle(id, { fly: true })) ui.toast(el.dataset.route ? 'That bus isn\'t on the map yet' : 'That train isn\'t on the map right now');
      break;
    }
    case 'station': closeSearch(); if (app.tab !== 'map') showTab('map'); A.openStation(+id, { fly: true }); break;
    case 'stop': closeSearch(); if (app.tab !== 'map') showTab('map'); A.openStop(+id, { fly: true }); break;
    case 'route': {
      const rt = id;
      const pinNow = !store.isPinned(rt);
      if (pinNow) store.togglePinned(rt);
      closeSearch();
      if (app.tab !== 'map') showTab('map');
      A.showRoute(rt);
      if (!hasBusKey()) ui.toast(`Route ${rt} pinned. Add your bus key to see its buses.`, 3600);
      else ui.toast(pinNow ? `Route ${rt} pinned` : `Route ${rt}`);
      break;
    }
    case 'save': {
      const on = store.toggleSaved(el.dataset.kind, +id);
      ui.toast(on ? 'Saved' : 'Removed from Saved');
      refreshSheet();
      break;
    }
    case 'follow': A.toggleFollow(id); refreshSheet(); break;
    case 'pin': case 'unpin': {
      const rt = el.dataset.route;
      const on = store.togglePinned(rt);
      ui.toast(on ? `Route ${rt} pinned` : `Route ${rt} unpinned`);
      A.busesChanged();
      refreshSheet();
      if (app.tab === 'saved') loadPage();
      break;
    }
    case 'line': {
      const line = el.dataset.line;
      store.set({ lines: { ...store.get().lines, [line]: !store.get().lines[line] } });
      A.linesChanged();
      refreshSheet();
      break;
    }
    case 'trains': store.set({ showTrains: !store.get().showTrains }); A.linesChanged(); refreshSheet(); break;
    case 'busNearby': store.set({ busNearby: !store.get().busNearby }); A.busesChanged(); refreshSheet(); break;
    case 'addRoute': startRouteSearch(); break;
    case 'trip-load': showTab('trip'); loadTrip(id); break;
    case 'trip-remove': store.removeTrip(id); ui.toast('Trip removed'); loadPage(); break;
    case 'trip-to': {
      const p = el.dataset.kind === 'station' ? app.data.stations.get(+id) : app.data.stops.get(+id);
      if (!p) break;
      showTab('trip');
      tripTo({ kind: el.dataset.kind, id: p.id, label: p.name, lat: p.lat, lon: p.lon });
      break;
    }
    case 'clearSearch': { const q = $('#q'); q.value = ''; renderResults(); q.focus(); break; }
    case 'settings': openSettings(); break;
    case 'dismissTip': store.set({ tipBusKey: false }); renderBanner(); break;
    case 'tab': showTab(el.dataset.tab); break;
    case 'ext': ui.openExternal(el.dataset.url); break;
    case 'theme': store.set({ theme: el.dataset.theme }); A.applyTheme(); renderSettings(); break;
    case 'saveKey': await saveKey(el.dataset.kind); break;
    case 'locate': A.locate(); break;
    default: break;
  }
}

export function initScreens() {
  const delegate = root => root.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (el && root.contains(el)) { e.preventDefault(); onAction(el); }
  });
  ['#sheet-body', '#results', '#page-nearby', '#page-saved', '#page-settings', '#banner'].forEach(s => delegate($(s)));

  const q = $('#q');
  q.addEventListener('input', renderResults);
  q.addEventListener('focus', () => { document.body.classList.add('searching'); ui.closeSheet(); renderResults(); });
  q.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeSearch();
    if (e.key === 'Enter') { const first = $('#results .res'); if (first) onAction(first); }
  });
  q.addEventListener('blur', () => setTimeout(() => { if (!q.value.trim()) { document.body.classList.remove('searching'); searchMode = null; q.placeholder = 'Search stations, stops, routes'; } }, 150));
  $('#q-clear').addEventListener('click', () => { q.value = ''; renderResults(); q.focus(); });

  $('#btn-settings').addEventListener('click', () => { ui.haptic(); openSettings(); });
  $('#settings-back').addEventListener('click', () => closeSettings());
  $('#btn-layers').addEventListener('click', () => { ui.haptic(); closeSearch(); openLayers(); });
  $('#live').addEventListener('click', () => { closeSearch(); openLayers(); });
  $$('#tabs button').forEach(b => b.addEventListener('click', () => { ui.haptic(); closeSettings(); showTab(b.dataset.tab); }));
  $$('[data-refresh]').forEach(b => b.addEventListener('click', () => { ui.haptic(); loadPage(); }));
}

/** Android back button: close the top-most thing. True if something was closed. */
export function handleBack() {
  if (closeSettings()) return true;
  if (document.body.classList.contains('searching') || !$('#results').hidden) { closeSearch(); return true; }
  if (ui.closeSheet()) return true;
  if (app.tab === 'trip' && tripBack()) return true;
  if (app.tab !== 'map') { showTab('map'); return true; }
  return false;
}

export const reloadPage = () => { if (app.tab !== 'map') loadPage(); };
