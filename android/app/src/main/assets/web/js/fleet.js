// Every vehicle on the map, and how it moves between reports.
//
// CTA reports a train about every 20 s and a bus about every 30 s. Instead of jumping, each vehicle glides
// from where it is drawn now to its newest reported spot, along its own track or route (geo.movePath), taking
// about as long as the gap between its reports. So it is always moving, a little behind the real vehicle,
// and never cuts across blocks. A vehicle that stops reporting fades out after a grace period.

import { Polyline, distM, movePath } from './geo.js';

export class Fleet {
  /** tracksFor(vehicleRecord) -> [Polyline] the vehicle runs on (or []) */
  constructor(tracksFor) {
    this.tracksFor = tracksFor;
    this.v = new Map();
    this.selected = null;
  }

  /**
   * Applies one feed update for `kind` ('train' | 'bus').
   * inScope(v): is an existing vehicle covered by this update? (Buses: only routes that were asked for.)
   * Vehicles out of scope go at once; in-scope ones missing from the list fade after `grace` ms.
   */
  update(kind, list, now, { inScope = () => true, grace = 60000, firstGap = 20000 } = {}) {
    const seen = new Set();
    for (const r of list) {
      seen.add(r.id);
      let v = this.v.get(r.id);
      if (!v) {
        this.v.set(r.id, {
          id: r.id, kind, data: r,
          pos: { lon: r.lon, lat: r.lat, bearing: r.bearing ?? 0 }, hasBearing: r.bearing != null,
          anim: null, rep: [r.lon, r.lat], lastChange: 0, lastSeen: now, born: now, dying: 0,
        });
        continue;
      }
      v.data = r;
      v.lastSeen = now;
      v.dying = 0;
      if (r.lon === v.rep[0] && r.lat === v.rep[1]) continue; // same report as last time

      const cur = this.position(v, now);
      const gap = v.lastChange ? Math.min(Math.max(now - v.lastChange, 8000), 45000) : firstGap;
      v.rep = [r.lon, r.lat];
      v.lastChange = now;
      const jump = distM(cur.lat, cur.lon, r.lat, r.lon);
      if (jump < 4 || jump > 6000) {
        // too small to animate, or a new trip / bad fix: just put it there
        v.pos = { lon: r.lon, lat: r.lat, bearing: r.bearing ?? cur.bearing };
        if (r.bearing != null) v.hasBearing = true;
        v.anim = null;
        continue;
      }
      const path = new Polyline(movePath(this.tracksFor(r), cur, r));
      v.pos = cur;
      v.anim = { path, t0: now, dur: gap };
      v.hasBearing = true;
    }
    for (const [id, v] of this.v) {
      if (v.kind !== kind || seen.has(id)) continue;
      if (!inScope(v)) {
        if (id === this.selected) { v.dying = v.dying || now; } else this.v.delete(id);
        continue;
      }
      if (!v.dying && now - v.lastSeen > grace) v.dying = now;
    }
  }

  /** Where the vehicle is drawn at `now` ({lon, lat, bearing}). */
  position(v, now) {
    const a = v.anim;
    if (!a) return v.pos;
    const f = (now - a.t0) / a.dur;
    if (f >= 1) {
      const end = a.path.at(Math.max(0, a.path.length - 15)); // heading of the last real stretch
      v.pos = { lon: v.rep[0], lat: v.rep[1], bearing: end.bearing };
      v.anim = null;
      return v.pos;
    }
    return a.path.at(a.path.length * Math.max(0, f));
  }

  get(id) { return this.v.get(id) || null; }

  /** Drops every vehicle of a kind (e.g. buses switched off). */
  clear(kind) {
    for (const [id, v] of this.v) if (v.kind === kind && id !== this.selected) this.v.delete(id);
  }

  count(kind) {
    let n = 0;
    for (const v of this.v.values()) if (v.kind === kind && !v.dying) n++;
    return n;
  }

  /**
   * GeoJSON for this frame. style(v) -> {body, label, color, show} decides each vehicle's icons.
   * Returns {fc, busy}; busy is false when nothing is moving or fading, so the caller can idle.
   */
  frame(now, style, box = null) {
    const features = [];
    let busy = false;
    for (const [id, v] of this.v) {
      if (v.dying && now - v.dying > 700) {
        this.v.delete(id);
        if (id === this.selected) this.selected = null;
        continue;
      }
      const look = style(v);
      if (!look.show) continue;
      const p = this.position(v, now);
      // off screen: nothing to draw (the selected vehicle always is, for follow mode)
      if (box && id !== this.selected && (p.lon < box[0] || p.lon > box[2] || p.lat < box[1] || p.lat > box[3])) continue;
      if (v.anim || v.dying || now - v.born < 450) busy = true;
      const op = v.dying ? Math.max(0, 1 - (now - v.dying) / 650) : Math.min(1, (now - v.born) / 450);
      const sel = id === this.selected ? 1 : 0;
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
        properties: {
          id, kind: v.kind, body: look.body, label: look.label, bearing: Math.round(p.bearing || 0),
          dir: v.hasBearing ? 1 : 0, sel, op: Math.round(op * 100) / 100, z: sel * 1000 + (v.kind === 'train' ? 2 : 1),
          sched: v.data.sched ? 1 : 0,
        },
      });
    }
    return { fc: { type: 'FeatureCollection', features }, busy };
  }
}
