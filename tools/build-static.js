#!/usr/bin/env node
/*
 * Builds GetThere's bundled map data from CTA's published schedule (GTFS).
 *
 *   node tools/build-static.js                 downloads google_transit.zip from transitchicago.com and unzips it
 *   node tools/build-static.js <gtfs folder>   uses a folder that already holds the unzipped .txt files
 *
 * Writes android/app/src/main/assets/web/data/rail.json and bus.json:
 *   rail.json  the eight 'L' lines (track shapes, colours) and every station with the lines that stop there
 *   bus.json   every bus route, its main shape each way, and every bus stop with the routes that stop there
 *
 * Shapes are simplified (Douglas-Peucker) and stored as Google encoded polylines (1e-5 degrees, about 1 m).
 * Live positions never come from here: this is only the map's static layer. Re-run it when CTA changes routes.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { execFileSync } = require('child_process');

const GTFS_URL = 'https://www.transitchicago.com/downloads/sch_data/google_transit.zip';
const OUT_DIR = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'assets', 'web', 'data');

// GTFS route_id -> GetThere line id. Order is the map's drawing order (first = bottom).
const RAIL = [
  ['Y', 'yellow', 'Yellow'], ['Pink', 'pink', 'Pink'], ['Org', 'orange', 'Orange'], ['P', 'purple', 'Purple'],
  ['Brn', 'brown', 'Brown'], ['G', 'green', 'Green'], ['Blue', 'blue', 'Blue'], ['Red', 'red', 'Red'],
];
const RAIL_ID = Object.fromEntries(RAIL.map(([g, id]) => [g, id]));
const LINE_ORDER = ['red', 'blue', 'brown', 'green', 'orange', 'pink', 'purple', 'yellow'];

// --- small helpers ---------------------------------------------------------------------------------------------
function parseCsvLine(line) {
  if (line.indexOf('"') < 0) return line.split(',');
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}

async function eachRow(file, fn) {
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  let header = null;
  for await (let line of rl) {
    if (!line) continue;
    if (!header) {
      header = parseCsvLine(line.replace(/^﻿/, '')).map(s => s.trim());
      continue;
    }
    const cells = parseCsvLine(line);
    const row = {};
    for (let i = 0; i < header.length; i++) row[header[i]] = cells[i] === undefined ? '' : cells[i];
    fn(row);
  }
}

// Local flat projection around Chicago: good to well under 1% for distances inside the city.
const LAT0 = 41.88;
const KX = 111320 * Math.cos(LAT0 * Math.PI / 180);
const KY = 110574;
const toXY = ([lat, lon]) => [lon * KX, lat * KY];

function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const x = a[0] + t * dx - p[0], y = a[1] + t * dy - p[1];
  return Math.sqrt(x * x + y * y);
}

function simplify(points, tol) {
  if (points.length < 3) return points;
  const xy = points.map(toXY);
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let maxD = 0, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = segDist(xy[i], xy[a], xy[b]);
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (idx >= 0 && maxD > tol) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return points.filter((_, i) => keep[i]);
}

function encNum(v) {
  v = v < 0 ? ~(v << 1) : (v << 1);
  let s = '';
  while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
  return s + String.fromCharCode(v + 63);
}
function encodePolyline(points) {
  let out = '', pLat = 0, pLon = 0;
  for (const [lat, lon] of points) {
    const iLat = Math.round(lat * 1e5), iLon = Math.round(lon * 1e5);
    out += encNum(iLat - pLat) + encNum(iLon - pLon);
    pLat = iLat; pLon = iLon;
  }
  return out;
}

function lengthM(points) {
  let d = 0;
  for (let i = 1; i < points.length; i++) {
    const a = toXY(points[i - 1]), b = toXY(points[i]);
    d += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return d;
}

/** True when every vertex of `a` lies within `tol` metres of polyline `b`. */
function containedIn(a, b, tol) {
  const bxy = b.map(toXY);
  for (const p of a) {
    const pxy = toXY(p);
    let best = Infinity;
    for (let i = 1; i < bxy.length && best > tol; i++) best = Math.min(best, segDist(pxy, bxy[i - 1], bxy[i]));
    if (best > tol) return false;
  }
  return true;
}

const round5 = v => Math.round(v * 1e5) / 1e5;
const hex = c => '#' + (c || '565A5C').toUpperCase();

// Bus stop_desc looks like "5900 W Jackson, Eastbound, Southside of the Street".
const DIR_SHORT = { Northbound: 'N', Southbound: 'S', Eastbound: 'E', Westbound: 'W', Northeastbound: 'NE', Northwestbound: 'NW', Southeastbound: 'SE', Southwestbound: 'SW' };
function stopDirection(desc) {
  for (const part of (desc || '').split(',')) {
    const d = DIR_SHORT[part.trim()];
    if (d) return d;
  }
  return '';
}

// --- download (only when no folder is given) ------------------------------------------------------------------
async function downloadGtfs() {
  const dir = path.join(os.tmpdir(), 'getthere-gtfs');
  fs.mkdirSync(dir, { recursive: true });
  const zip = path.join(dir, 'google_transit.zip');
  console.log('Downloading', GTFS_URL);
  const res = await fetch(GTFS_URL);
  if (!res.ok) throw new Error('Download failed: HTTP ' + res.status);
  fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  const need = ['routes.txt', 'trips.txt', 'shapes.txt', 'stops.txt', 'stop_times.txt', 'calendar.txt'];
  execFileSync('tar', ['-xf', zip, '-C', dir, ...need], { stdio: 'inherit' });
  return dir;
}

// --- main ------------------------------------------------------------------------------------------------------
async function main() {
  const dir = process.argv[2] ? path.resolve(process.argv[2]) : await downloadGtfs();
  const f = name => path.join(dir, name);
  const t0 = Date.now();

  // Schedule date range (for the "data from" note in the app).
  let start = '99999999', end = '00000000';
  await eachRow(f('calendar.txt'), r => {
    if (r.start_date < start) start = r.start_date;
    if (r.end_date > end) end = r.end_date;
  });

  const routes = new Map();
  await eachRow(f('routes.txt'), r => routes.set(r.route_id, r));

  // trips: which shapes each route uses, and how often
  const trips = new Map();
  const shapeUse = new Map(); // route_id -> Map(shape_id -> {count, dirId, dir})
  await eachRow(f('trips.txt'), r => {
    trips.set(r.trip_id, r.route_id);
    if (!r.shape_id) return;
    let m = shapeUse.get(r.route_id);
    if (!m) shapeUse.set(r.route_id, (m = new Map()));
    const s = m.get(r.shape_id) || { count: 0, dirId: r.direction_id, dir: r.direction };
    s.count++;
    m.set(r.shape_id, s);
  });

  // Choose shapes: every rail shape used by at least 3% of the line's trips; the busiest bus shape each way.
  const wanted = new Map(); // shape_id -> [route_id, dir]
  for (const [routeId, m] of shapeUse) {
    const route = routes.get(routeId);
    if (!route) continue;
    const total = [...m.values()].reduce((a, s) => a + s.count, 0);
    if (route.route_type === '1') {
      for (const [sid, s] of m) if (s.count / total >= 0.03) wanted.set(sid, [routeId, s.dir]);
    } else if (route.route_type === '3') {
      const best = new Map();
      for (const [sid, s] of m) {
        const b = best.get(s.dirId);
        if (!b || s.count > b.count) best.set(s.dirId, { sid, ...s });
      }
      for (const b of best.values()) wanted.set(b.sid, [routeId, b.dir]);
    }
  }

  const shapePts = new Map();
  await eachRow(f('shapes.txt'), r => {
    if (!wanted.has(r.shape_id)) return;
    let a = shapePts.get(r.shape_id);
    if (!a) shapePts.set(r.shape_id, (a = []));
    a.push([+r.shape_pt_sequence, +r.shape_pt_lat, +r.shape_pt_lon]);
  });
  for (const [sid, a] of shapePts) shapePts.set(sid, a.sort((x, y) => x[0] - y[0]).map(p => [p[1], p[2]]));

  // stops
  const stops = new Map();
  await eachRow(f('stops.txt'), r => stops.set(r.stop_id, r));

  // Trips whose stop order we keep: every 'L' trip, and a few trips on each bus route's main shape each way.
  const railTrip = new Map(); // trip_id -> route_id
  const busRep = new Map();   // trip_id -> {route, dir, dirId}
  const busRepCount = new Map();
  const mainBusShape = new Set([...wanted].filter(([, v]) => routes.get(v[0]) && routes.get(v[0]).route_type === '3').map(([sid]) => sid));
  await eachRow(f('trips.txt'), r => {
    const route = routes.get(r.route_id);
    if (!route) return;
    if (route.route_type === '1') railTrip.set(r.trip_id, r.route_id);
    else if (route.route_type === '3' && mainBusShape.has(r.shape_id)) {
      const k = r.route_id + '|' + r.direction_id;
      const n = busRepCount.get(k) || 0;
      if (n < 6) { busRep.set(r.trip_id, { route: r.route_id, dir: r.direction, dirId: r.direction_id }); busRepCount.set(k, n + 1); }
    }
  });

  // stop_times (about 200 MB): which routes stop where, and the stop order of the trips above
  const stopRoutes = new Map();
  const tripStops = new Map(); // trip_id -> [[sequence, stop_id, feet along, headsign]]
  let rows = 0;
  await eachRow(f('stop_times.txt'), r => {
    rows++;
    const routeId = trips.get(r.trip_id);
    if (!routeId) return;
    let s = stopRoutes.get(r.stop_id);
    if (!s) stopRoutes.set(r.stop_id, (s = new Set()));
    s.add(routeId);
    if (railTrip.has(r.trip_id) || busRep.has(r.trip_id)) {
      let t = tripStops.get(r.trip_id);
      if (!t) tripStops.set(r.trip_id, (t = []));
      t.push([+r.stop_sequence, r.stop_id, +r.shape_dist_traveled || 0, r.stop_headsign || '']);
    }
  });
  for (const t of tripStops.values()) t.sort((a, b) => a[0] - b[0]);

  // ---- rail --------------------------------------------------------------------------------------------------
  const lines = [];
  for (const [gtfsId, id, name] of RAIL) {
    const route = routes.get(gtfsId);
    const shapes = [...wanted].filter(([, v]) => v[0] === gtfsId).map(([sid]) => simplify(shapePts.get(sid) || [], 4))
      .filter(s => s.length > 1)
      .sort((a, b) => lengthM(b) - lengthM(a));
    // Drop shapes that only repeat track another shape already covers (short turns, the other direction).
    const kept = [];
    for (const s of shapes) if (!kept.some(k => containedIn(s, k, 30))) kept.push(s);
    lines.push({ id, name, color: hex(route.route_color), text: hex(route.route_text_color), shapes: kept.map(encodePolyline) });
  }

  const stations = new Map(); // parent station id -> station
  for (const [stopId, set] of stopRoutes) {
    const stop = stops.get(stopId);
    if (!stop) continue;
    const railLines = [...set].map(r => RAIL_ID[r]).filter(Boolean);
    if (!railLines.length) continue;
    const parentId = stop.parent_station || stopId;
    const parent = stops.get(parentId) || stop;
    let st = stations.get(parentId);
    if (!st) {
      st = { id: +parentId, name: parent.stop_name, lat: round5(+parent.stop_lat), lon: round5(+parent.stop_lon), lines: new Set(), ada: parent.wheelchair_boarding === '1' ? 1 : 0 };
      stations.set(parentId, st);
    }
    railLines.forEach(l => st.lines.add(l));
  }
  const stationList = [...stations.values()]
    .map(s => ({ ...s, lines: LINE_ORDER.filter(l => s.lines.has(l)) }))
    .sort((a, b) => a.id - b.id);

  // ---- bus ---------------------------------------------------------------------------------------------------
  const busRoutes = [];
  for (const r of routes.values()) {
    if (r.route_type !== '3') continue;
    const shapes = [...wanted].filter(([, v]) => v[0] === r.route_id)
      .map(([sid, v]) => ({ dir: v[1], pts: simplify(shapePts.get(sid) || [], 6) }))
      .filter(s => s.pts.length > 1);
    busRoutes.push({
      id: r.route_id,
      name: r.route_long_name,
      color: hex(r.route_color),
      dirs: shapes.map(s => s.dir),
      shapes: shapes.map(s => encodePolyline(s.pts)),
    });
  }
  const num = id => { const n = parseInt(id, 10); return isNaN(n) ? 1e9 : n; };
  busRoutes.sort((a, b) => num(a.id) - num(b.id) || a.id.localeCompare(b.id));
  const busIds = new Set(busRoutes.map(r => r.id));

  const busStops = [];
  for (const [stopId, set] of stopRoutes) {
    const stop = stops.get(stopId);
    if (!stop || stop.location_type === '1') continue;
    const rts = [...set].filter(r => busIds.has(r)).sort((a, b) => num(a) - num(b) || a.localeCompare(b));
    if (!rts.length) continue;
    busStops.push([+stopId, stop.stop_name, round5(+stop.stop_lat), round5(+stop.stop_lon), stopDirection(stop.stop_desc), rts.join(',')]);
  }
  busStops.sort((a, b) => a[0] - b[0]);

  // ---- widgets: which way trains approach each station -------------------------------------------------------
  // Every distinct 'L' station sequence used by at least 3% of a line's trips. Loop lines (Brown, Orange, Pink,
  // Purple Express) run round trips that start and end at their terminal: those are treated as a circle.
  const parentOf = id => { const s = stops.get(id); return s && s.parent_station ? s.parent_station : id; };
  const railPat = new Map();
  const routeTrips = new Map();
  for (const [tid, routeId] of railTrip) {
    const t = tripStops.get(tid);
    if (!t || t.length < 2) continue;
    const st = [], ft = [], hs = [];
    for (const [, sid, d, h] of t) {
      const p = parentOf(sid);
      if (st.length && st[st.length - 1] === p) continue;
      st.push(p); ft.push(d); hs.push(h);
    }
    const key = routeId + '|' + st.join('>');
    const p = railPat.get(key) || { route: routeId, n: 0, st, ft, hs };
    p.n++;
    railPat.set(key, p);
    routeTrips.set(routeId, (routeTrips.get(routeId) || 0) + 1);
  }
  const patterns = [...railPat.values()].filter(p => p.n / routeTrips.get(p.route) >= 0.03);

  const reverseHead = (route, station) => {
    const p = patterns.filter(q => q.route === route && q.st[0] === station).sort((a, b) => b.n - a.n)[0];
    return p ? p.hs[0] : '';
  };
  const railOpts = new Map(); // station -> Map(route|prev -> option)
  for (const p of patterns) {
    const L = p.st.length;
    const cyclic = p.st[0] === p.st[L - 1];
    const U = cyclic ? L - 1 : L; // distinct positions round a circle
    const segFt = i => (cyclic && i === 0 ? p.ft[L - 1] - p.ft[L - 2] : p.ft[i] - p.ft[i - 1]); // from position i-1 to i
    for (let j = 1; j < L; j++) {
      const pos = cyclic && j === L - 1 ? 0 : j;
      const S = p.st[pos], prev = p.st[j - 1];
      let to = p.hs[j];
      if (j === L - 1) to = cyclic ? p.hs[0] : reverseHead(p.route, S); // trains end here and turn back
      const seq = [[+S, 0]];
      let cur = pos, acc = 0;
      for (let steps = 0; steps < U - 1 && seq.length < 20 && acc < 25000; steps++) {
        if (cur === 0 && !cyclic) break;
        acc += segFt(cur) * 0.3048;
        cur = cur === 0 ? U - 1 : cur - 1;
        seq.push([+p.st[cur], Math.round(acc)]);
      }
      if (seq.length < 2) continue;
      const k = RAIL_ID[p.route] + '|' + prev;
      let m = railOpts.get(S);
      if (!m) railOpts.set(S, (m = new Map()));
      const o = m.get(k);
      if (!o) m.set(k, { line: RAIL_ID[p.route], to: to ? [to] : [], n: p.n, seq });
      else {
        if (to && !o.to.includes(to)) o.to.push(to);
        o.n += p.n;
        if (seq.length > o.seq.length) o.seq = seq;
      }
    }
  }
  const railDirs = {};
  for (const [S, m] of railOpts) {
    railDirs[S] = [...m.values()]
      .sort((a, b) => LINE_ORDER.indexOf(a.line) - LINE_ORDER.indexOf(b.line) || b.n - a.n)
      .map(o => ({ line: o.line, to: o.to, seq: o.seq }));
  }

  // ---- widgets: each bus route's stop order, both ways ------------------------------------------------------
  const busPat = {};
  const bestRep = new Map(); // route|dirId -> longest representative trip
  for (const [tid, info] of busRep) {
    const t = tripStops.get(tid);
    if (!t) continue;
    const k = info.route + '|' + info.dirId;
    const b = bestRep.get(k);
    if (!b || t.length > b.t.length) bestRep.set(k, { t, info });
  }
  for (const { t, info } of bestRep.values()) {
    const last = stops.get(t[t.length - 1][1]);
    const head = (t[0][3] || '').trim() || (last ? last.stop_name : '');
    (busPat[info.route] ||= []).push({ d: info.dir, to: head, s: t.map(x => +x[1]), f: t.map(x => Math.round(x[2])) });
  }

  // ---- write -------------------------------------------------------------------------------------------------
  const meta = { source: 'CTA GTFS schedule', service: `${start}-${end}`, built: new Date().toISOString().slice(0, 10) };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const rail = JSON.stringify({ meta, lines, stations: stationList });
  const bus = JSON.stringify({ meta, routes: busRoutes, stopFields: ['id', 'name', 'lat', 'lon', 'dir', 'routes'], stops: busStops });
  const dirs = JSON.stringify({ meta, note: 'per station: [{line, to: [destinations], seq: [[stationId, metres before this station], ...]}]', stations: railDirs });
  const busP = JSON.stringify({ meta, note: 'per route: [{d: direction, to: destination, s: [stop ids in order], f: [feet along the route]}]', routes: busPat });
  fs.writeFileSync(path.join(OUT_DIR, 'rail.json'), rail);
  fs.writeFileSync(path.join(OUT_DIR, 'bus.json'), bus);
  fs.writeFileSync(path.join(OUT_DIR, 'rail-dirs.json'), dirs);
  fs.writeFileSync(path.join(OUT_DIR, 'bus-patterns.json'), busP);
  console.log(`rail-dirs.json: ${Object.keys(railDirs).length} stations, ${Object.values(railDirs).reduce((a, x) => a + x.length, 0)} directions, ${(dirs.length / 1024).toFixed(0)} KB`);
  console.log(`bus-patterns.json: ${Object.keys(busPat).length} routes, ${(busP.length / 1024).toFixed(0)} KB`);

  console.log(`stop_times rows: ${rows.toLocaleString()}  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  console.log(`rail.json: ${lines.length} lines (${lines.map(l => l.id + ':' + l.shapes.length).join(' ')}), ${stationList.length} stations, ${(rail.length / 1024).toFixed(0)} KB`);
  console.log(`bus.json: ${busRoutes.length} routes, ${busStops.length} stops, ${(bus.length / 1024).toFixed(0)} KB`);
  console.log(`service dates ${start} to ${end}`);
}

main().catch(e => { console.error(e); process.exit(1); });
