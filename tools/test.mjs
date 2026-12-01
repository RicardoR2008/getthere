#!/usr/bin/env node
// Unit tests for GetThere's pure logic (feed parsing, time zones, track geometry, vehicle motion).
//   node --test tools/test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { decodePolyline, Polyline, movePath, distM, lineHitsBox } from '../android/app/src/main/assets/web/js/geo.js';
import * as F from '../android/app/src/main/assets/web/js/feeds.js';
import { Fleet } from '../android/app/src/main/assets/web/js/fleet.js';
import * as T from '../android/app/src/main/assets/web/js/trip.js';
import fs from 'node:fs';

const fixture = name => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

// ---- helpers ------------------------------------------------------------------------------------------------------
function encNum(v) {
  v = v < 0 ? ~(v << 1) : v << 1;
  let s = '';
  while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
  return s + String.fromCharCode(v + 63);
}
function encode(pts) { // [[lon, lat]]
  let out = '', pLat = 0, pLon = 0;
  for (const [lon, lat] of pts) {
    const a = Math.round(lat * 1e5), b = Math.round(lon * 1e5);
    out += encNum(a - pLat) + encNum(b - pLon);
    pLat = a; pLon = b;
  }
  return out;
}
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
const nearDeg = (a, b, tol, msg) => assert.ok(Math.abs(((a - b + 540) % 360) - 180) <= tol, `${msg}: ${a} vs ${b}`);

// An L-shaped track in the Loop: north along State (lon -87.6278) then east along Lake (lat 41.8857).
const L_TRACK = [[-87.6278, 41.8700], [-87.6278, 41.8857], [-87.6200, 41.8857]];

// ---- geometry -----------------------------------------------------------------------------------------------------
test('polyline decode round-trips the build script encoding', () => {
  const pts = [[-87.63123, 41.88012], [-87.62001, 41.89999], [-87.70011, 41.75]];
  const back = decodePolyline(encode(pts));
  assert.equal(back.length, 3);
  back.forEach((p, i) => { near(p[0], pts[i][0], 1e-5, 'lon'); near(p[1], pts[i][1], 1e-5, 'lat'); });
});

test('Polyline length, point at distance and bearing', () => {
  const pl = new Polyline(L_TRACK);
  const leg1 = distM(41.87, -87.6278, 41.8857, -87.6278);
  const leg2 = distM(41.8857, -87.6278, 41.8857, -87.62);
  near(pl.length, leg1 + leg2, 5, 'length');
  const mid = pl.at(leg1 / 2);
  near(mid.lat, (41.87 + 41.8857) / 2, 1e-4, 'mid lat');
  nearDeg(mid.bearing, 0, 1, 'north leg bearing');
  nearDeg(pl.at(leg1 + 50).bearing, 90, 1, 'east leg bearing');
  assert.deepEqual(pl.at(-10).lat, pl.at(0).lat, 'clamped at start');
});

test('project finds both passes of an out-and-back line', () => {
  const outBack = new Polyline([[-87.63, 41.87], [-87.63, 41.89], [-87.6301, 41.87]]);
  const c = outBack.project(-87.63, 41.88, 40);
  assert.equal(c.length, 2, 'two candidates');
  assert.ok(c[1].d - c[0].d > 1000);
});

test('movePath follows the track round a corner', () => {
  const tr = [new Polyline(L_TRACK)];
  const from = { lon: -87.6278, lat: 41.8840 }, to = { lon: -87.6250, lat: 41.8857 };
  const path = movePath(tr, from, to);
  assert.ok(path.length >= 3, 'goes via the corner');
  assert.ok(path.some(([lon, lat]) => Math.abs(lon + 87.6278) < 1e-4 && Math.abs(lat - 41.8857) < 1e-4), 'corner point included');
  assert.deepEqual(path[0], [from.lon, from.lat]);
  assert.deepEqual(path[path.length - 1], [to.lon, to.lat]);
});

test('movePath takes the short leg on a line that passes twice', () => {
  const outBack = [new Polyline([[-87.63, 41.87], [-87.63, 41.90], [-87.6301, 41.87]])];
  const path = movePath(outBack, { lon: -87.63, lat: 41.880 }, { lon: -87.63, lat: 41.882 });
  const len = new Polyline(path).length;
  assert.ok(len < 300, `short way (${len.toFixed(0)} m)`);
});

test('movePath goes straight when off the track or implausible', () => {
  const tr = [new Polyline(L_TRACK)];
  const off = movePath(tr, { lon: -87.70, lat: 41.80 }, { lon: -87.701, lat: 41.801 });
  assert.equal(off.length, 2);
  const none = movePath([], { lon: -87.63, lat: 41.88 }, { lon: -87.631, lat: 41.881 });
  assert.equal(none.length, 2);
});

test('lineHitsBox sees a segment crossing a box with no vertex inside', () => {
  const line = [[-87.70, 41.88], [-87.60, 41.88]];
  assert.equal(lineHitsBox(line, [-87.66, 41.87, -87.64, 41.89]), true);
  assert.equal(lineHitsBox(line, [-87.66, 41.90, -87.64, 41.91]), false);
});

// ---- Chicago time ---------------------------------------------------------------------------------------------------
test('Chicago local times become the right instants (CST and CDT)', () => {
  assert.equal(F.chicagoToEpoch('20261130 00:15:30'), Date.UTC(2026, 10, 30, 6, 15, 30));      // CST, UTC-6
  assert.equal(F.chicagoToEpoch('2026-07-04T12:00:00'), Date.UTC(2026, 6, 4, 17, 0, 0));      // CDT, UTC-5
  assert.equal(F.chicagoToEpoch('20260308 03:30'), Date.UTC(2026, 2, 8, 8, 30, 0));          // just after spring forward
  assert.ok(Number.isNaN(F.chicagoToEpoch('soon')));
});

test('countdown text', () => {
  assert.deepEqual(F.parseCountdown('<b>2</b> min'), { min: 2, due: false, delayed: false });
  assert.deepEqual(F.parseCountdown('<b>Due</b>'), { min: 0, due: true, delayed: false });
  assert.equal(F.parseCountdown('Dly').delayed, true);
});

test('clean() strips the plane icon HTML from destinations', () => {
  assert.equal(F.clean("O'Hare&nbsp;<img alt='' height='12px' src='/plane.png'>"), "O'Hare");
  assert.equal(F.clean('Midway&nbsp;<img src=x>'), 'Midway');
  assert.equal(F.clean('Harlem/Lake'), 'Harlem/Lake');
  assert.equal(F.clean('A &amp; B &#39;C&#39;'), "A & B 'C'");
});

// ---- trains -------------------------------------------------------------------------------------------------------
const PUBLIC = {
  status: 'OK',
  dataObject: [
    { Line: 'R', Markers: [{ Position: { Lat: 41.89166, Lng: -87.62802 }, RunNumber: '840', Direction: 4.73965236835809, DestName: '95th/Dan Ryan', IsSched: false,
      Predictions: [[41660.0, 'Lake', '<b>Due</b>', ''], [41090.0, 'Monroe', '<b>3</b> min', '']] }] },
    { Line: 'B', Markers: [{ Position: { Lat: 41.885, Lng: -87.63 }, RunNumber: '123', Direction: 1.5708, DestName: "O'Hare&nbsp;<img alt='' src='/x.png'>", IsSched: true,
      Predictions: [[40380.0, 'Clark/Lake', '<b>4</b> min', '']] }] },
    { Line: 'Y', Markers: [] },
  ],
};

test('public train feed', () => {
  const now = 1_800_000_000_000;
  const t = F.normPublicTrains(PUBLIC, now);
  assert.equal(t.length, 2);
  assert.equal(t[0].id, 'T-red-840');
  assert.equal(t[0].line, 'red');
  nearDeg(t[0].bearing, 178.4, 0.5, 'radians CCW from east -> compass (south)');
  assert.equal(t[0].next[0].due, true);
  assert.equal(t[0].next[1].at, now + 3 * 60000);
  assert.equal(t[1].dest, "O'Hare");
  assert.equal(t[1].sched, true);
  nearDeg(t[1].bearing, 0, 0.5, 'pi/2 = north');
  assert.throws(() => F.normPublicTrains({ status: 'ERROR' }, now), F.ApiError);
});

test('arrivals worked out from the trains', () => {
  const now = 1_800_000_000_000;
  const a = F.arrivalsFromTrains(41090, F.normPublicTrains(PUBLIC, now));
  assert.equal(a.length, 1);
  assert.equal(a[0].line, 'red');
  assert.equal(a[0].dest, '95th/Dan Ryan');
});

test('Train Tracker API positions, including a lone train sent as an object', () => {
  const now = Date.UTC(2026, 10, 30, 6, 16, 0); // 00:16:00 Chicago
  const j = { ctatt: { tmst: '2026-11-30T00:15:00', errCd: '0', errNm: null, route: [
    { '@name': 'red', train: [{ rn: '839', destNm: '95th/Dan Ryan', nextStaId: '40240', nextStaNm: '79th', prdt: '2026-11-30T00:14:30', arrT: '2026-11-30T00:17:00', isApp: '0', isDly: '1', lat: '41.76836', lon: '-87.62581', heading: '178' }] },
    { '@name': 'brn', train: { rn: '401', destNm: 'Kimball', nextStaId: '40380', nextStaNm: 'Clark/Lake', prdt: '2026-11-30T00:14:30', arrT: '2026-11-30T00:15:00', isApp: '1', isDly: '0', lat: '41.8857', lon: '-87.6309', heading: '90' } },
    { '@name': 'Y' },
  ] } };
  const t = F.normOfficialPositions(j, now);
  assert.equal(t.length, 2);
  assert.equal(t[1].id, 'T-brown-401');
  assert.equal(t[0].delayed, true);
  // arrT 00:17 is 2 min after the feed's own clock (00:15), placed on the phone's clock (now = 00:16)
  assert.equal(t[0].next[0].at, now + 2 * 60000);
  assert.equal(t[1].next[0].due, true);
});

test('Train Tracker API errors become typed errors', () => {
  const err = code => ({ ctatt: { tmst: '2026-11-30T00:15:00', errCd: String(code), errNm: 'x' } });
  assert.throws(() => F.normOfficialEtas(err(101), 0), e => e.kind === 'badkey');
  assert.throws(() => F.normOfficialEtas(err(102), 0), e => e.kind === 'limit');
  assert.throws(() => F.normOfficialEtas(err(500), 0), e => e.kind === 'server');
  assert.deepEqual(F.normOfficialEtas({ ctatt: { tmst: '2026-11-30T00:15:00', errCd: '0' } }, 0), []);
});

// ---- buses --------------------------------------------------------------------------------------------------------
test('Bus Tracker vehicles, with "no data" errors for quiet routes', () => {
  const j = { 'bustime-response': {
    vehicle: [{ vid: '1890', tmstmp: '20261130 00:15:30', lat: '41.88', lon: '-87.63', hdg: '359', pid: 5440, rt: '22', des: 'Howard', pdist: 12345, dly: false, psgld: 'HALF_EMPTY' }],
    error: [{ rt: 'X9', msg: 'No data found for parameter' }],
  } };
  const b = F.normBusVehicles(j, 0);
  assert.equal(b.length, 1);
  assert.equal(b[0].id, 'B-1890');
  assert.equal(b[0].bearing, 359);
  assert.equal(b[0].ts, Date.UTC(2026, 10, 30, 6, 15, 30));
  assert.equal(F.loadText(b[0].load), 'Seats available');
});

test('Bus Tracker key problems', () => {
  assert.throws(() => F.normBusVehicles({ 'bustime-response': { error: [{ msg: 'Invalid API access key supplied' }] } }, 0), e => e.kind === 'badkey');
  assert.throws(() => F.normBusVehicles({ 'bustime-response': { error: [{ msg: 'Transaction limit for current day has been exceeded.' }] } }, 0), e => e.kind === 'limit');
  assert.throws(() => F.normBusVehicles({}, 0), e => e.kind === 'server');
});

test('Bus Tracker predictions', () => {
  const now = 1_800_000_000_000;
  const j = { 'bustime-response': { prd: [
    { stpid: '1066', stpnm: 'Clark & Dickens', vid: '1890', rt: '22', rtdir: 'Northbound', des: 'Howard', prdctdn: '7', dly: false, typ: 'A' },
    { stpid: '1066', stpnm: 'Clark & Dickens', vid: '1891', rt: '22', rtdir: 'Northbound', des: 'Howard', prdctdn: 'DUE', dly: false, typ: 'A' },
    { stpid: '1066', stpnm: 'Clark & Dickens', vid: '1892', rt: '36', rtdir: 'Northbound', des: 'Broadway', prdctdn: 'DLY', dly: true, typ: 'A' },
  ] } };
  const p = F.normBusPredictions(j, now);
  assert.equal(p[0].min, 7);
  assert.equal(p[0].at, now + 7 * 60000);
  assert.equal(p[1].due, true);
  assert.equal(p[2].delayed, true);
  assert.equal(p[2].min, null);
});

// ---- motion -------------------------------------------------------------------------------------------------------
test('a vehicle glides along its track between reports, then waits there', () => {
  const tracks = [new Polyline(L_TRACK)];
  const fleet = new Fleet(() => tracks);
  const rec = (lat, lon) => ({ id: 'T-red-1', kind: 'train', line: 'red', lat, lon, bearing: 0, next: [] });
  fleet.update('train', [rec(41.8800, -87.6278)], 0);
  fleet.update('train', [rec(41.8857, -87.6240)], 20000, { firstGap: 20000 });
  const v = fleet.get('T-red-1');
  const half = fleet.position(v, 30000);
  // halfway along the path (via the corner), not halfway along a straight diagonal
  assert.ok(Math.abs(half.lon + 87.6278) < 2e-4 || Math.abs(half.lat - 41.8857) < 2e-4, 'on the track');
  const end = fleet.position(v, 41000);
  near(end.lat, 41.8857, 1e-6, 'arrived lat');
  near(end.lon, -87.6240, 1e-6, 'arrived lon');
  assert.equal(v.anim, null);
});

test('vehicles leave when out of scope, fade when they stop reporting', () => {
  const fleet = new Fleet(() => []);
  const bus = rt => ({ id: `B-${rt}`, kind: 'bus', route: rt, lat: 41.88, lon: -87.63, bearing: 90 });
  fleet.update('bus', [bus('22'), bus('36')], 0);
  fleet.update('bus', [bus('22')], 1000, { inScope: v => v.data.route === '22', grace: 60000 });
  assert.ok(fleet.get('B-22'));
  assert.equal(fleet.get('B-36'), null, 'route 36 no longer asked for');
  fleet.update('bus', [], 70000, { inScope: () => true, grace: 60000 });
  assert.ok(fleet.get('B-22').dying, 'fading');
  fleet.frame(71000, () => ({ show: true, body: 'b', label: 'l' }));
  assert.equal(fleet.get('B-22'), null, 'gone after the fade');
});

test('frame() output is ready for the map', () => {
  const fleet = new Fleet(() => []);
  fleet.update('train', [{ id: 'T-blue-5', kind: 'train', line: 'blue', lat: 41.9, lon: -87.7, bearing: 45, next: [] }], 0);
  fleet.selected = 'T-blue-5';
  const { fc } = fleet.frame(1000, () => ({ show: true, body: 'body-id', label: 'label-id' }));
  const f = fc.features[0];
  assert.deepEqual(f.geometry.coordinates, [-87.7, 41.9]);
  assert.equal(f.properties.sel, 1);
  assert.equal(f.properties.body, 'body-id');
  assert.equal(f.properties.bearing, 45);
});

// ---- trip planning (Transitous replies saved in tools/fixtures) -----------------------------------------------------
test('trip: an encoded polyline at precision 7 decodes back to Chicago', () => {
  const pts = [[-87.6278152, 41.8848079], [-87.6301, 41.8902], [-87.6533, 41.9399]];
  let s = '', lat = 0, lon = 0;
  for (const [x, y] of pts) { const la = Math.round(y * 1e7), lo = Math.round(x * 1e7); s += encNum(la - lat) + encNum(lo - lon); lat = la; lon = lo; }
  const back = T.decodePolyline(s, 7);
  assert.equal(back.length, 3);
  back.forEach((p, i) => { assert.ok(Math.abs(p[0] - pts[i][0]) < 1e-6 && Math.abs(p[1] - pts[i][1]) < 1e-6); });
});

test('trip: rail itineraries become CTA rides with station ids, line and headsign', () => {
  const its = T.normalizePlan(fixture('transitous-plan-rail.json'));
  assert.ok(its.length >= 2, 'at least two different routes');
  const red = its.find(i => T.firstCtaRide(i).route === 'red');
  const ride = T.firstCtaRide(red);
  assert.equal(ride.from.station, 41660); // Lake
  assert.equal(ride.to.station, 41320); // Belmont
  assert.equal(ride.name, 'Red Line');
  assert.equal(ride.headsign, 'Howard');
  assert.ok(ride.stops >= 2);
  assert.ok(ride.geometry.length > 3, 'has a shape');
  for (const [x, y] of ride.geometry) assert.ok(Math.abs(y - 41.9) < 0.1 && Math.abs(x + 87.64) < 0.1, `shape point ${x},${y} is in Chicago`);
  assert.ok(red.end > red.start && red.seconds > 0);
  // keys are unique: the same route leaving later folds into the first one
  const keys = its.map(i => i.key);
  assert.equal(new Set(keys).size, keys.length);
});

test('trip: bus itineraries carry Bus Tracker stop ids and route numbers; changes are not walks', () => {
  const its = T.normalizePlan(fixture('transitous-plan-bus.json'));
  const bus = its.find(i => i.legs.filter(l => l.kind !== 'walk').length === 1 && T.firstCtaRide(i).kind === 'bus');
  const ride = T.firstCtaRide(bus);
  assert.equal(typeof ride.from.stop, 'number');
  assert.ok(/^\d+$/.test(ride.route), `route ${ride.route}`);
  assert.equal(ride.from.station, null);
  const multi = its.find(i => i.transfers >= 1);
  assert.ok(multi, 'a route with a change');
  const legs = multi.legs;
  const changes = legs.filter((l, i) => T.isChange(l, legs[i - 1], legs[i + 1]));
  for (const c of changes) assert.equal(c.kind, 'walk');
  assert.ok(its.every(i => i.walkMeters >= 0 && i.transfers === i.legs.filter(l => l.kind !== 'walk').length - 1));
});

test('trip: a saved route keeps its rides (stations, stops, line) without the map line, and reads plainly', () => {
  const rail = T.normalizePlan(fixture('transitous-plan-rail.json'));
  const red = rail.find(i => T.firstCtaRide(i).route === 'red');
  const saved = JSON.parse(JSON.stringify(T.compactRoute(red))); // as it comes back from storage
  assert.equal(saved.key, red.key, 'finds the same route when planned again');
  assert.ok(JSON.stringify(saved).length < 2500, 'small enough to keep thirty of');
  assert.ok(saved.legs.every(l => !('geometry' in l)));
  const rides = T.ctaRides(saved);
  assert.equal(rides.length, 1);
  assert.deepEqual([rides[0].kind, rides[0].route, rides[0].from.station, rides[0].to.station, rides[0].headsign], ['train', 'red', 41660, 41320, 'Howard']);
  assert.match(T.routeText(saved), /^Red Line, [^()]+ to [^()]+$/);

  const bus = T.normalizePlan(fixture('transitous-plan-bus.json'));
  const multi = T.compactRoute(bus.find(i => i.transfers >= 1));
  const busRides = T.ctaRides(multi);
  assert.ok(busRides.length >= 2, 'every CTA ride of a route with a change can be picked for the widget');
  for (const r of busRides) assert.ok(r.kind === 'bus' ? typeof r.from.stop === 'number' && typeof r.to.stop === 'number' : r.from.station > 0);
  assert.match(T.routeText(multi), /, then /);
  assert.equal(T.routeText({ legs: [{ kind: 'walk', from: {}, to: {} }] }), 'Walk the whole way');
  assert.deepEqual(T.ctaRides(undefined), [], 'a trip saved before routes could be saved has none');
});

test('trip: address results drop far-away matches and fold one building into one result', () => {
  const list = T.normalizePlaces(fixture('transitous-geocode.json'), { lat: 41.88, lon: -87.63 });
  assert.ok(list.length >= 1);
  assert.equal(list[0].label, '233 South Wacker Drive');
  assert.equal(list.filter(p => p.label === '233 South Wacker Drive').length, 1);
  assert.ok(list.every(p => T.distM({ lat: 41.88, lon: -87.63 }, p) < 120000));
  // a result in Michigan is not offered for a Chicago trip
  assert.equal(T.normalizePlaces([{ type: 'STOP', name: 'Far away', lat: 42.79, lon: -86.07 }]).length, 0);
});

test('trip: plain-language durations and walks', () => {
  assert.equal(T.durationText(30), '1 min');
  assert.equal(T.durationText(24 * 60), '24 min');
  assert.equal(T.durationText(65 * 60), '1 hr 5 min');
  assert.equal(T.durationText(120 * 60), '2 hr');
  assert.equal(T.walkText(100), '350 ft');
  assert.equal(T.walkText(800), '0.5 mi');
});

test('trip: short street addresses are written out for the address search', () => {
  assert.equal(T.expandAddress('233 S Wacker'), '233 South Wacker');
  assert.equal(T.expandAddress('2400 n. Clark St'), '2400 North Clark Street');
  assert.equal(T.expandAddress('1060 W Addison Ave'), '1060 West Addison Avenue');
  assert.equal(T.expandAddress('Wrigley Field'), 'Wrigley Field');
  assert.equal(T.expandAddress('St Louis'), 'St Louis');
});

test('trip: every station and direction offers only stations ahead as places to get off', () => {
  const web = new URL('../android/app/src/main/assets/web/data/', import.meta.url);
  const dirs = JSON.parse(fs.readFileSync(new URL('rail-dirs.json', web), 'utf8')).stations;
  const rail = JSON.parse(fs.readFileSync(new URL('rail.json', web), 'utf8'));
  const name = new Map(rail.stations.map(s => [s.id, s.name]));
  let pairs = 0, offered = 0, oneWay = 0;
  for (const [sid, opts] of Object.entries(dirs)) {
    for (const o of opts) {
      pairs++;
      const ahead = T.stationsAhead(dirs, rail.stations, +sid, o);
      offered += ahead.length;
      for (const a of ahead) assert.ok(a.m > 0 && a.id !== +sid, 'a positive distance, never your own station');
      for (let i = 1; i < ahead.length; i++) assert.ok(ahead[i].m >= ahead[i - 1].m, 'nearest first');
      assert.equal(new Set(ahead.map(a => a.id)).size, ahead.length, 'no station twice');
      // one-way directions (a single end station, not the Loop): nothing a train passes before yours is offered
      // (Jackson northbound: not 95th), except at the start of the line, where those are the same stations
      // (lines that go round the Loop are left out: their lists wrap round it, so 'passed before' isn't 'behind')
      if (o.to.length !== 1 || /loop/i.test(o.to[0]) || ['brown', 'orange', 'pink', 'purple'].includes(o.line)) continue;
      const start = !opts.some(q => q.line === o.line && !q.to.some(n => o.to.includes(n)));
      if (start) continue;
      oneWay++;
      const behind = new Set(o.seq.map(([id]) => id));
      for (const a of ahead) assert.ok(!behind.has(a.id), `${name.get(+sid)} ${o.line} to ${o.to}: ${name.get(a.id)} is behind`);
    }
  }
  const jackson = dirs['40560'].find(o => o.line === 'red' && o.to.includes('Howard'));
  const ids = T.stationsAhead(dirs, rail.stations, 40560, jackson).map(a => a.id);
  assert.ok(!ids.includes(40450), '95th/Dan Ryan is behind a northbound train at Jackson');
  assert.ok(ids.includes(41420), 'Addison is ahead');
  console.log(`get-off lists: ${pairs} station-directions (${oneWay} one-way checked for stations behind), ${offered} stations offered`);
});

test('trip: getting off at the end of the line, and on long rides, is offered too', () => {
  const web = new URL('../android/app/src/main/assets/web/data/', import.meta.url);
  const dirs = JSON.parse(fs.readFileSync(new URL('rail-dirs.json', web), 'utf8')).stations;
  const rail = JSON.parse(fs.readFileSync(new URL('rail.json', web), 'utf8'));
  const byName = new Map(rail.stations.map(s => [s.name.replace(/\s*\(.*\)$/, ''), s.id]));
  const ahead = (from, line, to) => T.stationsAhead(dirs, rail.stations, from, dirs[String(from)].find(o => o.line === line && o.to.includes(to))).map(a => a.id);
  const jackson = ahead(40560, 'red', 'Howard');
  assert.equal(jackson[jackson.length - 1], 40900, 'Jackson to Howard ends at Howard');
  assert.ok(jackson.includes(41190), 'and passes Jarvis (20 stops on)');
  assert.equal(jackson.length, 21);
  const ohare = ahead(40380, 'blue', "O'Hare"); // Clark/Lake
  assert.equal(ohare[ohare.length - 1], byName.get("O'Hare"));
  const long = ahead(byName.get('Forest Park'), 'blue', "O'Hare"); // the whole Blue Line
  assert.equal(long[long.length - 1], byName.get("O'Hare"));
  assert.ok(long.length >= 30, `Forest Park to O'Hare passes ${long.length} stations`);
  // Orange Line from 35th/Archer to Midway: Western is next, Midway last
  const archer = ahead(byName.get('35th/Archer'), 'orange', 'Midway');
  assert.equal(archer[0], rail.stations.find(x => x.name === 'Western (Orange)').id);
  assert.equal(archer[archer.length - 1], byName.get('Midway'));
  // Brown Line from the Loop to Kimball leaves by Washington/Wells and Merchandise Mart
  const quincy = ahead(40040, 'brown', 'Kimball');
  assert.equal(quincy[quincy.length - 1], byName.get('Kimball'));
  // every one-way direction that ends at a named station ends there, from anywhere before it
  let ends = 0, checked = 0;
  for (const [sid, opts] of Object.entries(dirs)) for (const o of opts) {
    if (o.to.length !== 1) continue;
    const end = byName.get(o.to[0]);
    if (!end || end === +sid) continue;
    checked++;
    const list = T.stationsAhead(dirs, rail.stations, +sid, o);
    if (list.length && list[list.length - 1].id === end) ends++;
  }
  console.log(`end of the line offered: ${ends} of ${checked} station-directions`);
  assert.equal(ends, checked);
});
