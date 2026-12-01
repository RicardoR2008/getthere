// How a planned route looks, shared by the Trip tab (trippage.js) and the widget setup (widget.js): line chips,
// walking minutes, and the route card. colorOf(lineId) gives an 'L' line's colour for the current theme.

import { esc, icon, inkOn, clock } from './ui.js';
import { LINE_NAMES } from './data.js';
import { durationText, walkText, firstCtaRide, isChange } from './trip.js';

export function chip(leg, colorOf) {
  if (leg.kind === 'train') { const c = colorOf(leg.route); return `<span class="line-chip" style="--c:${c};--ink:${inkOn(c)}">${LINE_NAMES[leg.route]}</span>`; }
  if (leg.kind === 'bus') return `<span class="route-chip">${esc(leg.route)}</span>`;
  const c = leg.color || '#8A8984';
  return `<span class="line-chip" style="--c:${c};--ink:${inkOn(c)}">${esc(leg.name)}</span>`;
}

const walkChip = leg => `<span class="leg-walk">${icon('walk')}${Math.max(1, Math.round(leg.seconds / 60))}</span>`;

/** The rides and walks of a route in a row: [walk 4] > [Red] > [walk 2]. Changes inside a station are left out. */
export function legsRow(it, colorOf) {
  const parts = [];
  it.legs.forEach((l, i) => {
    if (isChange(l, it.legs[i - 1], it.legs[i + 1])) return;
    if (l.kind === 'walk' && l.seconds < 60) return;
    parts.push(l.kind === 'walk' ? walkChip(l) : chip(l, colorOf));
  });
  return parts.join(icon('chev'));
}

export function firstRideText(it) {
  const r = firstCtaRide(it) || it.legs.find(l => l.kind !== 'walk');
  if (!r) return 'Walk the whole way';
  return `${r.kind === 'bus' ? 'Bus' : r.kind === 'train' ? 'Train' : esc(r.name)} from ${esc(r.from.name || 'the start')} at <b>${clock(r.from.time)}</b>`;
}

export function cardHtml(it, i, colorOf, act = 'trip-open') {
  return `<button class="itin" data-act="${act}" data-i="${i}">
    <span class="itin-top"><span class="dur">${durationText(it.seconds)}</span><span class="clock">${clock(it.start)}&ndash;${clock(it.end)}</span></span>
    <span class="itin-legs">${legsRow(it, colorOf)}</span>
    <span class="itin-note">${firstRideText(it)}${it.walkMeters > 0 ? `, ${walkText(it.walkMeters)} walking` : ''}</span>
  </button>`;
}
