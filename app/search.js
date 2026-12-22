// Wyszukiwanie z pamięcią: historia (często + niedawno) i scalanie podpowiedzi.
// Czysta logika bez DOM; używana przez state.js i search-ui.js.
import { normalize } from './engine.js';
import { searchAddr, firstFound } from './addr.js';

export const HIST_HALF_LIFE_DAYS = 7;
export const HIST_MAX_USES = 30;
export const HIST_MAX_ITEMS = 200;
export const HIST_IN_SUGGEST = 5;
export const SUGGEST_LIMIT = 12;

const DAY_MS = 86400000;
const SUB = { stop: 'przystanek', place: 'pinezka', addr: 'adres', street: 'ulica – wpisz numer' };

/**
 * @typedef {{k: 'stop'|'place'|'addr', id: string, label: string, lat?: number, lon?: number, t: number[]}} HistoryItem
 * @typedef {{k: 'stop'|'place'|'addr'|'street', id: string, label: string, sub: string, lat?: number, lon?: number, color?: string, hist: boolean}} Suggestion
 *   lat/lon bywają puste tylko w pozycjach z historii zapisanych bez współrzędnych; color (klucz PIN_COLORS) mają tylko pinezki
 */

/**
 * Ile znaczy pozycja: suma użyć z wykładniczym zanikiem (połowa co 7 dni); czas z przyszłości liczy się jak „teraz”.
 * @param {{t: number[]}} item pozycja historii (wystarczą czasy użyć)
 * @param {number} nowMs bieżący czas (ms)
 * @returns {number} Σ 0,5^(max(0, nowMs − t) ÷ 7 dni)
 */
export function frecency(item, nowMs) {
  const halfLifeMs = HIST_HALF_LIFE_DAYS * DAY_MS;
  let sum = 0;
  for (const t of item.t) sum += 0.5 ** (Math.max(0, nowMs - t) / halfLifeMs);
  return sum;
}

// czasy od najnowszego (kopia), najwyżej 30 – niezależnie od kolejności na wejściu i cofniętego zegara
const trimUses = (h) => ({ ...h, t: [...h.t].sort((a, b) => b - a).slice(0, HIST_MAX_USES) });

// najwyżej max pozycji w dotychczasowej kolejności; wypadają najniższe frecency (przy remisie późniejsze w tablicy)
function keepTop(items, nowMs, max) {
  if (items.length <= max) return items;
  const keep = new Set(topHistory(items, nowMs, max));
  return items.filter((h) => keep.has(h));
}

// pierwsze z podanych miejsc, które ma obie współrzędne, jako { lat, lon } (albo {})
function posOf(...cands) {
  const p = cands.find((c) => c && c.lat != null && c.lon != null);
  return p ? { lat: p.lat, lon: p.lon } : {};
}

/**
 * Przycina historię do limitów: ≤ 30 najnowszych czasów na pozycję, ≤ 200 pozycji (wypadają najniższe frecency).
 * @param {HistoryItem[]} history historia do przycięcia
 * @param {number} nowMs bieżący czas (ms) do liczenia frecency
 * @returns {HistoryItem[]} nowa tablica (wejście bez zmian)
 */
export function trimHistory(history, nowMs) {
  return keepTop(history.map(trimUses), nowMs, HIST_MAX_ITEMS);
}

/**
 * Zapisuje użycie pozycji: dopisuje czas, przenosi ją na początek i przycina historię.
 * Zapisana pozycja nigdy nie wypada przy przycinaniu; bez lat/lon zostają współrzędne zapisane wcześniej.
 * @param {HistoryItem[]} history dotychczasowa historia
 * @param {{k: 'stop'|'place'|'addr', id: string, label: string, lat?: number, lon?: number}} use wybrana pozycja
 * @param {number} nowMs czas użycia (ms)
 * @returns {HistoryItem[]} nowa tablica (wejście bez zmian)
 */
export function recordUse(history, { k, id, label, lat, lon }, nowMs) {
  const old = history.find((h) => h.k === k && h.id === id);
  const item = trimUses({ k, id, label, ...posOf({ lat, lon }, old), t: [nowMs, ...(old ? old.t : [])] });
  const rest = history.filter((h) => h !== old).map(trimUses);
  return [item, ...keepTop(rest, nowMs, HIST_MAX_ITEMS - 1)];
}

/**
 * Usuwa pozycję z historii.
 * @param {HistoryItem[]} history dotychczasowa historia
 * @param {'stop'|'place'|'addr'} k rodzaj pozycji
 * @param {string} id identyfikator pozycji
 * @returns {HistoryItem[]} nowa tablica (wejście bez zmian)
 */
export function forget(history, k, id) {
  return history.filter((h) => !(h.k === k && h.id === id));
}

/**
 * Pozycje o największym frecency (przy remisie wcześniejsze w tablicy). Pozycje `place` rozwiązuje wywołujący.
 * @param {HistoryItem[]} history historia do uszeregowania
 * @param {number} nowMs bieżący czas (ms)
 * @param {number} n ile pozycji najwyżej
 * @returns {HistoryItem[]} nowa tablica tych samych pozycji
 */
export function topHistory(history, nowMs, n) {
  return history
    .map((h, i) => ({ h, i, f: frecency(h, nowMs) }))
    .sort((a, b) => b.f - a.f || a.i - b.i)
    .slice(0, n)
    .map((x) => x.h);
}

const wordsMatch = (label, words) => {
  const lw = normalize(label).split(' ');
  return words.every((w) => lw.some((x) => x.startsWith(w)));
};

function fromHistory(h, placeById) {
  if (h.k === 'place') {
    const p = placeById.get(h.id);
    return p ? { k: 'place', id: p.id, label: p.name, sub: SUB.place, lat: p.lat, lon: p.lon, color: p.color, hist: true } : null;
  }
  return { k: h.k, id: h.id, label: h.label, sub: SUB[h.k], lat: h.lat, lon: h.lon, hist: true };
}

/**
 * Podpowiedzi: historia → pinezki → przystanki → adresy, bez powtórzeń tej samej pary k+id, najwyżej limit wierszy.
 * Historia: najwyżej 5 pozycji pasujących do słów zapytania, według frecency; pinezkę z historii, której już nie ma
 * w places, pomija, a nazwę i położenie bierze z bieżącej pinezki. Puste zapytanie daje tylko historię.
 * Historia i pinezki pasują po początkach słów (bez polskich znaków i wielkości liter); przystanki wybiera stopsFor,
 * adresy searchAddr. Historia, tak jak adresy, próbuje jeszcze bez „ul.”/„os.”… i bez „Poznań”, gdy całe zapytanie nic nie daje.
 * @param {string} q tekst wpisany w pole
 * @param {object} ctx źródła podpowiedzi
 * @param {HistoryItem[]} ctx.history historia wyszukiwania
 * @param {{id: string, name: string, lat: number, lon: number, color: string}[]} ctx.places pinezki
 * @param {(q: string, n: number) => {name: string, lat: number, lon: number}[]} ctx.stopsFor przystanki pasujące do q,
 *   najwyżej n (w aplikacji TT.searchGroups)
 * @param {?object} ctx.addr AddrIndex z decodeAddr albo null, gdy adresy jeszcze się nie wczytały (wtedy bez adresów)
 * @param {number} ctx.nowMs bieżący czas (ms) do liczenia frecency
 * @param {number} [ctx.limit=12] najwięcej wierszy
 * @returns {Suggestion[]} nowa tablica; hist = true dla pozycji z historii
 */
export function suggest(q, { history, places, stopsFor, addr, nowMs, limit = SUGGEST_LIMIT }) {
  const placeById = new Map(places.map((p) => [p.id, p]));
  const words = normalize(q).split(' ').filter(Boolean);
  const out = [];
  const seen = new Set();
  const add = (s) => {
    const key = `${s.k}|${s.id}`;
    if (out.length >= limit || seen.has(key)) return;
    seen.add(key);
    out.push(s);
  };

  const histN = Math.min(HIST_IN_SUGGEST, limit);
  const known = history.map((h) => ({ h, s: fromHistory(h, placeById) })).filter((x) => x.s);
  const resolved = words.length ? firstFound(words, (w) => known.filter((x) => wordsMatch(x.s.label, w))) : known;
  const order = new Map(topHistory(resolved.map((x) => x.h), nowMs, resolved.length).map((h, i) => [h, i]));
  resolved.sort((a, b) => order.get(a.h) - order.get(b.h));
  for (const x of resolved.slice(0, histN)) add(x.s);
  if (!words.length) return out;

  for (const p of places) {
    if (wordsMatch(p.name, words)) add({ k: 'place', id: p.id, label: p.name, sub: SUB.place, lat: p.lat, lon: p.lon, color: p.color, hist: false });
  }
  for (const g of stopsFor(q, limit)) {
    add({ k: 'stop', id: g.name, label: g.name, sub: SUB.stop, lat: g.lat, lon: g.lon, hist: false });
  }
  if (addr && out.length < limit) {
    for (const a of searchAddr(addr, words, limit)) {
      add(a.kind === 'street'
        ? { k: 'street', id: a.name, label: a.name, sub: SUB.street, lat: a.lat, lon: a.lon, hist: false }
        : { k: 'addr', id: `${a.name}|${a.hn}`, label: a.label, sub: SUB.addr, lat: a.lat, lon: a.lon, hist: false });
    }
  }
  return out;
}
