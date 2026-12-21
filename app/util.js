// Odjazdy Poznań – drobne narzędzia bez DOM i bez stanu (używane przez widoki i logikę stanu).

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const fmtDist = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);
export const postOf = (code) => { const m = /(\d{1,3})$/.exec(code || ''); return m ? m[1] : (code || ''); };
export function kindOf(route) {
  if (route.type === 0 || (route.type >= 900 && route.type < 1000)) return 'tram';
  if (/^2\d\d$/.test(route.short)) return 'night';
  const n = parseInt(route.short, 10);
  if (!/^\d+$/.test(route.short) || n >= 300) return 'sub';
  return 'bus';
}
export const isTram = (route) => kindOf(route) === 'tram';
export const badge = (route, sm = false) => `<span class="badge ${kindOf(route)}${sm ? ' sm' : ''}" title="${esc(route.agency)}">${esc(route.short)}</span>`;
export function clamp(x, a, b) { x = +x; if (!Number.isFinite(x)) return a; return Math.min(b, Math.max(a, x)); }

/**
 * Polska forma rzeczownika po liczbie: 1 kurs; 2–4, 22–24… kursy (bez 12–14); pozostałe kursów.
 * @param {number} n liczba całkowita ≥ 0
 * @param {string} one forma dla 1 („kurs”)
 * @param {string} few forma dla 2–4 („kursy”)
 * @param {string} many forma dla 0, 5–21… („kursów”)
 * @returns {string}
 */
export function plural(n, one, few, many) {
  if (n === 1) return one;
  const lastDigit = n % 10;
  const lastTwo = n % 100;
  return lastDigit >= 2 && lastDigit <= 4 && (lastTwo < 12 || lastTwo > 14) ? few : many;
}

const MAX_POINT_LABEL = 60;
const COORD_RE = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/;
/**
 * Parametry trasy mapy: `#/map/<placeId>` albo `#/map?pt=<lat>,<lon>&l=<etykieta>`; pinezka ma pierwszeństwo.
 * Złe współrzędne → brak punktu; pusta etykieta → współrzędne jako tekst; etykieta przycięta do 60 znaków.
 * @param {string} [path] część po `#/map/` (zakodowana jak w adresie)
 * @param {string} [query] część po `?`
 * @returns {{placeId?: string, pt?: {lat: number, lon: number, label: string}}}
 */
export function mapParams(path, query) {
  if (path) {
    try { return { placeId: decodeURIComponent(path) }; } catch { return { placeId: path }; }
  }
  const params = new URLSearchParams(query || '');
  const m = COORD_RE.exec(params.get('pt') || '');
  if (!m) return {};
  const lat = +m[1], lon = +m[2];
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return {};
  const label = (params.get('l') || '').trim().slice(0, MAX_POINT_LABEL) || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  return { pt: { lat, lon, label } };
}
/**
 * Adres widoku mapy z punktem (odwrotność mapParams).
 * @param {{lat: number, lon: number, label: string}} point
 * @returns {string} np. '#/map?pt=52.401120,16.928270&l=P%C3%B3%C5%82wiejska%2042'
 */
export const mapPointHash = ({ lat, lon, label }) => `#/map?pt=${lat.toFixed(6)},${lon.toFixed(6)}&l=${encodeURIComponent(label)}`;

// Kolory pinezek: [klucz, kolor]; klucz zapisuje się w miejscu (`color`), kolor trafia do CSS i na mapę.
// Klasy `.c-<klucz>` w style.css powtarzają te kolory (i inkFor) – pilnuje tego test w tests/pins.test.mjs.
export const PIN_COLORS = [['amber', '#ffb627'], ['red', '#e5484d'], ['green', '#30a46c'], ['blue', '#3e7bfa'], ['violet', '#8e4ec6'], ['pink', '#d6409f'], ['teal', '#12a594'], ['slate', '#6f7a86']];
// nazwy dla czytników ekranu (aria-label próbek koloru)
export const PIN_COLOR_NAMES = { amber: 'bursztynowy', red: 'czerwony', green: 'zielony', blue: 'niebieski', violet: 'fioletowy', pink: 'różowy', teal: 'morski', slate: 'grafitowy' };
export const DEFAULT_PIN_COLOR = 'amber';
/**
 * Czy wartość jest kluczem koloru pinezki (jednym z PIN_COLORS).
 * @param {unknown} c
 * @returns {boolean}
 */
export const isPinColor = (c) => PIN_COLORS.some(([k]) => k === c);
const INK_DARK = '#141414';
const INK_LIGHT = '#ffffff';
const INK_LUMINANCE_THRESHOLD = 0.4;
const srgbToLinear = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
/**
 * Kolor napisu na pinezce: ciemny na jasnym tle, biały na ciemnym (luminancja względna WCAG > 0,4 → ciemny).
 * Przyjmuje wyłącznie zapis sześciocyfrowy #rrggbb – skrót #rgb, #rrggbbaa i nazwy kolorów dają zły wynik.
 * @param {string} hex kolor tła jako #rrggbb, np. '#ffb627'
 * @returns {'#141414'|'#ffffff'}
 */
export function inkFor(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  const lum = 0.2126 * srgbToLinear((n >> 16) & 255) + 0.7152 * srgbToLinear((n >> 8) & 255) + 0.0722 * srgbToLinear(n & 255);
  return lum > INK_LUMINANCE_THRESHOLD ? INK_DARK : INK_LIGHT;
}
