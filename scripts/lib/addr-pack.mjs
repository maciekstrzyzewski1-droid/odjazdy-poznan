// Pakowanie adresów (PRG GUGiK) do zwartego pliku JSON. Tylko Node – aplikacja tego nie importuje.
import { decodeAddr } from '../../app/addr.js';

const LAT0 = 52.25, LON0 = 16.70, UNIT = 1e5;
const MAX_STREET_CHARS = 100, MAX_NUMBER_CHARS = 20;
const MAX_FILE_BYTES = 3 * 1024 * 1024;
const BOX = { latMin: 52.25, latMax: 52.55, lonMin: 16.70, lonMax: 17.10 };
// jeden collator na cały przebieg (localeCompare z opcjami tworzy go przy każdym porównaniu); ta sama kolejność
const PL = new Intl.Collator('pl').compare;
const PL_NUM = new Intl.Collator('pl', { numeric: true }).compare;

// powód pominięcia punktu przy pakowaniu albo null, gdy punkt trafia do pliku
function skipReason(p) {
  if (p.street == null || p.street === '') return 'noStreet';
  if (typeof p.hn !== 'string' || p.hn === '') return 'noNumber';
  if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) return 'noCoords';
  return null;
}

/**
 * Liczy punkty, które packAddr pominie, według powodu (do logu budowania).
 * @param {{street: ?string, hn: ?string, lat: number, lon: number}[]} points
 * @returns {{noStreet: number, noNumber: number, noCoords: number}} bez ulicy, z ulicą bez numeru, bez współrzędnych
 */
export function countSkipped(points) {
  const counts = { noStreet: 0, noNumber: 0, noCoords: 0 };
  for (const p of points) {
    const reason = skipReason(p);
    if (reason) counts[reason]++;
  }
  return counts;
}

/**
 * Pakuje adresy do zwartego pliku (współrzędne jako różnice w jednostkach 1e-5 stopnia).
 * Adresy bez ulicy, z ulicą bez numeru oraz z nieskończoną współrzędną są pomijane (policzy je countSkipped).
 * @param {{street: ?string, hn: ?string, lat: number, lon: number}[]} points
 * @param {string} builtIso data budowy (ISO)
 * @returns {{v: number, built: string, src: string, count: number, lat0: number, lon0: number, streets: string[], pts: (string|number)[][]}} AddrFile
 */
export function packAddr(points, builtIso) {
  const byStreet = new Map();
  for (const p of points) {
    if (skipReason(p)) continue;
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
 * Sprawdza plik przed publikacją. Nigdy nie rzuca: zepsuta struktura to też błąd na liście (pusta = plik poprawny).
 * @param {object} file AddrFile (także po round-tripie przez JSON)
 * @param {{min?: number, max?: number}} [range] dopuszczalna liczba adresów
 * @returns {string[]} komunikaty o błędach
 */
export function validateAddr(file, { min = 50000, max = 90000 } = {}) {
  const shape = shapeErrors(file);
  if (shape.length) return shape;
  const errors = [];
  if (file.v !== 1) errors.push(`Nieobsługiwana wersja pliku: ${file.v}`);
  if (!(file.count >= min && file.count <= max)) errors.push(`Liczba adresów ${file.count} poza zakresem ${min}–${max}`);
  errors.push(...sizeErrors(file));
  const broken = countBrokenTriples(file);
  if (broken) {
    errors.push(`${broken} wpisów z niepoprawnym numerem lub współrzędną (null/NaN po zapisie JSON)`);
    return errors;
  }
  const idx = decodeAddr(file);
  if (idx.count !== file.count) errors.push(`Pole count (${file.count}) różni się od liczby punktów w pliku (${idx.count})`);
  let outside = 0;
  for (let i = 0; i < idx.count; i++) {
    const inside = idx.lat[i] >= BOX.latMin && idx.lat[i] <= BOX.latMax && idx.lon[i] >= BOX.lonMin && idx.lon[i] <= BOX.lonMax;
    if (!inside) outside++;
  }
  if (outside) errors.push(`${outside} adresów poza Poznaniem (szer. ${BOX.latMin}–${BOX.latMax}, dł. ${BOX.lonMin}–${BOX.lonMax})`);
  return errors;
}

// struktura, bez której decodeAddr nie zadziała: obiekt, streets – napisy, pts – tablice trójek, po jednej na ulicę
function shapeErrors(file) {
  if (file === null || typeof file !== 'object') return ['Plik adresów nie jest obiektem'];
  const { streets, pts } = file;
  if (!Array.isArray(streets) || !Array.isArray(pts)) return ['Brak tablic streets lub pts'];
  if (pts.length !== streets.length) return [`Liczba ulic (${streets.length}) różni się od liczby list punktów (${pts.length})`];
  if (!streets.every((s) => typeof s === 'string')) return ['Nazwa ulicy, która nie jest napisem'];
  const notArrays = pts.filter((flat) => !Array.isArray(flat)).length;
  if (notArrays) return [`${notArrays} list punktów, które nie są tablicami`];
  const partial = pts.filter((flat) => flat.length % 3 !== 0).length;
  if (partial) return [`${partial} list punktów z niepełną trójką [numer, dLat, dLon]`];
  return [];
}

// długie nazwy i numery albo zbyt duży plik to znak zepsutych (lub podstawionych) danych
function sizeErrors(file) {
  const errors = [];
  const streets = file.streets.filter((s) => s.length > MAX_STREET_CHARS).length;
  if (streets) errors.push(`${streets} nazw ulic dłuższych niż ${MAX_STREET_CHARS} znaków`);
  const numbers = file.pts.reduce((n, flat) => n + flat.filter((v, j) => j % 3 === 0 && v?.length > MAX_NUMBER_CHARS).length, 0);
  if (numbers) errors.push(`${numbers} numerów dłuższych niż ${MAX_NUMBER_CHARS} znaków`);
  const bytes = Buffer.byteLength(JSON.stringify(file));
  if (bytes > MAX_FILE_BYTES) errors.push(`Plik adresów większy niż ${MAX_FILE_BYTES / 1048576} MB`);
  return errors;
}

// trójki [numer, dLat, dLon]: numer to niepusty napis, różnice to liczby całkowite
function countBrokenTriples(file) {
  let broken = 0;
  for (const flat of file.pts) {
    for (let j = 0; j < flat.length; j += 3) {
      const ok = typeof flat[j] === 'string' && flat[j] !== '' && Number.isInteger(flat[j + 1]) && Number.isInteger(flat[j + 2]);
      if (!ok) broken++;
    }
  }
  return broken;
}
