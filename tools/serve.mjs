#!/usr/bin/env node
/*
 * Runs GetThere on a PC for testing: serves the app's web files and answers its /api calls the same way the
 * Android app does (MainActivity.kt), by fetching from CTA.
 *
 *   node tools/serve.mjs [port]          then open http://localhost:5179
 *
 * Test key "DEMO" (development only, never in the app): with Bus Tracker key DEMO you get simulated buses that
 * drive along the real routes, and with Train Tracker key DEMO the official-API code path is fed from the live
 * public train feed (reshaped into the official API's format). Any other key goes to CTA unchanged.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Polyline, decodePolyline, distM } from '../android/app/src/main/assets/web/js/geo.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(here, '..', 'android', 'app', 'src', 'main', 'assets', 'web');
const PORT = +(process.argv[2] || 5179);
const UA = 'GetThere/1.0 (dev server)';
// Transitous asks every request to name the app, its version and a contact (the project page)
const TRIP_UA = 'GetThere/dev (PC dev server; +https://github.com/RicardoR2008/getthere)';

const UPSTREAM = {
  trains: { map: 'https://www.transitchicago.com/traintracker/PredictionMap/tmTrains.aspx' },
  tt: Object.fromEntries(['ttpositions', 'ttarrivals', 'ttfollow'].map(n => [n, `https://lapi.transitchicago.com/api/1.0/${n}.aspx`])),
  bus: Object.fromEntries(['getvehicles', 'getpredictions', 'gettime', 'getroutes', 'getdirections', 'getstops', 'getpatterns', 'getdetours', 'getservicebulletins']
    .map(n => [n, `https://www.ctabustracker.com/bustime/api/v3/${n}`])),
  trip: { plan: 'https://api.transitous.org/api/v1/plan', geocode: 'https://api.transitous.org/api/v1/geocode' },
};

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon' };

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

// ---- Chicago local time strings ----------------------------------------------------------------------------------
const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
function local(ms) {
  const p = {};
  for (const x of fmt.formatToParts(new Date(ms))) p[x.type] = x.value;
  return p;
}
const busTime = ms => { const p = local(ms); return `${p.year}${p.month}${p.day} ${p.hour}:${p.minute}:${p.second}`; };
const ttTime = ms => { const p = local(ms); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`; };

// ---- DEMO trains: the live public feed reshaped as Train Tracker API replies -------------------------------------
const TT_NAME = { R: 'red', B: 'blue', G: 'g', T: 'brn', O: 'org', P: 'p', V: 'pink', Y: 'y' };
const TT_RT = { R: 'Red', B: 'Blue', G: 'G', T: 'Brn', O: 'Org', P: 'P', V: 'Pink', Y: 'Y' };
async function publicTrains() {
  const r = await fetch(`${UPSTREAM.trains.map}?line=R,B,G,T,O,P,V,Y&MaxPredictions=12`, { headers: { 'User-Agent': UA } });
  return JSON.parse(await r.text());
}
const mins = s => { const t = String(s).replace(/<[^>]*>/g, ''); return /due/i.test(t) ? 0 : parseInt(t, 10) || 0; };
const compass = rad => Math.round((((90 - (rad * 180) / Math.PI) % 360) + 360) % 360);

async function demoTrainTracker(name, q) {
  const feed = await publicTrains();
  const now = Date.now();
  const etaOf = (g, m, p) => ({
    staId: String(Math.round(p[0])), stpId: '30000', staNm: p[1], stpDe: `Service toward ${m.DestName}`, rn: m.RunNumber, rt: TT_RT[g.Line],
    destSt: '30000', destNm: m.DestName, trDr: '1', prdt: ttTime(now), arrT: ttTime(now + mins(p[2]) * 60000),
    isApp: mins(p[2]) <= 1 ? '1' : '0', isSch: '0', isDly: '0', isFlt: '0', flags: null,
    lat: String(m.Position.Lat), lon: String(m.Position.Lng), heading: String(compass(m.Direction)),
  });
  const base = { tmst: ttTime(now), errCd: '0', errNm: null };
  if (name === 'ttpositions') {
    const route = feed.dataObject.map(g => {
      const trains = g.Markers.map(m => {
        const p = m.Predictions[0] || [0, '', '0'];
        return { rn: m.RunNumber, destSt: '30000', destNm: m.DestName, trDr: '1', nextStaId: String(Math.round(p[0])), nextStpId: '30000', nextStaNm: p[1],
          prdt: ttTime(now), arrT: ttTime(now + mins(p[2]) * 60000), isApp: mins(p[2]) <= 1 ? '1' : '0', isDly: '0', flags: null,
          lat: String(m.Position.Lat), lon: String(m.Position.Lng), heading: String(compass(m.Direction)) };
      });
      // the real API sends a lone train as an object, not a list: copy that quirk
      return { '@name': TT_NAME[g.Line], train: trains.length === 1 ? trains[0] : trains };
    });
    return { ctatt: { ...base, route } };
  }
  if (name === 'ttarrivals') {
    const id = +q.get('mapid');
    const eta = [];
    for (const g of feed.dataObject) for (const m of g.Markers) for (const p of m.Predictions) if (Math.round(p[0]) === id) eta.push(etaOf(g, m, p));
    eta.sort((a, b) => a.arrT.localeCompare(b.arrT));
    return { ctatt: { ...base, eta } };
  }
  if (name === 'ttfollow') {
    for (const g of feed.dataObject) for (const m of g.Markers) {
      if (m.RunNumber === q.get('runnumber')) return { ctatt: { ...base, position: { lat: String(m.Position.Lat), lon: String(m.Position.Lng), heading: String(compass(m.Direction)) }, eta: m.Predictions.map(p => etaOf(g, m, p)) } };
    }
    return { ctatt: { ...base, errCd: '502', errNm: 'No trains with runnumber ' + q.get('runnumber') + ' were found.' } };
  }
  return { ctatt: { ...base, errCd: '500', errNm: 'Unknown request' } };
}

// ---- DEMO buses: simulated buses driving the real route shapes ---------------------------------------------------
const bus = JSON.parse(fs.readFileSync(path.join(WEB, 'data', 'bus.json'), 'utf8'));
const routes = new Map(bus.routes.map(r => [r.id, r]));
const stops = bus.stops.map(([id, name, lat, lon, dir, rts]) => ({ id, name, lat, lon, dir, routes: rts.split(',') }));
const SPEED = 6.2; // m/s, about 14 mph
const sim = new Map(); // route -> [{pl, dirName, dest, stops:[{stop, d}]}]

function simRoute(rt) {
  if (sim.has(rt)) return sim.get(rt);
  const r = routes.get(rt);
  if (!r) return null;
  const serving = stops.filter(s => s.routes.includes(rt));
  const shapes = r.shapes.map((enc, i) => {
    const pl = new Polyline(decodePolyline(enc));
    const onLine = [];
    for (const s of serving) {
      const c = pl.project(s.lon, s.lat, 40);
      if (c.length) onLine.push({ stop: s, d: c[0].d });
    }
    onLine.sort((a, b) => a.d - b.d);
    const end = pl.coords[pl.coords.length - 1];
    let dest = r.name, best = Infinity;
    for (const s of serving) { const d = distM(end[1], end[0], s.lat, s.lon); if (d < best) { best = d; dest = s.name.split(' & ')[0].includes('Terminal') ? s.name : s.name; } }
    return { pl, dirName: `${r.dirs[i] || 'North'}bound`, dest, stops: onLine };
  });
  sim.set(rt, shapes);
  return shapes;
}

function simBuses(rt, now) {
  const shapes = simRoute(rt);
  if (!shapes) return [];
  const out = [];
  shapes.forEach((sh, i) => {
    const L = sh.pl.length;
    const n = Math.max(2, Math.round(L / 2600));
    for (let k = 0; k < n; k++) {
      const vid = String(7000 + (([...rt].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) % 900) * 3 + i * 40 + k) % 2999);
      const phase = (+vid % 30) * 1000;
      const tq = Math.floor((now - phase) / 30000) * 30000 + phase; // a new report every 30 s, like the real buses
      const d = (k / n * L + SPEED * (tq / 1000)) % L;
      const p = sh.pl.at(d);
      out.push({ vid, rt, sh, d, tq, p });
    }
  });
  return out;
}

function demoBusTracker(name, q) {
  const now = Date.now();
  const R = body => ({ 'bustime-response': body });
  if (name === 'gettime') return R({ tm: busTime(now) });
  if (name === 'getvehicles') {
    const want = String(q.get('rt') || '').split(',').filter(Boolean);
    const vehicle = [], error = [];
    for (const rt of want) {
      const list = simBuses(rt, now);
      if (!list.length) { error.push({ rt, msg: 'No data found for parameter' }); continue; }
      for (const b of list) {
        vehicle.push({ vid: b.vid, tmstmp: busTime(b.tq), lat: b.p.lat.toFixed(6), lon: b.p.lon.toFixed(6), hdg: String(Math.round(b.p.bearing)),
          pid: 9000 + b.sh.pl.coords.length, rt, des: b.sh.dest, pdist: Math.round(b.d * 3.28084), dly: false,
          tatripid: '1', origtatripno: '1', tablockid: `${rt} -1`, zone: '', mode: 1, psgld: ['EMPTY', 'HALF_EMPTY', 'FULL'][+b.vid % 3], stst: 0, stsd: '' });
      }
    }
    return R(vehicle.length ? (error.length ? { vehicle, error } : { vehicle }) : { error });
  }
  if (name === 'getpredictions') {
    const prd = [];
    const mk = (b, s, d) => {
      const m = Math.round((d - b.d) / SPEED / 60);
      return { tmstmp: busTime(now), typ: 'A', stpnm: s.name, stpid: String(s.id), vid: b.vid, dstp: Math.round((d - b.d) * 3.28), rt: b.rt, rtdd: b.rt,
        rtdir: b.sh.dirName, des: b.sh.dest, prdtm: busTime(now + m * 60000).slice(0, 14), tablockid: '', tatripid: '', origtatripno: '', dly: false, dyn: 0,
        prdctdn: m <= 1 ? 'DUE' : String(m), zone: '', psgld: 'N/A', stst: 0, stsd: '' };
    };
    if (q.get('vid')) {
      const vid = q.get('vid');
      for (const rt of routes.keys()) {
        if (!sim.has(rt)) continue;
        const b = simBuses(rt, now).find(x => x.vid === vid);
        if (!b) continue;
        for (const { stop, d } of b.sh.stops) if (d > b.d && (d - b.d) / SPEED < 1800 && prd.length < +(q.get('top') || 15)) prd.push(mk(b, stop, d));
        break;
      }
    } else {
      const ids = String(q.get('stpid') || '').split(',').map(Number);
      for (const id of ids) {
        const s = stops.find(x => x.id === id);
        if (!s) continue;
        for (const rt of s.routes) {
          for (const b of simBuses(rt, now)) {
            const hit = b.sh.stops.find(x => x.stop.id === id);
            if (hit && hit.d > b.d && (hit.d - b.d) / SPEED < 1800) prd.push(mk(b, s, hit.d));
          }
        }
      }
      prd.sort((a, b) => (a.prdctdn === 'DUE' ? 0 : +a.prdctdn) - (b.prdctdn === 'DUE' ? 0 : +b.prdctdn));
    }
    return R(prd.length ? { prd } : { error: [{ msg: 'No service scheduled' }] });
  }
  return R({ error: [{ msg: 'Unsupported in DEMO' }] });
}

// ---- server -----------------------------------------------------------------------------------------------------
async function proxy(req, res, url) {
  const [, , group, name] = url.pathname.split('/');
  const target = UPSTREAM[group] && UPSTREAM[group][name];
  if (!target) return send(res, 404, '{"error":"unknown api path"}');
  const q = url.searchParams;
  try {
    if (q.get('key') === 'DEMO' && group === 'bus') return send(res, 200, JSON.stringify(demoBusTracker(name, q)));
    if (q.get('key') === 'DEMO' && group === 'tt') return send(res, 200, JSON.stringify(await demoTrainTracker(name, q)));
    const r = await fetch(`${target}?${q}`, { headers: { 'User-Agent': group === 'trip' ? TRIP_UA : UA, Accept: 'application/json' } });
    const body = await r.text();
    send(res, r.ok ? 200 : 502, body);
  } catch (e) {
    send(res, 502, JSON.stringify({ error: String(e.message || e) }));
  }
}

http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname.startsWith('/api/')) return proxy(req, res, url);
  // design audit for the browser (tools/ui-audit.js); dev server only, never part of the app
  if (url.pathname === '/__audit.js') {
    return fs.readFile(path.join(here, 'ui-audit.js'), (err, buf) => (err ? send(res, 404, 'not found', 'text/plain') : send(res, 200, buf, 'text/javascript')));
  }
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  const file = path.resolve(WEB, '.' + p);
  if (!file.startsWith(WEB)) return send(res, 403, 'forbidden', 'text/plain');
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'not found', 'text/plain');
    send(res, 200, buf, MIME[path.extname(file)] || 'application/octet-stream');
  });
}).listen(PORT, () => console.log(`GetThere dev server: http://localhost:${PORT}`));
