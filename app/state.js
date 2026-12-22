// Odjazdy Poznań – stan użytkownika (localStorage – tylko na tym urządzeniu): domyślne ustawienia
// i sprawdzanie danych wczytanych z pamięci lub z pliku ustawień. Bez DOM.
import { clamp, isPinColor, DEFAULT_PIN_COLOR } from './util.js';
import { trimHistory } from './search.js';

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
  gpsOk: false,     // zgoda na lokalizację w sekcjach i „W pobliżu” (po wyjaśnieniu)
  mapGpsOk: false,  // osobna zgoda na „Mapie” – tam serwer OpenStreetMap widzi okolicę użytkownika
  walk: true,       // wiersz „Pieszo” w zapytaniach z celem
};

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const isStr = (x) => typeof x === 'string' && x.length > 0 && x.length < 200;
/**
 * Czy punkt startu/celu ma poprawny kształt: gps; place z id; stop z nazwą;
 * point z lat/lon w zakresie i etykietą 1–60 znaków po przycięciu.
 * @param {unknown} ep
 * @returns {boolean}
 */
export function validEp(ep) {
  if (!ep || typeof ep !== 'object') return false;
  if (ep.type === 'gps') return true;
  if (ep.type === 'place') return isStr(ep.id);
  if (ep.type === 'stop') return isStr(ep.name);
  if (ep.type === 'point') return validPos(ep) && validPointLabel(ep.label);
  return false;
}
const HIST_KINDS = ['stop', 'place', 'addr'];
const MAX_LABEL = 60;
const MIGRATED_STEP_MS = 60000; // odstęp między przeniesionymi „Ostatnimi”, żeby zachować ich kolejność
const validPos = (p) => isNum(p.lat) && isNum(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
const validLabel = (x) => typeof x === 'string' && x.trim().length > 0;
const validPointLabel = (x) => validLabel(x) && x.trim().length <= MAX_LABEL;
// punkt zapisujemy na nowo: przycięta etykieta, bez obcych pól; pozostałe rodzaje bez zmian
const cleanEp = (ep) => (ep && ep.type === 'point' ? { type: 'point', lat: ep.lat, lon: ep.lon, label: ep.label.trim() } : ep);

function cleanHistoryItem(h) {
  if (!h || !HIST_KINDS.includes(h.k) || !isStr(h.id) || !validLabel(h.label)) return null;
  const t = (Array.isArray(h.t) ? h.t : []).filter(isNum);
  if (!t.length) return null;
  // adres w historii działa przed wczytaniem listy adresów tylko dzięki swoim współrzędnym
  if (h.k === 'addr' && !validPos(h)) return null;
  const item = { k: h.k, id: h.id, label: h.label.trim().slice(0, MAX_LABEL), t };
  if (validPos(h)) { item.lat = h.lat; item.lon = h.lon; }
  return item;
}
// Scala powtórzone k+id, zachowując kolejność pierwszego wystąpienia (czasy porządkuje trimHistory).
function mergeHistory(items) {
  const byKey = new Map();
  for (const it of items) {
    const key = `${it.k}|${it.id}`;
    const prev = byKey.get(key);
    byKey.set(key, prev ? { ...prev, t: [...prev.t, ...it.t] } : it);
  }
  return [...byKey.values()];
}
function normalizeHistory(s, nowMs) {
  if (Array.isArray(s.history)) return trimHistory(mergeHistory(s.history.map(cleanHistoryItem).filter(Boolean)), nowMs);
  if (!Array.isArray(s.recent)) return [];
  const old = s.recent.filter(isStr).map((name, i) => ({ k: 'stop', id: name, label: name.slice(0, MAX_LABEL), t: [nowMs - i * MIGRATED_STEP_MS] }));
  return trimHistory(mergeHistory(old), nowMs);
}
/**
 * Sprawdza i porządkuje stan z pamięci lub z pliku ustawień (złe pozycje odpadają, wartości przycięte do zakresów).
 * Stare `recent` zamienia w historię przystanków; wynik nie ma już klucza `recent`.
 * @param {unknown} raw dane z localStorage albo z importu
 * @param {number} [nowMs] czas „teraz” (ms) dla migracji i przycinania historii
 * @returns {{places: object[], sections: object[], settings: object, history: import('./search.js').HistoryItem[], nearby: {src: string, r: number}}}
 */
export function normalizeState(raw, nowMs = Date.now()) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const places = (Array.isArray(s.places) ? s.places : []).filter((p) => p && isStr(p.id) && isStr(p.name) && validPos(p))
    .map((p) => ({ id: p.id, name: p.name.slice(0, 60), lat: p.lat, lon: p.lon, color: isPinColor(p.color) ? p.color : DEFAULT_PIN_COLOR }));
  const sections = (Array.isArray(s.sections) ? s.sections : []).filter((x) => x && isStr(x.id) && isStr(x.name) && validEp(x.from)
    && (x.to == null || validEp(x.to)))
    .map((x) => ({
      id: x.id, name: x.name.slice(0, 60), from: cleanEp(x.from), to: cleanEp(x.to) || null,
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
    history: normalizeHistory(s, nowMs),
    nearby: s.nearby && typeof s.nearby === 'object' ? { src: isStr(s.nearby.src) ? s.nearby.src : 'gps', r: clamp(+s.nearby.r || 400, 100, 2000) } : { src: 'gps', r: 400 },
  };
}

const GPS_CONSENTS = ['gpsOk', 'mapGpsOk'];
const DEVICE_ONLY = [...GPS_CONSENTS, 'rtUrl']; // plik ustawień nie udziela zgód i nie zmienia serwera danych na żywo
export const IMPORT_MAX_BYTES = 1_000_000;

/**
 * Zapisuje jedną zgodę na lokalizację; druga zostaje bez zmian.
 * @param {object} state stan aplikacji
 * @param {'gpsOk'|'mapGpsOk'} key zgoda sekcji albo mapy
 * @returns {object} nowy stan (przy nieznanym kluczu – ten sam)
 */
export function allowGps(state, key) {
  return GPS_CONSENTS.includes(key) ? { ...state, settings: { ...state.settings, [key]: true } } : state;
}

/**
 * Czyta plik ustawień. Zgody na lokalizację i adres pośrednika danych na żywo zostają takie, jak na urządzeniu.
 * @param {{size: number, text: () => Promise<string>}} file wybrany plik (File)
 * @param {object} current obecny stan aplikacji
 * @returns {Promise<object>} nowy stan; odrzucone, gdy plik jest za duży (jeszcze przed odczytem) albo nie jest poprawnym JSON
 */
export async function readImport(file, current) {
  if (file.size > IMPORT_MAX_BYTES) throw new Error('Plik jest za duży');
  const data = normalizeState(JSON.parse(await file.text()));
  const kept = Object.fromEntries(DEVICE_ONLY.map((k) => [k, current.settings[k]]));
  return { ...data, settings: { ...data.settings, ...kept } };
}
