// Adresy Poznania offline: odczyt i szukanie w pliku z scripts/lib/addr-pack.mjs. Bez DOM, działa w przeglądarce i w Node.
import { normalize, distM } from './engine.js';

const UNIT = 1e5;
const MAX_ADDR_STREETS = 5;

// AddrFile → indeks: płaskie tablice punktów + zakresy [start, end) per ulica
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

const wordsMatch = (street, qWords) => qWords.every((w) => street.some((sw) => sw.startsWith(w)));

// indeksy ulic pasujących do słów; najpierw te, których nazwa zaczyna się od całego zapytania, potem kolejność alfabetyczna
function matchStreets(index, qWords) {
  const whole = qWords.join(' ');
  const first = [], rest = [];
  for (let i = 0; i < index.streets.length; i++) {
    if (!wordsMatch(index.words[i], qWords)) continue;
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

function addrHits(index, streets, num, limit) {
  const out = [];
  for (const s of streets) {
    for (let i = index.start[s]; i < index.start[s + 1] && out.length < limit; i++) {
      if (!index.hn[i].toLowerCase().startsWith(num)) continue;
      const name = index.streets[s];
      out.push({ kind: 'addr', name, hn: index.hn[i], label: `${name} ${index.hn[i]}`, lat: index.lat[i], lon: index.lon[i] });
    }
  }
  return out;
}

export function searchAddr(index, qWords, limit = 8) {
  if (!qWords.length) return [];
  const asStreets = matchStreets(index, qWords);
  if (asStreets.length) return asStreets.slice(0, limit).map((s) => streetHit(index, s));
  let at = -1;
  for (let i = qWords.length - 1; i >= 0; i--) if (/^\d/.test(qWords[i])) { at = i; break; }
  if (at < 0) return [];
  const streetWords = qWords.filter((_, i) => i !== at);
  if (!streetWords.length) return [];
  const streets = matchStreets(index, streetWords).slice(0, MAX_ADDR_STREETS);
  return addrHits(index, streets, qWords[at], limit);
}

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
