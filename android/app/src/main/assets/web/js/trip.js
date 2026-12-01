// Trip planning: addresses and routes come from Transitous (https://transitous.org, the MOTIS 2 API), reached
// through the app's own /api/trip proxy (the Android app answers it natively; tools/serve.mjs on a PC), and are
// matched to GetThere's CTA data (stations, bus stops, lines) so the first ride can show live times.
//
// Transitous is a free, volunteer-run service for open-source apps. Keep requests few: address search waits
// until you stop typing, routes are asked for only when you press the button, and widgets never call it.
// Credit it where routes are shown (TRANSITOUS_SOURCES).

import { LINE_NAMES } from './data.js';
import { tripGet } from './api.js';

export const TRANSITOUS_SOURCES = 'https://transitous.org/sources/';
const CTA = 'us-il-CTA_';
// CTA's GTFS route ids for the 'L' lines -> GetThere's line ids
const RAIL_IDS = { Red: 'red', Blue: 'blue', Brn: 'brown', G: 'green', Org: 'orange', P: 'purple', Pexp: 'purple', Pink: 'pink', Y: 'yellow' };
const CHICAGO = { lat: 41.8781, lon: -87.6298 };

const ctaPart = id => (typeof id === 'string' && id.startsWith(CTA) ? id.slice(CTA.length) : null);
const R = Math.PI / 180;
export const distM = (a, b) => {
  const x = (b.lon - a.lon) * R * Math.cos(((a.lat + b.lat) / 2) * R), y = (b.lat - a.lat) * R;
  return Math.hypot(x, y) * 6371008.8;
};

/** Google's encoded polyline at any precision (Transitous uses 7). Returns [[lon, lat], ...]. */
export function decodePolyline(str, precision = 5) {
  const k = 10 ** precision;
  const pts = [];
  let i = 0, lat = 0, lon = 0;
  while (i < str.length) {
    let b, shift = 0, result = 0;
    do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20 && i < str.length);
    lat += (result & 1) ? ~(result >> 1) : (result >> 1);
    shift = 0; result = 0;
    do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20 && i < str.length);
    lon += (result & 1) ? ~(result >> 1) : (result >> 1);
    pts.push([lon / k, lat / k]);
  }
  return pts;
}

/** A walk in plain US units: "350 ft", "0.4 mi". */
export function walkText(m) {
  const ft = m * 3.28084;
  if (ft < 900) return `${Math.max(50, Math.round(ft / 50) * 50)} ft`;
  return `${(m / 1609.344).toFixed(1)} mi`;
}

/** "24 min", "1 hr 5 min". */
export function durationText(seconds) {
  const m = Math.max(1, Math.round(seconds / 60));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} hr ${r} min` : `${h} hr`;
}

// ---- legs and itineraries -------------------------------------------------------------------------------------------
/**
 * One leg in GetThere's terms. kind: 'walk' | 'train' (CTA 'L') | 'bus' (CTA bus) | 'transit' (Metra, Pace, ...).
 * For CTA rides, from/to carry the 'L' station id (station) or Bus Tracker stop id (stop), so live data can be found.
 */
export function normalizeLeg(l, data = null) {
  const routeKey = ctaPart(l.routeId);
  const line = routeKey ? RAIL_IDS[routeKey] || null : null;
  const kind = l.mode === 'WALK' ? 'walk' : line ? 'train' : routeKey && l.mode === 'BUS' ? 'bus' : 'transit';
  const place = (p, end) => ({
    name: p.name === 'START' || p.name === 'END' ? null : p.name,
    lat: p.lat, lon: p.lon,
    station: kind === 'train' ? +ctaPart(p.parentId) || null : null,
    stop: kind === 'bus' ? +ctaPart(p.stopId) || null : null,
    time: Date.parse(end ? p.arrival || p.scheduledArrival || l.endTime : p.departure || p.scheduledDeparture || l.startTime),
  });
  const routeName = kind === 'train' ? `${LINE_NAMES[line]} Line`
    : kind === 'bus' ? `${routeKey} ${(data && data.routes && data.routes.get(routeKey) || {}).name || l.routeLongName || ''}`.trim()
      : kind === 'transit' ? (l.routeShortName || l.routeLongName || l.displayName || l.agencyName || 'Transit') : 'Walk';
  return {
    kind,
    mode: l.mode,
    route: kind === 'train' ? line : kind === 'bus' ? routeKey : kind === 'transit' ? (l.routeShortName || '') : '',
    name: routeName,
    agency: l.agencyName || '',
    color: l.routeColor ? `#${l.routeColor}` : null,
    headsign: l.headsign || '',
    from: place(l.from, false),
    to: place(l.to, true),
    start: Date.parse(l.startTime),
    end: Date.parse(l.endTime),
    seconds: l.duration || 0,
    meters: l.distance || 0,
    stops: kind === 'walk' ? 0 : (l.intermediateStops || []).length + 1,
    geometry: l.legGeometry && l.legGeometry.points ? decodePolyline(l.legGeometry.points, l.legGeometry.precision || 6) : [],
    live: !!l.realTime,
  };
}

/** A walk between two platforms of one station is a change of trains, not a walk worth describing. */
export const isChange = (leg, prev, next) => leg.kind === 'walk' && !!prev && !!next && prev.kind !== 'walk' && next.kind !== 'walk'
  && (leg.meters < 120 || (prev.to.name && prev.to.name === next.from.name));

/** What makes two itineraries "the same route": the same rides from the same places. */
const routeKey = legs => legs.filter(l => l.kind !== 'walk').map(l => `${l.kind}:${l.route}:${l.from.station || l.from.stop || l.from.name}:${l.to.station || l.to.stop || l.to.name}`).join('>');

/**
 * Itineraries from a /plan reply, in GetThere's terms. The same route leaving later is folded into the first one
 * (its later departures are kept in `later`), so the list shows choices, not the same choice five times.
 */
export function normalizePlan(json, data = null) {
  const list = [];
  for (const it of (json && json.itineraries) || []) {
    const legs = it.legs.map(l => normalizeLeg(l, data));
    const rides = legs.filter(l => l.kind !== 'walk');
    const item = {
      start: Date.parse(it.startTime),
      end: Date.parse(it.endTime),
      seconds: it.duration,
      transfers: Math.max(0, rides.length - 1),
      walkMeters: Math.round(legs.filter(l => l.kind === 'walk').reduce((s, l) => s + l.meters, 0)),
      legs,
      key: routeKey(legs),
      later: [],
    };
    const same = list.find(x => x.key === item.key);
    if (same) { same.later.push(rides.length ? rides[0].from.time : item.start); continue; }
    list.push(item);
  }
  list.sort((a, b) => a.end - b.end || a.seconds - b.seconds);
  return list;
}

// ---- saved routes -------------------------------------------------------------------------------------------------
/**
 * A route to keep (Saved tab, widget setup): its rides and walks, without the map line or one day's clock times.
 * Each CTA ride keeps its 'L' station or Bus Tracker stop at both ends, so a widget can be made from it later.
 */
export function compactRoute(it) {
  const end = p => ({ name: p.name || null, station: p.station || null, stop: p.stop || null });
  return {
    key: it.key,
    seconds: it.seconds,
    legs: it.legs.map(l => ({ kind: l.kind, route: l.route, name: l.name, color: l.color, headsign: l.headsign,
      from: end(l.from), to: end(l.to), seconds: l.seconds, meters: Math.round(l.meters), stops: l.stops })),
  };
}

/** The CTA rides of a saved route: the ones a widget can show. */
export const ctaRides = route => ((route && route.legs) || []).filter(l => (l.kind === 'train' && l.from.station) || (l.kind === 'bus' && l.from.stop));

/** A saved route in words: "Red Line, Jackson to Addison"; "60 bus, then Red Line, Washington & Franklin to Addison". */
export function routeText(route) {
  const rides = ((route && route.legs) || []).filter(l => l.kind !== 'walk');
  if (!rides.length) return 'Walk the whole way';
  const names = rides.map(r => (r.kind === 'train' ? `${LINE_NAMES[r.route]} Line` : r.kind === 'bus' ? `${r.route} bus` : r.name)).join(', then ');
  // an 'L' station's line in brackets ("Jackson (Red)") repeats what the line's name already says
  const place = (r, p) => (r.kind === 'train' ? String(p.name || '').replace(/\s*\([^)]*\)\s*$/, '') : p.name || '');
  const a = place(rides[0], rides[0].from), b = place(rides[rides.length - 1], rides[rides.length - 1].to);
  return a && b ? `${names}, ${a} to ${b}` : names;
}

// The Loop's stations: trains "to Loop" go round it and end their trip there.
const LOOP = new Set([40380, 41700, 40680, 40850, 40160, 40040, 40730]);
const graphs = new WeakMap();

/**
 * One line's track as a map of neighbours: every two stations next to each other in any "previous stations" list
 * of rail-dirs.json are next to each other on the track (whichever way the list runs), at the distance between them.
 */
export function lineGraph(dirs, line) {
  let byLine = graphs.get(dirs);
  if (!byLine) graphs.set(dirs, (byLine = new Map()));
  if (byLine.has(line)) return byLine.get(line);
  const g = new Map();
  const link = (a, b, d) => {
    if (a === b || !(d > 0)) return;
    for (const [x, y] of [[a, b], [b, a]]) {
      if (!g.has(x)) g.set(x, new Map());
      const old = g.get(x).get(y);
      if (old == null || d < old) g.get(x).set(y, d);
    }
  };
  for (const [sid, opts] of Object.entries(dirs)) {
    for (const o of opts) {
      if (o.line !== line) continue;
      const seq = o.seq[0] && o.seq[0][0] === +sid ? o.seq : [[+sid, 0], ...o.seq];
      for (let i = 1; i < seq.length; i++) link(seq[i - 1][0], seq[i][0], Math.abs(seq[i][1] - seq[i - 1][1]));
    }
  }
  byLine.set(line, g);
  return g;
}

/**
 * The 'L' stations after `stationId` for a direction option from rail-dirs.json ({line, to, seq}), nearest first,
 * with the distance along the track: where you can get off. They are the stations on the way from yours to where
 * the trains in that direction end (each named end station, or the Loop for trains "to Loop").
 * `stations` lists {id, name} so the end stations can be found by name.
 */
export function stationsAhead(dirs, stations, stationId, o) {
  const g = lineGraph(dirs, o.line);
  if (!g.has(stationId)) return [];
  // shortest distances along the track from your station, and the way back from each station
  const dist = new Map([[stationId, 0]]), prev = new Map(), todo = new Set([stationId]);
  while (todo.size) {
    let u = null;
    for (const x of todo) if (u == null || dist.get(x) < dist.get(u)) u = x;
    todo.delete(u);
    for (const [v, d] of g.get(u) || []) {
      const nd = dist.get(u) + d;
      if (!dist.has(v) || nd < dist.get(v)) { dist.set(v, nd); prev.set(v, u); todo.add(v); }
    }
  }
  const clean = n => n.replace(/\s*\(.*\)$/, '').trim().toLowerCase();
  const all = [...stations]; // may be an iterator (a Map's values): read it once
  const ends = new Set();
  for (const name of o.to) {
    if (/^loop$/i.test(name)) { for (const id of LOOP) if (g.has(id)) ends.add(id); continue; }
    for (const s of all) if (g.has(s.id) && clean(s.name) === clean(name)) ends.add(s.id);
  }
  const ahead = new Set();
  for (const end of ends) {
    for (let x = end; x != null && x !== stationId; x = prev.get(x)) ahead.add(x);
  }
  return [...ahead].filter(id => dist.has(id)).map(id => ({ id, m: Math.round(dist.get(id)) })).sort((a, b) => a.m - b.m);
}

/** The first ride on a CTA train or bus: the one GetThere can show live times for. */
export const firstCtaRide = it => it.legs.find(l => l.kind === 'train' || l.kind === 'bus') || null;

// ---- places -----------------------------------------------------------------------------------------------------------
const PLACE_KIND = { ADDRESS: 'address', PLACE: 'place', STOP: 'stop' };

/** Address search results, best first, with near-duplicates (one building's many entrances) folded together. */
export function normalizePlaces(json, near = CHICAGO) {
  const out = [];
  for (const m of Array.isArray(json) ? json : []) {
    if (typeof m.lat !== 'number' || typeof m.lon !== 'number') continue;
    const areas = m.areas || [];
    const city = (areas.find(a => a.default) || areas.find(a => a.adminLevel === 8) || {}).name || '';
    // an address's name already reads "233 South Wacker Drive"; fall back to its parts
    const label = m.name || [m.houseNumber, m.street].filter(Boolean).join(' ');
    if (!label) continue;
    const p = { kind: PLACE_KIND[m.type] || 'place', label, sub: city, lat: m.lat, lon: m.lon };
    // far outside the Chicago area is almost never what someone planning a CTA trip means
    if (distM(near, p) > 120000) continue;
    if (out.some(o => o.label.toLowerCase() === label.toLowerCase() && distM(o, p) < 250)) continue;
    out.push(p);
  }
  return out.slice(0, 6);
}

// ---- network ------------------------------------------------------------------------------------------------------------
const DIRS = { N: 'North', S: 'South', E: 'East', W: 'West' };
const SUFFIXES = { st: 'Street', ave: 'Avenue', av: 'Avenue', blvd: 'Boulevard', dr: 'Drive', rd: 'Road', pkwy: 'Parkway', pl: 'Place', ct: 'Court', ln: 'Lane', hwy: 'Highway', ter: 'Terrace' };

/** Chicago addresses are typed short ("233 S Wacker Dr"); the address search finds them written out. */
export function expandAddress(q) {
  if (!/^\d+[a-z]?\s/i.test(q)) return q; // only street addresses, never place names like "St. Louis"
  return q
    .replace(/^(\d+[a-z]?)\s+([NSEW])\.?\s+/i, (m, n, d) => `${n} ${DIRS[d.toUpperCase()]} `)
    .replace(/\s(st|ave|av|blvd|dr|rd|pkwy|pl|ct|ln|hwy|ter)\.?$/i, (m, s) => ` ${SUFFIXES[s.toLowerCase()]}`);
}

const placeCache = new Map();

/** Addresses, places and stops matching `text`, near `near` (the map, or you). Cached for the session. */
export async function findPlaces(text, near = CHICAGO) {
  const q = expandAddress(text.trim().replace(/\s+/g, ' '));
  if (q.length < 3) return [];
  const key = q.toLowerCase();
  if (placeCache.has(key)) return placeCache.get(key);
  const j = await tripGet('geocode', { text: q, place: `${near.lat.toFixed(4)},${near.lon.toFixed(4)}`, placeBias: 5 });
  const list = normalizePlaces(j, near);
  placeCache.set(key, list);
  return list;
}

/** Ways to get from one place to another ({lat, lon}), leaving now, leaving at `time`, or arriving by it. */
export async function planTrip(from, to, { time = null, arriveBy = false } = {}, data = null) {
  const params = { fromPlace: `${from.lat.toFixed(6)},${from.lon.toFixed(6)}`, toPlace: `${to.lat.toFixed(6)},${to.lon.toFixed(6)}` };
  if (time) { params.time = new Date(time).toISOString(); params.arriveBy = String(!!arriveBy); }
  const j = await tripGet('plan', params);
  return normalizePlan(j, data);
}
