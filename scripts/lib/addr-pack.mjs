// Pakowanie adresów (PRG GUGiK) do zwartego pliku JSON. Tylko Node – aplikacja tego nie importuje.
import { decodeAddr } from '../../app/addr.js';

const LAT0 = 52.25, LON0 = 16.70, UNIT = 1e5;
const BOX = { latMin: 52.25, latMax: 52.55, lonMin: 16.70, lonMax: 17.10 };
const PL = (a, b) => a.localeCompare(b, 'pl');
const PL_NUM = (a, b) => a.localeCompare(b, 'pl', { numeric: true });

// points: { street, hn, lat, lon }; adresy bez ulicy są pomijane
export function packAddr(points, builtIso) {
  const byStreet = new Map();
  for (const p of points) {
    if (p.street == null || p.street === '') continue;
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

export function validateAddr(file, { min = 50000, max = 90000 } = {}) {
  const errors = [];
  if (file.v !== 1) errors.push(`Nieobsługiwana wersja pliku: ${file.v}`);
  if (!(file.count >= min && file.count <= max)) errors.push(`Liczba adresów ${file.count} poza zakresem ${min}–${max}`);
  const idx = decodeAddr(file);
  let outside = 0;
  for (let i = 0; i < idx.count; i++) {
    if (idx.lat[i] < BOX.latMin || idx.lat[i] > BOX.latMax || idx.lon[i] < BOX.lonMin || idx.lon[i] > BOX.lonMax) outside++;
  }
  if (outside) errors.push(`${outside} adresów poza Poznaniem (szer. ${BOX.latMin}–${BOX.latMax}, dł. ${BOX.lonMin}–${BOX.lonMax})`);
  return errors;
}
