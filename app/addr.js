// Adresy Poznania offline: odczyt i szukanie w pliku z scripts/lib/addr-pack.mjs. Bez DOM, działa w przeglądarce i w Node.
import { normalize, distM } from './engine.js';

const UNIT = 1e5;

/**
 * Zamienia plik adresów na indeks: płaskie tablice punktów + zakresy [start, end) per ulica.
 * @param {{streets: string[], pts: (string|number)[][], lat0: number, lon0: number}} file AddrFile; pts[s] = [numer, dLat, dLon, ...]
 * @returns {{count: number, streets: string[], norm: string[], words: string[][], start: Int32Array, hn: string[], lat: Float64Array, lon: Float64Array}} AddrIndex
 */
export function decodeAddr(file) {
  const { streets, pts, lat0, lon0 } = file;
  const total = pts.reduce((n, flat) => n + flat.length / 3, 0);
  const lat = new Float64Array(total), lon = new Float64Array(total), hn = new Array(total);
  const start = new Int32Array(streets.length + 1);
  let k = 0;
  pts.forEach((flat, s) => {
    start[s] = k;
    let uLat = 0, uLon = 0;
    for (let j = 0; j < flat.length; j += 3) {
      uLat += flat[j + 1]; uLon += flat[j + 2];
      hn[k] = flat[j]; lat[k] = lat0 + uLat / UNIT; lon[k] = lon0 + uLon / UNIT; k++;
    }
  });
  start[streets.length] = k;
  const norm = streets.map(normalize);
  return { count: total, streets, norm, words: norm.map((n) => n.split(' ')), start, hn, lat, lon };
}

// W PRG nazwy ulic są zwykle bez rodzaju („Lecha”, „Wolności”), a ludzie piszą „os. Lecha 12”, „pl. Wolności 5, Poznań”.
const STREET_KINDS = new Set(['ul', 'ulica', 'os', 'osiedle', 'al', 'aleja', 'aleje', 'pl', 'plac']);
const CITY = 'poznan';

/**
 * Kolejne wersje zapytania: całe, bez rodzaju ulicy na początku, bez „Poznań” na końcu, bez obu.
 * @param {string[]} words słowa zapytania po normalize()
 * @returns {string[][]} tylko niepuste i różne wersje, w kolejności prób
 */
export function queryVariants(words) {
  const kind = STREET_KINDS.has(words[0]), city = words.at(-1) === CITY;
  return [words, kind && words.slice(1), city && words.slice(0, -1), kind && city && words.slice(1, -1)].filter((w) => w && w.length);
}

/**
 * Wynik pierwszej wersji zapytania, która coś znajduje („Aleje Karola Marcinkowskiego” ma „aleje” w nazwie, więc całe
 * zapytanie jest zawsze pierwsze).
 * @template T
 * @param {string[]} words słowa zapytania po normalize()
 * @param {(words: string[]) => T[]} find
 * @returns {T[]} pusta tablica, gdy żadna wersja nic nie znajduje
 */
export function firstFound(words, find) {
  for (const variant of queryVariants(words)) {
    const found = find(variant);
    if (found.length) return found;
  }
  return [];
}

// Wiersz ulicy: każde słowo zapytania jest początkiem któregoś słowa nazwy („28 czerwca 1956 r 1” to nadal „28 Czerwca 1956 r.”).
const matchAnyWord = (qWords) => (street) => qWords.every((w) => street.some((sw) => sw.startsWith(w)));

// Podział na ulicę i numer: każde słowo zapytania jest początkiem innego słowa ulicy („23 lutego 2” to nie „23 Lutego” – „2” to już numer).
// Słowa zapytania od najdłuższego: krótsze ma do wyboru wszystko, co dłuższe („j ja” → Jędrzeja, Jana), więc nie trzeba się cofać.
function matchOwnWord(qWords) {
  const longestFirst = [...qWords].sort((a, b) => b.length - a.length);
  return (street) => wordsMatch(street, longestFirst);
}
function wordsMatch(street, longestFirst) {
  if (longestFirst.length > street.length) return false;
  const used = new Set();
  return longestFirst.every((w) => {
    const at = street.findIndex((sw, i) => !used.has(i) && sw.startsWith(w));
    used.add(at);
    return at >= 0;
  });
}

// indeksy ulic pasujących do słów; najpierw te, których nazwa zaczyna się od całego zapytania, potem kolejność alfabetyczna
function matchStreets(index, qWords, matches) {
  const whole = qWords.join(' ');
  const first = [], rest = [];
  for (let i = 0; i < index.streets.length; i++) {
    if (!matches(index.words[i])) continue;
    (index.norm[i].startsWith(whole) ? first : rest).push(i);
  }
  return first.concat(rest);
}

function streetHit(index, s) {
  const a = index.start[s], b = index.start[s + 1];
  let lat = 0, lon = 0;
  for (let i = a; i < b; i++) { lat += index.lat[i]; lon += index.lon[i]; }
  const n = b - a;
  return { kind: 'street', name: index.streets[s], lat: lat / n, lon: lon / n, n };
}

function addrHit(index, s, i) {
  const name = index.streets[s], hn = index.hn[i];
  return { kind: 'addr', name, hn, label: `${name} ${hn}`, lat: index.lat[i], lon: index.lon[i] };
}

const startsWithDigit = (w) => /^\d/.test(w);
// „46 a” to numer 46a; odstęp między cyframi zostaje, bo zastępuje ukośnik („2 4” to 2/4, a nie 24)
const joinLetters = (num) => num.replace(/(\d) (?=[a-z])/g, '$1');
// numer w postaci zapytania: normalize(hn) bez odstępu przed literą; zwykłe numery („12”, „2A”) bez kosztownego normalize
const SIMPLE_HN = /^[0-9a-z]+$/i;
const hnKey = (hn) => (SIMPLE_HN.test(hn) ? hn.toLowerCase() : joinLetters(normalize(hn)));

// podział zapytania na ulicę i numer: największe k, przy którym słowo k zaczyna się cyfrą, a słowa przed nim pasują do ulicy
function splitStreetNumber(index, qWords) {
  for (let k = qWords.length - 1; k >= 1; k--) {
    if (!startsWithDigit(qWords[k])) continue;
    const words = qWords.slice(0, k);
    const streets = matchStreets(index, words, matchOwnWord(words));
    if (streets.length) return { streets, num: joinLetters(qWords.slice(k).join(' ')) };
  }
  return null;
}

// adresy, których numer zaczyna się od num: najpierw numery równe num, potem pozostałe; w obu grupach kolejność ulic, potem numerów
function addrHits(index, streets, num, limit) {
  const exact = [], prefix = [];
  for (const s of streets) {
    for (let i = index.start[s]; i < index.start[s + 1]; i++) {
      const key = hnKey(index.hn[i]);
      if (key === num) exact.push([s, i]);
      else if (prefix.length < limit && key.startsWith(num)) prefix.push([s, i]);
    }
    if (exact.length >= limit) break;
  }
  return exact.concat(prefix).slice(0, limit).map(([s, i]) => addrHit(index, s, i));
}

/**
 * Szuka po początkach słów (bez polskich znaków i wielkości liter).
 * Wiersze ulic: każde słowo jest początkiem któregoś słowa nazwy ulicy; najpierw ulice, których nazwa zaczyna się od całego
 * zapytania, potem alfabetycznie. Wiersze adresów: zapytanie dzielone na ulicę i numer przy największym k, przy którym słowo k
 * zaczyna się cyfrą, a słowa przed nim pasują do ulicy, każde do innego słowa nazwy; numer = słowa od k jako początek normalize(hn), więc „12/1” znajduje
 * „12/14”. Odstęp między cyfrą a literą się nie liczy („46 a” znajduje „46a”). Najpierw numery dokładne, potem początki;
 * dalej kolejność ulic jak wyżej i kolejność numerów.
 * Gdy są wiersze ulic, adresy dochodzą za nimi tylko wtedy, gdy ostatnie słowo zaczyna się cyfrą („dywizjonu 3”).
 * Sam numer bez słów ulicy nie daje adresów. Gdy całe zapytanie nic nie znajduje, szuka bez „ul.”, „os.”, „al.”, „pl.” na
 * początku i bez „Poznań” na końcu (queryVariants). Wynik ucięty do limit.
 * @param {object} index AddrIndex z decodeAddr
 * @param {string[]} qWords słowa zapytania po normalize()
 * @param {number} [limit=8]
 * @returns {({kind: 'street', name: string, lat: number, lon: number, n: number}|{kind: 'addr', name: string, hn: string, label: string, lat: number, lon: number})[]} AddrHit[]
 */
export function searchAddr(index, qWords, limit = 8) {
  return firstFound(qWords, (words) => searchWords(index, words, limit));
}
function searchWords(index, qWords, limit) {
  const streetRows = matchStreets(index, qWords, matchAnyWord(qWords)).slice(0, limit).map((s) => streetHit(index, s));
  if (streetRows.length && !startsWithDigit(qWords[qWords.length - 1])) return streetRows;
  const split = splitStreetNumber(index, qWords);
  const addrRows = split ? addrHits(index, split.streets, split.num, limit) : [];
  return streetRows.concat(addrRows).slice(0, limit);
}

/**
 * Najbliższy adres w promieniu maxM metrów od punktu.
 * @param {object} index AddrIndex z decodeAddr
 * @param {number} lat
 * @param {number} lon
 * @param {number} maxM promień w metrach
 * @returns {?{label: string, lat: number, lon: number, dist: number}} null, gdy nic w promieniu
 */
export function nearestAddr(index, lat, lon, maxM) {
  const dLat = maxM / 111320, dLon = maxM / (111320 * Math.cos(lat * Math.PI / 180));
  let best = -1, bestD = Infinity;
  for (let i = 0; i < index.count; i++) {
    if (Math.abs(index.lat[i] - lat) > dLat || Math.abs(index.lon[i] - lon) > dLon) continue;
    const d = distM(lat, lon, index.lat[i], index.lon[i]);
    if (d <= maxM && d < bestD) { best = i; bestD = d; }
  }
  if (best < 0) return null;
  let s = 0;
  while (index.start[s + 1] <= best) s++;
  return { label: `${index.streets[s]} ${index.hn[best]}`, lat: index.lat[best], lon: index.lon[best], dist: bestD };
}
