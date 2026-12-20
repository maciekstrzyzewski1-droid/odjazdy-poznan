// Punkty adresowe Poznania z PRG (usługa WFS GUGiK „Krajowa Integracja Numeracji Adresowej”). Tylko Node – aplikacja tego nie importuje.

const ENDPOINT = 'https://mapy.geoportal.gov.pl/wss/ext/wfs/KrajowaIntegracjaNumeracjiAdresowej';
const QUERY = 'SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=adresyUlice:A07_Punkty_adresowe'
  + '&SRSNAME=urn:ogc:def:crs:EPSG::4326&CQL_FILTER=ID_GMINY%3D%273064011%27';
// tylko pola potrzebne do pliku adresów (serwer i tak dokłada NAZWA_GMINY, ID_GMINY, NAZWA_MIEJSCOWOSCI)
const PROPERTIES = 'adresyUlice:NAZWA_ULICY,adresyUlice:NUMER_PORZADKOWY,adresyUlice:ID_IIP,adresyUlice:GEOMETRIA';
const WGS84 = 'urn:ogc:def:crs:EPSG::4326';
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

// tekst pola adresyUlice:<name> albo null (brak pola, pole puste lub samozamykające się)
function field(member, name) {
  const m = new RegExp(`<adresyUlice:${name}(?:\\s[^>]*)?>([^<]*)</adresyUlice:${name}>`).exec(member);
  const value = m ? decodeXml(m[1]).trim() : '';
  return value === '' ? null : value;
}

// współrzędne punktu (EPSG:4326 w zapisie urn ma kolejność: szerokość, długość); bez geometrii → NaN (packAddr pominie)
function pointOf(member) {
  const m = /<gml:Point\b([^>]*)>[\s\S]*?<gml:pos\b[^>]*>([^<]*)<\/gml:pos>/.exec(member);
  if (!m) return { lat: NaN, lon: NaN };
  const srs = /\bsrsName="([^"]*)"/.exec(m[1])?.[1];
  if (srs !== WGS84) throw new Error(`Punkt adresowy w układzie ${srs ?? '(brak srsName)'} zamiast ${WGS84}`);
  const [lat, lon] = m[2].trim().split(/\s+/).map(Number);
  return { lat, lon };
}

// UUID z ID_IIP „PL.PZGIK.200.PRG_<uuid>_<data wersji>”; inny zapis → całe ID_IIP (też jednoznaczne)
function uuidOf(idIip) {
  const m = /PRG_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_/i.exec(idIip ?? '');
  return m ? m[1] : idIip;
}

/**
 * Odczytuje jedną stronę odpowiedzi WFS 2.0 (GML 3.2) z punktami adresowymi.
 * Rzuca błąd, gdy odpowiedź nie jest kolekcją obiektów (np. wyjątek WFS) albo punkt nie jest w EPSG:4326.
 * @param {string} xml treść odpowiedzi
 * @returns {{matched: ?number, points: {uuid: ?string, street: ?string, hn: ?string, lat: number, lon: number}[]}}
 *   matched – liczba wszystkich punktów (numberMatched) albo null, gdy serwer jej nie podał
 */
export function parsePrgPage(xml) {
  const head = /<wfs:FeatureCollection\b([^>]*)>/.exec(xml);
  if (!head) {
    const reason = /<ows:ExceptionText>([^<]*)/.exec(xml)?.[1] ?? xml.slice(0, 200);
    throw new Error(`Odpowiedź nie jest kolekcją obiektów WFS: ${decodeXml(reason).trim()}`);
  }
  const matched = /\bnumberMatched="(\d+)"/.exec(head[1]);
  const points = [];
  for (const [, member] of xml.matchAll(/<wfs:member>([\s\S]*?)<\/wfs:member>/g)) {
    const { lat, lon } = pointOf(member);
    points.push({ uuid: uuidOf(field(member, 'ID_IIP')), street: field(member, 'NAZWA_ULICY'), hn: field(member, 'NUMER_PORZADKOWY'), lat, lon });
  }
  return { matched: matched ? Number(matched[1]) : null, points };
}
