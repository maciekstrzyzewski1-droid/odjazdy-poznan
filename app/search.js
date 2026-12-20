// Wyszukiwanie z pamięcią: historia (często + niedawno) i scalanie podpowiedzi.
// Czysta logika bez DOM; używana przez state.js i search-ui.js.
import { normalize } from './engine.js';
import { searchAddr } from './addr.js';

export const HIST_HALF_LIFE_DAYS = 7;
export const HIST_MAX_USES = 30;
export const HIST_MAX_ITEMS = 200;
export const HIST_IN_SUGGEST = 5;
export const SUGGEST_LIMIT = 12;

const DAY_MS = 86400000;
const SUB = { stop: 'przystanek', place: 'pinezka', addr: 'adres', street: 'ulica – wpisz numer' };

/**
 * @typedef {{k: 'stop'|'place'|'addr', id: string, label: string, lat?: number, lon?: number, t: number[]}} HistoryItem
 * @typedef {{k: 'stop'|'place'|'addr'|'street', id: string, label: string, sub: string, lat: number, lon: number, hist: boolean}} Suggestion
 */

/** Suma użyć z wykładniczym zanikiem (połowa co 7 dni); czas z przyszłości = „teraz”. */
export function frecency(item, nowMs) {
  const halfLifeMs = HIST_HALF_LIFE_DAYS * DAY_MS;
  let sum = 0;
  for (const t of item.t) sum += 0.5 ** (Math.max(0, nowMs - t) / halfLifeMs);
  return sum;
}

/** Przycina historię do limitów: ≤ 30 czasów na pozycję, ≤ 200 pozycji (wypadają najniższe frecency). Zwraca nową tablicę. */
export function trimHistory(history, nowMs) {
  const items = history.map((h) => ({ ...h, t: h.t.slice(0, HIST_MAX_USES) }));
  if (items.length <= HIST_MAX_ITEMS) return items;
  const keep = new Set(items
    .map((h, i) => ({ i, f: frecency(h, nowMs) }))
    .sort((a, b) => b.f - a.f || a.i - b.i)
    .slice(0, HIST_MAX_ITEMS)
    .map((x) => x.i));
  return items.filter((_, i) => keep.has(i));
}

/** Zapisuje użycie pozycji (nowa tablica, nic nie mutuje). */
export function recordUse(history, { k, id, label, lat, lon }, nowMs) {
  const old = history.find((h) => h.k === k && h.id === id);
  const item = { k, id, label, t: [nowMs, ...(old ? old.t : [])] };
  if (lat != null && lon != null) { item.lat = lat; item.lon = lon; }
  const rest = history.filter((h) => h !== old);
  return trimHistory([item, ...rest], nowMs);
}

/**
 * Usuwa pozycję z historii (nowa tablica, nic nie mutuje).
 * @param {HistoryItem[]} history
 * @param {string} k rodzaj pozycji
 * @param {string} id identyfikator pozycji
 * @returns {HistoryItem[]}
 */
export function forget(history, k, id) {
  return history.filter((h) => !(h.k === k && h.id === id));
}

/** Pozycje o największym frecency (pozycje `place` rozwiązuje wywołujący). */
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
    return p ? { k: 'place', id: p.id, label: p.name, sub: SUB.place, lat: p.lat, lon: p.lon, hist: true } : null;
  }
  return { k: h.k, id: h.id, label: h.label, sub: SUB[h.k], lat: h.lat, lon: h.lon, hist: true };
}

/**
 * Podpowiedzi: historia → pinezki → przystanki → adresy. `addr` może być null.
 * @returns {Suggestion[]}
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
  const resolved = history
    .map((h) => ({ h, s: fromHistory(h, placeById) }))
    .filter((x) => x.s && (!words.length || wordsMatch(x.s.label, words)));
  const order = new Map(topHistory(resolved.map((x) => x.h), nowMs, resolved.length).map((h, i) => [h, i]));
  resolved.sort((a, b) => order.get(a.h) - order.get(b.h));
  for (const x of resolved.slice(0, histN)) add(x.s);
  if (!words.length) return out;

  for (const p of places) {
    if (wordsMatch(p.name, words)) add({ k: 'place', id: p.id, label: p.name, sub: SUB.place, lat: p.lat, lon: p.lon, hist: false });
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
