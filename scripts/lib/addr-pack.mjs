// Pakowanie adresów (PRG GUGiK) do zwartego pliku JSON. Tylko Node – aplikacja tego nie importuje.
import { decodeAddr } from '../../app/addr.js';

const LAT0 = 52.25, LON0 = 16.70, UNIT = 1e5;
const BOX = { latMin: 52.25, latMax: 52.55, lonMin: 16.70, lonMax: 17.10 };
const PL = (a, b) => a.localeCompare(b, 'pl');
const PL_NUM = (a, b) => a.localeCompare(b, 'pl', { numeric: true });

/**
 * Pakuje adresy do zwartego pliku (współrzędne jako różnice w jednostkach 1e-5 stopnia).
 * Adresy bez ulicy oraz z nieskończoną współrzędną są pomijane.
 * @param {{street: ?string, hn: string, lat: number, lon: number}[]} points
 * @param {string} builtIso data budowy (ISO)
 * @returns {{v: number, built: string, src: string, count: number, lat0: number, lon0: number, streets: string[], pts: (string|number)[][]}} AddrFile
 */
export function packAddr(points, builtIso) {
  const byStreet = new Map();
  for (const p of points) {
    if (p.street == null || p.street === '') continue;
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue;
    if (!byStreet.has(p.street)) byStreet.set(p.street, []);
    byStreet.get(p.street).push(p);
  }
  const streets = [...byStreet.keys()].sort(PL);
  let count = 0;
  const pts = streets.map((name) => {
    const list = byStreet.get(name).sort((a, b) => PL_NUM(a.hn, b.hn));
    count += list.length;
    const flat = [];
    let pLat = 0, pLon = 0;
    for (const p of list) {
      const uLat = Math.round((p.lat - LAT0) * UNIT), uLon = Math.round((p.lon - LON0) * UNIT);
      flat.push(p.hn, uLat - pLat, uLon - pLon);
      pLat = uLat; pLon = uLon;
    }
    return flat;
  });
  return { v: 1, built: builtIso, src: 'PRG GUGiK', count, lat0: LAT0, lon0: LON0, streets, pts };
}

/**
 * Sprawdza plik przed publikacją. Zwraca listę błędów (pusta = plik poprawny).
 * @param {object} file AddrFile (także po round-tripie przez JSON)
 * @param {{min?: number, max?: number}} [range] dopuszczalna liczba adresów
 * @returns {string[]} komunikaty o błędach
 */
export function validateAddr(file, { min = 50000, max = 90000 } = {}) {
  const errors = [];
  if (file.v !== 1) errors.push(`Nieobsługiwana wersja pliku: ${file.v}`);
  if (!(file.count >= min && file.count <= max)) errors.push(`Liczba adresów ${file.count} poza zakresem ${min}–${max}`);
  const broken = countBrokenTriples(file);
  if (broken) {
    errors.push(`${broken} wpisów z niepoprawnym numerem lub współrzędną (null/NaN po zapisie JSON)`);
    return errors;
  }
  const idx = decodeAddr(file);
  let outside = 0;
  for (let i = 0; i < idx.count; i++) {
    const inside = idx.lat[i] >= BOX.latMin && idx.lat[i] <= BOX.latMax && idx.lon[i] >= BOX.lonMin && idx.lon[i] <= BOX.lonMax;
    if (!inside) outside++;
  }
  if (outside) errors.push(`${outside} adresów poza Poznaniem (szer. ${BOX.latMin}–${BOX.latMax}, dł. ${BOX.lonMin}–${BOX.lonMax})`);
  return errors;
}

// trójki [numer, dLat, dLon]: numer to niepusty napis, różnice to liczby całkowite
function countBrokenTriples(file) {
  let broken = 0;
  for (const flat of file.pts) {
    if (flat.length % 3 !== 0) { broken++; continue; }
    for (let j = 0; j < flat.length; j += 3) {
      const ok = typeof flat[j] === 'string' && flat[j] !== '' && Number.isInteger(flat[j + 1]) && Number.isInteger(flat[j + 2]);
      if (!ok) broken++;
    }
  }
  return broken;
}
