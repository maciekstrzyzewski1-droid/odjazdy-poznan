// Odjazdy Poznań – pinezki: kolory (z rzędem próbek jako HTML) i niemutujące operacje na miejscach, sekcjach i historii. Bez DOM.
import { esc, PIN_COLORS, PIN_COLOR_NAMES, isPinColor } from './util.js';

const isPlaceEp = (ep, id) => !!ep && ep.type === 'place' && ep.id === id;
const isGpsToPin = (x, id) => !!x.from && x.from.type === 'gps' && isPlaceEp(x.to, id);

/**
 * Pierwszy nieużyty kolor w kolejności PIN_COLORS; gdy wszystkie użyte – najrzadziej używany (remis: kolejność PIN_COLORS).
 * @param {{color?: string}[]} places
 * @returns {string} klucz koloru
 */
export function nextColor(places) {
  const counts = PIN_COLORS.map(([k]) => places.filter((p) => p.color === k).length);
  return PIN_COLORS[counts.indexOf(Math.min(...counts))][0];
}

const NEAR_PREFIX = 'przy: '; // początek nazwy podpowiedzianej z przystanku

/**
 * Pierwszy znak nazwy (po przycięciu, wielka litera, cały punkt kodowy); pusta nazwa → '•'.
 * Początkowe „przy: ” się nie liczy: „przy: Rondo Kaponiera” → 'R'.
 * @param {string} name
 * @returns {string}
 */
export function pinLetter(name) {
  const full = String(name ?? '').trim();
  const own = full.startsWith(NEAR_PREFIX) ? full.slice(NEAR_PREFIX.length).trim() : full;
  const first = Array.from(own)[0];
  return first ? first.toLocaleUpperCase('pl') : '•';
}

/**
 * Proponowana nazwa nowej pinezki: najbliższy adres, potem „przy: przystanek”, na końcu „Pinezka N”.
 * @param {{nearestAddrLabel?: string|null, nearestStopName?: string|null, count: number}} p count = ile pinezek już jest
 * @returns {string}
 */
export function pinName({ nearestAddrLabel, nearestStopName, count }) {
  if (nearestAddrLabel) return nearestAddrLabel;
  if (nearestStopName) return `${NEAR_PREFIX}${nearestStopName}`;
  return `Pinezka ${count + 1}`;
}

const ARROW_STEP = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
/**
 * Kolor, na który strzałka przenosi zaznaczenie w rzędzie próbek (na końcach zawija).
 * @param {string} color klucz bieżącego koloru
 * @param {string} key KeyboardEvent.key
 * @returns {?string} klucz koloru; null, gdy to nie strzałka
 */
export function colorByArrow(color, key) {
  const step = ARROW_STEP[key];
  if (!step) return null;
  const i = PIN_COLORS.findIndex(([k]) => k === color);
  return PIN_COLORS[(i + step + PIN_COLORS.length) % PIN_COLORS.length][0];
}

/**
 * Rząd próbek koloru (HTML): radiogroup z przyciskiem na każdy kolor (klasa .c-<klucz>, polska nazwa w aria-label).
 * Tab wchodzi tylko na zaznaczoną próbkę. Kliknięcie i strzałki obsługuje bindSwatches (map-view.js); Enter i spacja
 * działają, bo to przyciski.
 * @param {string} selected klucz zaznaczonego koloru
 * @param {string} labelId id elementu z podpisem grupy
 * @returns {string}
 */
export function swatchesHtml(selected, labelId) {
  const buttons = PIN_COLORS.map(([k]) => `<button type="button" class="sw c-${k}" role="radio" aria-checked="${k === selected}" tabindex="${k === selected ? 0 : -1}" aria-label="${PIN_COLOR_NAMES[k]}" data-color="${k}"></button>`);
  return `<div class="swatches" role="radiogroup" aria-labelledby="${esc(labelId)}">${buttons.join('')}</div>`;
}

/**
 * Czy miejsce ma sekcję „Moja lokalizacja → to miejsce”.
 * @param {object} S stan
 * @param {string} id id miejsca
 * @returns {boolean}
 */
export function isPinned(S, id) {
  return S.sections.some((x) => isGpsToPin(x, id));
}

function homeSection(S, place, sectionId) {
  return { id: sectionId, name: '→ ' + place.name, from: { type: 'gps' }, to: { type: 'place', id: place.id }, rFrom: S.settings.radius, rTo: S.settings.radius, tram: true, bus: true, hidden: [], sort: 'dep' };
}

/**
 * Dodaje sekcję GPS → miejsce na końcu listy; promienie z S.settings.radius.
 * @param {object} S stan
 * @param {string} id id miejsca
 * @param {string} sectionId id nowej sekcji
 * @returns {object} nowy stan; ten sam S, gdy miejsca nie ma albo jest już przypięte
 */
export function pinToHome(S, id, sectionId) {
  const place = S.places.find((p) => p.id === id);
  if (!place || isPinned(S, id)) return S;
  return { ...S, sections: [...S.sections, homeSection(S, place, sectionId)] };
}

/**
 * Usuwa tylko sekcje GPS → to miejsce; sekcje z innym startem zostają.
 * @param {object} S stan
 * @param {string} id id miejsca
 * @returns {object} nowy stan
 */
export function unpinFromHome(S, id) {
  return { ...S, sections: S.sections.filter((x) => !isGpsToPin(x, id)) };
}

/**
 * Dodaje miejsce (kolor: własny poprawny albo nextColor); opcjonalnie od razu z sekcją GPS → miejsce.
 * @param {object} S stan
 * @param {{id: string, name: string, lat: number, lon: number, color?: string}} place
 * @param {{withSection?: boolean, sectionId?: string, radius?: number}} [opts] radius nadpisuje S.settings.radius
 * @returns {object} nowy stan
 */
export function addPlace(S, place, { withSection = false, sectionId, radius } = {}) {
  const added = { ...place, color: isPinColor(place.color) ? place.color : nextColor(S.places) };
  const next = { ...S, places: [...S.places, added] };
  if (!withSection) return next;
  const base = radius == null ? next : { ...next, settings: { ...next.settings, radius } };
  return { ...next, sections: pinToHome(base, added.id, sectionId).sections };
}

/**
 * Zmienia pola miejsca. Id nie da się zmienić, a kolor spoza PIN_COLORS jest pomijany (zostaje dotychczasowy).
 * @param {object} S stan
 * @param {string} id id miejsca
 * @param {{name?: string, lat?: number, lon?: number, color?: string}} patch pola do zmiany
 * @returns {object} nowy stan
 */
export function updatePlace(S, id, patch) {
  const { id: _ignored, color, ...rest } = patch;
  const changes = isPinColor(color) ? { ...rest, color } : rest;
  return { ...S, places: S.places.map((p) => (p.id === id ? { ...p, ...changes } : p)) };
}

/**
 * Usuwa miejsce, każdą sekcję, której start lub cel to to miejsce, i wpisy historii tego miejsca.
 * @param {object} S stan (history może nie być)
 * @param {string} id id miejsca
 * @returns {object} nowy stan
 */
export function removePlace(S, id) {
  return {
    ...S,
    places: S.places.filter((p) => p.id !== id),
    sections: S.sections.filter((x) => !isPlaceEp(x.from, id) && !isPlaceEp(x.to, id)),
    history: (S.history || []).filter((h) => !(h.k === 'place' && h.id === id)),
  };
}

/**
 * Pytanie przed usunięciem miejsca; wymienia sekcje, które znikną razem z nim.
 * @param {object} S stan
 * @param {string} id id istniejącego miejsca
 * @returns {string}
 */
export function removePlaceMsg(S, id) {
  const { name } = S.places.find((p) => p.id === id);
  const kept = removePlace(S, id).sections;
  const used = S.sections.filter((x) => !kept.includes(x));
  return used.length ? `Usunąć „${name}”? Używają go sekcje: ${used.map((x) => x.name).join(', ')} – zostaną też usunięte.` : `Usunąć „${name}”?`;
}
