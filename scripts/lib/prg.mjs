// Punkty adresowe Poznania z PRG (usługa WFS GUGiK „Krajowa Integracja Numeracji Adresowej”). Tylko Node – aplikacja tego nie importuje.
import { safeText } from './safe-text.mjs';

const ENDPOINT = 'https://mapy.geoportal.gov.pl/wss/ext/wfs/KrajowaIntegracjaNumeracjiAdresowej';
const QUERY = 'SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=adresyUlice:A07_Punkty_adresowe'
  + '&SRSNAME=urn:ogc:def:crs:EPSG::4326&CQL_FILTER=ID_GMINY%3D%273064011%27';
// tylko pola potrzebne do pliku adresów (serwer i tak dokłada NAZWA_GMINY, ID_GMINY, NAZWA_MIEJSCOWOSCI)
const PROPERTIES = 'adresyUlice:NAZWA_ULICY,adresyUlice:NUMER_PORZADKOWY,adresyUlice:ID_IIP,adresyUlice:GEOMETRIA';
const WGS84 = 'urn:ogc:def:crs:EPSG::4326';
const MAX_PAGE_BYTES = 30 * 1024 * 1024;
const MAX_MEMBER_CHARS = 10 * 1024;
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/**
 * Adres jednej strony punktów adresowych gminy Poznań (WGS84, kolejność domyślna serwera).
 * Zmienna środowiskowa PRG_URL_OVERRIDE podmienia adres usługi – tylko do sprawdzania odporności build-addr.
 * @param {number} startIndex numer pierwszego punktu strony (od 0)
 * @param {number} count liczba punktów na stronie
 * @returns {string} URL zapytania GetFeature
 */
export function prgUrl(startIndex, count) {
  const endpoint = process.env.PRG_URL_OVERRIDE || ENDPOINT;
  return `${endpoint}?${QUERY}&COUNT=${count}&STARTINDEX=${startIndex}&PROPERTYNAME=${PROPERTIES}`;
}

// jedno przejście, więc „&amp;lt;” daje „&lt;”, a nie „<”
const decodeXml = (text) => text.replace(/&(?:(amp|lt|gt|quot|apos)|#(\d+)|#x([0-9a-fA-F]+));/g,
  (_, name, dec, hex) => (name ? ENTITIES[name] : String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16))));

/**
 * Treść odpowiedzi czytana strumieniowo; po przekroczeniu 30 MB czytanie jest przerywane.
 * @param {Response} res odpowiedź serwera
 * @returns {Promise<string>} treść
 * @throws {Error} strona większa niż 30 MB
 */
export async function readPage(res) {
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > MAX_PAGE_BYTES) throw new Error('Strona odpowiedzi większa niż 30 MB');
    chunks.push(chunk);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

// początek „<tag” (cała nazwa, nie jej przedrostek) od pozycji from albo -1
function openingOf(text, tag, from) {
  let start = text.indexOf(`<${tag}`, from);
  while (start >= 0 && !' \t\r\n/>'.includes(text[start + tag.length + 1])) start = text.indexOf(`<${tag}`, start + 1);
  return start;
}

// pierwszy element <tag …>treść</tag> od pozycji from (tylko indexOf – czas liniowy) albo null; bez domknięcia – błąd
function elementOf(text, tag, from = 0) {
  const start = openingOf(text, tag, from);
  if (start < 0) return null;
  const open = text.indexOf('>', start);
  if (open < 0) throw new Error(`Niedomknięty znacznik <${tag}>`);
  const attrs = text.slice(start + tag.length + 1, open);
  if (attrs.endsWith('/')) return { attrs, body: '', end: open + 1 };
  const close = text.indexOf(`</${tag}>`, open + 1);
  if (close < 0) throw new Error(`Niedomknięty element <${tag}>`);
  return { attrs, body: text.slice(open + 1, close), end: close + tag.length + 3 };
}

// tekst pola adresyUlice:<name> albo null (brak pola, pole puste, samozamykające się lub z elementami w środku)
function field(member, name) {
  const body = elementOf(member, `adresyUlice:${name}`)?.body ?? '';
  const value = body.includes('<') ? '' : decodeXml(body).trim();
  return value === '' ? null : value;
}

// współrzędne punktu (EPSG:4326 w zapisie urn ma kolejność: szerokość, długość); bez geometrii → NaN (packAddr pominie)
function pointOf(member) {
  const point = elementOf(member, 'gml:Point');
  const pos = point && elementOf(point.body, 'gml:pos');
  if (!pos) return { lat: NaN, lon: NaN };
  const srs = /\bsrsName="([^"]*)"/.exec(point.attrs)?.[1];
  if (srs !== WGS84) throw new Error(`Punkt adresowy w układzie ${safeText(srs ?? '(brak srsName)')} zamiast ${WGS84}`);
  const [lat, lon] = pos.body.trim().split(/\s+/).map(Number);
  return { lat, lon };
}

// kolejne <wfs:member>, każdy najwyżej 10 KB
function* membersOf(xml) {
  for (let member = elementOf(xml, 'wfs:member'); member; member = elementOf(xml, 'wfs:member', member.end)) {
    if (member.body.length > MAX_MEMBER_CHARS) throw new Error('Element <wfs:member> większy niż 10 KB');
    yield member.body;
  }
}

// atrybuty znacznika otwierającego kolekcję; odpowiedź bez niego (np. wyjątek WFS) → błąd z treścią od serwera
function collectionHead(xml) {
  const start = openingOf(xml, 'wfs:FeatureCollection', 0);
  const end = start < 0 ? -1 : xml.indexOf('>', start);
  if (end >= 0) return xml.slice(start, end);
  const reason = /<ows:ExceptionText>([^<]*)/.exec(xml)?.[1] ?? xml.slice(0, 200);
  throw new Error(`Odpowiedź nie jest kolekcją obiektów WFS: ${safeText(decodeXml(reason).trim())}`);
}

// UUID z ID_IIP „PL.PZGIK.200.PRG_<uuid>_<data wersji>”; inny zapis → całe ID_IIP (też jednoznaczne)
function uuidOf(idIip) {
  const m = /PRG_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_/i.exec(idIip ?? '');
  return m ? m[1] : idIip;
}

/**
 * Odczytuje jedną stronę odpowiedzi WFS 2.0 (GML 3.2) z punktami adresowymi.
 * Rzuca błąd, gdy odpowiedź nie jest kolekcją obiektów (np. wyjątek WFS), element nie ma domknięcia,
 * <wfs:member> przekracza 10 KB albo punkt nie jest w EPSG:4326.
 * @param {string} xml treść odpowiedzi
 * @returns {{matched: ?number, points: {uuid: ?string, street: ?string, hn: ?string, lat: number, lon: number}[]}}
 *   matched – liczba wszystkich punktów (numberMatched) albo null, gdy serwer jej nie podał
 */
export function parsePrgPage(xml) {
  const matched = /\bnumberMatched="(\d+)"/.exec(collectionHead(xml));
  const points = [];
  for (const member of membersOf(xml)) {
    const { lat, lon } = pointOf(member);
    points.push({ uuid: uuidOf(field(member, 'ID_IIP')), street: field(member, 'NAZWA_ULICY'), hn: field(member, 'NUMER_PORZADKOWY'), lat, lon });
  }
  return { matched: matched ? Number(matched[1]) : null, points };
}
