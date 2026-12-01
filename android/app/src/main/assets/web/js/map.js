// The map: a calm OpenFreeMap basemap (dark or light), the 'L' network, bus routes and stops, live vehicles
// and your location. Vehicle icons are drawn on a canvas on demand, so any route number gets a crisp badge.

/* global maplibregl */

import { inkOn } from './ui.js';

const STYLE_URL = { dark: 'https://tiles.openfreemap.org/styles/dark', light: 'https://tiles.openfreemap.org/styles/positron' };
export const CHICAGO = { center: [-87.668, 41.872], zoom: 11.2 };
const BOUNDS = [[-88.45, 41.45], [-87.25, 42.32]];
const COS_LAT = Math.cos(41.88 * Math.PI / 180);
const PR = Math.min(3, Math.max(2, Math.ceil(window.devicePixelRatio || 2)));
const EMPTY = { type: 'FeatureCollection', features: [] };

// Brown and Purple are too dark to read on the night map; their night shades keep the hue.
const NIGHT_SHADE = { brown: '#A0663F', purple: '#8C5BD8', blue: '#1AB2F0' };

// Neutral greys (no blue cast) so the eight line colours are the only colour on the map, as on a station diagram.
export const PALETTE = {
  dark: {
    bg: '#131314', water: '#0F171D', park: '#141A16', residential: '#151516', building: '#19191B',
    minor: '#1F1F22', major: '#28282B', majorCasing: '#131314', motorway: '#323236', motorwayCasing: '#131314',
    rail: '#232326', aero: '#1A1A1C', boundary: '#38383C',
    label: '#7E7D78', labelStrong: '#ABAAA4', halo: '#0E0E0F', waterLabel: '#4D5B66',
    casing: '#0E0E0F', station: '#FFFFFF', stationRing: '#0E0E0F', stationText: '#E8E7E2', stationHalo: 'rgba(14,14,15,0.92)',
    stopFill: '#1D1D20', stopRing: '#ABAAA4', busRoute: 'rgba(243,242,238,0.42)', busRouteHi: '#F3F2EE',
    busBody: '#F3F2EE', busRing: '#0E0E0F', busInk: '#0E0E0F', trainRing: '#FFFFFF', accent: '#F3F2EE',
    me: '#F3F2EE', meRing: '#0E0E0F', meAcc: 'rgba(243,242,238,0.10)', meAccLine: 'rgba(243,242,238,0.40)',
  },
  light: {
    casing: '#FFFFFF', station: '#FFFFFF', stationRing: '#121212', stationText: '#121212', stationHalo: 'rgba(255,255,255,0.95)',
    stopFill: '#FFFFFF', stopRing: '#55544E', busRoute: 'rgba(18,18,18,0.38)', busRouteHi: '#121212',
    busBody: '#121212', busRing: '#FFFFFF', busInk: '#FFFFFF', trainRing: '#FFFFFF', accent: '#121212',
    me: '#121212', meRing: '#FFFFFF', meAcc: 'rgba(18,18,18,0.08)', meAccLine: 'rgba(18,18,18,0.35)',
  },
};

export function lineColor(data, id, theme) {
  return (theme === 'dark' && NIGHT_SHADE[id]) || data.lines.get(id).color;
}

// ---- basemap ----------------------------------------------------------------------------------------------------
async function fetchStyle(theme, cacheKey, timeout) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(STYLE_URL[theme], { cache: 'no-cache', signal: ctrl.signal });
    if (!res.ok) return null;
    const style = await res.json();
    try { localStorage.setItem(cacheKey, JSON.stringify(style)); } catch { /* storage full */ }
    return style;
  } catch {
    return null; // offline or slow
  } finally {
    clearTimeout(timer);
  }
}

// The style from last time opens the map instantly; a fresh copy is fetched in the background for next time.
async function baseStyle(theme) {
  const cacheKey = 'getthere:style:' + theme;
  let style = null;
  try { style = JSON.parse(localStorage.getItem(cacheKey) || 'null'); } catch { style = null; }
  if (style) fetchStyle(theme, cacheKey, 15000);
  else style = await fetchStyle(theme, cacheKey, 8000);
  if (!style) {
    // No network and nothing cached: a plain background still shows the lines and vehicles.
    return { version: 8, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf', sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': theme === 'dark' ? '#131314' : '#EFEEEA' } }] };
  }
  return tidyBase(style, theme);
}

function tidyBase(src, theme) {
  const s = JSON.parse(JSON.stringify(src));
  delete s.sprite; // no icon layers left
  for (const k of Object.keys(s.sources)) if (s.sources[k].type === 'raster') delete s.sources[k];
  s.layers = s.layers.filter(l => {
    if (l.source && !s.sources[l.source]) return false;
    if (/railway_transit|shield|oneway|poi|airport|highway-name-path|aerodrome/.test(l.id)) return false;
    const lay = l.layout || {};
    if (lay['icon-image']) {
      if (!lay['text-field']) return false;
      delete lay['icon-image'];
      delete lay['icon-size'];
    }
    return true;
  });
  if (theme === 'dark') {
    const P = PALETTE.dark;
    for (const l of s.layers) {
      const p = darkPaint(l.id, l.type, P);
      if (p) l.paint = { ...(l.paint || {}), ...p };
      if (l.type === 'fill' && l.paint) { delete l.paint['fill-outline-color']; delete l.paint['fill-pattern']; }
    }
  }
  return s;
}

function darkPaint(id, type, P) {
  if (type === 'background') return { 'background-color': P.bg };
  if (type === 'fill') {
    if (/water/.test(id)) return { 'fill-color': P.water };
    if (/park|wood|grass|glacier|ice/.test(id)) return { 'fill-color': P.park };
    if (/building/.test(id)) return { 'fill-color': P.building, 'fill-opacity': 1 };
    if (/aeroway|pier/.test(id)) return { 'fill-color': P.aero };
    return { 'fill-color': P.residential };
  }
  if (type === 'line') {
    if (/waterway/.test(id)) return { 'line-color': P.water };
    if (/motorway.*casing/.test(id)) return { 'line-color': P.motorwayCasing };
    if (/motorway/.test(id)) return { 'line-color': P.motorway };
    if (/major.*casing/.test(id)) return { 'line-color': P.majorCasing };
    if (/major/.test(id)) return { 'line-color': P.major };
    if (/railway/.test(id)) return { 'line-color': P.rail };
    if (/boundary/.test(id)) return { 'line-color': P.boundary };
    if (/aeroway/.test(id)) return { 'line-color': P.aero };
    return { 'line-color': P.minor };
  }
  if (type === 'symbol') {
    const strong = /place_(city|town|suburb)/.test(id);
    return { 'text-color': /water/.test(id) ? P.waterLabel : strong ? P.labelStrong : P.label, 'text-halo-color': P.halo };
  }
  return null;
}

// ---- transit layers ---------------------------------------------------------------------------------------------
// Where lines share track (the Loop, Lake Street, the North Side), the one drawn last shows. Lines with the
// most service go on top, so the rush-hour-only Purple Express doesn't hide the Brown or Red Line.
const DRAW_ORDER = ['purple', 'yellow', 'pink', 'orange', 'brown', 'green', 'blue', 'red'];

function railFC(data, theme, enabled) {
  const features = [];
  for (const id of DRAW_ORDER) {
    if (!enabled[id]) continue;
    const l = data.lines.get(id);
    for (const coords of l.coords) features.push({ type: 'Feature', properties: { line: id, color: lineColor(data, id, theme) }, geometry: { type: 'LineString', coordinates: coords } });
  }
  return { type: 'FeatureCollection', features };
}

function stationFC(data, enabled) {
  return {
    type: 'FeatureCollection',
    features: data.stationList.filter(s => s.lines.some(l => enabled[l])).map(s => ({
      type: 'Feature', id: s.id,
      // map labels drop the "(Brown/Purple)" part: the lines are right there
      properties: { id: s.id, label: s.name.replace(/\s*\([^)]*\)\s*$/, ''), n: s.lines.filter(l => enabled[l]).length },
      geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
    })),
  };
}

function transitLayers(P) {
  const railW = ['interpolate', ['exponential', 1.5], ['zoom'], 9, 1.5, 12, 3, 14, 4.6, 17, 8];
  const casingW = ['interpolate', ['exponential', 1.5], ['zoom'], 9, 2.6, 12, 5, 14, 7.2, 17, 12];
  // zoom must be the top-level input, so the selected-vehicle boost sits inside each stop
  const sel = ['==', ['get', 'sel'], 1];
  const vehSize = ['interpolate', ['linear'], ['zoom'],
    9, ['case', sel, 0.55, 0.42], 11.5, ['case', sel, 0.8, 0.62], 13.5, ['case', sel, 1.08, 0.86], 16, ['case', sel, 1.3, 1.06]];
  return {
    lines: [
      { id: 'gt-busroute', type: 'line', source: 'gt-busroutes', layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['get', 'hl'] },
        paint: { 'line-color': ['case', ['==', ['get', 'hl'], 1], P.busRouteHi, P.busRoute], 'line-width': ['interpolate', ['linear'], ['zoom'], 10, ['case', ['==', ['get', 'hl'], 1], 2.5, 1.5], 16, ['case', ['==', ['get', 'hl'], 1], 5.5, 3.5]] } },
      { id: 'gt-rail-casing', type: 'line', source: 'gt-rail', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': P.casing, 'line-width': casingW, 'line-opacity': 0.9 } },
      { id: 'gt-rail', type: 'line', source: 'gt-rail', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': railW } },
      // a planned trip: rides in their colours over a casing, walks as dots (trippage.js / main.js showTrip)
      { id: 'gt-trip-casing', type: 'line', source: 'gt-trip', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'walk'], 0]], layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': P.casing, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 8, 16, 15] } },
      { id: 'gt-trip-ride', type: 'line', source: 'gt-trip', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'walk'], 0]], layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4.5, 16, 9] } },
      { id: 'gt-trip-walk', type: 'line', source: 'gt-trip', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'walk'], 1]], layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': P.accent, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3, 16, 6], 'line-dasharray': [0.1, 2] } },
    ],
    top: [
      { id: 'gt-stops', type: 'circle', source: 'gt-stops', minzoom: 15,
        paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 15, 3, 18, 6], 'circle-color': P.stopFill, 'circle-stroke-color': P.stopRing, 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 15, 1.2, 18, 2] } },
      { id: 'gt-stations', type: 'circle', source: 'gt-stations', minzoom: 9.5,
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, ['case', ['>', ['get', 'n'], 1], 2.6, 1.7], 13, ['case', ['>', ['get', 'n'], 1], 5.2, 3.8], 16, ['case', ['>', ['get', 'n'], 1], 8, 6.2]],
          'circle-color': P.station, 'circle-stroke-color': P.stationRing,
          'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 14, 2.2],
        } },
      { id: 'gt-station-labels-major', type: 'symbol', source: 'gt-stations', minzoom: 11.6, filter: ['>', ['get', 'n'], 1],
        layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 11.6, 10.5, 16, 13.5],
          'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.75, 'text-justify': 'auto', 'text-max-width': 9, 'text-padding': 3 },
        paint: { 'text-color': P.stationText, 'text-halo-color': P.stationHalo, 'text-halo-width': 1.6 } },
      { id: 'gt-station-labels', type: 'symbol', source: 'gt-stations', minzoom: 13.2, filter: ['<=', ['get', 'n'], 1],
        layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 13.2, 10.5, 16, 13],
          'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.7, 'text-justify': 'auto', 'text-max-width': 9, 'text-padding': 3 },
        paint: { 'text-color': P.stationText, 'text-halo-color': P.stationHalo, 'text-halo-width': 1.6 } },
      { id: 'gt-trip-ends', type: 'circle', source: 'gt-trip', filter: ['==', ['geometry-type'], 'Point'],
        paint: { 'circle-radius': 7, 'circle-color': P.meRing, 'circle-stroke-color': P.accent, 'circle-stroke-width': 3 } },
      { id: 'gt-me-acc', type: 'circle', source: 'gt-me',
        paint: { 'circle-radius': ['interpolate', ['exponential', 2], ['zoom'], 0, ['/', ['get', 'acc'], 78271.52 * COS_LAT], 22, ['/', ['*', ['get', 'acc'], 4194304], 78271.52 * COS_LAT]],
          'circle-color': P.meAcc, 'circle-stroke-color': P.meAccLine, 'circle-stroke-width': 1 } },
      // you are here: a target (ring around a dot), unlike the solid station discs and the coloured vehicles
      { id: 'gt-me', type: 'circle', source: 'gt-me', paint: { 'circle-radius': 9, 'circle-color': P.meRing, 'circle-stroke-color': P.me, 'circle-stroke-width': 2.5 } },
      { id: 'gt-me-dot', type: 'circle', source: 'gt-me', paint: { 'circle-radius': 4, 'circle-color': P.me } },
      { id: 'gt-veh-halo', type: 'circle', source: 'gt-veh', filter: ['==', ['get', 'sel'], 1],
        paint: { 'circle-radius': 22, 'circle-color': P.accent, 'circle-opacity': 0.22, 'circle-stroke-color': P.accent, 'circle-stroke-width': 2, 'circle-stroke-opacity': 0.6 } },
      { id: 'gt-veh', type: 'symbol', source: 'gt-veh',
        layout: { 'icon-image': ['get', 'body'], 'icon-rotate': ['get', 'bearing'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true,
          'icon-size': vehSize, 'symbol-sort-key': ['get', 'z'], 'symbol-z-order': 'source' },
        paint: { 'icon-opacity': ['*', ['get', 'op'], ['case', ['==', ['get', 'sched'], 1], 0.55, 1]] } },
      { id: 'gt-veh-label', type: 'symbol', source: 'gt-veh', minzoom: 12.2,
        layout: { 'icon-image': ['get', 'label'], 'icon-allow-overlap': true, 'icon-ignore-placement': true,
          'icon-size': vehSize, 'symbol-sort-key': ['get', 'z'], 'symbol-z-order': 'source' },
        paint: { 'icon-opacity': ['get', 'op'] } },
    ],
  };
}

// ---- icons ------------------------------------------------------------------------------------------------------
// ids:  v|<fill>|<ring>|<nose 0/1>     the rotating body (circle + direction nose)
//       l|t|<ink>                      train glyph
//       l|b|<ink>|<route>              bus route number
function makeIcon(id) {
  const S = 32 * PR;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.scale(PR, PR);
  const parts = id.split('|');
  if (parts[0] === 'v') {
    const [, fill, ring, nose] = parts;
    g.shadowColor = 'rgba(0,0,0,0.35)';
    g.shadowBlur = 3;
    if (nose === '1') {
      g.beginPath();
      g.moveTo(16, 0.8); g.lineTo(22.2, 9.5); g.lineTo(9.8, 9.5); g.closePath();
      g.fillStyle = ring; g.fill();
      g.beginPath();
      g.moveTo(16, 3.2); g.lineTo(20.4, 9.6); g.lineTo(11.6, 9.6); g.closePath();
      g.fillStyle = fill; g.fill();
    }
    g.beginPath(); g.arc(16, 16, 10.2, 0, Math.PI * 2); g.fillStyle = ring; g.fill();
    g.shadowBlur = 0;
    g.beginPath(); g.arc(16, 16, 8.4, 0, Math.PI * 2); g.fillStyle = fill; g.fill();
  } else if (parts[1] === 't') {
    const ink = parts[2];
    g.fillStyle = ink; g.strokeStyle = ink;
    // a train seen from the front
    roundRect(g, 11.6, 9.9, 8.8, 10, 2.6); g.fill();
    g.globalCompositeOperation = 'destination-out';
    roundRect(g, 13.1, 11.6, 5.8, 3.4, 0.9); g.fill();
    g.beginPath(); g.arc(13.9, 17.4, 0.95, 0, Math.PI * 2); g.arc(18.1, 17.4, 0.95, 0, Math.PI * 2); g.fill();
    g.globalCompositeOperation = 'source-over';
    g.lineWidth = 1.3; g.lineCap = 'round';
    g.beginPath(); g.moveTo(13.4, 20.4); g.lineTo(12.4, 22.2); g.moveTo(18.6, 20.4); g.lineTo(19.6, 22.2); g.stroke();
  } else {
    const ink = parts[2], label = parts.slice(3).join('|');
    const size = label.length <= 2 ? 9.6 : label.length === 3 ? 8 : 6.6;
    g.fillStyle = ink;
    g.font = `800 ${size + 2}px "Big Shoulders", "Barlow Semi Condensed", sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(label, 16, 16.6, 16.5);
  }
  return g.getImageData(0, 0, S, S);
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

// ---- the map ----------------------------------------------------------------------------------------------------
export class TransitMap {
  constructor(container, data, { theme, view, lines }) {
    this.data = data;
    this.theme = theme;
    this.lines = { ...lines };
    this.sources = { 'gt-busroutes': EMPTY, 'gt-stops': EMPTY, 'gt-veh': EMPTY, 'gt-me': EMPTY, 'gt-trip': EMPTY };
    this.ready = false;
    this.readyWaiters = [];
    this.map = new maplibregl.Map({
      container,
      style: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': theme === 'dark' ? '#131314' : '#EFEEEA' } }] },
      center: view ? [view.lng, view.lat] : CHICAGO.center,
      zoom: view ? view.zoom : CHICAGO.zoom,
      minZoom: 9, maxZoom: 18.5, maxBounds: BOUNDS,
      attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
      fadeDuration: 150,
    });
    this.map.touchZoomRotate.disableRotation();
    this.map.keyboard.disableRotation();
    // The basemap brings its own OpenFreeMap / OpenMapTiles / OpenStreetMap credit; CTA's goes alongside.
    this.map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: 'Data provided by Chicago Transit Authority' }), 'bottom-left');
    // Start folded to the small (i) button. (Not on 'idle': with vehicles always moving the map never idles.)
    const attrib = container.querySelector('.maplibregl-ctrl-attrib');
    if (attrib) attrib.classList.remove('maplibregl-compact-show'); // same as MapLibre's own fold after a drag
    this.map.on('styleimagemissing', e => {
      const id = e.id;
      if (!/^(v|l)\|/.test(id) || this.map.hasImage(id)) return;
      try { this.map.addImage(id, makeIcon(id), { pixelRatio: PR }); } catch (err) { console.warn('icon', id, err); }
    });
    this.applyTheme(theme);
  }

  whenReady() { return this.ready ? Promise.resolve() : new Promise(r => this.readyWaiters.push(r)); }

  async applyTheme(theme) {
    this.theme = theme;
    const base = await baseStyle(theme);
    if (theme !== this.theme) return; // changed again meanwhile
    const P = { ...PALETTE.dark, ...PALETTE[theme] };
    this.P = P;
    const style = base;
    style.sources['gt-rail'] = { type: 'geojson', data: railFC(this.data, theme, this.lines) };
    style.sources['gt-stations'] = { type: 'geojson', data: stationFC(this.data, this.lines) };
    style.sources['gt-busroutes'] = { type: 'geojson', data: this.sources['gt-busroutes'] };
    style.sources['gt-stops'] = { type: 'geojson', data: this.sources['gt-stops'], maxzoom: 16 };
    style.sources['gt-me'] = { type: 'geojson', data: this.sources['gt-me'] };
    style.sources['gt-trip'] = { type: 'geojson', data: this.sources['gt-trip'] };
    style.sources['gt-veh'] = { type: 'geojson', data: this.sources['gt-veh'], maxzoom: 14, buffer: 32, tolerance: 0 };
    const L = transitLayers(P);
    // lines go above every road and building, below the street and place names
    let at = style.layers.length;
    while (at > 0 && style.layers[at - 1].type === 'symbol') at--;
    style.layers.splice(at, 0, ...L.lines);
    style.layers.push(...L.top);
    if (!style.glyphs) style.glyphs = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
    this.ready = false;
    this.map.setStyle(style, { diff: false });
    this.map.once('style.load', () => {
      this.ready = true;
      // anything that changed while the style was loading
      this.setLines(this.lines);
      for (const [id, fc] of Object.entries(this.sources)) { const src = this.map.getSource(id); if (src) src.setData(fc); }
      this.readyWaiters.splice(0).forEach(r => r());
    });
  }

  setLines(lines) {
    this.lines = { ...lines };
    if (!this.ready) return;
    this.map.getSource('gt-rail').setData(railFC(this.data, this.theme, this.lines));
    this.map.getSource('gt-stations').setData(stationFC(this.data, this.lines));
  }

  setData(id, fc) {
    this.sources[id] = fc;
    if (!this.ready) return;
    const src = this.map.getSource(id);
    if (src) src.setData(fc);
  }

  setHalo(radius, opacity) {
    if (!this.ready || !this.map.getLayer('gt-veh-halo')) return;
    this.map.setPaintProperty('gt-veh-halo', 'circle-radius', radius);
    this.map.setPaintProperty('gt-veh-halo', 'circle-opacity', opacity);
  }

  /** Box [w, s, e, n] of what's on screen, grown by `grow` (0.2 = 20% each side). */
  viewBox(grow = 0) {
    const b = this.map.getBounds();
    const w = b.getWest(), e = b.getEast(), s = b.getSouth(), n = b.getNorth();
    const gx = (e - w) * grow, gy = (n - s) * grow;
    return [w - gx, s - gy, e + gx, n + gy];
  }

  /** Vehicles, stations and stops near a screen point, nearest kind first. */
  pick(point) {
    if (!this.ready) return null;
    const r = 18;
    const box = [[point.x - r, point.y - r], [point.x + r, point.y + r]];
    const layers = ['gt-veh', 'gt-stations', 'gt-stops'].filter(l => this.map.getLayer(l));
    const feats = this.map.queryRenderedFeatures(box, { layers });
    if (!feats.length) return null;
    const rank = { 'gt-veh': 0, 'gt-stations': 1, 'gt-stops': 2 };
    const dist = f => {
      const p = this.map.project(f.geometry.coordinates);
      return Math.hypot(p.x - point.x, p.y - point.y);
    };
    feats.sort((a, b) => rank[a.layer.id] - rank[b.layer.id] || dist(a) - dist(b));
    const f = feats[0];
    if (f.layer.id === 'gt-veh') return { kind: 'vehicle', id: f.properties.id };
    if (f.layer.id === 'gt-stations') return { kind: 'station', id: f.properties.id };
    return { kind: 'stop', id: f.properties.id };
  }
}

/** Icon ids for a vehicle in the current theme. */
export function vehicleIcons(v, data, theme, P) {
  const r = v.data;
  if (v.kind === 'train') {
    const fill = lineColor(data, r.line, theme);
    const ink = inkOn(fill);
    return { body: `v|${fill}|${P.trainRing}|${v.hasBearing ? 1 : 0}`, label: `l|t|${ink}` };
  }
  return { body: `v|${P.busBody}|${P.busRing}|${v.hasBearing ? 1 : 0}`, label: `l|b|${P.busInk}|${r.route}` };
}
