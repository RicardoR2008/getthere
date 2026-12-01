// Geometry helpers. Pure functions, no DOM: also run by the tests in tools/test.js.
// Coordinates are [lon, lat] like GeoJSON unless a name says otherwise.

const D2R = Math.PI / 180;
export const EARTH_R = 6371008.8;

export function distM(lat1, lon1, lat2, lon2) {
  const dLat = (lat2 - lat1) * D2R, dLon = (lon2 - lon1) * D2R;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Compass bearing in degrees (0 = north, 90 = east). */
export function bearingDeg(lon1, lat1, lon2, lat2) {
  const y = Math.sin((lon2 - lon1) * D2R) * Math.cos(lat2 * D2R);
  const x = Math.cos(lat1 * D2R) * Math.sin(lat2 * D2R) - Math.sin(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.cos((lon2 - lon1) * D2R);
  return (Math.atan2(y, x) / D2R + 360) % 360;
}

/** Google encoded polyline (precision 1e5) -> [[lon, lat], ...]. */
export function decodePolyline(str) {
  const pts = [];
  let i = 0, lat = 0, lon = 0;
  while (i < str.length) {
    let b, shift = 0, result = 0;
    do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    lat += (result & 1) ? ~(result >> 1) : (result >> 1);
    shift = 0; result = 0;
    do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    lon += (result & 1) ? ~(result >> 1) : (result >> 1);
    pts.push([lon / 1e5, lat / 1e5]);
  }
  return pts;
}

// Flat local projection in metres around Chicago. Errors stay far below a metre over the few hundred
// metres a vehicle moves between two reports, which is all it is used for.
const LAT0 = 41.88;
const KY = EARTH_R * D2R; // metres per degree of latitude, same sphere as distM
const KX = KY * Math.cos(LAT0 * D2R);
const toXY = (lon, lat) => [lon * KX, lat * KY];
const fromXY = (x, y) => [x / KX, y / KY];

/** A polyline with cumulative lengths: projection onto it, a point at a distance along it, and slices of it. */
export class Polyline {
  constructor(coords) {
    this.coords = coords;
    const n = coords.length;
    this.xy = new Array(n);
    this.cum = new Float64Array(n);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      const p = toXY(coords[i][0], coords[i][1]);
      this.xy[i] = p;
      if (i) this.cum[i] = this.cum[i - 1] + Math.hypot(p[0] - this.xy[i - 1][0], p[1] - this.xy[i - 1][1]);
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
    this.length = n ? this.cum[n - 1] : 0;
    this.box = [minX, minY, maxX, maxY];
  }

  /**
   * Places on the line within maxDist metres of the point: [{d (metres along), dist (metres off)}], sorted by d.
   * A line that passes the point twice (out and back on the same track) gives two candidates.
   */
  project(lon, lat, maxDist) {
    const [px, py] = toXY(lon, lat);
    const b = this.box;
    if (px < b[0] - maxDist || px > b[2] + maxDist || py < b[1] - maxDist || py > b[3] + maxDist) return [];
    const hits = [];
    for (let i = 1; i < this.xy.length; i++) {
      const a = this.xy[i - 1], c = this.xy[i];
      const dx = c[0] - a[0], dy = c[1] - a[1];
      const len2 = dx * dx + dy * dy;
      let t = len2 ? ((px - a[0]) * dx + (py - a[1]) * dy) / len2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const dist = Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
      if (dist <= maxDist) hits.push({ d: this.cum[i - 1] + t * Math.sqrt(len2), dist });
    }
    hits.sort((p, q) => p.d - q.d);
    const out = [];
    for (const h of hits) {
      const last = out[out.length - 1];
      if (last && h.d - last.d < 80) { if (h.dist < last.dist) out[out.length - 1] = h; } else out.push(h);
    }
    return out;
  }

  /** {lon, lat, bearing} at d metres along the line (clamped to its ends). */
  at(d) {
    const n = this.xy.length;
    if (n === 1) return { lon: this.coords[0][0], lat: this.coords[0][1], bearing: 0 };
    d = d < 0 ? 0 : d > this.length ? this.length : d;
    let lo = 1, hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid] < d) lo = mid + 1; else hi = mid;
    }
    // skip zero-length segments so the bearing stays meaningful
    let i = lo;
    while (i < n - 1 && this.cum[i] === this.cum[i - 1]) i++;
    const seg = this.cum[i] - this.cum[i - 1];
    const t = seg > 0 ? Math.min(1, Math.max(0, (d - this.cum[i - 1]) / seg)) : 1;
    const a = this.xy[i - 1], c = this.xy[i];
    const [lon, lat] = fromXY(a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t);
    const bearing = seg > 0 ? (Math.atan2(c[0] - a[0], c[1] - a[1]) / D2R + 360) % 360 : 0;
    return { lon, lat, bearing };
  }

  /** The line between d0 and d1 as coordinates, running from d0 towards d1 (backwards when d1 < d0). */
  slice(d0, d1) {
    const lo = Math.min(d0, d1), hi = Math.max(d0, d1);
    const s = this.at(lo), e = this.at(hi);
    const pts = [[s.lon, s.lat]];
    for (let i = 0; i < this.cum.length; i++) if (this.cum[i] > lo && this.cum[i] < hi) pts.push(this.coords[i]);
    pts.push([e.lon, e.lat]);
    return d1 >= d0 ? pts : pts.reverse();
  }
}

/**
 * The way a vehicle travels from `from` to `to` ({lon, lat}): along one of `tracks` (Polylines) when both
 * points lie on it and the distance along it is believable for the straight-line gap, else a straight line.
 * Out-and-back lines (the Loop, terminal loops) give several candidates; the shortest consistent leg wins.
 */
export function movePath(tracks, from, to, snap = 45) {
  const straight = distM(from.lat, from.lon, to.lat, to.lon);
  let best = null;
  if (tracks) {
    for (const tr of tracks) {
      const a = tr.project(from.lon, from.lat, snap);
      if (!a.length) continue;
      const b = tr.project(to.lon, to.lat, snap);
      if (!b.length) continue;
      for (const ca of a) for (const cb of b) {
        const len = Math.abs(cb.d - ca.d);
        if (!best || len < best.len) best = { tr, ca, cb, len };
      }
    }
  }
  if (best && best.len <= Math.max(straight * 1.8, straight + 300)) {
    const pts = best.tr.slice(best.ca.d, best.cb.d);
    pts[0] = [from.lon, from.lat];
    pts[pts.length - 1] = [to.lon, to.lat];
    // drop near-duplicate points (snapping leaves tiny end segments with meaningless bearings)
    const out = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const prev = out[out.length - 1], p = pts[i];
      const last = i === pts.length - 1;
      if (distM(prev[1], prev[0], p[1], p[0]) >= 3) out.push(p);
      else if (last) out[out.length - 1] = p;
    }
    if (out.length === 1) out.push([to.lon, to.lat]);
    return out;
  }
  return [[from.lon, from.lat], [to.lon, to.lat]];
}

/** Bounds [[w, s], [e, n]] of a list of coordinate arrays. */
export function boundsOf(lines) {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const line of lines) for (const [lon, lat] of line) {
    if (lon < w) w = lon;
    if (lon > e) e = lon;
    if (lat < s) s = lat;
    if (lat > n) n = lat;
  }
  return [[w, s], [e, n]];
}

/** Does any segment of `coords` touch the box [w, s, e, n]? (cheap test: a vertex inside, or a segment crossing) */
export function lineHitsBox(coords, box) {
  const [w, s, e, n] = box;
  const inside = ([x, y]) => x >= w && x <= e && y >= s && y <= n;
  for (let i = 0; i < coords.length; i++) {
    if (inside(coords[i])) return true;
    if (i && segHitsBox(coords[i - 1], coords[i], box)) return true;
  }
  return false;
}

function segHitsBox(a, b, [w, s, e, n]) {
  // Liang-Barsky clip
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const p = [-dx, dx, -dy, dy], q = [a[0] - w, e - a[0], a[1] - s, n - a[1]];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return false; continue; }
    const r = q[i] / p[i];
    if (p[i] < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return true;
}
