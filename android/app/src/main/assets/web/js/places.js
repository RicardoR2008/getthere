// A place field for trip planning: type an address, a place, an 'L' station or a bus stop, then pick a suggestion.
// Used by the Trip page (trippage.js) and the widget setup (widget.js). Stations and stops come from the bundled
// data straight away; addresses come from Transitous once you stop typing (trip.js), so a word costs one request.

import { esc, icon } from './ui.js';
import { search, LINE_NAMES, DIR_NAMES } from './data.js';
import { findPlaces, distM } from './trip.js';

const ICONS = { here: 'locate', station: 'train', stop: 'bus', address: 'pin', place: 'pin', saved: 'star' };
const WAIT_MS = 450;

/**
 * input, list: the elements. data: bundled CTA data. near(): where to search around ({lat, lon}).
 * here(): a promise of your position, or null when there's no way to get one. onPick(place) after a choice.
 * A place is {kind, label, sub, lat, lon, id?} with kind here | station | stop | address | place.
 */
export class PlaceField {
  constructor({ input, list, data, near, here = null, onPick = () => {}, onChange = () => {} }) {
    Object.assign(this, { input, list, data, near, here, onPick, onChange });
    this.place = null;
    this.items = [];
    this.timer = 0;
    this.asked = '';
    input.addEventListener('input', () => { this.place = null; this.onChange(null); this.suggest(); });
    input.addEventListener('focus', () => this.suggest());
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); if (this.items[0]) this.pick(this.items[0]); }
      if (e.key === 'Escape') this.close();
    });
    input.addEventListener('blur', () => setTimeout(() => this.close(), 200));
    list.addEventListener('pointerdown', e => e.preventDefault()); // keep the keyboard up while choosing
    list.addEventListener('click', e => {
      const b = e.target.closest('[data-i]');
      if (b) this.pick(this.items[+b.dataset.i]);
    });
  }

  /** Shows `place` in the field without asking anything. */
  set(place) {
    this.place = place || null;
    this.input.value = place ? place.label : '';
  }

  local(q) {
    const out = [];
    const lower = q.toLowerCase();
    if (this.here && (!q || 'your location'.startsWith(lower) || 'my location'.startsWith(lower))) {
      out.push({ kind: 'here', label: 'Your location', sub: '' });
    }
    if (q.length >= 2 && this.data) {
      const res = search(this.data, q);
      for (const s of res.stations.slice(0, 3)) out.push({ kind: 'station', id: s.id, label: s.name, sub: `${s.lines.map(l => LINE_NAMES[l]).join(', ')} 'L' station`, lat: s.lat, lon: s.lon });
      for (const s of res.stops.slice(0, 2)) out.push({ kind: 'stop', id: s.id, label: s.name, sub: [DIR_NAMES[s.dir], 'bus stop'].filter(Boolean).join(' '), lat: s.lat, lon: s.lon });
    }
    return out;
  }

  suggest() {
    const q = this.input.value.trim();
    clearTimeout(this.timer);
    const local = this.local(q);
    this.render(local);
    if (q.length < 3) return;
    this.timer = setTimeout(async () => {
      let remote = [];
      try { remote = await findPlaces(q, this.near()); } catch { remote = []; }
      if (this.input.value.trim() !== q || document.activeElement !== this.input) return; // typed on, or left
      // an address search often finds the same station again: keep the bundled one
      const extra = remote.filter(r => !local.some(l => l.lat != null && distM(l, r) < 120 && l.label.toLowerCase().startsWith(r.label.toLowerCase().slice(0, 6))));
      this.render([...local, ...extra]);
    }, WAIT_MS);
  }

  render(items) {
    this.items = items;
    this.list.innerHTML = items.map((p, i) => `<button type="button" class="sg" data-i="${i}">${icon(ICONS[p.kind] || 'pin')}
      <span class="grow"><span class="t">${esc(p.label)}</span>${p.sub ? `<span class="s">${esc(p.sub)}</span>` : ''}</span></button>`).join('');
    this.list.hidden = !items.length || document.activeElement !== this.input;
  }

  async pick(p) {
    this.close();
    if (p.kind === 'here') {
      let pos = null;
      try { pos = await this.here(); } catch { pos = null; }
      if (!pos) { this.set(null); this.onPick(null, 'no-location'); return; }
      p = { ...p, lat: pos.lat, lon: pos.lon };
    }
    this.set(p);
    this.onChange(p);
    this.onPick(p);
  }

  close() { this.list.hidden = true; }
}
