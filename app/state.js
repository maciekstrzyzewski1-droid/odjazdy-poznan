// Odjazdy Poznań – stan użytkownika (localStorage – tylko na tym urządzeniu): domyślne ustawienia
// i sprawdzanie danych wczytanych z pamięci lub z pliku ustawień. Bez DOM.
import { clamp } from './util.js';

export const DEFAULT_SETTINGS = {
  speed: 80,        // m/min (ok. 4,8 km/h)
  detour: 1.3,      // ile dłuższa od linii prostej jest realna droga piesza
  window: 90,       // ile minut naprzód
  radius: 400,      // domyślny promień
  rt: true,         // dane na żywo
  rtUrl: '',        // nadpisanie adresu pośrednika
  theme: 'auto',
  hideWorse: false,
  xfer: true,       // połączenia z jedną przesiadką (gdy wyraźnie szybsze)
  xferMin: 2,       // minimalny czas na przesiadkę (min)
  gpsOk: false,     // użytkownik zobaczył wyjaśnienie i zgodził się na lokalizację
  walk: true,       // wiersz „Pieszo” w zapytaniach z celem
};

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const isStr = (x) => typeof x === 'string' && x.length > 0 && x.length < 200;
export function validEp(ep) {
  if (!ep || typeof ep !== 'object') return false;
  if (ep.type === 'gps') return true;
  if (ep.type === 'place') return isStr(ep.id);
  if (ep.type === 'stop') return isStr(ep.name);
  return false;
}
// nowMs – na razie nieużywany (zarezerwowany dla danych z datą, np. historii wyszukiwania)
export function normalizeState(raw, nowMs = Date.now()) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const places = (Array.isArray(s.places) ? s.places : []).filter((p) => p && isStr(p.id) && isStr(p.name)
    && isNum(p.lat) && isNum(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180)
    .map((p) => ({ id: p.id, name: p.name.slice(0, 60), lat: p.lat, lon: p.lon }));
  const sections = (Array.isArray(s.sections) ? s.sections : []).filter((x) => x && isStr(x.id) && isStr(x.name) && validEp(x.from)
    && (x.to == null || validEp(x.to)))
    .map((x) => ({
      id: x.id, name: x.name.slice(0, 60), from: x.from, to: x.to || null,
      rFrom: clamp(+x.rFrom || 400, 50, 2000), rTo: clamp(+x.rTo || 400, 50, 2000),
      tram: x.tram !== false, bus: x.bus !== false,
      hidden: Array.isArray(x.hidden) ? x.hidden.filter((h) => typeof h === 'string').slice(0, 100) : [],
      sort: x.sort === 'arr' ? 'arr' : 'dep',
    }));
  const settings = { ...DEFAULT_SETTINGS };
  const src = s.settings && typeof s.settings === 'object' ? s.settings : {};
  for (const k of Object.keys(DEFAULT_SETTINGS)) if (typeof src[k] === typeof DEFAULT_SETTINGS[k]) settings[k] = src[k];
  settings.speed = clamp(settings.speed, 40, 140);
  settings.detour = clamp(settings.detour, 1, 2);
  settings.window = clamp(settings.window, 30, 360);
  settings.radius = clamp(settings.radius, 100, 2000);
  settings.xferMin = clamp(settings.xferMin, 0, 10);
  if (!['auto', 'dark', 'light'].includes(settings.theme)) settings.theme = 'auto';
  return {
    places, sections, settings,
    recent: (Array.isArray(s.recent) ? s.recent : []).filter((x) => isStr(x)).slice(0, 8),
    nearby: s.nearby && typeof s.nearby === 'object' ? { src: isStr(s.nearby.src) ? s.nearby.src : 'gps', r: clamp(+s.nearby.r || 400, 100, 2000) } : { src: 'gps', r: 400 },
  };
}
