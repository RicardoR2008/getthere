// Settings and saved places, kept on this device only (localStorage). Every read/write is guarded:
// a blocked or full storage just means nothing is remembered, the app still works.

const KEY = 'getthere:v1';
const LINES = ['red', 'blue', 'brown', 'green', 'orange', 'pink', 'purple', 'yellow'];

const DEFAULTS = {
  theme: 'auto',          // auto | dark | light
  busKey: '',             // CTA Bus Tracker API key (required for buses)
  trainKey: '',           // CTA Train Tracker API key (optional)
  lines: Object.fromEntries(LINES.map(l => [l, true])),
  showTrains: true,
  busNearby: true,        // buses on every route crossing the map when zoomed in
  busRoutes: [],          // pinned routes, always shown
  saved: [],              // [{kind: 'station'|'stop', id}]
  trips: [],              // saved routes, newest first: [{id, note, from: {kind, label, lat, lon, id?}, to: {...},
                          //   route: {key, seconds, legs} (trip.js compactRoute; absent on trips saved before 1.4)}]
  view: null,             // {lng, lat, zoom}
  tipBusKey: true,        // show the "add a bus key" tip
};

let state = load();
const listeners = new Set();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    const s = raw ? JSON.parse(raw) : {};
    return { ...DEFAULTS, ...s, lines: { ...DEFAULTS.lines, ...(s.lines || {}) } };
  } catch {
    return { ...DEFAULTS, lines: { ...DEFAULTS.lines } };
  }
}

function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage unavailable: keep in memory */ }
}

export const store = {
  get: () => state,
  set(patch) {
    state = { ...state, ...patch };
    persist();
    for (const fn of listeners) { try { fn(state, patch); } catch (e) { console.error(e); } }
  },
  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },

  isSaved: (kind, id) => state.saved.some(s => s.kind === kind && s.id === id),
  toggleSaved(kind, id) {
    const has = store.isSaved(kind, id);
    store.set({ saved: has ? state.saved.filter(s => !(s.kind === kind && s.id === id)) : [...state.saved, { kind, id }] });
    return !has;
  },
  removeTrip(id) { store.set({ trips: state.trips.filter(t => t.id !== +id) }); },
  isPinned: rt => state.busRoutes.includes(rt),
  togglePinned(rt) {
    const has = state.busRoutes.includes(rt);
    store.set({ busRoutes: has ? state.busRoutes.filter(r => r !== rt) : [...state.busRoutes, rt] });
    return !has;
  },
};
