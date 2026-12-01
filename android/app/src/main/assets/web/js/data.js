// The bundled map layer (built from CTA's schedule by tools/build-static.js): 'L' lines and stations,
// bus routes and stops, with the lookups the app needs (nearby, in view, search).

import { decodePolyline, Polyline, distM, lineHitsBox } from './geo.js';

export const LINE_IDS = ['red', 'blue', 'brown', 'green', 'orange', 'pink', 'purple', 'yellow'];
export const LINE_NAMES = { red: 'Red', blue: 'Blue', brown: 'Brown', green: 'Green', orange: 'Orange', pink: 'Pink', purple: 'Purple', yellow: 'Yellow' };
export const DIR_NAMES = { N: 'Northbound', S: 'Southbound', E: 'Eastbound', W: 'Westbound', NE: 'Northeastbound', NW: 'Northwestbound', SE: 'Southeastbound', SW: 'Southwestbound' };

const CELL = 0.005; // degrees, about 550 m north-south and 415 m east-west in Chicago
const cellKey = (lat, lon) => `${Math.floor(lat / CELL)}:${Math.floor(lon / CELL)}`;

export async function loadStatic() {
  const get = async url => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res.json();
  };
  const [rail, bus] = await Promise.all([get('data/rail.json'), get('data/bus.json')]);

  const lines = new Map();
  for (const l of rail.lines) {
    const coords = l.shapes.map(decodePolyline);
    lines.set(l.id, { id: l.id, name: l.name, color: l.color, text: l.text, coords, tracks: coords.map(c => new Polyline(c)) });
  }

  const stations = new Map();
  for (const s of rail.stations) stations.set(s.id, { ...s, kind: 'station' });

  const routes = new Map();
  for (const r of bus.routes) {
    const coords = r.shapes.map(decodePolyline);
    const tracks = coords.map(c => new Polyline(c));
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    for (const c of coords) for (const [lon, lat] of c) {
      if (lon < w) w = lon;
      if (lon > e) e = lon;
      if (lat < s) s = lat;
      if (lat > n) n = lat;
    }
    routes.set(r.id, { id: r.id, name: r.name, color: r.color, dirs: r.dirs, coords, tracks, box: [w, s, e, n] });
  }

  const stops = new Map();
  const grid = new Map();
  for (const [id, name, lat, lon, dir, rts] of bus.stops) {
    const stop = { kind: 'stop', id, name, lat, lon, dir, routes: rts ? rts.split(',') : [] };
    stops.set(id, stop);
    const k = cellKey(lat, lon);
    let cell = grid.get(k);
    if (!cell) grid.set(k, (cell = []));
    cell.push(stop);
  }

  return {
    meta: rail.meta,
    lines,
    stations,
    stationList: [...stations.values()],
    routes,
    routeList: [...routes.values()],
    stops,
    grid,
  };
}

export function nearbyStations(data, lat, lon, maxM = 1600, limit = 4) {
  return data.stationList
    .map(s => ({ s, d: distM(lat, lon, s.lat, s.lon) }))
    .filter(x => x.d <= maxM)
    .sort((a, b) => a.d - b.d)
    .slice(0, limit);
}

export function nearbyStops(data, lat, lon, maxM = 450, limit = 8) {
  const out = [];
  const r = Math.ceil(maxM / 400) + 1;
  const ci = Math.floor(lat / CELL), cj = Math.floor(lon / CELL);
  for (let i = ci - r; i <= ci + r; i++) {
    for (let j = cj - r; j <= cj + r; j++) {
      const cell = data.grid.get(`${i}:${j}`);
      if (!cell) continue;
      for (const s of cell) {
        const d = distM(lat, lon, s.lat, s.lon);
        if (d <= maxM) out.push({ s, d });
      }
    }
  }
  return out.sort((a, b) => a.d - b.d).slice(0, limit);
}

/** Bus stops inside box [w, s, e, n], at most `limit`, nearest the box centre first. */
export function stopsInBox(data, box, limit = 400) {
  const [w, s, e, n] = box;
  const out = [];
  for (let i = Math.floor(s / CELL); i <= Math.floor(n / CELL); i++) {
    for (let j = Math.floor(w / CELL); j <= Math.floor(e / CELL); j++) {
      const cell = data.grid.get(`${i}:${j}`);
      if (!cell) continue;
      for (const st of cell) if (st.lat >= s && st.lat <= n && st.lon >= w && st.lon <= e) out.push(st);
    }
  }
  if (out.length <= limit) return out;
  const cy = (s + n) / 2, cx = (w + e) / 2;
  return out.sort((a, b) => Math.abs(a.lat - cy) + Math.abs(a.lon - cx) - (Math.abs(b.lat - cy) + Math.abs(b.lon - cx))).slice(0, limit);
}

/** Bus routes with a shape crossing box [w, s, e, n]. */
export function routesInBox(data, box) {
  const [w, s, e, n] = box;
  const out = [];
  for (const r of data.routeList) {
    const b = r.box;
    if (b[2] < w || b[0] > e || b[3] < s || b[1] > n) continue;
    if (r.coords.some(c => lineHitsBox(c, box))) out.push(r.id);
  }
  return out;
}

// ---- search -----------------------------------------------------------------------------------------------------
const norm = s => String(s).toLowerCase().replace(/[&/'’.,()-]+/g, ' ').replace(/\s+/g, ' ').trim();

function score(name, tokens, q) {
  const n = norm(name);
  if (n === q) return 100;
  const words = n.split(' ');
  for (const t of tokens) if (!words.some(w => w.startsWith(t))) return 0;
  return n.startsWith(q) ? 60 : words[0].startsWith(tokens[0]) ? 40 : 20;
}

export function search(data, query) {
  const q = norm(query);
  if (!q) return { routes: [], stations: [], stops: [] };
  const tokens = q.split(' ');

  const routes = [];
  for (const r of data.routeList) {
    const id = r.id.toLowerCase();
    let sc = 0;
    if (id === q || id === q.replace(/^#/, '')) sc = 120;
    else if (/^[a-z]?\d/.test(q) && id.startsWith(tokens[0])) sc = tokens.length > 1 ? score(r.name, tokens.slice(1), tokens.slice(1).join(' ')) && 70 : 70;
    else sc = score(r.name, tokens, q);
    if (sc) routes.push({ r, sc });
  }
  routes.sort((a, b) => b.sc - a.sc || a.r.id.length - b.r.id.length || a.r.id.localeCompare(b.r.id, undefined, { numeric: true }));

  const stations = [];
  for (const s of data.stationList) {
    const sc = score(s.name, tokens, q);
    if (sc) stations.push({ s, sc });
  }
  stations.sort((a, b) => b.sc - a.sc || a.s.name.localeCompare(b.s.name));

  const stops = [];
  if (q.length >= 3) {
    for (const s of data.stops.values()) {
      const sc = score(s.name, tokens, q);
      if (sc) stops.push({ s, sc });
    }
    stops.sort((a, b) => b.sc - a.sc || a.s.name.localeCompare(b.s.name));
  }

  return {
    routes: routes.slice(0, 6).map(x => x.r),
    stations: stations.slice(0, 6).map(x => x.s),
    stops: stops.slice(0, 12).map(x => x.s),
  };
}
