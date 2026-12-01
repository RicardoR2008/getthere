// Turns CTA feed responses into GetThere's own records. Pure functions (no DOM, no fetch): tested in tools/test.js.
//
//   train  {id, kind:'train', line, run, lat, lon, bearing, dest, sched, delayed, next:[eta], ts}
//   bus    {id, kind:'bus', route, vid, lat, lon, bearing, dest, delayed, load, ts}
//   eta    {sta, name, at (epoch ms), due, sched?, delayed?, line?, run?, dest?}     trains
//   prd    {stop, stopName, route, dir, dest, vid, min, at, due, delayed}            buses
//
// Times: CTA gives Chicago local times without a zone. Countdowns are taken relative to the feed's own clock
// (when it gives one) and placed on the phone's clock, so a phone in another time zone or a few minutes off
// still shows the right "in 4 min".

export class ApiError extends Error {
  /** kind: 'nokey' | 'badkey' | 'limit' | 'network' | 'server' */
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

export const LINE_BY_PUBLIC = { R: 'red', B: 'blue', G: 'green', T: 'brown', O: 'orange', P: 'purple', V: 'pink', Y: 'yellow' };
const LINE_BY_TT = { red: 'red', blue: 'blue', brn: 'brown', g: 'green', org: 'orange', p: 'purple', pink: 'pink', y: 'yellow', pexp: 'purple' };
export const lineFromTT = rt => LINE_BY_TT[String(rt || '').toLowerCase()] || null;

const arr = x => (x == null ? [] : Array.isArray(x) ? x : [x]);
const num = x => { const n = typeof x === 'number' ? x : parseFloat(x); return Number.isFinite(n) ? n : null; };

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" };
/** Plain text from feed strings that may carry HTML (the public feed adds a plane icon to "O'Hare" and "Midway"). */
export function clean(s) {
  return String(s ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' && e !== '#39' ? String.fromCharCode(+e.slice(1)) : ENTITIES[e.toLowerCase()] ?? m))
    .replace(/\s+/g, ' ')
    .trim();
}

// ---- Chicago local time ----------------------------------------------------------------------------------------
let fmt = null;
try {
  fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago', hourCycle: 'h23',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  });
} catch { fmt = null; }

function chicagoOffset(utcMs) {
  const p = {};
  for (const part of fmt.formatToParts(new Date(utcMs))) p[part.type] = part.value;
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(utcMs / 1000) * 1000;
}

/** "20261130 00:15:30", "20261130 00:15" or "2026-11-30T00:15:30" (Chicago local) -> epoch ms, NaN if unreadable. */
export function chicagoToEpoch(s) {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(s || '').trim());
  if (!m) return NaN;
  const [y, mo, d, h, mi, se] = [+m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] || 0)];
  if (!fmt) return new Date(y, mo - 1, d, h, mi, se).getTime();
  const local = Date.UTC(y, mo - 1, d, h, mi, se);
  let utc = local + 6 * 3600e3; // first guess: CST
  utc = local - chicagoOffset(utc);
  utc = local - chicagoOffset(utc); // settles across the DST change
  return utc;
}

/** "<b>2</b> min" / "<b>Due</b>" / "Dly" -> {min, due, delayed} */
export function parseCountdown(text) {
  const s = String(text || '').replace(/<[^>]*>/g, '').trim();
  if (/^due/i.test(s) || /^approaching/i.test(s)) return { min: 0, due: true, delayed: false };
  const m = s.match(/(\d+)/);
  if (m) return { min: +m[1], due: false, delayed: false };
  if (/dl?y|delay/i.test(s)) return { min: null, due: false, delayed: true };
  return { min: null, due: false, delayed: false };
}

// ---- trains: Train Tracker's public map feed (no key) --------------------------------------------------------
// {"status":"OK","dataObject":[{"Line":"R","Markers":[{"Position":{"Lat":..,"Lng":..},"RunNumber":"839",
//   "Direction":4.75 (radians, counter-clockwise from east),"DestName":"95th/Dan Ryan","IsSched":false,
//   "Predictions":[[40240.0,"79th","<b>2</b> min",""],...]}]}]}
export function normPublicTrains(json, now) {
  if (!json || json.status !== 'OK' || !Array.isArray(json.dataObject)) {
    throw new ApiError('server', 'Train feed said: ' + ((json && json.status) || 'nothing readable'));
  }
  const out = [];
  for (const group of json.dataObject) {
    const line = LINE_BY_PUBLIC[group && group.Line];
    if (!line) continue;
    for (const m of arr(group.Markers)) {
      const lat = num(m && m.Position && m.Position.Lat), lon = num(m && m.Position && m.Position.Lng);
      if (lat == null || lon == null || !lat || !lon) continue;
      const rad = num(m.Direction);
      const bearing = rad == null ? null : (((90 - (rad * 180) / Math.PI) % 360) + 360) % 360;
      const next = arr(m.Predictions).map(p => {
        const c = parseCountdown(p && p[2]);
        return { sta: Math.round(num(p && p[0]) || 0), name: clean(p && p[1]), at: c.min == null ? null : now + c.min * 60000, due: c.due, delayed: c.delayed };
      }).filter(e => e.sta);
      out.push({
        id: `T-${line}-${m.RunNumber}`, kind: 'train', line, run: String(m.RunNumber || ''),
        lat, lon, bearing, dest: clean(m.DestName), sched: m.IsSched === true || m.IsSched === 'true',
        delayed: next.some(e => e.delayed), next, ts: now,
      });
    }
  }
  return out;
}

// ---- trains: Train Tracker API (with a key) -------------------------------------------------------------------
function ctatt(json) {
  const c = json && json.ctatt;
  if (!c) throw new ApiError('server', 'Train Tracker sent an unexpected reply');
  const code = num(c.errCd) || 0;
  if (code === 0) return c;
  const msg = c.errNm || `Train Tracker error ${code}`;
  if (code === 100 || code === 101) throw new ApiError('badkey', msg);
  if (code === 102) throw new ApiError('limit', msg);
  throw new ApiError('server', msg);
}

function serverSkew(c, now) {
  const t = chicagoToEpoch(c.tmst);
  return Number.isFinite(t) ? now - t : 0;
}

// {"ctatt":{"tmst":"2026-11-30T00:15:00","errCd":"0","route":[{"@name":"red","train":[{"rn":"839","destNm":"95th/Dan Ryan",
//   "nextStaId":"40240","nextStaNm":"79th","prdt":"..","arrT":"..","isApp":"0","isDly":"0","lat":"41.77","lon":"-87.63","heading":"178"}]}]}}
export function normOfficialPositions(json, now) {
  const c = ctatt(json);
  const skew = serverSkew(c, now);
  const out = [];
  for (const r of arr(c.route)) {
    const line = lineFromTT(r && r['@name']);
    if (!line) continue;
    for (const t of arr(r.train)) {
      const lat = num(t.lat), lon = num(t.lon);
      if (!lat || !lon) continue;
      const at = chicagoToEpoch(t.arrT);
      const next = t.nextStaId
        ? [{ sta: Math.round(num(t.nextStaId) || 0), name: clean(t.nextStaNm), at: Number.isFinite(at) ? at + skew : null, due: t.isApp === '1', delayed: t.isDly === '1' }]
        : [];
      out.push({
        id: `T-${line}-${t.rn}`, kind: 'train', line, run: String(t.rn || ''), lat, lon,
        bearing: num(t.heading), dest: clean(t.destNm), sched: false, delayed: t.isDly === '1', next, ts: now,
      });
    }
  }
  return out;
}

// ttarrivals and ttfollow share this list format.
export function normOfficialEtas(json, now) {
  const c = ctatt(json);
  const skew = serverSkew(c, now);
  return arr(c.eta).map(e => ({
    sta: Math.round(num(e.staId) || 0), name: clean(e.staNm), stopDesc: clean(e.stpDe),
    run: String(e.rn || ''), line: lineFromTT(e.rt), dest: clean(e.destNm),
    at: chicagoToEpoch(e.arrT) + skew, due: e.isApp === '1', sched: e.isSch === '1', delayed: e.isDly === '1', fault: e.isFlt === '1',
  })).filter(e => Number.isFinite(e.at));
}

/** Arrivals at one station worked out from the trains' own upcoming-stop lists (no key needed). */
export function arrivalsFromTrains(stationId, trains) {
  const out = [];
  for (const t of trains) {
    for (const e of t.next || []) {
      if (e.sta !== stationId) continue;
      out.push({ sta: stationId, name: e.name, run: t.run, line: t.line, dest: t.dest, at: e.at, due: e.due, sched: t.sched, delayed: e.delayed || t.delayed, trainId: t.id });
    }
  }
  return out.filter(e => e.at != null || e.due).sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
}

// ---- buses: Bus Tracker API v3 (key required) -----------------------------------------------------------------
function bustime(json) {
  const r = json && json['bustime-response'];
  if (!r) throw new ApiError('server', 'Bus Tracker sent an unexpected reply');
  const errs = arr(r.error);
  const keyErr = errs.find(e => /key/i.test(String(e.msg || '')));
  if (keyErr) throw new ApiError('badkey', keyErr.msg);
  const limitErr = errs.find(e => /transaction|limit|exceed/i.test(String(e.msg || '')));
  if (limitErr) throw new ApiError('limit', limitErr.msg);
  return r;
}

// {"bustime-response":{"vehicle":[{"vid":"1890","tmstmp":"20261130 00:15:30","lat":"41.88","lon":"-87.63","hdg":"359",
//   "pid":5440,"rt":"22","des":"Howard","pdist":12345,"dly":false,"psgld":"HALF_EMPTY"}],"error":[{"rt":"999","msg":"No data found for parameter"}]}}
export function normBusVehicles(json, now) {
  const r = bustime(json);
  return arr(r.vehicle).map(v => {
    const ts = chicagoToEpoch(v.tmstmp);
    return {
      id: `B-${v.vid}`, kind: 'bus', route: String(v.rt || ''), vid: String(v.vid || ''),
      lat: num(v.lat), lon: num(v.lon), bearing: num(v.hdg), dest: clean(v.des),
      delayed: v.dly === true || v.dly === 'true', load: String(v.psgld || ''), ts: Number.isFinite(ts) ? ts : now,
    };
  }).filter(v => v.lat && v.lon && v.route);
}

// {"bustime-response":{"prd":[{"stpnm":"Clark & Dickens","stpid":"1066","vid":"1890","rt":"22","rtdir":"Northbound",
//   "des":"Howard","prdtm":"20261130 00:22","prdctdn":"7","dly":false,"typ":"A"}]}}
export function normBusPredictions(json, now) {
  const r = bustime(json);
  return arr(r.prd).map(p => {
    const c = String(p.prdctdn || '').trim().toUpperCase();
    const min = c === 'DUE' ? 0 : /^\d+$/.test(c) ? +c : null;
    return {
      stop: Math.round(num(p.stpid) || 0), stopName: clean(p.stpnm), route: String(p.rt || ''),
      dir: clean(p.rtdir), dest: clean(p.des), vid: String(p.vid || ''),
      min, at: min == null ? null : now + min * 60000, due: c === 'DUE', delayed: c === 'DLY' || p.dly === true, type: String(p.typ || ''),
    };
  });
}

/** Passenger load from Bus Tracker -> words, or '' when unknown. */
export function loadText(psgld) {
  return { EMPTY: 'Plenty of seats', HALF_EMPTY: 'Seats available', FULL: 'Crowded' }[String(psgld || '').toUpperCase()] || '';
}
