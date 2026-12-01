// Live CTA data through the app's own /api proxy (the Android app answers it natively; tools/serve.js on a PC).
//   api/trains/map      Train Tracker's public map feed (positions + next stops of every train, no key)
//   api/tt/<name>       Train Tracker API (ttpositions, ttarrivals, ttfollow) with your key
//   api/bus/<name>      Bus Tracker API v3 (getvehicles, getpredictions, gettime) with your key

import * as F from './feeds.js';
import { store } from './store.js';

export const { ApiError } = F;
const TT_ROUTES = 'red,blue,brn,G,org,P,pink,Y';
const PUBLIC_LINES = 'R,B,G,T,O,P,V,Y';

/** Last problem with each key, so Settings can say what's wrong: {bus, train} -> null | 'bad' | 'limit' */
export const keyTrouble = { bus: null, train: null };

async function getJSON(path, params, timeout = 12000) {
  const qs = new URLSearchParams(params).toString();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(`api/${path}?${qs}`, { signal: ctrl.signal, cache: 'no-store' });
    const text = await res.text();
    if (!res.ok) throw new F.ApiError(res.status >= 502 ? 'network' : 'server', `HTTP ${res.status}`);
    try { return JSON.parse(text); } catch { throw new F.ApiError('server', 'Unreadable reply'); }
  } catch (e) {
    if (e instanceof F.ApiError) throw e;
    throw new F.ApiError('network', e && e.name === 'AbortError' ? 'Timed out' : 'No connection');
  } finally {
    clearTimeout(timer);
  }
}

/** Trip planning through the proxy: api/trip/plan and api/trip/geocode (Transitous, see trip.js). */
export const tripGet = (name, params) => getJSON(`trip/${name}`, params, 20000);

// ---- trains ------------------------------------------------------------------------------------------------------
/** Every train in service: {source: 'official'|'public', trains}. Falls back to the public feed if the key fails. */
export async function fetchTrains() {
  const key = store.get().trainKey.trim();
  if (key) {
    try {
      const j = await getJSON('tt/ttpositions', { key, rt: TT_ROUTES, outputType: 'JSON' });
      const trains = F.normOfficialPositions(j, Date.now());
      keyTrouble.train = null;
      return { source: 'official', trains };
    } catch (e) {
      if (e.kind === 'badkey' || e.kind === 'limit') keyTrouble.train = e.kind === 'badkey' ? 'bad' : 'limit';
      else throw e;
    }
  }
  const j = await getJSON('trains/map', { line: PUBLIC_LINES, MaxPredictions: 8 });
  return { source: 'public', trains: F.normPublicTrains(j, Date.now()) };
}

/** Arrivals at an 'L' station. `latest` is the newest train list (used when there is no Train Tracker key). */
export async function stationArrivals(stationId, latest) {
  const key = store.get().trainKey.trim();
  if (key && keyTrouble.train !== 'bad') {
    try {
      const j = await getJSON('tt/ttarrivals', { key, mapid: stationId, max: 30, outputType: 'JSON' });
      return { source: 'official', list: F.normOfficialEtas(j, Date.now()) };
    } catch (e) {
      if (e.kind !== 'badkey' && e.kind !== 'limit') throw e;
    }
  }
  return { source: 'public', list: F.arrivalsFromTrains(stationId, latest || []) };
}

/** A train's upcoming stops. */
export async function trainStops(train) {
  const key = store.get().trainKey.trim();
  if (key && keyTrouble.train !== 'bad' && train.run) {
    try {
      const j = await getJSON('tt/ttfollow', { key, runnumber: train.run, outputType: 'JSON' });
      const list = F.normOfficialEtas(j, Date.now());
      if (list.length) return list;
    } catch (e) {
      if (e.kind === 'network') throw e;
    }
  }
  return train.next || [];
}

// ---- buses -------------------------------------------------------------------------------------------------------
function busKey() {
  const key = store.get().busKey.trim();
  if (!key) throw new F.ApiError('nokey', 'Add your Bus Tracker key in Settings to see buses');
  return key;
}

function noteBusError(e) {
  if (e.kind === 'badkey') keyTrouble.bus = 'bad';
  else if (e.kind === 'limit') keyTrouble.bus = 'limit';
  throw e;
}

/** Buses on these routes (any number; Bus Tracker takes 10 per request). */
export async function fetchBuses(routes) {
  const key = busKey();
  const chunks = [];
  for (let i = 0; i < routes.length; i += 10) chunks.push(routes.slice(i, i + 10));
  try {
    const now = Date.now();
    const parts = await Promise.all(chunks.map(c => getJSON('bus/getvehicles', { key, rt: c.join(','), tmres: 's', format: 'json' })));
    keyTrouble.bus = null;
    return parts.flatMap(j => F.normBusVehicles(j, now));
  } catch (e) {
    return noteBusError(e);
  }
}

/** Predictions for up to 10 bus stops at once. */
export async function stopPredictions(stopIds) {
  const key = busKey();
  try {
    const j = await getJSON('bus/getpredictions', { key, stpid: stopIds.slice(0, 10).join(','), top: 30, format: 'json' });
    return F.normBusPredictions(j, Date.now());
  } catch (e) {
    return noteBusError(e);
  }
}

/** A bus's upcoming stops. */
export async function busStops(vid) {
  const key = busKey();
  try {
    const j = await getJSON('bus/getpredictions', { key, vid, top: 15, format: 'json' });
    return F.normBusPredictions(j, Date.now());
  } catch (e) {
    return noteBusError(e);
  }
}

// ---- key checks (Settings) ---------------------------------------------------------------------------------------
export async function testBusKey(key) {
  const j = await getJSON('bus/gettime', { key, format: 'json' });
  const r = j && j['bustime-response'];
  if (r && r.tm) return true;
  const msg = r && r.error && [].concat(r.error)[0] && [].concat(r.error)[0].msg;
  throw new F.ApiError('badkey', msg || 'Bus Tracker did not accept this key');
}

export async function testTrainKey(key) {
  const j = await getJSON('tt/ttarrivals', { key, mapid: 40380, max: 1, outputType: 'JSON' });
  F.normOfficialEtas(j, Date.now()); // throws on a bad key
  return true;
}
