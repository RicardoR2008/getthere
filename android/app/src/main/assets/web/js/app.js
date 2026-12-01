// Shared state. main.js fills it in and adds `actions`; screens read it. Kept in its own module so the
// screens never import main.js (no import cycles).

export const VERSION = '1.4.0';

export const app = {
  data: null,           // bundled lines, stations, routes, stops (data.js)
  fleet: null,          // live vehicles (fleet.js)
  tmap: null,           // the map (map.js)
  theme: 'dark',
  trains: { list: [], source: null, at: 0, error: null },
  buses: { routes: [], at: 0, error: null },
  follow: null,         // id of the vehicle the map is following
  me: null,             // {lat, lon, acc} from GPS
  tab: 'map',
  actions: {},          // filled by main.js
};

export const BUS_KEY_URL = 'https://www.ctabustracker.com/dev-account';
export const BUS_HELP_URL = 'https://www.transitchicago.com/developers/bustracker/';
export const TRAIN_KEY_URL = 'https://www.transitchicago.com/developers/traintrackerapply/';
